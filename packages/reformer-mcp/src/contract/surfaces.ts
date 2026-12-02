/**
 * Поверхности сервера — значения `REFORMER_SURFACE`: `code-guided-dsl` (конструктор форм в
 * `execute` и чтение данных в `search`), `tools` (набор инструментов: сборка из intent, справка,
 * ресурсы и промпты), `code` (Code Mode: один `run_script`), `guided` (план и плоские правки для
 * малых моделей) и `code-guided` (API guided внутри `run_script`). Клиент выбирает поверхность, сервис
 * её отдаёт по пути `/mcp/<поверхность>`.
 *
 * @module @reformer/mcp/contract/surfaces
 */

export const SERVER_SURFACES = [
  'code-guided-dsl',
  'tools',
  'code',
  'guided',
  'code-guided',
] as const;

export type ServerSurface = (typeof SERVER_SURFACES)[number];

/**
 * Поверхность по умолчанию — `code-guided-dsl`: форма одной программой, сервер сверяет её с заданием.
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
