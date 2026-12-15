/**
 * Связь сигнала с ключом хранилища — то, на чём стоит `ctx.persist` уровня.
 *
 * Отдельный модуль от {@link webStorage}: связь нужна каждому уровню, который что-то помнит, а
 * хранилище над Web Storage и общий слушатель событий `storage` — только тем, кто его выбрал.
 *
 * @module levels/bind-storage
 */

import type { ReadonlySignal, Signal } from '@preact/signals-core';
import { watchField } from '../model/behaviors-value';
import { onScopeDispose } from '../model/scope';
import { canReadNodeEnvironment } from '../runtime-environment';
import type { StorageAdapter } from './storage';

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
  /** Пока возвращает `true`, запись в хранилище пропускается: идёт гидратация. */
  readonly paused?: () => boolean;
  /** Как записать восстановленное значение в сигнал. По умолчанию — `target.value = value`. */
  readonly write?: (value: T) => void;
}

/**
 * Связать сигнал с ключом хранилища. Вызывать внутри области: подписки снимаются с ней.
 *
 * - Сразу читается сохранённое значение; валидное записывается в сигнал. Асинхронное хранилище
 *   (`get` вернул промис) записывает его, когда ответит, — если к тому времени сигнал не сменили.
 * - Каждое изменение сигнала (или `source`) пишется в хранилище; значение, которое только что
 *   пришло из хранилища, обратно не пишется.
 * - Правка ключа снаружи (`subscribe`) возвращается в сигнал.
 *
 * @param target - Сигнал: свой сигнал уровня или поле модели приложения.
 * @param storage - Хранилище.
 * @param key - Ключ.
 * @param parse - Проверка сохранённого значения; `undefined` — значение не годится, его не читать.
 * @param options - Источник записи, пауза и запись восстановленного значения.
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
  const { source, paused, write = (value: T) => (target.value = value) } = options;
  let synced: { value: T } | undefined;
  let stopped = false;

  const apply = (raw: unknown): void => {
    const stored = parse(raw);
    if (stored === undefined) return;
    synced = { value: stored };
    write(stored);
  };
  const restore = (): Promise<void> | undefined => {
    const raw = storage.get(key);
    if (!isThenable(raw)) {
      apply(raw);
      return undefined;
    }
    const before = target.peek();
    return Promise.resolve(raw).then(
      (value) => {
        // Пока хранилище отвечало, значение сменили (пользователь, другая вкладка) — новое главнее.
        if (!stopped && Object.is(target.peek(), before)) apply(value);
      },
      (error: unknown) => warnStorage('не прочитало', error)
    );
  };

  const restoring = restore();
  // Первый прогон watchField пропускает: начальное значение в хранилище не пишется.
  watchField<T | null>(source ?? target, (value) => {
    if ((source && value === null) || paused?.()) return;
    if (synced !== undefined && Object.is(value, synced.value)) return;
    synced = { value: value as T };
    writeStorage(storage, key, value);
  });
  const unsubscribe = storage.subscribe?.(key, () => void restore());
  onScopeDispose(() => {
    stopped = true;
    unsubscribe?.();
  });
  return restoring;
}

/**
 * Записать значение в хранилище. Отказ асинхронного хранилища выбор на экране не отменяет —
 * значение уже применено; в режиме разработки он попадает в консоль.
 *
 * @internal
 */
export function writeStorage(storage: StorageAdapter, key: string, value: unknown): void {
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

/**
 * Промис или другой thenable.
 *
 * @internal
 */
export const isThenable = (value: unknown): value is PromiseLike<unknown> =>
  value !== null &&
  (typeof value === 'object' || typeof value === 'function') &&
  typeof (value as { then?: unknown }).then === 'function';
