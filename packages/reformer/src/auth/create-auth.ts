/**
 * Уровень входа: статус, пользователь, сессия и запросы от имени пользователя — сигналами и
 * командами уровня.
 *
 * Протокол сервера — в транспорте ({@link AuthTransport}), уровень держит порядок:
 *
 * - **восстановление** (`transport.restore`) — первая загрузка уровня (`ctx.onLoad`): на сервере
 *   сразу после сборки, с сетью запроса (`env.fetch` с cookie), на клиенте — при первом старте;
 * - **одно обновление на всех** — `singleFlight` набора: одновременные `refresh()` и ответы 401
 *   параллельных запросов делят один вызов `transport.refresh`;
 * - **обновление заранее** — по `expiresAt` сессии через часы окружения (`env.clock`), только на
 *   клиенте (`ctx.onStart`);
 * - **вкладки** — выход в одной вкладке разлогинивает остальные (`BroadcastChannel`, только
 *   клиент). По каналу идёт только событие выхода, без токенов;
 * - **токены — только в памяти**: сессия в снимок SSR не попадает (`ssr: false`), туда идут
 *   пользователь и признак входа.
 *
 * @module auth/create-auth
 */

import { batch, computed, signal, type Signal } from '@preact/signals-core';
import { getCurrentScope, type Scope } from '../model/scope';
import { leafNodeOf } from '../model/model-nodes';
import type { Opaque } from '../model/types';
import { singleFlight } from '../levels/async';
import type { LevelContext } from '../levels/context';
import { createLevel, defineLevel, type LevelSpec } from '../levels/define-level';
import type { DepsMap, ResolvedDeps, Token } from '../levels/token';
import { canReadNodeEnvironment } from '../runtime-environment';
import {
  AuthToken,
  type AuthCall,
  type AuthResult,
  type AuthSession,
  type AuthState,
  type AuthStatus,
  type AuthTransport,
} from './token';

/**
 * Пользователь без пометки {@link Opaque}: в поле `opaque()` лежит объект, а не `null`, и выход
 * записал бы туда `null` мимо типа поля. Обычному пользователю метка не мешает — её нет.
 *
 * @typeParam User - Пользователь.
 */
type Unmarked<User> = unknown extends User
  ? User
  : User & { readonly [Brand in keyof Opaque<object>]?: never };

/**
 * Настройки уровня входа.
 *
 * @typeParam User - Пользователь.
 * @typeParam Credentials - Данные входа.
 * @typeParam Session - Сессия.
 * @group Auth
 */
export interface AuthOptions<
  User = unknown,
  Credentials = unknown,
  Session extends AuthSession = AuthSession,
> {
  /** Протокол сервера: вход, обновление, выход, восстановление. Готовый — `httpAuth(base)`. */
  transport: AuthTransport<User, Credentials, Session>;
  /**
   * Поле модели с пользователем: вход пишет в него пользователя, выход — `null`. Только поле
   * `nullable()` модели или поле, начатое с `null` (`null as User | null`): в группу и массив `null`
   * не записать, а в поле, начатое с объекта, выход записал бы `null` мимо его типа. Без привязки
   * уровень заводит свой сигнал — он и уходит в снимок SSR; привязанное поле уходит в снимок модели.
   *
   * Типы отклоняют группу, массив, поле другого типа и поле `opaque()` — и поле, объявленное как
   * `Opaque<User> | null`: в поле с `null` пометка не нужна, оно и так лист. Обычный сигнал без
   * `null` в типе (`signal<User>(…)`) типы пропускают: сигналы TypeScript сравнивает ковариантно.
   * В режиме разработки сборка уровня отвергает группу, массив и поле `opaque()` модели, а обычный
   * сигнал — если его значение при сборке не `null`. Поле модели, начатое с `null`, проходит и с
   * пользователем внутри: после гидратации там пользователь с сервера.
   */
  user?: Signal<Unmarked<User> | null>;
  /**
   * За сколько миллисекунд до `expiresAt` сессии обновлять её. По умолчанию 30 000. Короткую
   * сессию уровень обновляет не раньше половины оставшегося срока, а истёкшую по часам клиента уже
   * при получении (часы расходятся с сервером) заранее не обновляет: её срок проверяет сервер.
   */
  refreshBefore?: number;
  /**
   * Имя канала синхронизации вкладок (`BroadcastChannel`). По умолчанию `'reformer.auth'`;
   * `null` — не синхронизировать.
   */
  channel?: string | null;
  /**
   * Другие источники (`https://api.example.com`), запросам к которым `auth.fetch` ставит токен.
   * Своему источнику страницы (и относительному адресу на сервере) — всегда, чужим — никогда.
   */
  origins?: readonly string[];
}

/**
 * Определение уровня входа: вызов с опциями даёт спецификацию с типами пользователя, данных входа,
 * сессии и ошибки.
 *
 * @group Auth
 */
export interface AuthLevel extends Token<AuthState> {
  /** Спецификация уровня входа с опциями. */
  <User = unknown, Credentials = unknown, Session extends AuthSession = AuthSession, E = unknown>(
    options: AuthOptions<User, Credentials, Session>
  ): LevelSpec<AuthState<User, Credentials, Session, E>>;
  /**
   * Спецификация, опции которой зависят от других уровней.
   *
   * @param deps - Зависимости опций: имя → токен.
   * @param options - Опции по лицам зависимостей.
   */
  with<
    D extends DepsMap,
    User = unknown,
    Credentials = unknown,
    Session extends AuthSession = AuthSession,
    E = unknown,
  >(
    deps: D,
    options: (deps: ResolvedDeps<D>) => AuthOptions<User, Credentials, Session>
  ): LevelSpec<AuthState<User, Credentials, Session, E>>;
  /** Зависимостей у входа нет. */
  readonly deps: Readonly<Record<never, never>>;
  /** Абстрактного токена нет: ключ определения — ключ {@link AuthToken}. */
  readonly provides?: Token<AuthState>;
  /** Одиночка страницы: сессия (cookie) и канал вкладок — общие для страницы. */
  readonly singleton?: boolean;
  /** Сборка лица — её вызывает строитель уровня. */
  readonly setup: (context: LevelContext<unknown>, options: AuthOptions) => AuthState;
}

function setupAuth(ctx: LevelContext<unknown>, options: AuthOptions): AuthState {
  const { transport } = options;
  const { env } = ctx;
  if (
    /* @__PURE__ */ canReadNodeEnvironment() &&
    process.env.NODE_ENV !== 'production' &&
    options.user
  ) {
    const field = options.user as Signal<unknown> & { __kind?: unknown };
    const kind = field.__kind;
    const leaf = leafNodeOf(field);
    // Значение листа модели уже не говорит, с чего он начат: после гидратации в поле, начатом с
    // null, — пользователь с сервера. Лист с объектом пользователя без null — только opaque().
    // Обычный сигнал проверяется по значению при сборке уровня.
    const where =
      kind === 'group'
        ? 'группе модели: в неё не записать null'
        : kind === 'array'
          ? 'массиву модели: в него не записать null'
          : leaf?.opaque
            ? `полю opaque() «${leaf.path}»: оно начато с объекта, а выход пишет туда null`
            : kind !== 'nullable' && !leaf && field.peek() !== null
              ? 'сигналу, начатому не с null: выход пишет туда null'
              : undefined;
    if (where) {
      throw new TypeError(
        `[@reformer/core/auth] опция user привязана к ${where}. Привяжите поле nullable() модели ` +
          'или поле, начатое с null.'
      );
    }
  }

  const user = ctx.bind<unknown>(options.user, null);
  const status = ctx.owned<AuthStatus>(transport.restore ? 'restoring' : 'anonymous');
  const session = ctx.owned<AuthSession | null>(null);
  const error = ctx.owned<unknown>(null);
  // Снимок SSR: признак входа и пользователь (привязанный — в снимке модели). Промежуточный
  // статус сервера на клиенте — признак входа; снятый посреди восстановления снимок оставляет
  // `restoring` до конца восстановления на клиенте. Сессия — только в снимке devtools.
  ctx.state('status', status.view, {
    parse: (raw): AuthStatus =>
      raw === 'authenticated' || raw === 'refreshing'
        ? 'authenticated'
        : raw === 'restoring' && transport.restore
          ? 'restoring'
          : 'anonymous',
  });
  ctx.state('user', user.write);
  ctx.state('session', session.view, { ssr: false });

  let done!: () => void;
  const ready = new Promise<void>((resolve) => (done = resolve));
  if (!transport.restore) done();
  /** Идущие операции: `pending` и ожидание `app.settled()`. */
  const running = new Set<Promise<unknown>>();
  const busy = signal(0);
  /** Идущие вход или восстановление: новый вход, выход и снятие их отменяют. */
  let operation: AbortController | undefined;
  /** Сказать другим вкладкам — пока канал открыт (клиент, после старта). */
  let broadcast: ((message: string) => void) | undefined;

  const call = (abort: AbortSignal): AuthCall => ({ signal: abort, fetch: env.fetch });
  /**
   * Учесть операцию в `pending` и ожидании `app.settled()`. Отменённая операция уже ничего не
   * меняет и выбывает сразу — даже если транспорт не слушает сигнал отмены и ещё не ответил.
   */
  const track = <R>(task: Promise<R>, abort?: AbortSignal): Promise<R> => {
    const leave = (): void => {
      running.delete(promise);
      busy.value = running.size;
    };
    const promise = task.finally(leave);
    running.add(promise);
    busy.value = running.size;
    abort?.addEventListener('abort', leave);
    return promise;
  };
  ctx.settle(() => (running.size > 0 ? Promise.allSettled(running) : undefined));

  /**
   * Пользователь ответа, а если его нет — от `transport.user`; без него и после отмены —
   * `undefined`: ответ отменённой операции уже ничего не меняет, лишний запрос не нужен.
   */
  const identify = async (result: AuthResult, abort: AbortSignal): Promise<unknown> =>
    result.user ??
    (transport.user && !abort.aborted
      ? await transport.user(result.session, call(abort))
      : undefined);
  /** Вошёл: сессия, пользователь (`undefined` — прежний) и статус — одной записью. */
  const signIn = (result: AuthResult, who: unknown): void =>
    batch(() => {
      session.set(result.session);
      if (who !== undefined) user.write.value = who;
      error.set(null);
      status.set('authenticated');
    });

  const refreshOnce = singleFlight((abort) =>
    track(
      (async (): Promise<boolean> => {
        status.set('refreshing');
        try {
          const result = await transport.refresh!(session.view.peek()!, call(abort));
          if (abort.aborted) return false;
          signIn(result, result.user);
          return true;
        } catch (reason) {
          if (!abort.aborted) fail(reason);
          return false;
        }
      })(),
      abort
    )
  );
  /** Отменить идущие вход, восстановление и обновление: их ответ уже ничего не меняет. */
  const halt = (): void => {
    operation?.abort();
    refreshOnce.abort();
  };
  const begin = (): AbortSignal => {
    halt();
    return (operation = new AbortController()).signal;
  };
  /** Вход завершён: сессия и пользователь сброшены, идущие операции отменены. */
  const signOut = (): void => {
    halt();
    batch(() => {
      session.set(null);
      user.write.value = null;
      status.set('anonymous');
    });
  };
  const fail = (reason: unknown): void =>
    batch(() => {
      signOut();
      error.set(reason);
    });
  /** Есть что обновлять: сессия, и не идёт вход. */
  const live = (): boolean =>
    session.view.peek() !== null && status.view.peek() !== 'authenticating';

  const restore = ctx.command('restore', (): Promise<void> => {
    const abort = begin();
    // Отменённое восстановление (вход, выход, снятие) уже ничего не решает: `ready` и `fetch` не
    // ждут ответа транспорта, который не слушает сигнал отмены.
    abort.addEventListener('abort', done);
    return track(
      (async () => {
        try {
          const result = await transport.restore!(call(abort));
          const who = result && (await identify(result, abort));
          if (abort.aborted) return;
          if (result) signIn(result, who);
          else signOut();
        } catch (reason) {
          if (!abort.aborted) fail(reason);
        }
      })(),
      abort
    ).finally(done);
  });
  // Сессия кончилась без участия пользователя: выход в другой вкладке, 401 или срок сессии без
  // transport.refresh. Другим вкладкам и серверу об этом не сообщается.
  const end = ctx.command('end', signOut);
  const refresh = ctx.command(
    'refresh',
    (): Promise<boolean> => (transport.refresh && live() ? refreshOnce() : Promise.resolve(false))
  );
  /** Сессия отклонена или истекает: обновить, а без `transport.refresh` — завершить вход. */
  const renew = (): Promise<boolean> => {
    if (!transport.refresh && live()) end();
    return refresh();
  };

  /** Свой ли адрес запроса: токен уходит только своему источнику и `origins`. */
  const own = (input: RequestInfo | URL): boolean => {
    const base = (globalThis.location as Location | undefined)?.href ?? 'https://_/';
    const { origin } = new URL((input as Request).url ?? String(input), base);
    return origin === new URL(base).origin || (options.origins ?? []).includes(origin);
  };

  ctx.onLoad(() => (transport.restore ? restore() : undefined));
  ctx.onStart(() => {
    const lead = options.refreshBefore ?? 30_000;
    (getCurrentScope() as Scope).effect(() => {
      const expiresAt = session.view.value?.expiresAt;
      if (expiresAt === undefined) return;
      const left = expiresAt - env.clock.now();
      // Сессия истекла по часам клиента уже при получении — часы расходятся с сервером. Обновление
      // заранее давало бы запрос за запросом: срок такой сессии проверяет сервер (ответ 401).
      if (left <= 0) return;
      return env.clock.setTimeout(
        () => void renew(),
        transport.refresh ? Math.max(left - lead, left / 2) : left
      );
    });
    if (options.channel === null || typeof BroadcastChannel !== 'function') return;
    const channel = new BroadcastChannel(options.channel ?? 'reformer.auth');
    channel.onmessage = (event: MessageEvent) => {
      // Вход в этой вкладке идёт своим путём: выход другой вкладки его не прерывает.
      if (event.data === 'logout' && status.view.peek() !== 'authenticating') end();
    };
    broadcast = (message) => channel.postMessage(message);
    return () => {
      broadcast = undefined;
      channel.close();
    };
  });
  ctx.onDispose(() => {
    halt();
    done();
  });

  return {
    status: status.view,
    user: user.view,
    session: session.view,
    isAuthenticated: computed(
      () => status.view.value === 'authenticated' || status.view.value === 'refreshing'
    ),
    error: error.view,
    pending: computed(() => busy.value > 0),
    ready,
    login: ctx.command('login', (credentials: unknown): Promise<void> => {
      // Прежнее состояние для отказа: вошёл ли пользователь до этого входа.
      const before = status.view.peek();
      const abort = begin();
      status.set('authenticating');
      return track(
        (async () => {
          try {
            const result = await transport.login(credentials, call(abort));
            const who = await identify(result, abort);
            if (!abort.aborted) signIn(result, who ?? null);
          } catch (reason) {
            // Вход, прерванный новым входом или выходом, не отклоняется: состояние уже задала
            // прервавшая его операция.
            if (abort.aborted) return;
            batch(() => {
              error.set(reason);
              status.set(
                before === 'authenticated' || before === 'refreshing'
                  ? 'authenticated'
                  : 'anonymous'
              );
            });
            throw reason;
          }
        })(),
        abort
      );
    }),
    logout: ctx.command('logout', (): Promise<void> => {
      const last = session.view.peek();
      const signedIn = status.view.peek() !== 'anonymous';
      signOut();
      broadcast?.('logout');
      if (!signedIn || !transport.logout) return Promise.resolve();
      // Выход на сервере не отменяется и снятием уровня: cookie сессии должна быть отозвана.
      return track(
        Promise.resolve()
          .then(() => transport.logout!(last, call(new AbortController().signal)))
          .then(
            () => {},
            // Отказ выхода на сервере не мешает выйти в приложении: logout не отклоняется.
            () => {}
          )
      );
    }),
    refresh,
    async fetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
      await ready;
      const sent = session.view.peek();
      if (!sent?.accessToken || !own(input)) return env.fetch(input, init);
      const send = (token: string): Promise<Response> => {
        const headers = new Headers(init?.headers ?? (input as Request).headers);
        headers.set('Authorization', `Bearer ${token}`);
        // Тело запроса-объекта читается один раз: каждой отправке — своя копия.
        return env.fetch((input as Request).clone?.() ?? input, { ...init, headers });
      };
      const response = await send(sent.accessToken);
      // Сессию уже обновил другой запрос — повтор с ней, без второго обновления.
      if (response.status !== 401 || (session.view.peek() === sent && !(await renew()))) {
        return response;
      }
      const token = session.view.peek()?.accessToken;
      return token ? send(token) : response;
    },
  };
}

/**
 * Определение уровня входа для приложения и зависимостей других уровней (права, маршрутизатор —
 * по {@link AuthToken}). Вне приложения — {@link createAuth}, это то же самое.
 *
 * Жизнь уровня:
 *
 * - **Сборка** (`setup`) — чистая: статус `restoring`, если у транспорта есть `restore`, иначе
 *   `anonymous`. После гидратации пользователь и признак входа — из снимка, сессии нет.
 * - **Первая загрузка** — восстановление сессии командой `restore`: на сервере сразу (с cookie
 *   запроса через `env.fetch`), на клиенте — при первом старте. Без снимка статус — `restoring` до
 *   конца, после гидратации статус не меняется (разметка совпадает с серверной), а `pending` —
 *   `true`. Вернуло `null` или отказало — `anonymous` (отказ — в `error`). `ready` и `fetch` ждут
 *   его конца.
 * - **Старт** (только клиент): таймер обновления по `expiresAt` на часах окружения и канал вкладок.
 *   Остановка снимает их.
 *
 * Команды: `login`, `logout`, `refresh`, `restore` (восстановление) и `end` (сессия кончилась без
 * участия пользователя: выход в другой вкладке, 401 или срок без `transport.refresh`). Ключ —
 * ключ {@link AuthToken}: зависимость по токену находит этот уровень. Уровень — одиночка
 * страницы: встроенный микрофронтенд берёт вход хоста, а не объявляет свой.
 *
 * @example
 * ```typescript
 * import { createApp } from '@reformer/core/app';
 * import { authLevel, httpAuth } from '@reformer/core/auth';
 * import { nullable } from '@reformer/core/model';
 *
 * interface User { id: number; name: string }
 *
 * const app = createApp({
 *   model: { user: nullable<User>(null) },
 *   levels: (model) => ({
 *     auth: authLevel<User, { login: string; password: string }>({
 *       transport: httpAuth('/api/auth'),
 *       user: model.$.user,
 *     }),
 *   }),
 * });
 *
 * await app.auth.login({ login: 'ann', password: 'secret' });
 * const response = await app.auth.fetch('/api/orders'); // Authorization: Bearer …
 * ```
 *
 * @group Auth
 */
export const authLevel = defineLevel<AuthState, AuthOptions>({
  id: AuthToken.id,
  singleton: true,
  setup: setupAuth,
}) as unknown as AuthLevel;

/**
 * Создать уровень входа вне приложения: собирается и сразу стартует — восстанавливает сессию,
 * ставит таймер обновления и открывает канал вкладок. Снимается `dispose()` (или вместе с
 * областью `createStore`).
 *
 * @param options - См. {@link AuthOptions}.
 * @returns Лицо уровня входа с `dispose()`.
 *
 * @example
 * ```typescript
 * import { createAuth, httpAuth } from '@reformer/core/auth';
 *
 * const auth = createAuth<User, Credentials>({ transport: httpAuth('/api/auth') });
 * await auth.ready; // сессия восстановлена по cookie — или никто не вошёл
 * if (!auth.isAuthenticated.value) await auth.login({ login: 'ann', password: 'secret' });
 * auth.dispose();
 * ```
 *
 * @group Auth
 */
export function createAuth<
  User = unknown,
  Credentials = unknown,
  Session extends AuthSession = AuthSession,
  E = unknown,
>(
  options: AuthOptions<User, Credentials, Session>
): AuthState<User, Credentials, Session, E> & { dispose(): void } {
  return createLevel(authLevel<User, Credentials, Session, E>(options));
}
