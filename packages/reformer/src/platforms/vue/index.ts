/**
 * Модуль `platforms/vue` — привязка ядра к Vue. Состав отдаёт вход `@reformer/core/vue`
 * (`src/vue.ts`).
 *
 * Правила моста:
 *
 * - `vue` — единственный фреймворк, который здесь импортируется (граница в `eslint.config.js`);
 * - значения рантайма ядра — только голым спецификатором входа (`@reformer/core/app`,
 *   `@reformer/core/signals`, `@reformer/core/model`); относительный импорт за пределы
 *   `platforms/vue` разрешён только для типов: они стираются при сборке;
 * - сообщения разработчику — за веткой разработки (`canReadNodeEnvironment` из
 *   `platforms/environment`), в production — коротко.
 *
 * @group Platforms
 * @module platforms/vue
 */

export {};
