/**
 * Режим сборки для мостов к фреймворкам — копия `canReadNodeEnvironment` из
 * `src/runtime-environment.ts`.
 *
 * Мост (`react`, `vue`, `angular`) не импортирует рантайм ядра относительно: общий с рантаймом
 * модуль лёг бы в общий чанк, и ремоут микрофронтенда, вшивая мост, вшил бы и этот чанк. Хелпер
 * среды состояния не держит, поэтому у мостов своя копия, общая для трёх мостов: она ложится в их
 * собственный чанк. Идиома та же — ветка разработки двумя условиями:
 *
 * ```ts
 * if (canReadNodeEnvironment() && process.env.NODE_ENV !== 'production') {
 *   console.warn('…');
 * }
 * ```
 *
 * Почему проверка нужна и почему `typeof process` её не заменяет — в шапке
 * `src/runtime-environment.ts`.
 *
 * @internal
 * @module platforms/environment
 */

/**
 * Можно ли прочесть `process.env.NODE_ENV`, не получив исключения.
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
