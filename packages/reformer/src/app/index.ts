/**
 * `@reformer/core/app` — состояние приложения на модели: набор для своих уровней.
 *
 * - `defineLevel({ id, deps?, provides?, setup })` — определение уровня: чистый `setup` и
 *   клиентская часть в `ctx.onStart`. Определение — токен зависимости; `xxxLevel(options)` и
 *   `xxxLevel.with(deps, options)` дают спецификацию.
 * - `createLevel(spec, { deps?, env? })` — уровень вне приложения: собирается и сразу стартует.
 * - `defineToken<F>('scope/name@major')` и `optional(token)` — абстрактный токен лица и
 *   необязательная зависимость. Токены сравниваются по ключу.
 * - `webStorage()` и `StorageAdapter` — хранилище для `ctx.persist` и окружения.
 *
 * Хелперы контекста `setup`: `bind`, `owned`, `adapter`, `state`, `persist`, `command`, `target`,
 * `onStart`, `track`, `settle`, `onDispose` — см. {@link LevelContext}.
 *
 * @group Levels
 * @module app
 */

export { defineLevel, createLevel } from '../levels/define-level';
export type { LevelDef, LevelSpec } from '../levels/define-level';
export type { LevelContext, LevelError, LevelErrorCode } from '../levels/context';
export { defineToken, optional } from '../levels/token';
export type { DepsMap, FaceOf, Optional, ResolvedDeps, Token } from '../levels/token';
export type { AppEnv, Clock } from '../levels/env';
export { webStorage } from '../levels/storage';
export type { StorageAdapter } from '../levels/storage';
