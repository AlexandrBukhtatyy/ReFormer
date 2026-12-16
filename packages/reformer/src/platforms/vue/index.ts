/**
 * Модуль `platforms/vue` — привязка ядра к Vue. Состав отдаёт вход `@reformer/core/vue`
 * (`src/vue.ts`).
 *
 * - Мост сигналов: `useSignalValue`, `useCoreComputed` — значение из сигналов ядра как
 *   `shallowRef`; на сервере — одно чтение без подписки.
 * - Приложение `createApp`: `provideApp` и плагин `reformerPlugin` (контекст и старт после
 *   монтирования), `useApp`, `useLevel` (лицо уровня ссылками), `useAppLevel` (локальный уровень
 *   компонента).
 * - Язык: `provideLanguage` и `useI18n` — ручка перевода, которая следует за уровнем языка.
 *
 * Правила моста:
 *
 * - `vue` — единственный фреймворк, который здесь импортируется (граница в `eslint.config.js`);
 * - значения рантайма ядра — только голым спецификатором входа (`@reformer/core/app`,
 *   `@reformer/core/signals`, `@reformer/core/i18n`); относительный импорт за пределы
 *   `platforms/vue` разрешён только для типов: они стираются при сборке;
 * - сообщения разработчику — за веткой разработки (`canReadNodeEnvironment` из
 *   `platforms/environment`), в production — коротко.
 *
 * @group Platforms
 * @module platforms/vue
 */

export { useSignalValue, useCoreComputed } from './signals';
export { provideApp, reformerPlugin, useApp, useAppLevel } from './app';
export { useLevel } from './use-level';
export type { LevelRefs } from './use-level';
export { provideLanguage, useI18n } from './language';
