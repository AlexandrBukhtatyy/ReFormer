/**
 * Проверка «промис или другой thenable» для набора уровня.
 *
 * Отдельный модуль, а не часть связи с хранилищем: её зовут и строитель уровня (общий для всех
 * уровней), и хранилище (только для уровней, которые что-то помнят). Живи она в модуле хранилища,
 * сборщик потянул бы хранилище в общий чанк набора.
 *
 * @module levels/thenable
 */

/**
 * Промис или другой thenable.
 *
 * @internal
 */
export const isThenable = (value: unknown): value is PromiseLike<unknown> =>
  value !== null &&
  (typeof value === 'object' || typeof value === 'function') &&
  typeof (value as { then?: unknown }).then === 'function';
