/**
 * Демо приложения ReFormer: одно состояние `createApp` для хостов на React, Vue и Angular.
 *
 * - `createDemoApp(options)` — приложение: модель, тема, язык, вход, права, уведомления,
 *   маршрутизатор, таблица пользователей, отмена правок.
 * - Сценарии (`login`, `logout`, `deleteUser`, `editUser`) — чистые функции над приложением: хосты
 *   зовут их из обработчиков и только рисуют.
 * - `exposeApp(app)` — `window.__app` для e2e; `pageBase(pathname)` — база истории страницы хоста.
 */
export { createDemoApp, demoLocaleLoader } from './app';
export type { DemoApp, DemoAppOptions } from './app';
export { DemoAuthError, demoAuthTransport } from './auth-transport';
export type { DemoAuthOptions, DemoSession } from './auth-transport';
export { DEMO_ACCOUNTS, DEMO_USERS, PAGE_SIZE } from './data';
export type {
  DemoAccount,
  DemoCredentials,
  DemoLanguage,
  DemoRole,
  DemoSettings,
  DemoUser,
} from './data';
export { editsLevel } from './edits-level';
export type { EditsOptions } from './edits-level';
export { exposeApp } from './expose';
export { pageBase } from './page-base';
export { DEMO_LANGUAGES, DEMO_MESSAGES } from './messages';
export { DEMO_ROUTES, USER_SUBJECT, demoRules, pageCodec } from './routes';
export type { DemoRouteName } from './routes';
export {
  deleteUser,
  editUser,
  findUser,
  login,
  logout,
  setSearch,
  setSettings,
  userTarget,
  usersTarget,
} from './scenarios';
export type { DemoUserPatch } from './scenarios';
export {
  DEFAULT_STORAGE_KEY,
  SESSION_KEY,
  SETTINGS_KEY,
  memoryStorage,
  parseSettings,
  readStoredSettings,
} from './storage';
