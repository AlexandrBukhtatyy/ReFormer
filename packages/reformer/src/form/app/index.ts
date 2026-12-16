/**
 * `@reformer/core/app/form` — форма как уровень приложения.
 *
 * - `formBundleLevel(config)` — сборка `createForm` в две фазы: чистый `setup` (модель, дерево
 *   схемы, ноды) и живая часть в `onStart` (поведение, синхронизация строк массивов, живая
 *   проверка). Спецификация для `app.create(spec, { key })`, привязок фреймворков и
 *   `createLevel`; лицо — бандл формы.
 *
 * Отдельный вход: корень пакета и `/app` от него не растут.
 *
 * @group Levels
 * @module app/form
 */

export { formBundleLevel } from './form-bundle-level';
export type { FormBundleLevel } from './form-bundle-level';
