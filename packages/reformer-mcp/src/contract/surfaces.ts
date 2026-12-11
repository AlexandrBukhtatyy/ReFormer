/**
 * Поверхности сервера — значения `REFORMER_SURFACE`: `code-guided-dsl` (конструктор форм в
 * `execute` и чтение данных в `search`) и `tools` (набор инструментов: сборка из intent, справка,
 * ресурсы и промпты). Клиент выбирает поверхность, сервис её отдаёт по пути `/mcp/<поверхность>`.
 * Прежние экспериментальные `code`, `guided` и `code-guided` убраны: их имя — неизвестное значение,
 * клиент предупреждает и берёт поверхность по умолчанию.
 *
 * @module @reformer/mcp/contract/surfaces
 */

export const SERVER_SURFACES = ['code-guided-dsl', 'tools'] as const;

export type ServerSurface = (typeof SERVER_SURFACES)[number];

/**
 * Поверхность по умолчанию — `code-guided-dsl`: форма одной программой конструктора, сервер собирает
 * её и проверяет типы, а полноту формы проверяет модель.
 * На замере «с MCP и без» (Claude Sonnet 5.5, путь пользователя — 13 запросов над формой заказа на
 * трёх стеках, 2 декабря 2026 года; страница документации «Замеры: с MCP и без») обязательные проверки
 * с ним прошли все 39 запросов против 79% без сервера, путь шёл в 1,4 раза быстрее и стоил в 2,7 раза
 * меньше.
 * Набор инструментов остаётся под `REFORMER_SURFACE=tools`: справка по API для своего кода,
 * `validate_form`, ресурсы и промпты есть только в нём.
 */
export const DEFAULT_SURFACE: ServerSurface = 'code-guided-dsl';

/**
 * Поверхность по значению `REFORMER_SURFACE`: пустое — {@link DEFAULT_SURFACE}, неизвестное имя —
 * `undefined` (вызывающий решает, что с ним делать; CLI предупреждает и берёт умолчание).
 */
export function surfaceFromEnv(value: string | undefined): ServerSurface | undefined {
  const name = value?.trim();
  if (!name) return DEFAULT_SURFACE;
  return SERVER_SURFACES.find((surface) => surface === name);
}
