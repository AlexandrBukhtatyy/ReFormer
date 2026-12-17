/**
 * Модуль `platforms/angular` — привязка ядра к Angular. Состав отдаёт вход
 * `@reformer/core/angular` (`src/angular.ts`).
 *
 * - сигналы ядра в сигналах Angular — {@link fromCoreSignal}, {@link injectCoreComputed};
 * - приложение `createApp` в DI — {@link provideReformerApp}, {@link injectApp};
 * - лицо уровня в шаблоне — {@link injectLevel}; локальный уровень компонента —
 *   {@link injectAppLevel};
 * - язык во время работы — {@link provideReformerLanguage}, {@link REFORMER_LANGUAGE}.
 *
 * Правила моста:
 *
 * - `@angular/*` — единственный фреймворк, который здесь импортируется (граница в
 *   `eslint.config.js`); только функции рантайма — без компонентов и директив: декларации Ivy Vite
 *   не выпускает;
 * - значения рантайма ядра — только голым спецификатором входа (`@reformer/core/app`,
 *   `@reformer/core/signals`, `@reformer/core/i18n`); относительный импорт за пределы
 *   `platforms/angular` разрешён только для типов: они стираются при сборке;
 * - сообщения разработчику — за веткой разработки (`canReadNodeEnvironment` из
 *   `platforms/environment`), в production — коротко.
 *
 * @group Platforms
 * @module platforms/angular
 */

export { fromCoreSignal, injectCoreComputed } from './signals';
export { injectApp, provideReformerApp } from './app';
export type { ReformerAppContext, ReformerAppOptions } from './app';
export { injectLevel } from './level';
export type { LevelSignals } from './level';
export { injectAppLevel } from './app-level';
export { REFORMER_LANGUAGE, provideReformerLanguage } from './language';
