/**
 * `@reformer/core/app` — состояние приложения на модели: контейнер приложения и набор для своих
 * уровней.
 *
 * - `createApp({ model, levels, rules, env, storageKey, initialState, start, plugins })` —
 *   приложение: модель, уровни над ней (лицо уровня — поле приложения: `app.theme`), правила
 *   между уровнями, зависимости по ключу токена (ошибки `MISSING_DEP`, `AMBIGUOUS_DEP`,
 *   `DUPLICATE_ID`, `CYCLE`, `RESERVED_KEY`, `ASYNC_SETUP`, `LEVEL_SETUP_FAILED`), общий
 *   жизненный цикл, снимок (`app.snapshot`) и гидратация (`initialState`, `app.hydrate`),
 *   локальные уровни (`app.create`, в две фазы — `app.prepare`), обзор (`app.inspect`), лицо по
 *   токену (`app.get`) и плагины с событиями команд (`AppPlugin`, `AppEvent`).
 * - `assertOwnRuntime(value, where)` — граница рантайма для своих привязок и точек монтирования
 *   микрофронтенда: объект другой копии ядра — `FOREIGN_RUNTIME`.
 * - `Register` — тип приложения для привязок фреймворков: `declare module '@reformer/core/app'`;
 *   `RegisteredApp` — тип из регистрации.
 *
 * Жизненный цикл приложения: сборка (`setup` уровней — чистый) → первая загрузка (`ctx.onLoad`:
 * на сервере сразу, на клиенте при первом старте) → клиентская часть (`ctx.onStart`, только на
 * клиенте) → снятие. Клиент без снимка стартует сам; со снимком — когда провайдер после
 * монтирования вызовет `app.start()` (счётчик: `StrictMode`, несколько провайдеров).
 *
 * Набор для своих уровней:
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
 * - `serializeSnapshot(snapshot, { id?, nonce? })` и `readSnapshot(id?)` — снимок приложения
 *   (`AppSnapshot`) с сервера на клиент в `<script>`; `encodeSnapshot` и `decodeSnapshot` — тот же
 *   формат для своего транспорта. Кодек сохраняет `Date`, `Map`, `Set`, `BigInt` и `undefined`.
 *
 * Хелперы контекста `setup`: `bind`, `owned`, `adapter`, `state`, `command`, `target`,
 * `onStart`, `onLoad`, `track`, `settle`, `onDispose` — см. {@link LevelContext}.
 *
 * @group Levels
 * @module app
 */

export { createApp } from './create-app';
export type {
  AppApi,
  AppEvent,
  AppEventSubscribe,
  AppFaces,
  AppInspection,
  AppLevelInspection,
  AppLevels,
  AppOptions,
  AppPlugin,
  AppSnapshot,
  AppState,
  LevelFaces,
  ModelValueOf,
  PreparedLevel,
  Register,
  RegisteredApp,
} from './types';
export type { CommandEvent } from '../levels/trace';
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
export { decodeSnapshot, encodeSnapshot, readSnapshot, serializeSnapshot } from './snapshot-codec';
export { assertOwnRuntime } from './runtime-check';
