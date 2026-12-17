/**
 * Запуск ремоута отдельно: своё приложение с уровнями, которые во встроенном режиме даёт хост, и
 * оболочка без фреймворка.
 */
export { STANDALONE_BASE, createStandaloneApp, standaloneRules, standaloneTransport } from './app';
export type { StandaloneApp, StandaloneAppOptions, StandaloneCredentials } from './app';
export { STANDALONE_LANGUAGES, STANDALONE_MESSAGES } from './messages';
export type { StandaloneLanguage } from './messages';
export { startStandalone } from './shell';
export type { StandaloneShellOptions } from './shell';
