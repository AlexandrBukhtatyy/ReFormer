/**
 * Уровень входа: статус, пользователь, сессия в памяти и запросы от имени пользователя.
 *
 * Что проверяется:
 *
 * - все переходы статуса: восстановление, вход, обновление, выход, отказы транспорта;
 * - `login`, `logout`, `refresh`: прежний статус при отказе входа, выход без ожидания сервера,
 *   одно общее обновление на все вызовы;
 * - `fetch`: заголовок `Authorization` только своим источникам, 401 → одно обновление на все
 *   параллельные запросы → один повтор, ожидание восстановления;
 * - обновление заранее по `expiresAt` на часах окружения, только на клиенте;
 * - выход в одной вкладке разлогинивает другую (`BroadcastChannel`, подделка);
 * - снимок SSR без сессии, гидратация пользователя и признака входа, восстановление на сервере
 *   в первой загрузке и `ready`;
 * - привязка пользователя: поле `nullable()` модели и поле, начатое с `null`, — и после гидратации;
 *   группа, массив, поле `opaque()` и сигнал не с `null` — ошибка разработки.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { signal } from '@preact/signals-core';
import { createApp } from '../../src/app/create-app';
import type { AppSnapshot } from '../../src/app/types';
import {
  authLevel,
  createAuth,
  type AuthOptions,
  type AuthResult,
  type AuthSession,
  type AuthState,
  type AuthStatus,
  type AuthTransport,
} from '../../src/auth/index';
import { createLevel } from '../../src/levels/define-level';
import type { AppEnv, Clock } from '../../src/levels/env';
import { createModel } from '../../src/model/create-model';
import { nullable, opaque } from '../../src/model/model-nodes';
import { deferred, flushMicrotasks, type Deferred } from '../test-utils/async';

interface User {
  readonly id: number;
  readonly name: string;
}
interface Credentials {
  readonly login: string;
  readonly password: string;
}

const ANN: User = { id: 1, name: 'Ann' };
const BOB: User = { id: 2, name: 'Bob' };
const CREDENTIALS: Credentials = { login: 'ann', password: 'secret' };

const sessionOf = (token: string, expiresAt?: number): AuthSession => ({
  accessToken: token,
  refreshToken: `refresh-${token}`,
  ...(expiresAt === undefined ? {} : { expiresAt }),
});

/** Подделка `BroadcastChannel`: сообщение доходит до других каналов с тем же именем. */
class FakeChannel {
  static readonly open = new Set<FakeChannel>();
  static readonly sent: unknown[] = [];
  onmessage: ((event: MessageEvent) => void) | null = null;

  constructor(readonly name: string) {
    FakeChannel.open.add(this);
  }

  postMessage(data: unknown): void {
    FakeChannel.sent.push(data);
    for (const other of FakeChannel.open) {
      if (other !== this && other.name === this.name) {
        queueMicrotask(() => other.onmessage?.({ data } as MessageEvent));
      }
    }
  }

  close(): void {
    FakeChannel.open.delete(this);
  }
}

beforeEach(() => {
  vi.stubGlobal('BroadcastChannel', FakeChannel);
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  FakeChannel.open.clear();
  FakeChannel.sent.length = 0;
});

/** Часы теста: время двигает `advance`, таймеры срабатывают по порядку. */
function manualClock(): Clock & { advance(ms: number): void; readonly pending: number } {
  let now = 0;
  const timers = new Set<{ readonly at: number; readonly run: () => void }>();
  return {
    now: () => now,
    setTimeout(run, ms) {
      const timer = { at: now + ms, run };
      timers.add(timer);
      return () => void timers.delete(timer);
    },
    advance(ms) {
      now += ms;
      for (const timer of [...timers].sort((a, b) => a.at - b.at)) {
        if (timer.at > now || !timers.has(timer)) continue;
        timers.delete(timer);
        timer.run();
      }
    },
    get pending() {
      return timers.size;
    },
  };
}

/** Транспорт теста: каждый вызов — ручной промис, тест решает, чем он закончится. */
interface ManualTransport {
  readonly transport: AuthTransport<User, Credentials>;
  readonly login: Deferred<AuthResult<User>>[];
  readonly refresh: Deferred<AuthResult<User>>[];
  readonly restore: Deferred<AuthResult<User> | null>[];
  readonly logout: Deferred<void>[];
  readonly calls: { readonly method: string; readonly args: readonly unknown[] }[];
}

function manualTransport(
  parts: { refresh?: boolean; restore?: boolean; logout?: boolean } = {}
): ManualTransport {
  const calls: { method: string; args: readonly unknown[] }[] = [];
  const next = <T>(method: string, queue: Deferred<T>[], args: readonly unknown[]): Promise<T> => {
    calls.push({ method, args });
    const call = deferred<T>();
    queue.push(call);
    return call.promise;
  };
  const login: Deferred<AuthResult<User>>[] = [];
  const refresh: Deferred<AuthResult<User>>[] = [];
  const restore: Deferred<AuthResult<User> | null>[] = [];
  const logout: Deferred<void>[] = [];
  const transport: AuthTransport<User, Credentials> = {
    login: (...args) => next('login', login, args),
  };
  if (parts.refresh !== false) transport.refresh = (...args) => next('refresh', refresh, args);
  if (parts.restore) transport.restore = (...args) => next('restore', restore, args);
  if (parts.logout !== false) transport.logout = (...args) => next('logout', logout, args);
  return { transport, login, refresh, restore, logout, calls };
}

/** Сеть теста: ответ по коду из `answer`, запросы записываются. */
function fakeFetch(answer: (request: Request) => number | Promise<number> = () => 200) {
  const requests: Request[] = [];
  const fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const request = new Request(
      typeof input === 'string' ? new URL(input, 'https://_/') : input,
      init
    );
    requests.push(request);
    return new Response(null, { status: await answer(request) });
  });
  return { fetch: fetch as unknown as typeof globalThis.fetch, requests, spy: fetch };
}

type TestAuth = AuthState<User, Credentials> & { dispose(): void };

function auth(
  options: Partial<AuthOptions<User, Credentials>> & {
    transport: AuthTransport<User, Credentials>;
  },
  env: Partial<AppEnv> = {}
): TestAuth {
  return createLevel(authLevel<User, Credentials>(options), { env });
}

/** Войти: вход проходит, транспорт отдаёт сессию и пользователя. */
async function signIn(
  level: TestAuth,
  manual: ManualTransport,
  session: AuthSession = sessionOf('a1'),
  user: User = ANN
): Promise<void> {
  const login = level.login(CREDENTIALS);
  manual.login.at(-1)!.resolve({ session, user });
  await login;
}

describe('auth — переходы статуса', () => {
  it('без transport.restore — сразу anonymous, ready выполнен, pending false', async () => {
    const manual = manualTransport();
    const level = auth({ transport: manual.transport });
    expect(level.status.value).toBe('anonymous');
    expect(level.pending.value).toBe(false);
    expect(level.isAuthenticated.value).toBe(false);
    expect(level.error.value).toBeNull();
    await level.ready;
    level.dispose();
  });

  it('restoring → authenticated: восстановление отдало сессию и пользователя', async () => {
    const manual = manualTransport({ restore: true });
    const level = auth({ transport: manual.transport });
    expect(level.status.value).toBe('restoring');
    expect(level.pending.value).toBe(true);
    let ready = false;
    void level.ready.then(() => (ready = true));
    await flushMicrotasks(5);
    expect(ready).toBe(false);

    manual.restore[0]!.resolve({ session: sessionOf('a1'), user: ANN });
    await level.ready;
    expect(level.status.value).toBe('authenticated');
    expect(level.isAuthenticated.value).toBe(true);
    expect(level.user.value).toEqual(ANN);
    expect(level.session.value).toEqual(sessionOf('a1'));
    expect(level.pending.value).toBe(false);
    level.dispose();
  });

  it('restoring → anonymous: восстановление вернуло null; отказ — anonymous и error', async () => {
    const manual = manualTransport({ restore: true });
    const level = auth({ transport: manual.transport });
    manual.restore[0]!.resolve(null);
    await level.ready;
    expect(level.status.value).toBe('anonymous');
    expect(level.error.value).toBeNull();
    level.dispose();

    const failing = manualTransport({ restore: true });
    const broken = auth({ transport: failing.transport });
    const reason = new Error('network');
    failing.restore[0]!.reject(reason);
    await broken.ready;
    expect(broken.status.value).toBe('anonymous');
    expect(broken.error.value).toBe(reason);
    broken.dispose();
  });

  it('anonymous → authenticating → authenticated; пользователя без ответа даёт transport.user', async () => {
    const manual = manualTransport();
    const user = vi.fn(async (session: AuthSession) => ({ id: 3, name: session.accessToken! }));
    const level = auth({ transport: { ...manual.transport, user } });
    const login = level.login(CREDENTIALS);
    expect(level.status.value).toBe('authenticating');
    expect(level.pending.value).toBe(true);
    expect(manual.calls[0]).toMatchObject({ method: 'login', args: [CREDENTIALS, {}] });

    manual.login[0]!.resolve({ session: sessionOf('a1') });
    await login;
    expect(user).toHaveBeenCalledWith(sessionOf('a1'), expect.objectContaining({}));
    expect(level.status.value).toBe('authenticated');
    expect(level.user.value).toEqual({ id: 3, name: 'a1' });
    expect(level.pending.value).toBe(false);
    level.dispose();
  });

  it('вход без пользователя и без transport.user — вошёл, пользователь null', async () => {
    const manual = manualTransport();
    const level = auth({ transport: manual.transport });
    const login = level.login(CREDENTIALS);
    manual.login[0]!.resolve({ session: sessionOf('a1') });
    await login;
    expect(level.status.value).toBe('authenticated');
    expect(level.user.value).toBeNull();
    level.dispose();
  });

  it('отказ входа: промис отклонён, ошибка в error, статус — прежний', async () => {
    const manual = manualTransport();
    const level = auth({ transport: manual.transport });
    const reason = new Error('401');
    const first = level.login(CREDENTIALS);
    manual.login[0]!.reject(reason);
    await expect(first).rejects.toBe(reason);
    expect(level.status.value).toBe('anonymous');
    expect(level.error.value).toBe(reason);

    // Вошедший пользователь, неудачный повторный вход — по-прежнему вошёл.
    await signIn(level, manual);
    expect(level.error.value).toBeNull();
    const second = level.login({ login: 'bob', password: 'x' });
    manual.login[2]!.reject(reason);
    await expect(second).rejects.toBe(reason);
    expect(level.status.value).toBe('authenticated');
    expect(level.user.value).toEqual(ANN);
    level.dispose();
  });

  it('authenticated → refreshing → authenticated; отказ обновления — anonymous и error', async () => {
    const manual = manualTransport();
    const level = auth({ transport: manual.transport });
    await signIn(level, manual);

    const refreshed = level.refresh();
    expect(level.status.value).toBe('refreshing');
    expect(level.isAuthenticated.value).toBe(true);
    expect(manual.calls.at(-1)).toMatchObject({ method: 'refresh', args: [sessionOf('a1'), {}] });
    manual.refresh[0]!.resolve({ session: sessionOf('a2') });
    await expect(refreshed).resolves.toBe(true);
    expect(level.status.value).toBe('authenticated');
    expect(level.session.value).toEqual(sessionOf('a2'));
    expect(level.user.value).toEqual(ANN); // ответ без пользователя — пользователь прежний

    const failed = level.refresh();
    const reason = new Error('revoked');
    manual.refresh[1]!.reject(reason);
    await expect(failed).resolves.toBe(false);
    expect(level.status.value).toBe('anonymous');
    expect(level.session.value).toBeNull();
    expect(level.user.value).toBeNull();
    expect(level.error.value).toBe(reason);
    level.dispose();
  });

  it('выход: сброс сразу, сервер оповещается без ожидания; отказ сервера не отклоняет logout', async () => {
    const manual = manualTransport();
    const level = auth({ transport: manual.transport });
    await signIn(level, manual);

    const logout = level.logout();
    expect(level.status.value).toBe('anonymous');
    expect(level.session.value).toBeNull();
    expect(level.user.value).toBeNull();
    expect(level.pending.value).toBe(true);
    await flushMicrotasks();
    expect(manual.calls.at(-1)).toMatchObject({ method: 'logout', args: [sessionOf('a1'), {}] });
    manual.logout[0]!.reject(new Error('offline'));
    await expect(logout).resolves.toBeUndefined();
    expect(level.pending.value).toBe(false);

    // Никто не вошёл — серверу сообщать нечего.
    await level.logout();
    expect(manual.logout).toHaveLength(1);
    level.dispose();
  });

  it('выход без transport.logout — только сброс в приложении', async () => {
    const manual = manualTransport({ logout: false });
    const level = auth({ transport: manual.transport });
    await signIn(level, manual);
    await level.logout();
    expect(level.status.value).toBe('anonymous');
    level.dispose();
  });
});

describe('auth — гонки операций', () => {
  it('одновременные refresh() делят одно обновление; без сессии и транспорта — false', async () => {
    const manual = manualTransport();
    const level = auth({ transport: manual.transport });
    await expect(level.refresh()).resolves.toBe(false); // сессии нет
    await signIn(level, manual);

    const all = [level.refresh(), level.refresh(), level.refresh()];
    expect(manual.refresh).toHaveLength(1);
    manual.refresh[0]!.resolve({ session: sessionOf('a2') });
    await expect(Promise.all(all)).resolves.toEqual([true, true, true]);
    level.dispose();

    const noRefresh = manualTransport({ refresh: false });
    const plain = auth({ transport: noRefresh.transport });
    await signIn(plain, noRefresh);
    await expect(plain.refresh()).resolves.toBe(false);
    expect(plain.status.value).toBe('authenticated');
    plain.dispose();
  });

  it('выход во время входа: вход прерван и не отклоняется, статус — anonymous', async () => {
    const manual = manualTransport();
    const level = auth({ transport: manual.transport });
    const login = level.login(CREDENTIALS);
    const call = manual.calls[0]!.args[1] as { signal: AbortSignal };
    void level.logout();
    expect(call.signal.aborted).toBe(true);
    expect(level.status.value).toBe('anonymous');
    // Выход во время входа — сервер оповещается: cookie сессии могла уже появиться.
    await flushMicrotasks();
    expect(manual.calls.at(-1)).toMatchObject({ method: 'logout', args: [null, {}] });

    manual.login[0]!.resolve({ session: sessionOf('late'), user: ANN });
    await expect(login).resolves.toBeUndefined();
    expect(level.status.value).toBe('anonymous');
    expect(level.session.value).toBeNull();

    // Прерванный вход с отказом тоже не отклоняется и ошибку не пишет.
    const again = level.login(CREDENTIALS);
    void level.logout();
    manual.login[1]!.reject(new DOMException('aborted', 'AbortError'));
    await expect(again).resolves.toBeUndefined();
    expect(level.error.value).toBeNull();
    level.dispose();
  });

  it('вход во время восстановления прерывает его; ready и pending не ждут ответа транспорта', async () => {
    const manual = manualTransport({ restore: true });
    const net = fakeFetch();
    const level = auth({ transport: manual.transport }, { fetch: net.fetch });
    const restoreCall = manual.calls[0]!.args[0] as { signal: AbortSignal };
    const login = level.login(CREDENTIALS);
    expect(restoreCall.signal.aborted).toBe(true);
    // Транспорт не слушает сигнал отмены и молчит, а ready уже выполнен.
    await level.ready;
    expect(level.status.value).toBe('authenticating');
    expect(level.pending.value).toBe(true);

    manual.login[0]!.resolve({ session: sessionOf('a1'), user: ANN });
    await login;
    expect(level.user.value).toEqual(ANN);
    expect(level.session.value).toEqual(sessionOf('a1'));
    expect(level.pending.value).toBe(false);
    // Запрос не ждёт отменённого восстановления и уходит с сессией входа.
    await level.fetch('/api/orders');
    expect(net.requests[0]!.headers.get('Authorization')).toBe('Bearer a1');

    // Поздний ответ отменённого восстановления ничего не меняет.
    manual.restore[0]!.resolve({ session: sessionOf('restored'), user: BOB });
    await flushMicrotasks();
    expect(level.user.value).toEqual(ANN);
    level.dispose();
  });

  it('отменённая операция не спрашивает transport.user', async () => {
    const manual = manualTransport({ restore: true });
    const user = vi.fn(async () => ANN);
    manual.transport.user = user;
    const level = auth({ transport: manual.transport });
    const login = level.login(CREDENTIALS);
    // Восстановление отменено входом, его ответ — без пользователя.
    manual.restore[0]!.resolve({ session: sessionOf('restored') });
    await flushMicrotasks();
    expect(user).not.toHaveBeenCalled();

    // Вход отменён выходом, ответ — тоже без пользователя.
    void level.logout();
    manual.login[0]!.resolve({ session: sessionOf('a1') });
    await login;
    expect(user).not.toHaveBeenCalled();
    expect(level.status.value).toBe('anonymous');
    level.dispose();
  });

  it('вход прерывает идущее обновление; refresh во время входа — false', async () => {
    const manual = manualTransport();
    const level = auth({ transport: manual.transport });
    await signIn(level, manual);
    const refreshed = level.refresh();
    const refreshCall = manual.calls.at(-1)!.args[1] as { signal: AbortSignal };
    const login = level.login(CREDENTIALS);
    expect(refreshCall.signal.aborted).toBe(true);
    await expect(level.refresh()).resolves.toBe(false);
    manual.refresh[0]!.resolve({ session: sessionOf('stale') });
    await expect(refreshed).resolves.toBe(false);
    manual.login[1]!.resolve({ session: sessionOf('b1'), user: BOB });
    await login;
    expect(level.session.value).toEqual(sessionOf('b1'));
    expect(level.user.value).toEqual(BOB);
    level.dispose();
  });

  it('снятие уровня отменяет восстановление и выполняет ready', async () => {
    const manual = manualTransport({ restore: true });
    const level = auth({ transport: manual.transport });
    const call = manual.calls[0]!.args[0] as { signal: AbortSignal };
    level.dispose();
    expect(call.signal.aborted).toBe(true);
    await level.ready;
    manual.restore[0]!.resolve({ session: sessionOf('late'), user: ANN });
    await flushMicrotasks();
    expect(level.status.value).toBe('restoring');

    // Отказ отменённого восстановления ошибкой не становится.
    const failing = manualTransport({ restore: true });
    const other = auth({ transport: failing.transport });
    other.dispose();
    failing.restore[0]!.reject(new DOMException('aborted', 'AbortError'));
    await other.ready;
    expect(other.error.value).toBeNull();
  });

  it('отказ обновления, отменённого выходом, ошибкой не становится', async () => {
    const manual = manualTransport();
    const level = auth({ transport: manual.transport });
    await signIn(level, manual);
    const refreshed = level.refresh();
    void level.logout();
    manual.refresh[0]!.reject(new DOMException('aborted', 'AbortError'));
    await expect(refreshed).resolves.toBe(false);
    expect(level.error.value).toBeNull();
    expect(level.status.value).toBe('anonymous');
    level.dispose();
  });
});

describe('auth — fetch', () => {
  it('без сессии — запрос как есть; с сессией — Bearer только своему источнику и origins', async () => {
    const manual = manualTransport();
    const net = fakeFetch();
    const level = auth(
      { transport: manual.transport, origins: ['https://api.example.com'] },
      { fetch: net.fetch }
    );
    const init = { headers: { Accept: 'text/plain' } };
    await level.fetch('/api/public', init);
    expect(net.spy).toHaveBeenCalledWith('/api/public', init);

    await signIn(level, manual);
    await level.fetch('/api/orders', { headers: { Accept: 'application/json' } });
    expect(net.requests[1]!.headers.get('Authorization')).toBe('Bearer a1');
    expect(net.requests[1]!.headers.get('Accept')).toBe('application/json');
    await level.fetch(new URL('https://api.example.com/v1/me'));
    expect(net.requests[2]!.headers.get('Authorization')).toBe('Bearer a1');
    // Чужой источник токен не получает.
    await level.fetch('https://tracker.example.org/pixel');
    expect(net.requests[3]!.headers.get('Authorization')).toBeNull();
    level.dispose();
  });

  it('401 параллельных запросов — одно обновление и по одному повтору с новым токеном', async () => {
    const manual = manualTransport();
    const net = fakeFetch((request) =>
      request.headers.get('Authorization') === 'Bearer a2' ? 200 : 401
    );
    const level = auth({ transport: manual.transport }, { fetch: net.fetch });
    await signIn(level, manual);

    const responses = Promise.all([
      level.fetch('/api/a'),
      level.fetch('/api/b'),
      level.fetch('/api/c'),
    ]);
    await vi.waitFor(() => expect(manual.refresh).toHaveLength(1));
    await flushMicrotasks(10);
    expect(manual.refresh).toHaveLength(1);
    manual.refresh[0]!.resolve({ session: sessionOf('a2') });
    const statuses = (await responses).map((response) => response.status);
    expect(statuses).toEqual([200, 200, 200]);
    expect(net.requests.map((request) => request.headers.get('Authorization'))).toEqual([
      'Bearer a1',
      'Bearer a1',
      'Bearer a1',
      'Bearer a2',
      'Bearer a2',
      'Bearer a2',
    ]);
    level.dispose();
  });

  it('401 на запрос, ушедший до обновления, — повтор с новой сессией без второго обновления', async () => {
    const manual = manualTransport();
    const late = deferred<number>();
    const net = fakeFetch((request) => {
      if (request.url.endsWith('/slow') && request.headers.get('Authorization') === 'Bearer a1') {
        return late.promise;
      }
      return request.headers.get('Authorization') === 'Bearer a2' ? 200 : 401;
    });
    const level = auth({ transport: manual.transport }, { fetch: net.fetch });
    await signIn(level, manual);
    const slow = level.fetch('/api/slow');
    const fast = level.fetch('/api/fast');
    await vi.waitFor(() => expect(manual.refresh).toHaveLength(1));
    manual.refresh[0]!.resolve({ session: sessionOf('a2') });
    expect((await fast).status).toBe(200);
    late.resolve(401);
    expect((await slow).status).toBe(200);
    expect(manual.refresh).toHaveLength(1);
    level.dispose();
  });

  it('обновление не удалось — ответ 401 без повтора; без transport.refresh 401 завершает вход', async () => {
    const manual = manualTransport();
    const net = fakeFetch(() => 401);
    const level = auth({ transport: manual.transport }, { fetch: net.fetch });
    await signIn(level, manual);
    const response = level.fetch('/api/orders');
    await vi.waitFor(() => expect(manual.refresh).toHaveLength(1));
    manual.refresh[0]!.reject(new Error('revoked'));
    expect((await response).status).toBe(401);
    expect(net.requests).toHaveLength(1);
    expect(level.status.value).toBe('anonymous');
    level.dispose();

    const plain = manualTransport({ refresh: false });
    const plainNet = fakeFetch(() => 401);
    const cookie = auth({ transport: plain.transport }, { fetch: plainNet.fetch });
    await signIn(cookie, plain);
    expect((await cookie.fetch('/api/orders')).status).toBe(401);
    expect(plainNet.requests).toHaveLength(1);
    expect(cookie.status.value).toBe('anonymous');
    expect(cookie.error.value).toBeNull();
    cookie.dispose();
  });

  it('401 после выхода во время запроса — ответ как есть', async () => {
    const manual = manualTransport();
    const answer = deferred<number>();
    const net = fakeFetch(() => answer.promise);
    const level = auth({ transport: manual.transport }, { fetch: net.fetch });
    await signIn(level, manual);
    const response = level.fetch('/api/orders');
    await vi.waitFor(() => expect(net.requests).toHaveLength(1));
    void level.logout();
    answer.resolve(401);
    expect((await response).status).toBe(401);
    expect(manual.refresh).toHaveLength(0);
    level.dispose();
  });

  it('без origins чужой источник токен не получает', async () => {
    const manual = manualTransport();
    const net = fakeFetch();
    const level = auth({ transport: manual.transport }, { fetch: net.fetch });
    await signIn(level, manual);
    await level.fetch('https://api.example.com/v1/me');
    expect(net.requests[0]!.headers.get('Authorization')).toBeNull();
    level.dispose();
  });

  it('запрос-объект с телом: каждая отправка — своя копия, повтор читает тело заново', async () => {
    const manual = manualTransport();
    const bodies: string[] = [];
    const net = fakeFetch(async (request) => {
      bodies.push(await request.text());
      return request.headers.get('Authorization') === 'Bearer a2' ? 200 : 401;
    });
    const level = auth(
      { transport: manual.transport, origins: ['https://api.example.com'] },
      { fetch: net.fetch }
    );
    await signIn(level, manual);
    const request = new Request('https://api.example.com/orders', {
      method: 'POST',
      body: 'order',
      headers: { 'X-Trace': '1' },
    });
    const response = level.fetch(request);
    await vi.waitFor(() => expect(manual.refresh).toHaveLength(1));
    manual.refresh[0]!.resolve({ session: sessionOf('a2') });
    expect((await response).status).toBe(200);
    expect(bodies).toEqual(['order', 'order']);
    expect(net.requests[1]!.headers.get('X-Trace')).toBe('1');
    level.dispose();
  });

  it('запрос во время восстановления ждёт его конца и уходит с восстановленной сессией', async () => {
    const manual = manualTransport({ restore: true });
    const net = fakeFetch();
    const level = auth({ transport: manual.transport }, { fetch: net.fetch });
    const response = level.fetch('/api/orders');
    await flushMicrotasks(5);
    expect(net.requests).toHaveLength(0);
    manual.restore[0]!.resolve({ session: sessionOf('r1'), user: ANN });
    await response;
    expect(net.requests[0]!.headers.get('Authorization')).toBe('Bearer r1');
    level.dispose();
  });
});

describe('auth — обновление заранее по часам окружения', () => {
  it('по expiresAt минус refreshBefore; новая сессия — новый таймер; выход снимает таймер', async () => {
    const clock = manualClock();
    const manual = manualTransport();
    const level = auth({ transport: manual.transport }, { clock });
    await signIn(level, manual, sessionOf('a1', 120_000));
    expect(clock.pending).toBe(1);

    clock.advance(89_999);
    expect(manual.refresh).toHaveLength(0);
    clock.advance(1);
    expect(manual.refresh).toHaveLength(1);
    expect(level.status.value).toBe('refreshing');
    manual.refresh[0]!.resolve({ session: sessionOf('a2', 300_000) });
    await flushMicrotasks(5);
    expect(level.session.value?.accessToken).toBe('a2');
    expect(clock.pending).toBe(1);
    clock.advance(180_000); // 270 000 = 300 000 − 30 000
    expect(manual.refresh).toHaveLength(2);
    manual.refresh[1]!.resolve({ session: sessionOf('a3') }); // без срока — без таймера
    await flushMicrotasks(5);
    expect(clock.pending).toBe(0);

    await signIn(level, manual, sessionOf('b1', 400_000));
    expect(clock.pending).toBe(1);
    void level.logout();
    expect(clock.pending).toBe(0);
    level.dispose();
  });

  it('короткая сессия — не раньше половины срока; refreshBefore задаёт запас', async () => {
    const clock = manualClock();
    const manual = manualTransport();
    const level = auth({ transport: manual.transport, refreshBefore: 5_000 }, { clock });
    await signIn(level, manual, sessionOf('a1', 8_000));
    clock.advance(3_999);
    expect(manual.refresh).toHaveLength(0);
    clock.advance(1); // max(8 000 − 5 000, 4 000) = 4 000
    expect(manual.refresh).toHaveLength(1);
    level.dispose();
    expect(clock.pending).toBe(0);
  });

  it('без transport.refresh истёкшая сессия завершает вход', async () => {
    const clock = manualClock();
    const manual = manualTransport({ refresh: false });
    const level = auth({ transport: manual.transport }, { clock });
    await signIn(level, manual, sessionOf('a1', 60_000));
    clock.advance(59_999);
    expect(level.status.value).toBe('authenticated');
    clock.advance(1);
    expect(level.status.value).toBe('anonymous');
    expect(level.user.value).toBeNull();
    // Сессия кончилась сама: сервер и другие вкладки не оповещаются.
    expect(manual.logout).toHaveLength(0);
    expect(FakeChannel.sent).toEqual([]);
    level.dispose();
  });

  it('сессия на месяц на системных часах: ни шквала обновлений, ни выхода сразу после входа', async () => {
    // Таймеры vitest, как и среда, ставят 1 мс вместо задержки дольше 2^31 − 1 мс.
    vi.useFakeTimers({ now: 0 });
    try {
      const month = 30 * 24 * 60 * 60 * 1000;
      const manual = manualTransport();
      const level = auth({ transport: manual.transport });
      await signIn(level, manual, sessionOf('a1', month));
      vi.advanceTimersByTime(200);
      expect(manual.refresh).toHaveLength(0);
      vi.advanceTimersByTime(month - 30_000 - 201);
      expect(manual.refresh).toHaveLength(0);
      vi.advanceTimersByTime(1);
      expect(manual.refresh).toHaveLength(1);
      level.dispose();

      const plain = manualTransport({ refresh: false });
      const cookie = auth({ transport: plain.transport });
      await signIn(cookie, plain, sessionOf('b1', Date.now() + month));
      vi.advanceTimersByTime(30);
      expect(cookie.status.value).toBe('authenticated');
      vi.advanceTimersByTime(month - 31);
      expect(cookie.status.value).toBe('authenticated');
      vi.advanceTimersByTime(1);
      expect(cookie.status.value).toBe('anonymous');
      cookie.dispose();
    } finally {
      vi.useRealTimers();
    }
  });

  it('сессия, истёкшая по часам клиента уже при получении, — без таймера: срок проверяет сервер', async () => {
    const clock = manualClock();
    clock.advance(600_000); // часы клиента впереди сервера
    const manual = manualTransport();
    const level = auth({ transport: manual.transport }, { clock });
    await signIn(level, manual, sessionOf('a1', 300_000));
    expect(clock.pending).toBe(0);
    expect(manual.refresh).toHaveLength(0);
    expect(level.status.value).toBe('authenticated');
    level.dispose();

    const plain = manualTransport({ refresh: false });
    const cookie = auth({ transport: plain.transport }, { clock });
    await signIn(cookie, plain, sessionOf('b1', 300_000));
    expect(clock.pending).toBe(0);
    expect(cookie.status.value).toBe('authenticated');
    cookie.dispose();
  });

  it('на сервере таймеров нет: часы окружения не трогаются', async () => {
    const clock = manualClock();
    const manual = manualTransport({ restore: true });
    const level = auth({ transport: manual.transport }, { ssr: true, clock });
    manual.restore[0]!.resolve({ session: sessionOf('a1', 60_000), user: ANN });
    await level.ready;
    expect(level.status.value).toBe('authenticated');
    expect(clock.pending).toBe(0);
    expect(FakeChannel.open.size).toBe(0);
    level.dispose();
  });
});

describe('auth — вкладки (BroadcastChannel)', () => {
  it('выход в одной вкладке разлогинивает другую; по каналу идёт только событие', async () => {
    const first = manualTransport();
    const second = manualTransport();
    const tabA = auth({ transport: first.transport });
    const tabB = auth({ transport: second.transport });
    await signIn(tabA, first);
    await signIn(tabB, second);

    void tabA.logout();
    await flushMicrotasks();
    expect(tabB.status.value).toBe('anonymous');
    expect(tabB.user.value).toBeNull();
    expect(FakeChannel.sent).toEqual(['logout']);
    // Вторая вкладка не оповещает сервер и не пересылает выход дальше.
    expect(second.logout).toHaveLength(0);
    expect(first.logout).toHaveLength(1);
    tabA.dispose();
    tabB.dispose();
  });

  it('вход в другой вкладке выход не прерывает; чужое сообщение ничего не меняет', async () => {
    const first = manualTransport();
    const second = manualTransport();
    const tabA = auth({ transport: first.transport });
    const tabB = auth({ transport: second.transport });
    await signIn(tabA, first);
    const login = tabB.login(CREDENTIALS);
    void tabA.logout();
    await flushMicrotasks();
    expect(tabB.status.value).toBe('authenticating');
    second.login[0]!.resolve({ session: sessionOf('b1'), user: BOB });
    await login;
    expect(tabB.status.value).toBe('authenticated');

    [...FakeChannel.open][0]!.postMessage('hello');
    await flushMicrotasks();
    expect(tabB.status.value).toBe('authenticated');
    tabA.dispose();
    tabB.dispose();
  });

  it('свой канал по имени; channel: null — без канала; снятие закрывает канал', () => {
    const manual = manualTransport();
    const named = auth({ transport: manual.transport, channel: 'acme.auth' });
    expect([...FakeChannel.open].map((channel) => channel.name)).toEqual(['acme.auth']);
    named.dispose();
    expect(FakeChannel.open.size).toBe(0);

    const silent = auth({ transport: manual.transport, channel: null });
    expect(FakeChannel.open.size).toBe(0);
    silent.dispose();

    // Платформа без BroadcastChannel — уровень работает без синхронизации.
    vi.stubGlobal('BroadcastChannel', undefined);
    const bare = auth({ transport: manual.transport });
    expect(bare.status.value).toBe('anonymous');
    bare.dispose();
  });
});

describe('auth — приложение: восстановление на сервере, снимок и гидратация', () => {
  /** Приложение сервера: восстановление сессии по cookie запроса через сеть окружения. */
  async function serverSnapshot(
    result: AuthResult<User> | null,
    bound = false
  ): Promise<{ snapshot: AppSnapshot; fetch: typeof globalThis.fetch; restore: unknown[] }> {
    const net = fakeFetch();
    const restore: unknown[] = [];
    const transport: AuthTransport<User, Credentials> = {
      login: () => Promise.reject(new Error('not on server')),
      async restore(call) {
        restore.push(call);
        await call.fetch('/api/auth/session', { signal: call.signal });
        return result;
      },
    };
    const server = bound
      ? createApp({
          model: { user: nullable<User>(null) },
          levels: (model) => ({ auth: authLevel<User>({ transport, user: model.$.user }) }),
          env: { ssr: true, fetch: net.fetch },
        })
      : createApp({
          levels: () => ({ auth: authLevel<User>({ transport }) }),
          env: { ssr: true, fetch: net.fetch },
        });
    expect(server.auth.status.value).toBe('restoring');
    await server.ready;
    await server.auth.ready;
    const snapshot = server.snapshot({ for: 'ssr' });
    if (result) {
      expect(server.snapshot({ for: 'devtools' }).levels?.auth?.session).toEqual(result.session);
    }
    server.dispose();
    return { snapshot, fetch: net.fetch, restore };
  }

  it('сервер: восстановление — первая загрузка с сетью запроса; app.ready и auth.ready его ждут', async () => {
    const { snapshot, fetch, restore } = await serverSnapshot({
      session: sessionOf('secret-token'),
      user: ANN,
    });
    expect(restore).toHaveLength(1);
    expect((restore[0] as { fetch: unknown }).fetch).toBe(fetch);
    // Снимок SSR: пользователь и признак входа, без сессии и токенов.
    expect(snapshot.levels?.auth).toEqual({ status: 'authenticated', user: ANN });
    expect(JSON.stringify(snapshot)).not.toContain('secret-token');
  });

  it('клиент: пользователь и статус из снимка, сессия восстанавливается при старте без restoring', async () => {
    const { snapshot } = await serverSnapshot({ session: sessionOf('s1'), user: ANN });
    const manual = manualTransport({ restore: true });
    const net = fakeFetch();
    const client = createApp({
      levels: () => ({ auth: authLevel<User, Credentials>({ transport: manual.transport }) }),
      initialState: snapshot,
      env: { fetch: net.fetch },
    });
    expect(client.auth.status.value).toBe('authenticated');
    expect(client.auth.user.value).toEqual(ANN);
    expect(client.auth.session.value).toBeNull();
    expect(client.auth.pending.value).toBe(false);
    expect(manual.restore).toHaveLength(0); // до старта — ничего

    let ready = false;
    void client.auth.ready.then(() => (ready = true));
    const response = client.auth.fetch('/api/orders');
    client.start();
    expect(manual.restore).toHaveLength(1);
    expect(client.auth.status.value).toBe('authenticated');
    expect(client.auth.pending.value).toBe(true);
    await flushMicrotasks(5);
    expect(ready).toBe(false);
    expect(net.requests).toHaveLength(0);

    manual.restore[0]!.resolve({ session: sessionOf('c1') });
    await response;
    expect(ready).toBe(true);
    expect(client.auth.session.value).toEqual(sessionOf('c1'));
    expect(client.auth.user.value).toEqual(ANN); // ответ без пользователя — из снимка
    expect(net.requests[0]!.headers.get('Authorization')).toBe('Bearer c1');
    client.dispose();
  });

  it('клиент: восстановление вернуло null — вход завершается; без restore — ready сразу', async () => {
    const { snapshot } = await serverSnapshot({ session: sessionOf('s1'), user: ANN });
    const manual = manualTransport({ restore: true });
    const client = createApp({
      levels: () => ({ auth: authLevel<User, Credentials>({ transport: manual.transport }) }),
      initialState: snapshot,
    });
    client.start();
    manual.restore[0]!.resolve(null);
    await client.auth.ready;
    expect(client.auth.status.value).toBe('anonymous');
    expect(client.auth.user.value).toBeNull();
    client.dispose();

    // Сессия только в cookie: статус из снимка, запросы без заголовка, ready выполнен.
    const cookieOnly = manualTransport();
    const net = fakeFetch();
    const plain = createApp({
      levels: () => ({ auth: authLevel<User, Credentials>({ transport: cookieOnly.transport }) }),
      initialState: snapshot,
      env: { fetch: net.fetch },
    });
    await plain.auth.ready;
    expect(plain.auth.status.value).toBe('authenticated');
    await plain.auth.fetch('/api/orders');
    expect(net.requests[0]!.headers.get('Authorization')).toBeNull();
    // Выход оповещает сервер и без сессии в памяти: cookie отзывает сервер.
    void plain.auth.logout();
    await flushMicrotasks();
    expect(cookieOnly.calls.at(-1)).toMatchObject({ method: 'logout', args: [null, {}] });
    plain.dispose();
  });

  it('сервер без входа: снимок anonymous; вход без пользователя остаётся входом после гидратации', async () => {
    const { snapshot } = await serverSnapshot(null);
    expect(snapshot.levels?.auth).toEqual({ status: 'anonymous', user: null });

    const { snapshot: signedIn } = await serverSnapshot({ session: sessionOf('s1') });
    expect(signedIn.levels?.auth).toEqual({ status: 'authenticated', user: null });
    const client = createApp({
      levels: () => ({ auth: authLevel({ transport: manualTransport().transport }) }),
      initialState: signedIn,
    });
    expect(client.auth.status.value).toBe('authenticated');
    expect(client.auth.isAuthenticated.value).toBe(true);
    client.dispose();
  });

  it('снимок посреди восстановления — restoring до конца восстановления на клиенте', async () => {
    const pending = deferred<AuthResult<User> | null>();
    const server = createApp({
      levels: () => ({
        auth: authLevel<User>({
          transport: {
            login: () => Promise.reject(new Error('x')),
            restore: () => pending.promise,
          },
        }),
      }),
      env: { ssr: true },
    });
    const snapshot = server.snapshot();
    expect(snapshot.levels?.auth).toEqual({ status: 'restoring', user: null });
    server.dispose();

    const manual = manualTransport({ restore: true });
    const client = createApp({
      levels: () => ({ auth: authLevel<User, Credentials>({ transport: manual.transport }) }),
      initialState: snapshot,
    });
    expect(client.auth.status.value).toBe('restoring');
    client.start();
    manual.restore[0]!.resolve({ session: sessionOf('c1'), user: ANN });
    await client.auth.ready;
    expect(client.auth.status.value).toBe('authenticated');
    client.dispose();

    // Транспорт клиента без restore — восстанавливать нечем: anonymous, а не вечный restoring.
    const plain = createApp({
      levels: () => ({ auth: authLevel({ transport: manualTransport().transport }) }),
      initialState: snapshot,
    });
    expect(plain.auth.status.value).toBe('anonymous');
    plain.dispose();
  });

  it('промежуточный статус сервера на клиенте — признак входа', () => {
    const statuses: Record<string, AuthStatus> = {
      refreshing: 'authenticated',
      authenticating: 'anonymous',
      unknown: 'anonymous',
    };
    for (const [raw, expected] of Object.entries(statuses)) {
      const client = createApp({
        levels: () => ({ auth: authLevel({ transport: manualTransport().transport }) }),
        initialState: { v: 1, levels: { auth: { status: raw, user: null } } },
      });
      expect(client.auth.status.value).toBe(expected);
      client.dispose();
    }
  });

  it('пользователь в поле nullable() модели: в снимке модели, вход и выход пишут в поле', async () => {
    const { snapshot } = await serverSnapshot({ session: sessionOf('s1'), user: ANN }, true);
    expect(snapshot.levels?.auth).toEqual({ status: 'authenticated' });
    expect(snapshot.model).toEqual({ user: ANN });

    const manual = manualTransport({ restore: true });
    const client = createApp({
      model: { user: nullable<User>(null) },
      levels: (model) => ({
        auth: authLevel<User, Credentials>({ transport: manual.transport, user: model.$.user }),
      }),
      initialState: snapshot,
    });
    expect(client.auth.user.value).toEqual(ANN);
    expect(client.model.user).toEqual(ANN);
    client.start();
    manual.restore[0]!.resolve({ session: sessionOf('c1'), user: BOB });
    await client.auth.ready;
    expect(client.model.user).toEqual(BOB);
    // Поле nullable() собрало группу: у пользователя появились сигналы полей.
    const fields = client.model.$.user as unknown as { name?: { value: string } };
    expect(fields.name?.value).toBe('Bob');

    void client.auth.logout();
    expect(client.model.user).toBeNull();
    expect(client.auth.user.value).toBeNull();
    client.dispose();
  });

  it('привязка к группе, массиву, полю opaque() и сигналу не с null — ошибка разработки', () => {
    const model = createModel({
      profile: { name: '' },
      tags: [] as string[],
      me: opaque<User>({ ...ANN }),
      leaf: null as User | null,
      started: nullable<User>(() => ({ id: 0, name: '' }), ANN),
    });
    const transport = manualTransport().transport;
    const bindTo = (user: unknown): TestAuth =>
      createLevel(authLevel<User, Credentials>({ transport, user: user as never }));
    expect(() => bindTo(model.$.profile)).toThrowError(/группе/);
    expect(() => bindTo(model.$.tags)).toThrowError(/массиву/);
    expect(() => bindTo(model.$.me)).toThrowError(/полю opaque\(\) «me»: оно начато с объекта/);
    expect(() => bindTo(signal(ANN))).toThrowError(/сигналу, начатому не с null/);

    // Поле, начатое с null, и поле nullable() — и с пользователем.
    bindTo(model.$.leaf).dispose();
    bindTo(model.$.started).dispose();
    bindTo(signal(null)).dispose();
    // Лист, начатый с null, проходит и с пользователем внутри: значение его не отвергает.
    model.leaf = BOB;
    const level = bindTo(model.$.leaf);
    void level.logout();
    expect(model.leaf).toBeNull();
    level.dispose();

    // В production проверки нет: она — подсказка разработчику, сборщик её вырезает.
    vi.stubEnv('NODE_ENV', 'production');
    try {
      bindTo(model.$.profile).dispose();
      bindTo(model.$.me).dispose();
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it('гидратация поля, начатого с null: пользователь с сервера в поле — привязка не ошибка', async () => {
    const net = fakeFetch();
    const transport: AuthTransport<User, Credentials> = {
      login: () => Promise.reject(new Error('not on server')),
      restore: async () => ({ session: sessionOf('s1'), user: ANN }),
    };
    const define = (env: Partial<AppEnv>, initialState?: AppSnapshot) =>
      createApp({
        model: { user: null as User | null },
        levels: (model) => ({
          auth: authLevel<User, Credentials>({ transport, user: model.$.user }),
        }),
        env,
        initialState,
      });
    const server = define({ ssr: true, fetch: net.fetch });
    await server.auth.ready;
    const snapshot = server.snapshot({ for: 'ssr' });
    server.dispose();
    expect(snapshot.model).toEqual({ user: ANN });

    const client = define({ fetch: net.fetch }, snapshot);
    expect(client.auth.user.value).toEqual(ANN);
    void client.auth.logout();
    expect(client.model.user).toBeNull();
    client.dispose();
  });

  it('settled() ждёт выхода на сервере; createAuth — то же вне приложения', async () => {
    const manual = manualTransport();
    const app = createApp({
      levels: () => ({ auth: authLevel<User, Credentials>({ transport: manual.transport }) }),
    });
    await signIn(app.auth as TestAuth, manual);
    void app.auth.logout();
    let settled = false;
    const waiting = app.settled().then(() => (settled = true));
    await flushMicrotasks(10);
    expect(settled).toBe(false);
    manual.logout[0]!.resolve();
    await waiting;
    app.dispose();

    const standalone = createAuth<User, Credentials>({ transport: manual.transport });
    expect(standalone.status.value).toBe('anonymous');
    standalone.dispose();
  });
});
