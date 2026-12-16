/**
 * `httpAuth(base)` — транспорт входа по HTTP: четыре адреса под общей базой.
 *
 * Протокол: `POST {base}/login`, `POST {base}/refresh`, `POST {base}/logout` с JSON-телом и
 * `GET {base}/session`; все запросы — через сеть вызова с сигналом отмены и cookie. Ответ не `2xx`
 * — отказ с кодом; у восстановления `204` и `401` — «никто не вошёл».
 */

import { describe, expect, it, vi } from 'vitest';
import { httpAuth, type AuthCall, type AuthHttpError } from '../../src/auth/index';

/** Сеть вызова: ответ по адресу, запросы записываются. */
function callWith(answer: (url: string) => Response): AuthCall & {
  readonly sent: { url: string; init: RequestInit }[];
} {
  const sent: { url: string; init: RequestInit }[] = [];
  const fetch = vi.fn(async (url: RequestInfo | URL, init?: RequestInit) => {
    sent.push({ url: String(url), init: init ?? {} });
    return answer(String(url));
  });
  return { signal: new AbortController().signal, fetch: fetch as typeof globalThis.fetch, sent };
}

const json = (body: unknown, status = 200): Response =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

const RESULT = { session: { accessToken: 'a1', expiresAt: 1000 }, user: { id: 1 } };

describe('httpAuth', () => {
  it('login — POST {base}/login с JSON-телом, cookie и сигналом отмены', async () => {
    const transport = httpAuth('/api/auth', { headers: { 'X-Requested-With': 'fetch' } });
    const call = callWith(() => json(RESULT));
    await expect(transport.login({ login: 'ann', password: 'secret' }, call)).resolves.toEqual(
      RESULT
    );
    const [{ url, init }] = call.sent;
    expect(url).toBe('/api/auth/login');
    expect(init.method).toBe('POST');
    expect(init.body).toBe(JSON.stringify({ login: 'ann', password: 'secret' }));
    expect(init.credentials).toBe('include');
    expect(init.signal).toBe(call.signal);
    const headers = new Headers(init.headers);
    expect(headers.get('Content-Type')).toBe('application/json');
    expect(headers.get('X-Requested-With')).toBe('fetch');

    // Данных входа нет (вход по cookie внешнего провайдера) — тело {}.
    const empty = callWith(() => json(RESULT));
    await transport.login(undefined, empty);
    expect(empty.sent[0]!.init.body).toBe('{}');
  });

  it('refresh и logout — токен обновления в теле, только если он в сессии', async () => {
    const transport = httpAuth('/auth', { credentials: 'same-origin' });
    const call = callWith((url) => (url.endsWith('/logout') ? new Response(null) : json(RESULT)));
    await expect(transport.refresh!({ refreshToken: 'r1' }, call)).resolves.toEqual(RESULT);
    await transport.refresh!({ accessToken: 'a1' }, call);
    await expect(transport.logout!({ refreshToken: 'r1' }, call)).resolves.toBeUndefined();
    await transport.logout!(null, call);
    expect(call.sent.map(({ url, init }) => [url, init.method, init.body])).toEqual([
      ['/auth/refresh', 'POST', '{"refreshToken":"r1"}'],
      ['/auth/refresh', 'POST', '{}'],
      ['/auth/logout', 'POST', '{"refreshToken":"r1"}'],
      ['/auth/logout', 'POST', '{}'],
    ]);
    expect(call.sent.every(({ init }) => init.credentials === 'same-origin')).toBe(true);
  });

  it('restore — GET {base}/session; 204 и 401 — никто не вошёл', async () => {
    const transport = httpAuth('/api/auth');
    const signedIn = callWith(() => json(RESULT));
    await expect(transport.restore!(signedIn)).resolves.toEqual(RESULT);
    expect(signedIn.sent[0]).toMatchObject({ url: '/api/auth/session', init: { method: 'GET' } });
    expect(signedIn.sent[0]!.init.body).toBeUndefined();
    expect(new Headers(signedIn.sent[0]!.init.headers).has('Content-Type')).toBe(false);

    await expect(
      transport.restore!(callWith(() => new Response(null, { status: 204 })))
    ).resolves.toBeNull();
    await expect(transport.restore!(callWith(() => json({}, 401)))).resolves.toBeNull();
  });

  it('ответ не 2xx — отказ AuthHttpError с кодом ответа', async () => {
    const transport = httpAuth('/api/auth');
    const failure = (status: number) => callWith(() => json({ error: 'x' }, status));
    const rejected = (await transport.login({}, failure(401)).then(
      () => undefined,
      (error: unknown) => error
    )) as AuthHttpError;
    expect(rejected).toBeInstanceOf(Error);
    expect(rejected.status).toBe(401);
    expect(rejected.message).toContain('/login');
    await expect(transport.refresh!({}, failure(403))).rejects.toMatchObject({ status: 403 });
    await expect(transport.logout!(null, failure(500))).rejects.toMatchObject({ status: 500 });
    // У восстановления отказ — только не 401: сервер недоступен, а не «никто не вошёл».
    await expect(transport.restore!(failure(503))).rejects.toMatchObject({ status: 503 });
  });
});
