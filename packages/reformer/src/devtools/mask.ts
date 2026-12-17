/**
 * Скрытие значений, которые инструменты отладки не показывают и не отправляют.
 *
 * @module devtools/mask
 */

/**
 * Заглушка на месте скрытого значения: секрета уровня (`ctx.state(…, { ssr: false })`) или поля
 * по маске.
 *
 * @internal
 */
export const MASKED = '[masked]';

/**
 * Совпадает ли путь с шаблоном: сегменты по порядку, `*` — любой один сегмент.
 *
 * @param pattern - Сегменты шаблона.
 * @param segments - Сегменты пути.
 *
 * @internal
 */
export const matchesPattern = (pattern: readonly string[], segments: readonly string[]): boolean =>
  pattern.length === segments.length &&
  pattern.every((part, index) => part === '*' || part === segments[index]);

/**
 * Скрыть значение по пути шаблона. Копируются только объекты на пути к скрытому значению,
 * остальное берётся по ссылке: исходное значение не меняется. Где скрывать нечего (пути нет, на
 * пути примитив или `null`), возвращается то же значение.
 *
 * @param value - Значение.
 * @param pattern - Сегменты пути; `*` — любой ключ или индекс на своём месте.
 * @param depth - Сегмент, с которого шаблон применяется к `value`.
 * @returns Значение со скрытым; без совпадений — то же значение.
 *
 * @internal
 */
export function maskPath(value: unknown, pattern: readonly string[], depth = 0): unknown {
  if (depth === pattern.length) return MASKED;
  if (typeof value !== 'object' || value === null) return value;
  const source = value as Record<string, unknown>;
  const segment = pattern[depth]!;
  let copy: Record<string, unknown> | undefined;
  for (const key of segment === '*' ? Object.keys(source) : segment in source ? [segment] : []) {
    const masked = maskPath(source[key], pattern, depth + 1);
    if (masked !== source[key]) {
      copy ??= (Array.isArray(value) ? [...value] : { ...source }) as Record<string, unknown>;
      copy[key] = masked;
    }
  }
  return copy ?? value;
}
