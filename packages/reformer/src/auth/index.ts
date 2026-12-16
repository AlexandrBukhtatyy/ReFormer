/**
 * `@reformer/core/auth` — уровень входа над моделью приложения.
 *
 * - `authLevel(options)` — определение уровня для приложения (`@reformer/core/app`): статус входа,
 *   пользователь, сессия, `ready`, команды `login`/`logout`/`refresh` и `fetch` от имени
 *   пользователя (`Authorization: Bearer`, 401 → одно общее обновление → повтор). `createAuth` —
 *   оно же вне приложения.
 * - `httpAuth(base)` — транспорт по HTTP: `POST /login`, `/refresh`, `/logout`, `GET /session`.
 * - `AuthToken` — токен уровня (ключ `reformer/auth@1`): зависимость прав, маршрутизатора и
 *   микрофронтендов (`optional(AuthToken)`) без кода уровня.
 *
 * Токены сессии живут только в памяти: в снимок SSR уходят пользователь и признак входа. Сессия
 * восстанавливается транспортом (`restore`) — на сервере с cookie запроса, на клиенте при старте;
 * выход в одной вкладке разлогинивает остальные (`BroadcastChannel`).
 *
 * @group Auth
 * @module auth
 */

export { authLevel, createAuth } from './create-auth';
export type { AuthLevel, AuthOptions } from './create-auth';
export { httpAuth } from './http-auth';
export type { AuthHttpError, HttpAuthOptions } from './http-auth';
export { AuthToken } from './token';
export type {
  AuthCall,
  AuthResult,
  AuthSession,
  AuthState,
  AuthStatus,
  AuthTransport,
} from './token';
