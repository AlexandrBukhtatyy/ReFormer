/**
 * Транспорт входа по HTTP: протокол из четырёх адресов под общей базой.
 *
 * @module auth/http-auth
 */

import type { AuthCall, AuthResult, AuthSession, AuthTransport } from './token';

/**
 * Настройки {@link httpAuth}.
 *
 * @group Auth
 */
export interface HttpAuthOptions {
  /** Заголовки каждого запроса: защита от CSRF, версия API. */
  headers?: HeadersInit;
  /** Отправка cookie. По умолчанию `'include'`: сессия обновляется по cookie с `HttpOnly`. */
  credentials?: RequestCredentials;
}

/**
 * Отказ сервера {@link httpAuth}: ответ не `2xx`.
 *
 * @group Auth
 */
export interface AuthHttpError extends Error {
  /** Код ответа: `401` — неверные данные входа или сессия отозвана. */
  readonly status: number;
}

/**
 * Транспорт входа по HTTP.
 *
 * Протокол (все запросы — через `call.fetch` с сигналом отмены и `credentials`):
 *
 * - `login` — `POST {base}/login`, тело — данные входа; ответ `200` и `{ session, user? }`;
 * - `refresh` — `POST {base}/refresh`, тело — `{ refreshToken? }`; ответ `200` и
 *   `{ session, user? }`;
 * - `logout` — `POST {base}/logout`, тело — `{ refreshToken? }`; ответ — любой `2xx`;
 * - `restore` — `GET {base}/session`; ответ `200` и `{ session, user? }`, а `204` или `401` —
 *   никто не вошёл.
 *
 * Тело запросов `POST` — JSON с `Content-Type: application/json`: такой запрос с чужого сайта
 * браузер не отправит без предварительной проверки CORS, поэтому форма злоумышленника не вызовет
 * вход, обновление или выход от имени пользователя. `refreshToken` уходит, только если он в сессии
 * (обновление без cookie); при обновлении по cookie с `HttpOnly` тело — `{}`. Ответ не `2xx` (и
 * кроме `401` у `restore`) — отказ {@link AuthHttpError} с кодом ответа.
 *
 * @typeParam User - Пользователь.
 * @typeParam Credentials - Данные входа.
 * @typeParam Session - Сессия.
 * @param base - База адресов: `'/api/auth'`.
 * @param options - Заголовки и отправка cookie.
 * @returns Транспорт для `authLevel({ transport })`.
 *
 * @example
 * ```typescript
 * import { authLevel, httpAuth } from '@reformer/core/auth';
 *
 * const auth = authLevel<User, { email: string; password: string }>({
 *   transport: httpAuth('/api/auth', { headers: { 'X-Requested-With': 'fetch' } }),
 * });
 * ```
 *
 * @group Auth
 */
export function httpAuth<
  User = unknown,
  Credentials = unknown,
  Session extends AuthSession = AuthSession,
>(base: string, options: HttpAuthOptions = {}): AuthTransport<User, Credentials, Session> {
  const send = async (path: string, call: AuthCall, body?: unknown): Promise<Response> => {
    const headers = new Headers(options.headers);
    if (body !== undefined) headers.set('Content-Type', 'application/json');
    const response = await call.fetch(base + path, {
      method: body === undefined ? 'GET' : 'POST',
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
      credentials: options.credentials ?? 'include',
      signal: call.signal,
    });
    if (!response.ok && !(body === undefined && response.status === 401)) {
      throw Object.assign(new Error(`[@reformer/core/auth] ${path}: ${response.status}`), {
        status: response.status,
      }) as AuthHttpError;
    }
    return response;
  };
  const result = (response: Response): Promise<AuthResult<User, Session>> =>
    response.json() as Promise<AuthResult<User, Session>>;
  const token = (session: Session | null) => ({ refreshToken: session?.refreshToken });

  return {
    login: async (credentials, call) => result(await send('/login', call, credentials ?? {})),
    refresh: async (session, call) => result(await send('/refresh', call, token(session))),
    logout: async (session, call) => void (await send('/logout', call, token(session))),
    async restore(call) {
      const response = await send('/session', call);
      return response.ok && response.status !== 204 ? result(response) : null;
    },
  };
}
