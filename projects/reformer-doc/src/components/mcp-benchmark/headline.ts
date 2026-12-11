/**
 * Главные числа замеров MCP для главной страницы и страницы «Отчёты»: карточка отчёта
 * (components/reports/ReportCards.tsx) и карточка «С ИИ-ассистентом» (landing/WhyReformer.tsx).
 * Считаются из тех же данных и теми же формулами (format.ts), что плитки «Итога» отчёта
 * /benchmark/mcp, поэтому числа на главной и в отчёте совпадают и обновляются вместе с данными.
 *
 * Из файла данных берутся только сводки и мета, без массивов прогонов (это 90% файла). Импорт с
 * `?headline` для сборщика — отдельный модуль JSON, которым пользуется только этот файл; к нему
 * обращаются по полям, а не присваивают объект целиком, поэтому неиспользуемые поля выбрасываются из
 * бандла главной. Без query модуль общий с отчётом (models.ts берёт файл целиком), и на главную
 * уехали бы все прогоны. Тип таких импортов — src/types/mcp-benchmark.d.ts.
 *
 * Основной замер — Claude Sonnet: оба плеча, путь пользователя на всех стеках.
 */
import sonnetJson from '@site/src/data/mcp-benchmark.json?headline';
import { fmtRatio, paceOf, passRate } from './format';

const NONE = sonnetJson.summary['no-mcp'];
const DSL = sonnetJson.summary['mcp'];

export const MCP_HEADLINE = {
  /** Дата прогона, YYYY-MM-DD. */
  date: sonnetJson.date,
  /** Модель замера — ключ моделей отчёта (`sonnet`). */
  model: sonnetJson.model,
  none: NONE,
  dsl: DSL,
  quality: { none: passRate(NONE), dsl: passRate(DSL) },
  /**
   * С MCP заметно быстрее — хотя бы на десятую: иначе карточка говорит не о времени, а о провалах
   * (замер 10 декабря 2026: 45 минут против 47).
   */
  faster: paceOf(NONE.minutesTotal, DSL.minutesTotal) === 'faster',
  /** Кратность стоимости числом — для текста «в 4.3 раза». */
  costRatio: NONE.costTotal && DSL.costTotal ? fmtRatio(NONE.costTotal / DSL.costTotal) : '—',
};
