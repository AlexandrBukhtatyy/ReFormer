/**
 * `@reformer/core/app` — состояние приложения на модели: набор для своих уровней.
 *
 * - `defineLevel({ id, deps?, provides?, setup })` — определение уровня: чистый `setup`, первая
 *   загрузка в `ctx.onLoad` (и на сервере, и на клиенте) и клиентская часть в `ctx.onStart`.
 *   Определение — токен зависимости; `xxxLevel(options)` и `xxxLevel.with(deps, options)` дают
 *   спецификацию.
 * - `createLevel(spec, { deps?, env? })` — уровень вне приложения: собирается и сразу стартует.
 * - `defineToken<F>('scope/name@major')` и `optional(token)` — абстрактный токен лица и
 *   необязательная зависимость. Токены сравниваются по ключу.
 * - `persistSignal(ctx, signal, key, parse, options?)` — помнить сигнал уровня в хранилище.
 *   Отдельная функция, а не метод контекста: её код грузят только уровни, которые что-то помнят.
 * - `webStorage()` и `StorageAdapter` — хранилище для `persistSignal` и окружения.
 *
 * Хелперы контекста `setup`: `bind`, `owned`, `adapter`, `state`, `command`, `target`,
 * `onStart`, `onLoad`, `track`, `settle`, `onDispose` — см. {@link LevelContext}.
 *
 * @group Levels
 * @module app
 */

export { defineLevel, createLevel } from '../levels/define-level';
export type { LevelDef, LevelSpec } from '../levels/define-level';
export type { LevelContext, LevelError, LevelErrorCode, LevelLoad } from '../levels/context';
export { defineToken, optional } from '../levels/token';
export type { DepsMap, FaceOf, Optional, ResolvedDeps, Token } from '../levels/token';
export type { AppEnv, Clock } from '../levels/env';
export { persistSignal } from '../levels/persist-signal';
export type { PersistSignalOptions } from '../levels/persist-signal';
export { webStorage } from '../levels/storage';
export type { StorageAdapter } from '../levels/storage';
