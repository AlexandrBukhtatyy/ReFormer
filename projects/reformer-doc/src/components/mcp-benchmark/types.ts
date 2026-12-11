/**
 * Формат данных страницы «Замеры: с MCP и без» — `src/data/mcp-benchmark*.json`, файл на модель.
 * Файлы пишет стенд замеров MCP (`mcp-value-docs.mjs`) из снимка отчёта подходов
 * стенда; список моделей страницы — models.ts. Стоимость `null` — её не считал агент (локальная
 * модель).
 *
 * Замер — путь пользователя: одна форма заказа и запросы к агенту подряд (создание по
 * спецификации, короткие правки, вопрос, справочники и запросы к API, перевод в мастер, удаление).
 * Число запросов — `journey.steps` данных. Каждый запрос — отдельный прогон агента, новая сессия; он
 * начинается с формы, которую оставил прошлый, а если тот не прошёл проверки, — с эталонной формы.
 */

/**
 * Плечо замера: без MCP-сервера и с ним — сервер в режиме по умолчанию: форма одной программой
 * конструктора, сервер её собирает и проверяет типы, а сделано ли то, о чём просили, агент проверяет
 * сам.
 */
export type ArmId = 'no-mcp' | 'mcp';
/**
 * Вид запроса: создание формы, правка, вопрос без правки, перевод страницы в мастер, удаление.
 */
export type Operation = 'create' | 'edit' | 'ask' | 'split' | 'delete';
/** С чего начат запрос: с нуля (первый), с формы прошлого запроса или с эталонной формы. */
export type StepStart = 'fresh' | 'chain' | 'reference';
/**
 * Почему запрос начат с эталона: прошлый не прошёл проверки — обрыв цепочки; остальное — причины
 * стенда: прошлый прогон недействителен, продолжение замера, ручная правка человека не легла на
 * форму агента, прошлый запрос прошёл после переоценки (проверку исправили после замера).
 */
export type StartCause =
  | 'previous-failed'
  | 'previous-invalid'
  | 'resume'
  | 'seed-edit'
  | 'reverified';

type Lang = 'ru' | 'en';

/** Сводка прогонов одного плеча. */
export interface ArmSummary {
  runs: number;
  passes: number;
  /** Средняя доля пройденных проверок, 0–1. */
  score: number;
  minutesTotal: number;
  minutesMedian: number | null;
  costTotal: number | null;
  costMedian: number | null;
  /** Стоимость всех прогонов, делённая на число пройденных; `null` — ни одного пройденного. */
  costPerPass: number | null;
  turnsMedian: number | null;
  outputMedian: number;
  /** Вход шага вместе с чтением и записью кэша. */
  inputMedian: number;
  mcpCalls: number;
}

export interface OperationSummary {
  runs: number;
  passes: number;
  minutesMedian: number | null;
  costTotal: number | null;
}

/** Пути плеча: сколько пройдено целиком и сколько раз цепочка рвалась. */
export interface JourneyTotals {
  runs: number;
  /** Пути, где прошёл каждый запрос. */
  complete: number;
  /** Запросы, начатые с эталона потому, что прошлый не прошёл проверки. */
  breaks: number;
}

export interface ArmTotals extends ArmSummary {
  /** По видам запросов — только те, что есть в пути. */
  operations: Partial<Record<Operation, OperationSummary>>;
  /** Частые не пройденные обязательные проверки по всем запросам. */
  failures: Array<{ check: string; runs: number }>;
  journeys: JourneyTotals;
}

/** Запрос пути. */
export interface JourneyStep {
  /** `05-dictionary`. */
  id: string;
  /** Номер с 1. */
  index: number;
  operation: Operation;
  title: Record<Lang, string>;
}

/** Один путь: плечо · стек · повтор. */
export interface JourneyResult {
  arm: ArmId;
  target: string;
  repeat: number;
  batch: string;
  steps: number;
  passes: number;
  breaks: number;
  /** Запросы, начатые с эталона по причине стенда (не обрыв). */
  standStarts: number;
  minutes: number;
  cost: number | null;
}

/** Один прогон замера — запрос пути на стеке. */
export interface RunResult {
  arm: ArmId;
  /** Id запроса пути (`05-dictionary`). */
  scenario: string;
  /** Номер запроса с 1. */
  index: number;
  target: string;
  kind: Operation;
  repeat: number;
  pass: boolean;
  /** Доля пройденных проверок, 0–1. */
  score: number;
  minutes: number;
  /** Стоимость прогона по отчёту агента, $; `null` — не считалась. */
  cost: number | null;
  /** Выходные токены. */
  output: number;
  /** Входные токены вместе с чтением и записью кэша. */
  input: number;
  turns: number;
  start: StepStart;
  /** Почему начат с эталона (только при `start: 'reference'`). */
  cause?: StartCause;
  /** Не пройденные обязательные проверки. */
  failed?: string[];
}

export interface McpBenchData {
  batches: string[];
  /** Дата батча, YYYY-MM-DD. */
  date: string | null;
  model: string;
  repeats: number;
  targets: string[];
  arms: ArmId[];
  journey: { id: string; title: Record<Lang, string>; steps: JourneyStep[] };
  summary: Record<ArmId, ArmTotals>;
  journeys: JourneyResult[];
  runs: RunResult[];
}
