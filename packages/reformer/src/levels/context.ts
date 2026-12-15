/**
 * Контекст `setup` уровня и строитель экземпляра уровня.
 *
 * Уровень живёт в два этапа:
 *
 * 1. **`setup`** — синхронный и чистый: объявляет сигналы, `computed`, команды, состояние для
 *    снимка и то, что сделать на клиенте. Он безопасен на сервере и при двойном вызове фабрики:
 *    не пишет в привязанные поля модели, не трогает DOM, хранилище, `matchMedia` и `navigator`,
 *    не запускает загрузку.
 * 2. **`onStart`** — только на клиенте, после монтирования: восстановление из хранилища,
 *    определение языка, подписки на систему, применение к документу, первые загрузки.
 *
 * {@link buildLevel} собирает экземпляр: выполняет `setup` в своей области и отдаёт лицо,
 * `start()`/`dispose()`, состояние для снимка и гидратации, промисы `track`, хуки `settle` и
 * события команд. Вне приложения им пользуется `createLevel`, в приложении — контейнер.
 *
 * @module levels/context
 */

import {
  batch,
  computed,
  signal,
  untracked,
  type ReadonlySignal,
  type Signal,
} from '@preact/signals-core';
import { OwnedSignal } from '../model/owned-signal';
import { createScope, type Scope } from '../model/scope';
import { canReadNodeEnvironment } from '../runtime-environment';
import { bindStorage, isThenable } from './bind-storage';
import type { LevelSpec } from './define-level';
import type { AppEnv } from './env';
import type { StorageAdapter } from './storage';

/**
 * Контекст `setup` уровня: зависимости, окружение и хелперы объявления.
 *
 * Всё, что трогает платформу (DOM, хранилище, таймеры, сеть), объявляется в `setup`, а
 * выполняется в {@link LevelContext.onStart}: только на клиенте и после монтирования.
 *
 * @typeParam Deps - Разрешённые зависимости уровня.
 * @group Levels
 */
export interface LevelContext<Deps = Record<string, never>> {
  /** Ключ уровня: имя в приложении, вне приложения — `id` определения. */
  readonly key: string;
  /** Область уровня: всё созданное в `setup` снимается с уровнем. */
  readonly scope: Scope;
  /** Лица зависимостей по именам из `deps` определения и `with`. */
  readonly deps: Deps;
  /** Окружение: сервер или клиент, хранилище, часы, сеть, документ. */
  readonly env: AppEnv;
  /** Идёт гидратация (перемотка в devtools): правила уровня пропускают реакцию на неё. */
  readonly replaying: boolean;
  /**
   * Состояние уровня, которое можно привязать к полю модели.
   *
   * С привязкой `write` — само поле, без неё — свой сигнал с `initial`. Наружу отдаётся `view`:
   * значение `write`, а непонятное для `parse` — `initial`. В привязанное поле `setup` не пишет:
   * значение из хранилища или определения записывается в `onStart`.
   *
   * @param binding - Поле модели (`model.$.settings.theme`) или `undefined`.
   * @param initial - Начальное значение своего сигнала и значение `view` вместо непонятного.
   * @param options - `parse` — проверка значения поля; `undefined` — значение не годится.
   */
  bind<T>(
    binding: Signal<T> | undefined,
    initial: T,
    options?: { parse?(value: unknown): T | undefined }
  ): { readonly write: Signal<T>; readonly view: ReadonlySignal<T>; readonly bound: boolean };
  /**
   * Сигнал уровня, который снаружи только читается: статус, ошибка, системная тема.
   *
   * @param initial - Начальное значение.
   * @returns `view` — для лица, `set` — для кода уровня.
   */
  owned<T>(initial: T): { readonly view: ReadonlySignal<T>; set(value: T): void };
  /**
   * Адаптер платформы из опции уровня: заданный — он сам, `null` — выключен, не задан — `fallback()`.
   * Вызывается в `onStart`: фабрика по умолчанию трогает платформу (`matchMedia`, `document`). На
   * сервере без заданного адаптера — `null`.
   *
   * @param value - Опция уровня.
   * @param fallback - Адаптер по умолчанию.
   */
  adapter<A>(value: A | null | undefined, fallback: () => A | null): A | null;
  /**
   * Состояние для снимка SSR и devtools. Значение из снимка записывается в сигнал сразу, до
   * эффектов уровня. Сигнал, привязанный через {@link LevelContext.bind}, в снимок уровня не
   * попадает: его источник — модель.
   *
   * @param name - Имя в снимке уровня.
   * @param source - Сигнал состояния: свой сигнал или `view` из {@link LevelContext.owned}.
   * @param options - `ssr: false` — не отдавать в снимок SSR (секреты); `serialize`/`parse` —
   *   значение в снимке и проверка значения из снимка.
   */
  state<T>(
    name: string,
    source: Signal<T> | ReadonlySignal<T>,
    options?: {
      ssr?: boolean;
      serialize?(value: T): unknown;
      parse?(raw: unknown): T | undefined;
    }
  ): void;
  /**
   * Помнить сигнал в хранилище. Восстановление — в `onStart` (командой `restore`), правка ключа
   * из другой вкладки возвращается в сигнал, каждое изменение пишется. Без хранилища (опция
   * `storage` и `env.storage` — `null`) ничего не делает.
   *
   * @param source - Сигнал или поле модели.
   * @param key - Ключ в хранилище.
   * @param parse - Проверка сохранённого значения; `undefined` — не годится.
   * @param options - `storage` — хранилище вместо `env.storage`; `source` — что сохранять вместо
   *   сигнала (`null` — нечего).
   */
  persist<T>(
    source: Signal<T>,
    key: string,
    parse: (raw: unknown) => T | undefined,
    options?: { storage?: StorageAdapter | null; source?: ReadonlySignal<T | null> }
  ): void;
  /**
   * Команда уровня: трассируется событиями `start`/`end`/`error` для плагинов приложения
   * (devtools, undo). В `batch` — только по `{ batch: true }`.
   *
   * @param name - Имя команды в трассе.
   * @param fn - Тело команды.
   * @param options - `batch: true` — выполнить в `batch`.
   */
  command<A extends unknown[], R>(
    name: string,
    fn: (...args: A) => R,
    options?: { batch?: boolean }
  ): (...args: A) => R;
  /**
   * Применять значение к цели (документ, контейнер): в `onStart` и на каждое изменение `read`.
   *
   * @param target - Цель; `undefined` — `fallback()` в `onStart`, `null` — не применять.
   * @param read - Значение для цели; читается реактивно.
   * @param fallback - Цель по умолчанию; фабрика вызывается в `onStart`.
   */
  target<V>(
    target: { apply(value: V): void } | null | undefined,
    read: () => V,
    fallback?: () => { apply(value: V): void } | null
  ): void;
  /**
   * Клиентская часть уровня: вызывается при старте (после монтирования; вне приложения — сразу),
   * на сервере — никогда. Возвращённая функция вызывается при остановке и снятии. Реакции,
   * созданные внутри, снимаются при остановке.
   */
  onStart(fn: () => void | (() => void)): void;
  /** Промис первой загрузки: вклад в готовность приложения (`app.ready`). Ошибки не всплывают. */
  track(promise: PromiseLike<unknown>): void;
  /** Хук ожидания: промис идущей работы или `undefined` — вклад в `app.settled()`. */
  settle(fn: () => PromiseLike<unknown> | undefined): void;
  /** Очистка при снятии уровня. */
  onDispose(fn: () => void): void;
}

/**
 * Событие команды уровня: начало, конец или ошибка.
 *
 * @internal
 */
export interface CommandEvent {
  readonly type: 'command';
  /** Номер вызова, уникальный в рантайме. */
  readonly id: number;
  /** Номер внешней команды, внутри которой вызвана эта. */
  readonly parent: number | undefined;
  /** Ключ уровня. */
  readonly level: string;
  readonly name: string;
  readonly args: readonly unknown[];
  readonly phase: 'start' | 'end' | 'error';
  /** Ошибка команды — для `phase: 'error'`. */
  readonly error?: unknown;
}

/**
 * Хозяин экземпляра уровня: контейнер приложения или `createLevel`.
 *
 * @internal
 */
export interface LevelHost {
  /** Ключ уровня. По умолчанию — `id` определения. */
  readonly key?: string;
  /** Лица зависимостей по именам: и из `deps` определения, и из `with`. */
  readonly deps?: Readonly<Record<string, unknown>>;
  /** Окружение (полное, после `resolveEnv`). */
  readonly env: AppEnv;
  /** Значения `ctx.state` из снимка: записываются при объявлении, до эффектов уровня. */
  readonly snapshot?: Readonly<Record<string, unknown>>;
  /** Идёт ли гидратация. */
  readonly replaying?: () => boolean;
  /** Сток событий команд. Читается при каждом вызове: подключать можно после сборки. */
  readonly emit?: (event: CommandEvent) => void;
}

/**
 * Собранный уровень.
 *
 * @internal
 */
export interface LevelInstance<F> {
  readonly key: string;
  /** Лицо уровня — то, что вернул `setup`. */
  readonly face: F;
  /** Область уровня. */
  readonly scope: Scope;
  /**
   * Запустить клиентскую часть. Счётчик: `onStart` вызываются при первом запуске, их очистки —
   * при последней остановке. На сервере (`env.ssr`) ничего не делает.
   *
   * @returns Остановка; повторный вызов ничего не делает.
   */
  start(): () => void;
  /** Состояние уровня для снимка: `'ssr'` — без `ssr: false`, `'devtools'` — всё. */
  snapshot(purpose?: 'ssr' | 'devtools'): Record<string, unknown>;
  /** Записать значения из снимка в объявленное состояние (живая гидратация). */
  hydrate(values: Readonly<Record<string, unknown>>): void;
  /** Все промисы `track`, включая добавленные, пока ждём. Не отклоняется. */
  ready(): Promise<void>;
  /** Вызвать хуки `settle`: промисы идущей работы. */
  settle(): PromiseLike<unknown>[];
  /** Снять уровень: остановить и снять область. Повторный вызов ничего не делает. */
  dispose(): void;
}

/**
 * Ошибка набора уровня и приложения.
 *
 * @group Levels
 */
export type LevelErrorCode = 'MISSING_DEP' | 'ASYNC_SETUP';

/**
 * Ошибка уровня с кодом: `error.code === 'MISSING_DEP'`.
 *
 * @group Levels
 */
export type LevelError = Error & { readonly code: LevelErrorCode };

/**
 * Ошибка с кодом.
 *
 * @internal
 */
export function levelError(code: LevelErrorCode, message: string): LevelError {
  return Object.assign(new Error(`[@reformer/core] ${code}: ${message}`), { code });
}

/** Номер последнего вызова команды в рантайме. */
let commandCount = 0;
/** Номер команды, которая выполняется сейчас: родитель вложенных. */
let activeCommand: number | undefined;

/** Объявление состояния уровня. */
interface StateEntry {
  readonly source: Signal<unknown> | ReadonlySignal<unknown>;
  readonly ssr?: boolean;
  readonly serialize?: (value: unknown) => unknown;
  readonly parse?: (raw: unknown) => unknown;
}

/** Записать значение из снимка: `undefined` после `parse` — значение не годится. */
function writeState(entry: StateEntry, raw: unknown): void {
  const value = entry.parse ? entry.parse(raw) : raw;
  if (value === undefined) return;
  if (entry.source instanceof OwnedSignal) entry.source.set(value);
  else (entry.source as Signal<unknown>).value = value;
}

/**
 * Собрать уровень: `setup` в своей области, без клиентской части.
 *
 * - Зависимости проверяются до `setup`: обязательной нет в `host.deps` — `MISSING_DEP`.
 * - Опции из `with` вычисляются по зависимостям в области уровня.
 * - `setup` бросил — область снимается в обратном порядке, ошибка всплывает как есть.
 * - `setup` вернул промис — в режиме разработки `ASYNC_SETUP`.
 * - В режиме разработки запись в привязанное поле во время `setup` даёт предупреждение.
 *
 * @param spec - Спецификация уровня.
 * @param host - Окружение, зависимости, снимок и сток событий.
 * @returns Экземпляр: лицо и управление жизнью.
 *
 * @internal
 */
export function buildLevel<F>(spec: LevelSpec<F>, host: LevelHost): LevelInstance<F> {
  const { def } = spec;
  const key = host.key ?? def.id;
  const deps = host.deps ?? {};
  const { env } = host;
  for (const name in spec.deps) {
    const entry = spec.deps[name];
    if (deps[name] === undefined && !('optional' in entry)) {
      throw levelError('MISSING_DEP', `уровню «${key}» нужна зависимость «${name}» (${entry.id})`);
    }
  }

  const scope = createScope();
  const states = new Map<string, StateEntry>();
  /** Привязанные поля и их значения на момент привязки: проверка записи во время `setup`. */
  const bound = new Map<Signal<unknown>, unknown>();
  const starts: Array<() => void | (() => void)> = [];
  const tracked: PromiseLike<unknown>[] = [];
  const settlers: Array<() => PromiseLike<unknown> | undefined> = [];
  let inSetup = true;
  let running = 0;
  let startScope: Scope | undefined;

  /** Выполнить `onStart` в области запуска; очистку — в неё же. */
  const runStart = (fn: () => void | (() => void)): void => {
    const active = startScope as Scope;
    const cleanup = active.run(fn);
    if (typeof cleanup === 'function') active.add(cleanup);
  };

  const context: LevelContext<Readonly<Record<string, unknown>>> = {
    key,
    scope,
    deps,
    env,
    get replaying() {
      return host.replaying?.() ?? false;
    },
    bind(binding, initial, options) {
      if (binding) bound.set(binding, binding.peek());
      const write = binding ?? signal(initial);
      const parse = options?.parse;
      const view = computed(() => {
        const value = write.value;
        return parse ? (parse(value) ?? initial) : value;
      });
      return { write, view, bound: binding !== undefined };
    },
    owned(initial) {
      const view = new OwnedSignal(initial);
      return { view, set: (value) => view.set(value) };
    },
    adapter(value, fallback) {
      if (value !== undefined) return value;
      if (
        inSetup &&
        /* @__PURE__ */ canReadNodeEnvironment() &&
        process.env.NODE_ENV !== 'production'
      ) {
        console.warn(
          `[@reformer/core] уровень «${key}»: ctx.adapter без заданного адаптера вызван в setup. ` +
            'Адаптер по умолчанию трогает платформу (DOM, matchMedia) — берите его в onStart.'
        );
      }
      return env.ssr ? null : fallback();
    },
    state(name, source, options = {}) {
      if (bound.has(source as Signal<unknown>)) return;
      const entry = { source, ...options } as StateEntry;
      if (host.snapshot && name in host.snapshot) writeState(entry, host.snapshot[name]);
      states.set(name, entry);
    },
    persist(source, storageKey, parse, options = {}) {
      const storage = options.storage !== undefined ? options.storage : env.storage;
      if (!storage) return;
      const restore = context.command('restore', (value: unknown) => {
        source.value = value as never;
      });
      context.onStart(() => {
        const restoring = bindStorage(source, storage, storageKey, parse, {
          source: options.source,
          paused: () => context.replaying,
          write: restore,
        });
        if (restoring) context.track(restoring);
      });
    },
    command(name, fn, options) {
      const run = options?.batch
        ? (args: Parameters<typeof fn>) => batch(() => fn(...args))
        : (args: Parameters<typeof fn>) => fn(...args);
      return (...args) => {
        const emit = host.emit;
        if (!emit) return run(args);
        const id = ++commandCount;
        const parent = activeCommand;
        const event = { type: 'command', id, parent, level: key, name, args } as const;
        emit({ ...event, phase: 'start' });
        activeCommand = id;
        let result: ReturnType<typeof fn>;
        try {
          result = run(args);
        } catch (error) {
          activeCommand = parent;
          emit({ ...event, phase: 'error', error });
          throw error;
        }
        activeCommand = parent;
        emit({ ...event, phase: 'end' });
        return result;
      };
    },
    target(target, read, fallback) {
      context.onStart(() => {
        const resolved = fallback ? context.adapter(target, fallback) : target;
        if (!resolved) return;
        // Только чтение `read` — зависимость эффекта: то, что читает сама цель, его не будит.
        (startScope as Scope).effect(() => {
          const value = read();
          untracked(() => resolved.apply(value));
        });
      });
    },
    onStart(fn) {
      starts.push(fn);
      if (startScope) runStart(fn);
    },
    track(promise) {
      tracked.push(promise);
    },
    settle(fn) {
      settlers.push(fn);
    },
    onDispose(fn) {
      scope.add(fn);
    },
  };

  let face!: F;
  try {
    // Лицо присваивается внутри: о промисе из setup сообщает своя ошибка (ASYNC_SETUP), а не
    // общая ошибка scope.run.
    scope.run(() => {
      face = def.setup(context as never, spec.options(deps) as never) as F;
    });
  } catch (error) {
    scope.dispose();
    throw error;
  }
  inSetup = false;
  if (/* @__PURE__ */ canReadNodeEnvironment() && process.env.NODE_ENV !== 'production') {
    if (isThenable(face)) {
      scope.dispose();
      throw levelError(
        'ASYNC_SETUP',
        `setup уровня «${key}» вернул промис. setup синхронный: верните лицо сразу, а загрузку ` +
          'запускайте в ctx.onStart и отдавайте в ctx.track.'
      );
    }
    for (const [field, before] of bound) {
      if (!Object.is(field.peek(), before)) {
        console.warn(
          `[@reformer/core] уровень «${key}»: setup записал в привязанное поле модели. Запись ` +
            'в поле — в ctx.onStart или в командах: иначе сервер и гидратация увидят разные значения.'
        );
      }
    }
  }

  const stopStart = (): void => {
    const active = startScope;
    startScope = undefined;
    active?.dispose();
  };

  return {
    key,
    face,
    scope,
    start() {
      if (running++ === 0 && !env.ssr && !scope.disposed) {
        startScope = scope.run(createScope);
        try {
          // Копия: onStart, объявленный внутри другого, уже выполнен сразу и второй раз не нужен.
          for (const fn of [...starts]) runStart(fn);
        } catch (error) {
          running = 0;
          stopStart();
          throw error;
        }
      }
      let stopped = false;
      return () => {
        if (stopped) return;
        stopped = true;
        if (--running === 0) stopStart();
      };
    },
    snapshot(purpose = 'ssr') {
      const values: Record<string, unknown> = {};
      for (const [name, entry] of states) {
        if (purpose === 'ssr' && entry.ssr === false) continue;
        const value = entry.source.peek();
        values[name] = entry.serialize ? entry.serialize(value) : value;
      }
      return values;
    },
    hydrate(values) {
      for (const [name, entry] of states) if (name in values) writeState(entry, values[name]);
    },
    async ready() {
      let count;
      do {
        count = tracked.length;
        await Promise.allSettled(tracked);
      } while (count !== tracked.length);
    },
    settle: () => settlers.map((fn) => fn()).filter((p) => p !== undefined),
    dispose() {
      running = 0;
      startScope = undefined;
      scope.dispose();
    },
  };
}
