/**
 * Сохранение состояния в хранилище: `persist(target, { key, … })`.
 *
 * Цель — сигнал или ручка модели (`model.$.settings`, `model.$.users`, лист). Значение хранится в
 * конверте `{ v, data }`: версия формата и данные. Восстановление синхронное или асинхронное
 * (IndexedDB, AsyncStorage), правка из другой вкладки возвращается в цель, изменения пишутся —
 * сразу или с задержкой (`debounce`). Чтение и запись идут через общий механизм набора уровня
 * (`bindStorage`) и его хаб хранилищ: один слушатель события `storage` на рантайм и учёт ключей в
 * режиме разработки.
 *
 * Вызов в коде уровня — `setup`, `onStart`, `onLoad`, команда, `rules(app, ctx)` — работает по
 * жизненному циклу уровня: хранилище — из окружения приложения (с префиксом `storageKey`),
 * восстановление — при старте на клиенте (уровень уже запущен — сразу), на сервере ничего не
 * читается и не пишется, снятие — с областью вызова или с уровнем. В остальных местах (вне
 * приложения, в колбэках реакций, после `await`) `persist` самостоятельный: восстанавливает сразу,
 * хранилище по умолчанию — `webStorage()`, снимается с текущей областью или своим `dispose()`.
 *
 * @module persist/persist-binding
 */

import type { ReadonlySignal, Signal } from '@preact/signals-core';
import { modelOf } from '../model/model-value-proxy';
import { OwnedSignal } from '../model/owned-signal';
import { createScope, getCurrentScope, onScopeDispose, type Scope } from '../model/scope';
import type { FormModel } from '../model/types';
import { bindStorage } from '../levels/bind-storage';
import { activeLevel, hasValueSetter } from '../levels/context';
import { resolveEnv } from '../levels/env';
import { reportListenerError } from '../levels/report-error';
import { webStorage, type StorageAdapter } from '../levels/storage';
import { canReadNodeEnvironment } from '../runtime-environment';

/**
 * Настройки {@link persist}.
 *
 * @typeParam T - Значение цели.
 * @group Persist
 */
export interface PersistOptions<T> {
  /**
   * Ключ в хранилище. В приложении у хранилища окружения ключ получает префикс `storageKey`:
   * `${storageKey}:${key}`.
   */
  readonly key: string;
  /**
   * Хранилище. По умолчанию в коде уровня (`setup`, `onStart`, `onLoad`, команда) и в `rules` —
   * хранилище окружения приложения (`env.storage`; `null` — ничего не помнить), в остальных местах
   * — `webStorage()`.
   */
  readonly storage?: StorageAdapter | null;
  /** Версия формата данных: пишется в конверт `{ v, data }`. По умолчанию `0`. */
  readonly version?: number;
  /**
   * Данные другой версии → данные текущей: `migrate(v, data)`. Результат проходит `parse`;
   * `undefined` — данные не годятся. Без `migrate` данные другой версии не читаются.
   */
  readonly migrate?: (from: number, data: unknown) => unknown;
  /**
   * Проверка сохранённых данных: значение цели или `undefined` — данные не годятся (их не
   * восстанавливать). Без `parse` данные текущей версии берутся как есть.
   */
  readonly parse?: (data: unknown) => T | undefined;
  /** Задержка записи, мс: серия изменений пишется одной записью. По умолчанию `0` — сразу. */
  readonly debounce?: number;
  /**
   * Как восстановить группу модели: `'patch'` (по умолчанию) — `modelOf(target).patch(data)`, поля,
   * которых нет в данных, остаются; `'set'` — `modelOf(target).set(data)`. Лист, массив и сигнал
   * получают значение целиком.
   */
  readonly restore?: 'patch' | 'set';
  /**
   * Отказ хранилища: запись (квота, сеть), чтение, ошибка `migrate` или `parse`. Без обработчика
   * отказ уходит в обработчик ошибок страницы (`reportError`), а не в тишину.
   */
  readonly onError?: (error: unknown) => void;
}

/**
 * Связь с хранилищем, которую вернул {@link persist}.
 *
 * @group Persist
 */
export interface Persistence {
  /**
   * Восстановление закончено: значение из хранилища записано в цель или его не было. В приложении
   * — после старта на клиенте; на сервере — сразу. Не отклоняется: отказ хранилища — в `onError`.
   * Снятие связи до конца восстановления тоже его завершает.
   */
  readonly ready: Promise<void>;
  /** То же, что `ready`, — реактивным флагом: `true`, когда восстановление закончено. */
  readonly restored: ReadonlySignal<boolean>;
  /** Записать отложенное изменение сейчас. Промис — запись закончена (отказ — в `onError`). */
  flush(): Promise<void>;
  /** Удалить сохранённое значение и отложенную запись. Значение цели не меняется. */
  clear(): Promise<void>;
  /** Перестать сохранять: отложенная запись пишется, подписки снимаются. */
  dispose(): void;
}

/** Конверт сохранённого значения. */
interface Envelope {
  readonly v: number;
  readonly data: unknown;
}

const noop = (): void => {};

/**
 * Помнить сигнал или ручку модели в хранилище.
 *
 * - **Восстановление.** Сохранённый конверт `{ v, data }` текущей версии проходит `parse` и
 *   записывается в цель: сигнал, лист и массив — целиком (ключевой `arrayOf` сохраняет узлы
 *   строк), группа — `modelOf(target).patch(data)` (`restore: 'set'` — `set`). Данные другой
 *   версии сначала проходят `migrate`. Асинхронное хранилище восстанавливает, когда ответит:
 *   сохранённое значение главнее изменений, сделанных за это время, а запись начинается после
 *   восстановления.
 * - **Запись.** Каждое изменение цели пишется в хранилище — сразу или через `debounce` мс серией
 *   (`flush()` — сейчас; отложенную запись пишут и снятие, и скрытие страницы). Восстановленное
 *   значение обратно не пишется. Во время гидратации приложения (`app.hydrate`) запись
 *   пропускается.
 * - **Другая вкладка.** Правка ключа снаружи (`subscribe` хранилища; у `webStorage` — общий
 *   слушатель события `storage`) восстанавливает значение и отменяет отложенную запись. Ответ
 *   асинхронного хранилища на неё уступает изменению цели, сделанному за время ответа.
 * - **Отказ** хранилища, ошибка `migrate` и `parse` — в `onError`, без него — в `reportError`.
 * - **В приложении** — в коде уровня (`setup`, `onStart`, `onLoad`, команда) и в
 *   `rules(app, ctx)`: хранилище — окружения приложения, восстановление — при старте на клиенте
 *   (уровень уже запущен — сразу; вклад в `app.ready`), на сервере хранилище не трогается, снятие
 *   — с областью вызова (`onStart` — с остановкой), а без неё (команда) — с уровнем. Колбэки
 *   реакций (`watchField`, `effect`) и код после `await` — не код уровня: там `persist`
 *   самостоятельный, как вне приложения, — восстанавливает сразу, снимается с текущей областью.
 * - В режиме разработки два живых сохранения с одним ключом одного физического хранилища (в том
 *   числе два `webStorage()` над одним `localStorage`) дают предупреждение.
 *
 * @typeParam T - Значение цели.
 * @param target - Сигнал или ручка модели: `model.$.settings` (группа), `model.$.users` (массив),
 *   `model.$.settings.theme` (лист). Сигнал только для чтения (`computed`, `view` уровня) не
 *   годится — в него не записать восстановленное значение: в режиме разработки `TypeError`.
 * @param options - Ключ, хранилище, версия и миграция, проверка, задержка, способ восстановления и
 *   обработчик отказов.
 * @returns Готовность восстановления, `flush`, `clear`, `dispose`.
 *
 * @example
 * ```typescript
 * import { signal } from '@reformer/core/signals';
 * import { createApp, webStorage } from '@reformer/core/app';
 * import { persist } from '@reformer/core/persist';
 *
 * interface Settings { theme: 'light' | 'dark'; pageSize: number }
 * const parseSettings = (data: unknown): Settings | undefined =>
 *   typeof data === 'object' && data !== null ? (data as Settings) : undefined;
 *
 * const app = createApp({
 *   model: { settings: { theme: 'light', pageSize: 20 } as Settings },
 *   env: { storage: webStorage() },
 *   storageKey: 'shop',
 *   // В rules: восстановление при старте на клиенте, ключ в хранилище — 'shop:settings'.
 *   rules: (app) => {
 *     persist(app.model.$.settings, {
 *       key: 'settings',
 *       version: 2,
 *       migrate: (from, data) => (from === 1 ? { ...(data as object), pageSize: 20 } : undefined),
 *       parse: parseSettings,
 *       debounce: 300,
 *     });
 *   },
 * });
 *
 * // Вне приложения: восстанавливает сразу, хранилище — webStorage().
 * const draft = signal('');
 * const saved = persist(draft, { key: 'draft', debounce: 500, onError: showSaveError });
 * await saved.flush();
 * saved.dispose();
 * ```
 *
 * @group Persist
 */
export function persist<T>(target: ReadonlySignal<T>, options: PersistOptions<T>): Persistence {
  const { key, version = 0, migrate, parse, debounce = 0, onError } = options;
  // Ручка контейнера модели: группа, массив, поле `nullable`. Массив и `nullable` пишутся `.value`.
  const kind = (target as { readonly __kind?: unknown }).__kind;
  const group = kind === 'group';
  if (
    /* @__PURE__ */ canReadNodeEnvironment() &&
    process.env.NODE_ENV !== 'production' &&
    kind === undefined &&
    (target instanceof OwnedSignal || !hasValueSetter(target))
  ) {
    throw new TypeError(
      `[@reformer/core] persist('${key}'): цель только для чтения (computed, view уровня) — в неё ` +
        'не записать восстановленное значение. Передайте записываемый сигнал или ручку модели, а ' +
        'для производного значения — его источник.'
    );
  }
  const context = activeLevel();
  const { ssr, clock, document: page } = context ? context.env : resolveEnv();
  const storage =
    options.storage !== undefined ? options.storage : context ? context.env.storage : webStorage();
  const fail = (error: unknown): void => (onError ?? reportListenerError)(error);
  /**
   * Операция хранилища: выполняется сразу, отказ — исключением или промисом — уходит в `fail`.
   * Промис завершается с концом операции и не отклоняется.
   */
  const attempt = (operation: () => unknown): Promise<void> =>
    new Promise((resolve) => resolve(operation())).then(noop, fail);

  const restored = new OwnedSignal(false);
  let resolveReady!: () => void;
  const ready = new Promise<void>((resolve) => (resolveReady = resolve));
  let disposed = false;
  let binding: Scope | undefined;
  /** Идёт восстановление: изменения ждут его конца. */
  let waiting = false;
  /** Цель сменили, пока шло восстановление. */
  let changed = false;
  /** В цель пишется восстановленное значение: изменения цели — его эхо. */
  let applying = false;
  let pending: { readonly value: T } | undefined;
  let cancel: (() => void) | undefined;

  const drop = (): void => {
    cancel?.();
    cancel = undefined;
    pending = undefined;
  };
  const flush = (): Promise<void> => {
    const next = pending;
    drop();
    return attempt(
      () => next && storage?.set(key, { v: version, data: next.value } satisfies Envelope)
    );
  };
  const save = (value: T): void => {
    if (applying) return;
    if (waiting) {
      changed = true;
      return;
    }
    pending = { value };
    if (debounce > 0) {
      cancel?.();
      cancel = clock.setTimeout(() => void flush(), debounce);
    } else void flush();
  };
  const decode = (raw: unknown): T | undefined => {
    if (raw === null || typeof raw !== 'object' || typeof (raw as Envelope).v !== 'number') {
      return undefined;
    }
    const { v, data } = raw as Envelope;
    try {
      const current = v === version ? data : migrate?.(v, data);
      return current === undefined ? undefined : parse ? parse(current) : (current as T);
    } catch (error) {
      fail(error);
      return undefined;
    }
  };
  let assign = (value: T): void => {
    // Восстановленное значение (и правка из другой вкладки) главнее отложенной записи.
    drop();
    applying = true;
    try {
      if (group) {
        (modelOf(target as ReadonlySignal<object>) as FormModel<object>)[
          options.restore ?? 'patch'
        ](value as object);
      } else (target as Signal<T>).value = value;
    } finally {
      applying = false;
    }
  };
  // В приложении восстановление — команда уровня: её видят трассировка и плагины.
  if (context) assign = context.command('restore', assign);

  const finish = (): void => {
    restored.set(true);
    resolveReady();
  };
  const start = (): void => {
    if (disposed) return;
    if (!storage) return finish();
    const scope = (binding = createScope());
    waiting = true;
    changed = false;
    scope.run(() => {
      const restoring = bindStorage(target as Signal<T>, storage, key, decode, {
        write: assign,
        save,
        fail,
        overwrite: true,
      });
      // Отложенная запись не теряется: её пишут остановка, снятие и скрытие страницы.
      onScopeDispose(() => void flush());
      if (debounce > 0 && page) {
        const hide = (): void => void flush();
        page.addEventListener('visibilitychange', hide);
        onScopeDispose(() => page.removeEventListener('visibilitychange', hide));
      }
      const done = (): void => {
        if (scope.disposed) return;
        waiting = false;
        // Цель сменили, пока хранилище отвечало: записать то, что получилось.
        if (changed) save(target.peek());
        finish();
      };
      if (restoring) {
        context?.track(restoring);
        void restoring.then(done);
      } else done();
    });
  };
  const dispose = (): void => {
    if (disposed) return;
    disposed = true;
    binding?.dispose();
    resolveReady();
  };

  // Владелец — область вызова; команду уровня зовут и вне области — тогда сам уровень.
  (getCurrentScope() ?? context?.scope)?.add(dispose);
  // В коде уровня — по его жизненному циклу: при старте, а если уровень уже запущен — сразу.
  if (!context) start();
  else if (ssr) resolveReady();
  else context.onStart(start);

  return {
    ready,
    restored,
    flush,
    clear: () => {
      drop();
      return attempt(
        () =>
          !ssr && storage && (storage.remove ? storage.remove(key) : storage.set(key, undefined))
      );
    },
    dispose,
  };
}
