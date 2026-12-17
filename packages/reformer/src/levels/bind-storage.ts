/**
 * Связь сигнала с ключом хранилища — общий механизм `persistSignal` уровня и `persist`.
 *
 * Отдельный модуль от {@link webStorage}: связь нужна каждому уровню, который что-то помнит, а
 * хранилище над Web Storage — только тем, кто его выбрал. Формат записи, отложенная запись и
 * обработчик отказов — дело того, кто связывает (`persist`): здесь только чтение, запись
 * изменений, правка снаружи и учёт ключа в общем хабе.
 *
 * @module levels/bind-storage
 */

import type { ReadonlySignal, Signal } from '@preact/signals-core';
import { watchField } from '../model/behaviors-value';
import { onScopeDispose } from '../model/scope';
import { canReadNodeEnvironment } from '../runtime-environment';
import { claimStorageKey, type StorageAdapter } from './storage';
import { isThenable } from './thenable';

/**
 * Настройки {@link bindStorage}.
 *
 * @internal
 */
export interface BindStorageOptions<T> {
  /**
   * Что сохранять вместо самого сигнала: например, язык, который загрузился, а не запрошенный.
   * `null` — сохранять нечего.
   */
  readonly source?: ReadonlySignal<T | null>;
  /** Как записать восстановленное значение в сигнал. По умолчанию — `target.value = value`. */
  readonly write?: (value: T) => void;
  /**
   * Как сохранить изменение. По умолчанию — `storage.set(key, value)`, отказ — предупреждение в
   * режиме разработки. Свой формат записи, отложенная запись и свой обработчик отказа — здесь.
   */
  readonly save?: (value: T) => void;
  /**
   * Сбой чтения: исключение `get` или отказ его промиса. По умолчанию — предупреждение в режиме
   * разработки; значение сигнала остаётся прежним.
   */
  readonly fail?: (error: unknown) => void;
  /**
   * Ответ асинхронного хранилища на первое чтение записывается, даже если значение сменили, пока
   * оно отвечало. По умолчанию новое значение главнее ответа. Чтение по правке снаружи
   * (`subscribe`) уступает новому значению всегда: изменение за время его ответа уже записано в
   * хранилище, и старый ответ развёл бы цель и хранилище.
   */
  readonly overwrite?: boolean;
}

/**
 * Связать сигнал с ключом хранилища. Вызывать внутри области: подписки снимаются с ней.
 *
 * - Сразу читается сохранённое значение; валидное записывается в сигнал. Асинхронное хранилище
 *   (`get` вернул промис) записывает его, когда ответит, — если к тому времени сигнал не сменили
 *   (с `overwrite` — первое чтение в любом случае).
 * - Каждое изменение сигнала (или `source`) сохраняется, кроме записи гидратации; значение,
 *   которое только что пришло из хранилища, обратно не пишется.
 * - Правка ключа снаружи (`subscribe`) возвращается в сигнал; ответ асинхронного хранилища на
 *   неё — если за время ответа сигнал не сменили.
 * - В режиме разработки ключ занимается в общем хабе хранилищ: вторая живая связь с тем же
 *   физическим ключом — предупреждение.
 *
 * @param target - Сигнал: свой сигнал уровня или поле модели приложения.
 * @param storage - Хранилище.
 * @param key - Ключ.
 * @param parse - Проверка сохранённого значения; `undefined` — значение не годится, его не читать.
 * @param options - Источник записи, запись восстановленного значения, сохранение и сбой.
 * @returns Промис восстановления из асинхронного хранилища; для синхронного — `undefined`.
 *
 * @internal
 */
export function bindStorage<T>(
  target: Signal<T>,
  storage: StorageAdapter,
  key: string,
  parse: (raw: unknown) => T | undefined,
  options: BindStorageOptions<T> = {}
): Promise<void> | undefined {
  const {
    source,
    write = (value: T) => (target.value = value),
    save = (value: T) => writeStorage(storage, key, value),
    fail = (error: unknown) => warnStorage('не прочитало', error),
    overwrite,
  } = options;
  let synced: { value: T } | undefined;
  let stopped = false;

  const apply = (raw: unknown): void => {
    const stored = parse(raw);
    if (stored === undefined) return;
    synced = { value: stored };
    write(stored);
  };
  /** Прочитать ключ; `first` — первое чтение: только ему `overwrite` даёт перебить новое значение. */
  const restore = (first?: boolean): Promise<void> | undefined => {
    let raw: unknown;
    try {
      raw = storage.get(key);
    } catch (error) {
      fail(error);
      return undefined;
    }
    if (!isThenable(raw)) {
      apply(raw);
      return undefined;
    }
    const before = target.peek();
    return Promise.resolve(raw).then((value) => {
      // Пока хранилище отвечало, значение сменили (пользователь, другая вкладка) — новое главнее.
      if (!stopped && ((first && overwrite) || Object.is(target.peek(), before))) apply(value);
    }, fail);
  };

  const restoring = restore(true);
  // Первый прогон watchField пропускает: начальное значение в хранилище не пишется. Запись
  // гидратации (`app.hydrate`, флаг воспроизведения модели) watchField тоже пропускает.
  watchField<T | null>(source ?? target, (value) => {
    if (source && value === null) return;
    if (synced !== undefined && Object.is(value, synced.value)) return;
    synced = { value: value as T };
    save(value as T);
  });
  const unsubscribe = storage.subscribe?.(key, () => void restore());
  onScopeDispose(() => {
    stopped = true;
    unsubscribe?.();
  });
  // Учёт ключей в общем хабе — ветка разработки: ключ освобождается со снятием связи.
  if (/* @__PURE__ */ canReadNodeEnvironment() && process.env.NODE_ENV !== 'production') {
    onScopeDispose(claimStorageKey(storage, key));
  }
  return restoring;
}

/**
 * Записать значение в хранилище. Отказ асинхронного хранилища (и квота `webStorage`) выбор на
 * экране не отменяет — значение уже применено; в режиме разработки он попадает в консоль.
 */
function writeStorage(storage: StorageAdapter, key: string, value: unknown): void {
  Promise.resolve(storage.set(key, value)).catch((error: unknown) =>
    warnStorage('не сохранило', error)
  );
}

/** Отказ хранилища: в режиме разработки — в консоль; выбор на экране остаётся. */
function warnStorage(failed: string, error: unknown): void {
  if (/* @__PURE__ */ canReadNodeEnvironment() && process.env.NODE_ENV !== 'production') {
    console.warn(`[@reformer/core] хранилище уровня ${failed} выбор:`, error);
  }
}
