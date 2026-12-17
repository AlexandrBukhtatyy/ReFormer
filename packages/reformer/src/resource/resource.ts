/**
 * `resource()` — асинхронная загрузка на сигналах: ключ, отмена устаревших запросов,
 * stale-while-revalidate и время жизни в области.
 *
 * Загрузка — уровень набора (`resourceLevel`): `setup` только объявляет состояние и команды,
 * первая загрузка идёт в `ctx.onLoad` (на сервере — сразу после сборки, на клиенте — при старте),
 * а данные и ключ, на который они получены, попадают в снимок приложения. `resource(options)` —
 * тот же уровень вне приложения: собирается и сразу грузит, как и прежде.
 *
 * @module resource/resource
 */

import { computed, signal, untracked, type ReadonlySignal } from '@preact/signals-core';
import { latestOnly } from '../levels/async';
import type { LevelContext } from '../levels/context';
import { createLevel, defineLevel, type LevelSpec } from '../levels/define-level';
import type { DepsMap, ResolvedDeps, Token } from '../levels/token';
import { deepEqual } from '../model/model-nodes';
import { getCurrentScope, type Scope } from '../model/scope';
import { canReadNodeEnvironment } from '../runtime-environment';
import {
  asyncResourceReducer,
  initialAsyncResourceState,
  type AsyncResourceAction,
  type AsyncResourceState,
  type AsyncStatus,
} from './machine';

/**
 * Настройки {@link resource}.
 *
 * @typeParam T - Тип данных.
 * @typeParam K - Тип ключа загрузки.
 * @typeParam E - Тип ошибки (результат `toError`).
 *
 * @group Resource
 */
export interface ResourceOptions<T, K = void, E = unknown> {
  /**
   * Ключ загрузки — реактивно: читает сигналы, и их смена перезапускает загрузку. `null` или
   * `undefined` — грузить нечего (`idle`). Без `key` ресурс грузится один раз с ключом `undefined`.
   */
  key?: () => K | null | undefined;
  /** Загрузка. `signal` отменяется, когда запрос устарел (новый ключ, `abort`, `dispose`). */
  load: (key: K, ctx: { signal: AbortSignal; previous: T | undefined }) => Promise<T>;
  /**
   * Загрузка включена — реактивно. Выключение отменяет идущий запрос, а показанные данные
   * оставляет: ресурс с данными — `ready`, без них — `idle`; ошибка прежнего запроса уходит, как
   * при отмене. Включение загружает ключ заново.
   */
  enabled?: () => boolean;
  /** Данные до первой загрузки: ресурс сразу `ready`, первый запрос идёт фоном (`refreshing`). */
  initialData?: T;
  /**
   * Показывать прежние данные, пока грузятся данные нового ключа (`ready` + `refreshing`).
   * `false` — новый ключ сбрасывает данные и показывает `loading`. По умолчанию `true`.
   */
  keepPrevious?: boolean;
  /** Равенство ключей: ключ, равный загруженному, нового запроса не даёт. По умолчанию — глубокое. */
  equals?: (a: K, b: K) => boolean;
  /** Приведение отказа к ошибке ресурса. По умолчанию ошибка — сам отказ. */
  toError?: (error: unknown) => E;
  /** Успешная загрузка актуального запроса. */
  onSuccess?: (data: T) => void;
  /** Отказ актуального запроса. Отмена отказом не считается. */
  onError?: (error: E) => void;
  /**
   * Имя загрузки в уровне — нужно, когда загрузок в одном уровне несколько (`resourceLevel.setup`
   * внутри своего уровня). Имя — префикс её состояния в снимке (`<name>.state`, `<name>.request`)
   * и команд в трассе (`<name>.reload`). Без имени — `state`, `request`, `reload`. Две загрузки
   * одного уровня с одним именем (или обе без имени) делили бы снимок: в режиме разработки вторая
   * даёт `TypeError`.
   */
  name?: string;
}

/**
 * Ресурс: состояние загрузки сигналами и команды.
 *
 * @group Resource
 */
export interface Resource<T, E = unknown> {
  /** Состояние целиком — одна подписка на все поля. */
  readonly state: ReadonlySignal<AsyncResourceState<T, E>>;
  /** Последние успешно загруженные данные (сохраняются при ошибке и перезагрузке). */
  readonly data: ReadonlySignal<T | undefined>;
  readonly status: ReadonlySignal<AsyncStatus>;
  readonly error: ReadonlySignal<E | null>;
  /** Идёт загрузка поверх показанных данных. */
  readonly refreshing: ReadonlySignal<boolean>;
  /** Идёт любая загрузка: первая (`loading`) или фоновая (`refreshing`). */
  readonly isFetching: ReadonlySignal<boolean>;
  /** То же, что `isFetching`, — имя по соглашению уровней (`status`, `error`, `pending`, `refreshing`). */
  readonly pending: ReadonlySignal<boolean>;
  /** Перезапросить текущий ключ. Без ключа (`idle`) — no-op. */
  reload(): void;
  /**
   * Отменить текущий запрос. Ресурс возвращается к показанным данным или к `idle`. Ключ, ответа
   * на который так и не было, не считается загруженным: его загрузит `reload()` или следующий
   * прогон `key`, даже если ключ остался прежним. Отмена ключ не «замораживает»: прогон `key` или
   * `enabled` из-за смены любого прочитанного ими сигнала запустит загрузку снова.
   */
  abort(): void;
  /**
   * Заменить данные без запроса (оптимистичное обновление). Перезапрос загруженного ключа, если
   * идёт или запланирован, отменяется: его поздний ответ правку не перезапишет, `refreshing`
   * опускается. Загрузка ключа, на который ответа ещё не было (первая загрузка, новый ключ),
   * не отменяется: правка видна до ответа (`ready` + `refreshing`), ответ её заменяет.
   */
  mutate(next: T | ((previous: T | undefined) => T)): void;
  /**
   * Дождаться, пока не останется запланированных и идущих запросов. Смену ключа, сделанную в том
   * же `batch`, что и вызов, ожидание тоже учитывает.
   */
  settled(): Promise<void>;
  /** Отменить запрос и перестать следить за ключом. */
  dispose(): void;
}

/**
 * Определение уровня загрузки: типы данных, ключа и ошибки выводятся из опций.
 *
 * `resourceLevel(options)` — спецификация для приложения или `createLevel`,
 * `resourceLevel.with(deps, (faces) => options)` — опции по лицам других уровней. Определение —
 * токен зависимости с ключом `reformer/resource@1`. Лицо уровня — ресурс без `dispose`: его
 * добавляет хозяин (`createLevel`), а в приложении уровень снимает контейнер.
 *
 * @group Resource
 */
export interface ResourceLevel extends Token<Omit<Resource<unknown, unknown>, 'dispose'>> {
  /** Спецификация ресурса с опциями. */
  <T, K = void, E = unknown>(
    options: ResourceOptions<T, K, E>
  ): LevelSpec<Omit<Resource<T, E>, 'dispose'>>;
  /**
   * Спецификация, опции которой зависят от других уровней.
   *
   * @param deps - Зависимости опций: имя → токен.
   * @param options - Опции по лицам зависимостей.
   */
  with<D extends DepsMap, T, K = void, E = unknown>(
    deps: D,
    options: (deps: ResolvedDeps<D>) => ResourceOptions<T, K, E>
  ): LevelSpec<Omit<Resource<T, E>, 'dispose'>>;
  /** Зависимостей у загрузки нет. */
  readonly deps: Readonly<Record<never, never>>;
  /** Абстрактного токена у загрузки нет. */
  readonly provides?: Token<Omit<Resource<unknown, unknown>, 'dispose'>>;
  /**
   * Сборка лица в контексте уровня: уровень, внутри которого идёт загрузка (серверная таблица),
   * вызывает её в своём `setup`, и загрузка становится частью его жизни и снимка. Несколько
   * загрузок в одном уровне различает опция `name`. Своё состояние уровень-хозяин не называет
   * так же, как состояние загрузки (`state`, `request` или `<name>.state`, `<name>.request`).
   */
  readonly setup: <T, K = void, E = unknown>(
    context: LevelContext<unknown>,
    options: ResourceOptions<T, K, E>
  ) => Omit<Resource<T, E>, 'dispose'>;
}

/** Ключа нет: загрузка не запланирована. Отличается от ключа `undefined` ресурса без `key`. */
const NONE: unique symbol = Symbol('resource.none');

/**
 * Имена загрузок, собранных в контексте уровня, — для проверки разработки: две загрузки с одним
 * именем в одном уровне делили бы состояние в снимке.
 */
let claimed: WeakMap<LevelContext<unknown>, Set<string>> | undefined;

/** Статусы загрузки: проверка состояния из снимка. */
const STATUSES: readonly unknown[] = ['idle', 'loading', 'ready', 'error'];

/**
 * Ключ, загруженный или загружаемый сейчас, и есть ли на него ответ: данные или отказ. Без
 * ответа (запрос отменён `abort`) равный ключ запрашивается снова — иначе ключ остался бы
 * незагруженным навсегда. Правка `mutate` ответом не считается: она не заменяет данные ключа,
 * которые ещё не приходили.
 */
interface Requested<K> {
  readonly key: K;
  readonly answered: boolean;
}

/** Состояние загрузки из снимка; непонятное — `undefined`. */
function parseState<T, E>(raw: unknown): AsyncResourceState<T, E> | undefined {
  const value = raw as Partial<AsyncResourceState<T, E>> | null;
  if (typeof value !== 'object' || value === null || !STATUSES.includes(value.status)) {
    return undefined;
  }
  return {
    status: value.status as AsyncStatus,
    data: value.data,
    error: value.error ?? null,
    refreshing: value.refreshing === true,
  };
}

/** Запрошенный ключ из снимка; непонятное — `undefined`. */
function parseRequested<K>(raw: unknown): Requested<K> | undefined {
  const value = raw as Partial<Requested<K>> | null;
  return typeof value === 'object' && value !== null && typeof value.answered === 'boolean'
    ? { key: value.key as K, answered: value.answered }
    : undefined;
}

/**
 * Сборка ресурса в контексте уровня: `setup` определения {@link resourceLevel}.
 *
 * Чистая: объявляет состояние (в снимок — `state` и `request`, с именем загрузки — под его
 * префиксом), команды и первую загрузку, но ничего не грузит — реакция на ключ появляется в
 * `ctx.onLoad`.
 */
function setupResource<T, K, E>(
  ctx: LevelContext<unknown>,
  options: ResourceOptions<T, K, E>
): Omit<Resource<T, E>, 'dispose'> {
  const keepPrevious = options.keepPrevious ?? true;
  const equals = options.equals ?? deepEqual;
  const toError = options.toError ?? ((error: unknown) => error as E);
  const readKey = options.key ?? ((): K => undefined as K);
  // Префикс состояния в снимке и команд: загрузки одного уровня не делят имена.
  const prefix = options.name === undefined ? '' : `${options.name}.`;
  if (/* @__PURE__ */ canReadNodeEnvironment() && process.env.NODE_ENV !== 'production') {
    const names = (claimed ??= new WeakMap()).get(ctx) ?? new Set<string>();
    if (names.has(prefix)) {
      throw new TypeError(
        `[@reformer/core] уровень «${ctx.key}»: вторая загрузка ` +
          (options.name === undefined ? 'без имени' : `«${options.name}»`) +
          ' делит снимок с первой — дайте загрузкам уровня разные name.'
      );
    }
    claimed.set(ctx, names.add(prefix));
  }

  const state = ctx.owned<AsyncResourceState<T, E>>(
    options.initialData === undefined
      ? initialAsyncResourceState<T, E>()
      : { status: 'ready', data: options.initialData, error: null, refreshing: false }
  );
  /** Ключ, загруженный или загружаемый сейчас; `null` — ключа нет. */
  const request = signal<Requested<K> | null>(null);
  // Данные и ключ, на который они получены, — в снимке: после гидратации тот же ключ не грузится.
  ctx.state(`${prefix}state`, state.view, { parse: parseState });
  ctx.state(`${prefix}request`, request, { parse: parseRequested });

  const dispatch = (action: AsyncResourceAction<T, E>): void =>
    state.set(asyncResourceReducer(state.view.peek(), action));

  /** Ключ, запрос которого ждёт микрозадачи. */
  let scheduled: K | typeof NONE = NONE;
  let queued = false;
  let inflight: Promise<void> | undefined;
  let disposed = false;
  // Действует только последний запрос: новый отменяет прежний, ответ прежнего не применяется,
  // даже если загрузка сигнал отмены не слушает.
  const loader = latestOnly((signal: AbortSignal, key: K, previous: T | undefined) =>
    options.load(key, { signal, previous })
  );

  /** Запрос запланирован или идёт. */
  const busy = (): boolean => scheduled !== NONE || inflight !== undefined;

  /**
   * Состояние показывает загрузку (`loading` или `refreshing`). Без запроса в пути так бывает
   * только после гидратации: снимок снят посреди запроса — сервер не дождался ответа или
   * перезапрашивал ключ, — а в этом экземпляре запроса нет.
   */
  const showsLoading = (): boolean => {
    const shown = state.view.peek();
    return shown.status === 'loading' || shown.refreshing;
  };

  const cancel = (): void => {
    scheduled = NONE;
    loader.abort();
    inflight = undefined;
  };

  const run = (key: K): void => {
    const own: Promise<void> = loader(key, state.view.peek().data)
      .then(
        (result) => {
          if (result.superseded) return;
          request.value = { key, answered: true };
          dispatch({ kind: 'load-success', data: result.value });
          options.onSuccess?.(result.value);
        },
        (reason: unknown) => {
          request.value = { key, answered: true };
          const error = toError(reason);
          dispatch({ kind: 'load-error', error });
          options.onError?.(error);
        }
      )
      .finally(() => {
        if (inflight === own) inflight = undefined;
      });
    inflight = own;
  };

  const flush = (): void => {
    queued = false;
    if (disposed || scheduled === NONE) return;
    const key = scheduled;
    scheduled = NONE;
    run(key);
  };

  /** Запланировать запрос ключа. `fresh` — новый ключ, а не перезапрос текущего. */
  const schedule = (key: K, fresh: boolean): void => {
    loader.abort();
    inflight = undefined;
    if (fresh && !keepPrevious && state.view.peek().data !== undefined) dispatch({ kind: 'skip' });
    dispatch({ kind: 'load-start' });
    scheduled = key;
    if (!queued) {
      queued = true;
      queueMicrotask(flush);
    }
  };

  /** Реакция на ключ и `enabled`. */
  const follow = (): void => {
    const key = readKey();
    const enabled = options.enabled ? options.enabled() : true;
    untracked(() => {
      const current = request.peek();
      if (key === null || (key === undefined && options.key !== undefined)) {
        // Грузить нечего: данные прежнего ключа к пустому ключу не относятся.
        if (current === null && state.view.peek().status === 'idle') return;
        request.value = null;
        cancel();
        dispatch({ kind: 'skip' });
        return;
      }
      if (!enabled) {
        // Выключенная загрузка отменяет запрос, а показанные данные оставляет: с данными — `ready`,
        // без них — `idle`. Ошибка прежнего запроса уходит, как при отмене. Загрузка из снимка,
        // которую никто не ведёт, тоже опускается — иначе `loading` остался бы навсегда.
        if (busy() || showsLoading() || state.view.peek().status === 'error') {
          cancel();
          dispatch({ kind: 'abort' });
        }
        if (current !== null) request.value = null;
        return;
      }
      // Равный ключ нового запроса не даёт, пока запрос в пути или на ключ есть ответ.
      if (current !== null && equals(current.key, key as K)) {
        if (busy()) return;
        if (current.answered) {
          // Снимок снят посреди перезапроса ключа с ответом: перезапрос продолжается, как `reload`, —
          // данные ключа остаются, иначе `refreshing` (или `loading`) не опустился бы никогда.
          if (showsLoading()) schedule(current.key, false);
          return;
        }
      }
      request.value = { key: key as K, answered: false };
      schedule(key as K, true);
    });
  };

  const settled = async (): Promise<void> => {
    // Первая проверка — после микрозадачи: смена ключа внутри batch доходит до реакции только по
    // его окончании, и запрос нового ключа ещё не запланирован.
    do await (queued ? undefined : inflight);
    while (queued || inflight !== undefined);
  };

  // Первая загрузка — и на сервере, и на клиенте. Реакция на ключ живёт до снятия уровня; после
  // гидратации ключ, на который в снимке уже есть ответ, повторно не грузится.
  ctx.onLoad(() => {
    (getCurrentScope() as Scope).effect(follow);
    return busy() ? settled() : undefined;
  });
  ctx.settle(() => (busy() ? settled() : undefined));
  // Снятие уровня (своего или родительской области) отменяет запрос и запланированную загрузку.
  ctx.onDispose(() => {
    disposed = true;
    cancel();
  });

  const data = computed(() => state.view.value.data);
  const status = computed(() => state.view.value.status);
  const refreshing = computed(() => state.view.value.refreshing);
  const isFetching = computed(() => status.value === 'loading' || refreshing.value);

  return {
    state: state.view,
    data,
    status,
    error: computed(() => state.view.value.error),
    refreshing,
    isFetching,
    pending: isFetching,
    reload: ctx.command(`${prefix}reload`, (): void => {
      const current = request.peek();
      if (current !== null && !disposed) schedule(current.key, false);
    }),
    abort: ctx.command(`${prefix}abort`, (): void => {
      if (!busy()) return;
      cancel();
      dispatch({ kind: 'abort' });
    }),
    mutate: ctx.command(`${prefix}mutate`, (next: T | ((previous: T | undefined) => T)): void => {
      const value =
        typeof next === 'function'
          ? (next as (previous: T | undefined) => T)(state.view.peek().data)
          : next;
      if (request.peek()?.answered) {
        // Правка поверх ответа — последнее слово: перезапрос того же ключа отменяется, иначе его
        // поздний ответ перезаписал бы её, а `refreshing` остался бы поднятым до этого ответа.
        cancel();
        state.set({ status: 'ready', data: value, error: null, refreshing: false });
        return;
      }
      // Ответа на ключ ещё не было (первая загрузка, новый ключ): его загрузка не отменяется —
      // иначе ключ остался бы незагруженным. Правка видна до ответа, ответ её заменяет.
      state.set({ status: 'ready', data: value, error: null, refreshing: busy() });
    }),
    settled,
  };
}

/**
 * Уровень загрузки: `resource()` как уровень приложения.
 *
 * - `setup` чистый: объявляет состояние и команды, ничего не грузит.
 * - Первая загрузка — в `onLoad`: на сервере приложение ждёт её до снимка, на клиенте она идёт при
 *   старте. Готовность приложения (`app.ready`) ждёт первую загрузку, ожидание (`app.settled()`)
 *   — любую идущую.
 * - В снимке — состояние загрузки и ключ, на который получен ответ. После гидратации тот же ключ
 *   повторно не загружается, новый — загружается. Снимок, снятый посреди запроса (`loading` или
 *   `refreshing`), догружается на клиенте; перезапрос загруженного ключа продолжается как
 *   `reload` — его данные остаются. Ключ и данные должны переживать сериализацию
 *   снимка; ошибку, которой это не под силу, приводит к данным `toError`.
 * - Команды `reload`, `abort`, `mutate` трассируются приложением и выполняются без `batch`.
 * - Снятие уровня отменяет идущую загрузку через `AbortSignal`.
 *
 * @example
 * ```typescript
 * import { createLevel } from '@reformer/core/app';
 * import { createModel } from '@reformer/core/model';
 * import { resourceLevel } from '@reformer/core/resource';
 *
 * const model = createModel({ userId: 7 });
 * const user = resourceLevel({
 *   key: () => model.userId,
 *   load: (id, { signal }) => fetch(`/api/users/${id}`, { signal }).then((r) => r.json()),
 * });
 *
 * // Сервер: только первая загрузка, без клиентской части.
 * const onServer = createLevel(user, { env: { ssr: true } });
 * await onServer.settled(); // данные пользователя — в состоянии для снимка
 * onServer.dispose(); // отменяет загрузку, если она ещё идёт
 * ```
 *
 * @group Resource
 */
export const resourceLevel = defineLevel<
  Omit<Resource<unknown, unknown>, 'dispose'>,
  ResourceOptions<unknown, unknown, unknown>
>({
  id: 'reformer/resource@1',
  setup: setupResource,
}) as unknown as ResourceLevel;

/**
 * Асинхронная загрузка на сигналах.
 *
 * Ключ (`key`) — реактивный: смена прочитанных сигналов перезапускает загрузку, а предыдущий
 * запрос отменяется через `AbortSignal`. Ответ устаревшего запроса не применяется, даже если
 * загрузка сигнал отмены не слушает.
 *
 * Запрос уходит в микрозадаче: несколько смен ключа в одном тике (фильтр и сброс страницы)
 * дают один запрос — с последним ключом. Статус `loading` (или `refreshing`) виден сразу.
 *
 * Ресурс принадлежит текущей области (`createStore`, `scope.run`) и снимается вместе с ней. Это
 * уровень {@link resourceLevel} вне приложения: `createLevel(resourceLevel(options))`.
 *
 * @param options - См. {@link ResourceOptions}.
 * @returns Ресурс.
 *
 * @example
 * ```typescript
 * import { createModel, createStore } from '@reformer/core/model';
 * import { resource } from '@reformer/core/resource';
 *
 * const page = createStore(() => {
 *   const model = createModel({ userId: 0 });
 *   const user = resource({
 *     key: () => (model.userId > 0 ? model.userId : null),
 *     load: (id, { signal }) => fetch(`/api/users/${id}`, { signal }).then((r) => r.json()),
 *   });
 *   return { model, user };
 * });
 *
 * page.model.userId = 7; // запрос /api/users/7; прежний, если шёл, отменён
 * page.user.status.value; // 'loading' → 'ready'
 * ```
 *
 * @group Resource
 */
export function resource<T, K = void, E = unknown>(
  options: ResourceOptions<T, K, E>
): Resource<T, E> {
  return createLevel(resourceLevel(options));
}
