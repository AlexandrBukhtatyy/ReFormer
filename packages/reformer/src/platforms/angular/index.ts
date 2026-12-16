/**
 * Модуль `platforms/angular` — привязка ядра к Angular. Состав отдаёт вход
 * `@reformer/core/angular` (`src/angular.ts`).
 *
 * Правила моста:
 *
 * - `@angular/*` — единственный фреймворк, который здесь импортируется (граница в
 *   `eslint.config.js`); только функции рантайма — без компонентов и директив: декларации Ivy Vite
 *   не выпускает;
 * - значения рантайма ядра — только голым спецификатором входа (`@reformer/core/app`,
 *   `@reformer/core/signals`, `@reformer/core/model`); относительный импорт за пределы
 *   `platforms/angular` разрешён только для типов: они стираются при сборке;
 * - сообщения разработчику — за веткой разработки (`canReadNodeEnvironment` из
 *   `platforms/environment`), в production — коротко.
 *
 * @group Platforms
 * @module platforms/angular
 */

export {};
