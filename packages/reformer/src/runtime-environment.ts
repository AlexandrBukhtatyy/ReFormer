/**
 * Режим сборки там, где `process` может не быть.
 *
 * Ветки разработки ядра (предупреждения, заморозка снимков модели, проверки схемы) включает
 * выражение `process.env.NODE_ENV`. В приложении со сборщиком оно до исполнения не доживает:
 * сборщик подставляет на его место строку, и в production-сборке ветка вырезается целиком. Но
 * ядро, загруженное голым ESM (CDN, import map, Deno, часть сборок Angular), исполняет выражение
 * как есть — и без `process` получает `ReferenceError`, причём не при импорте, а посреди работы:
 * в `set` модели, в сборке формы, внутри `computed`.
 *
 * Проверка `typeof process` такую ветку не спасает. Сборщик подставляет строку на место
 * `process.env.NODE_ENV`, но сам `process` в браузер не приносит: в dev-сборке Vite и webpack 5
 * `typeof process` — `'undefined'`, и ветки разработки замолчали бы именно там, где они нужны.
 *
 * Поэтому каждая ветка разработки записывается двумя условиями — первое пробует чтение, второе
 * остаётся для сборщика:
 *
 * ```ts
 * if (canReadNodeEnvironment() && process.env.NODE_ENV !== 'production') {
 *   console.warn('…');
 * }
 * ```
 *
 * - {@link canReadNodeEnvironment} читает `process.env.NODE_ENV` под `try`. Чтение удаётся, если
 *   `process` есть (Node, SSR, тесты) либо сборщик подставил строку и в этом модуле. Без того и
 *   другого режим считается production, и второе условие не исполняется.
 * - Второе условие сборщик заменяет строкой: в production-сборке оно становится `false`. Вызов
 *   перед ним помечается комментарием `@__PURE__` (Rollup, esbuild, terser) — так минификатор
 *   вправе выбросить его, а с ним и всю ветку. Без пометки ветка с ранним `return` в esbuild
 *   осталась бы в бандле.
 *
 * Модуль внутренний: из входов пакета не экспортируется.
 *
 * @internal
 * @module runtime-environment
 */

/**
 * Можно ли прочесть `process.env.NODE_ENV`, не получив исключения.
 *
 * `true` — есть `process` с `env` либо сборщик уже подставил строку на место выражения.
 * `false` — голый ESM без `process` (CDN, import map, Deno), `process` без `env` или в `NODE_ENV`
 * не строка. Вызывается при каждой проверке, а не один раз при загрузке: значение `NODE_ENV`
 * читает второе условие ветки.
 *
 * @returns Безопасно ли второе условие ветки разработки.
 * @internal
 *
 * @example
 * ```ts
 * if (canReadNodeEnvironment() && process.env.NODE_ENV !== 'production') {
 *   console.warn('[@reformer/core] …');
 * }
 * ```
 */
export function canReadNodeEnvironment(): boolean {
  try {
    // Само чтение и есть проверка: без `process` и без подстановки сборщиком оно бросает. Значение
    // идёт в ответ, чтобы минификатор не выбросил чтение как неиспользуемое.
    const mode = process.env.NODE_ENV;
    return typeof mode === 'string' || mode === undefined;
  } catch {
    return false;
  }
}
