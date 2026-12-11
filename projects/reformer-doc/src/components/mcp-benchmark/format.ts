/**
 * Формулы и форматы чисел замеров MCP без зависимостей: их берут инфографика отчёта
 * (McpBenchmark.tsx) и карточка отчёта на главной и на странице «Отчёты» (headline.ts) — числа везде
 * совпадают. Модуль не тянет models.ts с данными всех моделей.
 */

/** Кратность: до десяти — с десятыми, дальше — целым. */
export const fmtRatio = (value: number): string =>
  value >= 10 ? value.toFixed(0) : value.toFixed(1);

/** Доля пройденных прогонов, %. */
export const percent = (passes: number, runs: number): number => (runs ? (passes / runs) * 100 : 0);

/** Доля пройденных прогонов, целым процентом. */
export const passRate = (s: { passes: number; runs: number }): number =>
  Math.round(percent(s.passes, s.runs));

/**
 * Время плеч сравнивается словом «быстрее» или «медленнее», только когда одно отличается от другого
 * хотя бы на десятую. При меньшей разнице плитки пишут «столько же времени»: на замере 10 декабря
 * 2026 года ×1.0 подписывался «быстрее».
 */
export type Pace = 'faster' | 'slower' | 'same';

/** Темп MCP против базы по их времени: `none` — без MCP, `mcp` — с ним. */
export const paceOf = (none: number | null, mcp: number | null): Pace => {
  if (none === null || mcp === null || none <= 0 || mcp <= 0) return 'same';
  if (none / mcp >= 1.1) return 'faster';
  return mcp / none >= 1.1 ? 'slower' : 'same';
};

/** «×4.3» — во сколько раз `a` больше `b`; без данных — «—». */
export const timesLabel = (a: number | null, b: number | null): string =>
  a === null || b === null || b === 0 ? '—' : `×${fmtRatio(a / b)}`;

/**
 * Дробь в тексте: по-русски — с запятой («в 4,3 раза»). Крупные числа плиток («×4.3») остаются с
 * точкой, как в отчёте.
 */
export const proseNumber = (value: string | number, isEn: boolean): string =>
  isEn ? String(value) : String(value).replace('.', ',');

export const fmtUsd = (value: number | null): string =>
  value === null ? '—' : `$${value < 1 ? value.toFixed(3) : value.toFixed(2)}`;

export const fmtTokens = (value: number): string =>
  value >= 100_000 ? `${Math.round(value / 1000)}k` : `${(value / 1000).toFixed(1)}k`;
