/**
 * Утилиты для безопасной работы с сигналами в effect контексте
 *
 * Эти утилиты решают проблему "Cycle detected" в @preact/signals-core,
 * которая возникает при модификации сигналов внутри effect.
 *
 * Отложенная запись ({@link runOutsideEffect}) откладывается на микротаск и при этом:
 * - передаёт синхронные throws и async-rejection в обработчик сбоев ({@link onDeferredWriteError},
 *   без обработчиков — dev-лог `console.error`) вместо того, чтобы они всплывали неперехваченными
 *   в точке микротаска / тонули как unhandledRejection;
 * - возвращает отменитель (canceller) для liveness — вызывающий может отменить ещё не выполненную
 *   запись при dispose, чтобы она не сработала против снесённого узла/формы;
 * - продолжает цепочку записи, во время которой поставлена: цепочка, которая не затихает 1000
 *   раундов подряд (`DEFERRED_CHAIN_LIMIT`), ширится раунд за раундом сверх 10 000 записей
 *   (`DEFERRED_CHAIN_BUDGET`) или продолжает записи сверх общего потолка в 200 000 записей после
 *   последней записи приложения (`DEFERRED_WRITES_CAP`), обрывается с ошибкой, называющей
 *   поля-участники;
 * - несёт такт, в котором поставлена первая запись цепочки ({@link writeSpan}): по нему отмена
 *   кладёт реакцию правила в шаг вызвавшей её правки.
 *
 * NB: намеренно НЕ оборачиваем записи в `batch()`. Реципрокные guard'ы слоя данных (например
 * `syncFields` в модуле state/behaviors-value) держат флаг «идёт синхронизация» и сбрасывают его
 * в `finally` ПОСЛЕ записи, полагаясь на то, что встречный эффект флашится СИНХРОННО во время записи
 * (вне batch). `batch()` отложил бы встречный флаш за пределы сброса флага и сломал бы эту защиту
 * (сходимость осталась бы за peek-guard'ом, но появились бы лишние круги). Коалесинг записей в один
 * batch — законная оптимизация, но она требует, чтобы эти guard'ы стали batch-aware, поэтому делается
 * не здесь. См. также `aggregateInto`, где коалесинг реализован на уровне самого оператора.
 *
 * @group Utils
 * @module model/safe-effect
 */

import { canReadNodeEnvironment } from '../runtime-environment';

const DEFER_CONTEXT = 'runOutsideEffect';

/** Обработчик сбоя отложенной записи. */
type DeferredWriteErrorHandler = (error: unknown) => void;

/** Обработчики сбоев, подключённые {@link onDeferredWriteError}. */
const errorHandlers = new Set<DeferredWriteErrorHandler>();

/**
 * Сообщить о сбое отложенной записи (state-слой не зависит от слоя формы).
 *
 * Сбой не всплывает: отложенная запись «best-effort» и не должна ронять микротаск или тонуть как
 * unhandledRejection. Его получают обработчики {@link onDeferredWriteError} — в любом режиме. Без
 * обработчиков — dev-лог: в production `console.error` вырезается бандлером консумента
 * (process.env.NODE_ENV), и сбой молчит, как раньше; приложению, которому нужны сбои в production,
 * хватает одного обработчика.
 */
function reportDeferError(error: unknown, context: string): void {
  if (isAbortError(error)) return;
  if (errorHandlers.size === 0) {
    if (/* @__PURE__ */ canReadNodeEnvironment() && process.env.NODE_ENV !== 'production')
      console.error(`[${context}]`, error);
    return;
  }
  for (const handler of [...errorHandlers]) {
    try {
      handler(error);
    } catch (handlerError) {
      // Обработчик упал — исходный сбой не теряется: в консоль уходят оба, в любом режиме.
      console.error(`[${context}]`, error, handlerError);
    }
  }
}

/**
 * Подписаться на сбои отложенных записей: исключение или отклонённый промис записи
 * ({@link runOutsideEffect}, операторы модели и поведения формы, {@link safeDebouncedCallback}) и
 * обрыв цепочки записей, которые пишут друг другу по кругу.
 *
 * Обработчик получает сбои и в разработке, и в production. Пока обработчиков нет, сбой уходит в
 * `console.error` только в разработке, а в production молчит. С обработчиком консоль молчит в
 * любом режиме: сбой получает обработчик (телеметрия, показ ошибки). Отмена загрузки
 * (`AbortError`) — не сбой, о ней не сообщается. Если обработчик сам бросил, в `console.error`
 * уходят и исходный сбой, и ошибка обработчика. Ошибка обрыва цепочки в разработке называет
 * поля-участники, а в production короткая — «Цикл отложенных записей», одна на все циклы до
 * затишья.
 *
 * Обработчики общие для рантайма: отложенные записи моделей не различают, поэтому обработчик
 * получает сбои всех моделей страницы.
 *
 * @group Model
 * @param handler - Обработчик сбоя: получает ошибку записи или ошибку обрыва цепочки.
 * @returns Отписка обработчика.
 *
 * @example
 * ```typescript
 * import { onDeferredWriteError } from '@reformer/core/model';
 *
 * const stop = onDeferredWriteError((error) => reportToMonitoring(error));
 * // приложение снимается — обработчик больше не нужен
 * stop();
 * ```
 */
export function onDeferredWriteError(handler: (error: unknown) => void): () => void {
  errorHandlers.add(handler);
  return () => {
    errorHandlers.delete(handler);
  };
}

/**
 * Отмена — не сбой. Обработчик `onChange` обрывает запрос прошлого вызова через `ctx.signal`, и
 * `fetch` того вызова отклоняется с `AbortError`: это ожидаемый исход, а не ошибка для консоли.
 */
function isAbortError(error: unknown): boolean {
  return (
    typeof error === 'object' &&
    error !== null &&
    (error as { name?: unknown }).name === 'AbortError'
  );
}

function isPromiseLike(value: unknown): value is Promise<unknown> {
  return (
    typeof value === 'object' &&
    value !== null &&
    typeof (value as { then?: unknown }).then === 'function'
  );
}

/**
 * Выполнить fn, передавая сбои в обработчик (`reportDeferError`): синхронный throw не
 * всплывает неперехваченным из микротаска, а rejection возвращённого промиса не тонет как
 * unhandledRejection.
 */
function runSafely(fn: () => void | Promise<void>, context: string): void {
  try {
    const result = fn();
    if (isPromiseLike(result)) {
      result.then(undefined, (error) => reportDeferError(error, context));
    }
  } catch (error) {
    reportDeferError(error, context);
  }
}

/**
 * Создает callback, который выполняется вне контекста effect
 *
 * Откладывает вызов через {@link runOutsideEffect} — то есть получает обработку сбоев и
 * async-rejection «бесплатно».
 *
 * @param callback - Функция для выполнения
 * @returns Обёрнутая функция, безопасная для вызова внутри effect
 *
 * @example
 * ```typescript
 * // Вместо:
 * effect(() => {
 *   queueMicrotask(() => {
 *     callback(value, context);
 *   });
 * });
 *
 * // Используем:
 * effect(() => {
 *   safeCallback(callback)(value, context);
 * });
 * ```
 */
export function safeCallback<TArgs extends unknown[]>(
  callback: (...args: TArgs) => void | Promise<void>
): (...args: TArgs) => void {
  return (...args: TArgs) => {
    runOutsideEffect(() => callback(...args));
  };
}

/**
 * Выполняет функцию вне контекста effect (отложенная запись на микротаск).
 *
 * Сбои fn (синхронный throw и async-rejection) уходят в обработчик сбоев
 * ({@link onDeferredWriteError}, без обработчиков — dev-лог `console.error`), а не всплывают
 * неперехваченными. Возвращает отменитель: вызов до срабатывания микротаска отменяет запись
 * (liveness-охрана — не писать против снесённого узла при dispose в том же тике).
 *
 * Запись, поставленная во время другой отложенной записи, продолжает её цепочку. Цепочка, которая
 * не затихает 1000 раундов подряд, ширится раунд за раундом сверх 10 000 записей или продолжает
 * записи, когда их после последней записи приложения поставлено уже 200 000, обрывается: её записи
 * больше не ставятся и не выполняются, а в обработчик сбоев уходит ошибка с полями-участниками.
 *
 * @param fn - Функция для выполнения
 * @returns Отменитель ещё не выполненной записи (no-op, если запись уже выполнена)
 *
 * @example
 * ```typescript
 * effect(() => {
 *   const value = signal.value;
 *   const cancel = runOutsideEffect(() => {
 *     otherSignal.value = transform(value);
 *   });
 *   onDispose(cancel); // отменить ожидающую запись, если узел снесут в этом же тике
 * });
 * ```
 */
export function runOutsideEffect(fn: () => void | Promise<void>): () => void {
  return scheduleWrite(fn, undefined);
}

/**
 * Предел цепочки отложенных записей: столько раундов подряд запись может порождать следующую.
 *
 * Раунд — звено цепочки: запись, поставленная во время отложенной записи, идёт следующим раундом.
 * Цепочка, которая сходится, затихает за несколько раундов (копия `syncFields`, нормализация
 * `transformValue`, сброс выключенного поля). Цепочка длиной в тысячу раундов — это правила, которые
 * пишут друг другу по кругу: без предела она занимала бы микротаски бесконечно — вкладка висит, а
 * {@link deferredWritesSettled} (и с ним отправка формы и переход шага) не завершается никогда.
 *
 * Предел стоит на самой цепочке, а не на ожидании: оборванная цепочка перестаёт ставить записи, и
 * ожидание завершается само.
 *
 * Раунды считаются с последней записи кода приложения. Отложенная запись читает поле при
 * выполнении, поэтому цепочка двух сходящихся нормализаций продолжает уже новое значение, если
 * приложение пишет поле в цикле по микротаскам: раунд за раундом, сколько длится цикл приложения.
 * Цикл правил крутится без кода приложения, и для него счёт не сбрасывается.
 */
const DEFERRED_CHAIN_LIMIT = 1000;

/**
 * Бюджет ширящейся цепочки: столько записей она может поставить, если её раунды всё шире.
 *
 * Предел раундов ограничивает глубину, но не ширину: три правила с несовместимой нормализацией
 * одного поля (`transformValue`) ставят на каждую запись две новые, и цепочка растёт вдвое за
 * раунд. До тысячного раунда она не доживает — вкладка повисает раньше, на миллионах записей одного
 * раунда.
 *
 * Число записей само по себе цикла не означает: запись массива на тысячи строк с правилами в каждой
 * ставит десятки тысяч записей, но они затихают за раунд-два — следующий раунд уже прежнего. Цикл
 * выдаёт рост: раунд за раундом шире всех прежних. Поэтому цепочка обрывается, только когда
 * поставила больше бюджета и при этом `DEFERRED_CHAIN_WIDENING` раз становилась шире всех своих
 * прежних раундов. Спор трёх нормализаторов так обрывается за полтора десятка раундов, а широкую
 * сходящуюся запись бюджет не трогает. Ширящийся цикл с большим ветвлением и цикл постоянной ширины
 * обрывает общий потолок `DEFERRED_WRITES_CAP`.
 */
const DEFERRED_CHAIN_BUDGET = 10_000;

/** Сколько раз раунд цепочки должен стать шире всех прежних, чтобы бюджет её оборвал. */
const DEFERRED_CHAIN_WIDENING = 8;

/**
 * Общий потолок продолжений: столько записей могут поставить отложенные записи сами, без записей
 * кода приложения между ними, — все цепочки вместе.
 *
 * Бюджет ширящейся цепочки ловит рост с малым ветвлением, но не любой цикл. Восемь правил с
 * несовместимой нормализацией одного поля ставят на каждую запись семь новых, и восьмое расширение
 * приходится на миллионы записей одного раунда. Цикл постоянной ширины (тысяча пар, пишущих друг
 * другу) до предела раундов ставит миллион записей. Один цикл в сотне строк массива — это сотня
 * цепочек, и каждая укладывается в свой бюджет. Потолок закрывает все три случая: сверх него каждая
 * цепочка, которая ставит следующую запись, обрывается.
 *
 * Считаются только продолжения — записи, поставленные во время отложенной записи. Запись из кода
 * приложения начинает свою цепочку и обнуляет счёт: цикл правил крутится без кода приложения, а у
 * приложения, которое пишет в цикле по микротаскам (`await` между записями), отложенные записи
 * между итерациями не затихают, но и потолок не набирается. Сходящаяся работа до потолка не
 * доходит: запись массива на 3000 строк с четырьмя нормализациями в каждой ставит 12 000 записей.
 */
const DEFERRED_WRITES_CAP = 200_000;

/** Сколько последних звеньев цепочки просматривается, чтобы назвать поля-участники цикла. */
const LOOP_TAIL = 32;

/** Цепочка отложенных записей: общая для записи, с которой началась, и всех порождённых ею. */
interface WriteChain {
  /** Сколько записей цепочка поставила — во всех раундах; см. `DEFERRED_CHAIN_BUDGET`. */
  writes: number;
  /** Последний раунд, в который цепочка ставила записи. */
  round: number;
  /** Сколько записей поставлено в последний раунд. */
  width: number;
  /** Ширина самого широкого из законченных раундов. */
  peak: number;
  /** Сколько раз законченный раунд оказывался шире всех прежних; см. `DEFERRED_CHAIN_WIDENING`. */
  widening: number;
  /** Раунд, от которого считается предел раундов: последний перед записью кода приложения. */
  base: number;
  /** Номер записи кода приложения, после которой цепочка начала свой последний раунд. */
  seen: number;
  /**
   * Цепочка оборвана пределом: о ней уже сообщено, новые её записи не ставятся, а поставленные
   * раньше не выполняются.
   */
  broken: boolean;
  /** Такт, в котором поставлена первая запись цепочки; см. {@link writeSpan}. */
  readonly span: object;
}

/** Отложенная запись на микротаске — звено цепочки. */
interface DeferredWrite {
  /** Раунд цепочки: 1 — запись поставлена не из отложенной записи. */
  readonly round: number;
  /** Запись, во время которой поставлена эта; `undefined` — с этой записи цепочка начинается. */
  readonly cause: DeferredWrite | undefined;
  readonly chain: WriteChain;
  /** Ручка поля, в которое пишет запись: её `__path` называет поле в ошибке цикла. */
  readonly target: object | undefined;
  readonly fn: () => void | Promise<void>;
  cancelled: boolean;
}

/** Отложенная запись, которая выполняется сейчас: поставленные из неё продолжают её цепочку. */
let running: DeferredWrite | undefined;

/** Метка текущего такта записей; `undefined` — в этом такте её ещё не спрашивали. */
let span: object | undefined;

/**
 * Метка такта записей — синхронного участка кода до ближайшей микрозадачи.
 *
 * Внутри отложенной записи — метка такта, в котором поставлена первая запись её цепочки: реакция
 * правила (нормализация `transformValue`, копия `syncFields`) относится к записи, на которую
 * правило ответило, а не к микрозадаче, на которой выполнилась. По метке отмена
 * (`@reformer/core/undo`) кладёт реакцию в шаг вызвавшей её правки.
 *
 * @returns Метка: одна и та же для всех записей такта и для реакций на них.
 * @internal
 */
export function writeSpan(): object {
  if (running) return running.chain.span;
  if (!span) {
    span = {};
    queueMicrotask(() => (span = undefined));
  }
  return span;
}

/**
 * Идёт ли отложенная запись: запись, которую сейчас видит эффект, — реакция правила, а не запись
 * кода приложения.
 *
 * @internal
 */
export const inDeferredWrite = (): boolean => running !== undefined;

/**
 * Поставленные и ещё не выполненные записи — в порядке постановки. Запись выполняет её микротаск
 * либо, раньше него, {@link flushDeferredWrites}; кто выполнил, тот и убрал её отсюда.
 */
const pending = new Set<DeferredWrite>();

/** Сколько отложенных записей поставлено и ещё не дошло до своего микротаска. */
let scheduled = 0;

/** Сколько записей кода приложения поставлено — номер последней; см. `DEFERRED_CHAIN_LIMIT`. */
let appWrites = 0;

/**
 * Сколько продолжений цепочек поставлено с последней записи кода приложения; см.
 * `DEFERRED_WRITES_CAP`. После затишья первой всегда ставится запись приложения — она и обнуляет
 * счёт.
 */
let continued = 0;

/**
 * Циклы, о которых уже сообщено до затишья (пока отложенные записи не кончились), — по составу
 * полей. Один цикл часто крутят несколько цепочек сразу: каждая запись в поле до первого микротаска
 * начинает свою. Обрываются они все, а сообщение о цикле — одно.
 */
const reportedLoops = new Set<string>();

/**
 * Поставить отложенную запись: во время сборки — в очередь сборки ({@link runAssemblyWrites}),
 * иначе — на микротаск, следующим раундом цепочки выполняемой записи.
 *
 * @param target - Ручка поля, в которое пишет запись (для сообщения о цикле); `undefined` —
 *   запись не связана с одним полем.
 */
function scheduleWrite(fn: () => void | Promise<void>, target: object | undefined): () => void {
  if (assemblyQueue !== null) {
    const entry: AssemblyWrite = { fn, target, cancelled: false };
    assemblyQueue.push(entry);
    return () => {
      entry.cancelled = true;
    };
  }
  const cause = running;
  let round = 1;
  let chain: WriteChain;
  if (cause === undefined) {
    chain = {
      writes: 0,
      round,
      width: 0,
      peak: 0,
      widening: 0,
      broken: false,
      base: 0,
      seen: ++appWrites,
      span: writeSpan(),
    };
    continued = 0;
  } else {
    chain = cause.chain;
    round = cause.round + 1;
    if (round > chain.round) {
      // Записи раунда ставит предыдущий раунд, а микротаски идут по порядку: первая запись нового
      // раунда значит, что прежний поставлен целиком и его ширина окончательная.
      if (chain.width > chain.peak) {
        chain.peak = chain.width;
        chain.widening++;
      }
      chain.round = round;
      chain.width = 0;
      // Код приложения писал с прошлого раунда: цепочка, возможно, продолжает уже его значение —
      // раунды считаются заново.
      if (chain.seen !== appWrites) {
        chain.seen = appWrites;
        chain.base = cause.round;
      }
    }
    if (
      chain.broken ||
      round - chain.base > DEFERRED_CHAIN_LIMIT ||
      continued >= DEFERRED_WRITES_CAP ||
      (chain.writes >= DEFERRED_CHAIN_BUDGET && chain.widening >= DEFERRED_CHAIN_WIDENING)
    ) {
      breakChain(cause, target);
      return () => undefined;
    }
    continued++;
  }
  chain.writes++;
  chain.width++;
  const write: DeferredWrite = {
    round,
    cause,
    chain,
    target,
    fn,
    cancelled: false,
  };
  scheduled++;
  pending.add(write);
  queueMicrotask(() => {
    scheduled--;
    if (pending.delete(write)) runWrite(write);
    if (scheduled === 0) reportedLoops.clear();
  });
  return () => {
    write.cancelled = true;
  };
}

/** Выполнить отложенную запись: поставленные во время неё продолжают её цепочку. */
function runWrite(write: DeferredWrite): void {
  // Запись оборванной цепочки не выполняется: её цикл уже не продолжить, а выполненная запись
  // разбудила бы правила впустую — у широкой цепочки таких записей сотни тысяч.
  if (write.cancelled || write.chain.broken) return;
  const previous = running;
  running = write;
  try {
    runSafely(write.fn, DEFER_CONTEXT);
  } finally {
    running = previous;
  }
}

/**
 * Выполнить отложенные записи сейчас, не дожидаясь их микротасков, — вместе с теми, что они
 * поставят (копия `syncFields`, сброс выключенного поля). Порядок — порядок постановки, как на
 * микротасках; предел цепочки действует так же, поэтому записи, которые пишут друг другу по кругу,
 * сброс не подвешивают. Микротаск выполненной здесь записи ничего не делает.
 *
 * Нужен гидратации (`runReplaying` из `model/replay`): записи, которые она поставила,
 * выполняются, пока поднят флаг воспроизведения, и операторы модели не отвечают на них реакцией
 * уже после гидратации.
 *
 * Записи выполняются в стеке вызывающего: внутри `effect` и `computed` сброс не вызывают.
 *
 * @internal
 */
export function flushDeferredWrites(): void {
  for (const write of pending) {
    pending.delete(write);
    runWrite(write);
  }
}

/** Начало сообщения об обрыве цепочки — в production оно и есть всё сообщение. */
const LOOP_MESSAGE = '[@reformer/core] Цикл отложенных записей';

/**
 * Оборвать цепочку, упёршуюся в предел раундов, в бюджет записей или в общий потолок: её записи
 * больше не ставятся и не выполняются, а об обрыве сообщается один раз на цикл.
 *
 * Поля-участники и подробности — сообщение разработчику: в production ошибка короткая, а все
 * циклы до затишья дают одно сообщение — состав полей там не собирается.
 */
function breakChain(cause: DeferredWrite, target: object | undefined): void {
  const { chain } = cause;
  if (chain.broken) return;
  chain.broken = true;
  let loop = '';
  let message = `${LOOP_MESSAGE}.`;
  if (/* @__PURE__ */ canReadNodeEnvironment() && process.env.NODE_ENV !== 'production') {
    const fields = loopFields(cause, target);
    loop = [...fields].sort().join('\n');
    message = describeLoop(cause, fields);
  }
  if (reportedLoops.has(loop)) return;
  reportedLoops.add(loop);
  reportDeferError(new Error(message), DEFER_CONTEXT);
}

/**
 * Поля, в которые писали последние звенья цепочки, — от ранних звеньев к поздним, в порядке, в
 * котором их писали. Поле называет `__path` ручки (сигнала модели).
 */
function loopFields(cause: DeferredWrite, target: object | undefined): string[] {
  const recent: (object | undefined)[] = [target];
  let link: DeferredWrite | undefined = cause;
  for (let seen = 0; link !== undefined && seen < LOOP_TAIL; seen++, link = link.cause) {
    recent.push(link.target);
  }
  const fields = new Set<string>();
  for (const handle of recent.reverse()) {
    const path = (handle as { __path?: unknown } | undefined)?.__path;
    if (typeof path === 'string' && path !== '') fields.add(path);
  }
  return [...fields];
}

/** Сообщение разработчику об обрыве: что упёрлось в предел, какие поля и как это бывает. */
function describeLoop(cause: DeferredWrite, fields: readonly string[]): string {
  const participants =
    fields.length > 0
      ? `Поля-участники: ${fields.map((path) => `«${path}»`).join(', ')}.`
      : 'Поля-участники неизвестны: записи цепочки поставлены без поля (runOutsideEffect, defer).';
  const reason =
    cause.round - cause.chain.base >= DEFERRED_CHAIN_LIMIT
      ? `не затихла за ${DEFERRED_CHAIN_LIMIT} раундов подряд`
      : continued >= DEFERRED_WRITES_CAP
        ? `продолжает записи, когда после последней записи приложения их поставлено уже ${DEFERRED_WRITES_CAP}`
        : `ширится раунд за раундом и поставила уже ${DEFERRED_CHAIN_BUDGET} записей`;
  return (
    `${LOOP_MESSAGE}: правила пишут друг другу по кругу — цепочка ${reason}. Она оборвана, её ` +
    'следующие записи не выполнены. ' +
    `${participants} Так бывает, когда правила приводят поле к несовместимым значениям — ` +
    'например, два transformValue одного поля с противоположной нормализацией.'
  );
}

interface AssemblyWrite {
  fn: () => void | Promise<void>;
  target: object | undefined;
  cancelled: boolean;
}

/** Записи, отложенные во время сборки ({@link runAssemblyWrites}); `null` — сборка не идёт. */
let assemblyQueue: AssemblyWrite[] | null = null;

/**
 * Предел записей сборки: дальше очередь уходит на микротаски, как без сборки. Поведения, которые
 * пишут друг другу без конца, так не подвешивают `createForm`: на микротасках их цепочку оборвёт
 * предел `DEFERRED_CHAIN_LIMIT`.
 */
const ASSEMBLY_WRITES_LIMIT = 1000;

/**
 * Выполнить сборку так, чтобы записи, отложенные ею, выполнились до возврата, — вместе с теми, что
 * они породили (копия `syncFields`, нормализация `transformValue`, сброс выключенного поля).
 *
 * Без этого первые записи поведения приходили бы на микротаске, уже после сборки, и точка отсчёта
 * модели, снятая в конце сборки, их бы не видела: пара `syncFields` попала бы в неё рассогласованной,
 * и `form.reset()` вернул бы её не к собранному состоянию, а к полусобранному.
 *
 * Записи выполняются вне `batch()` — как на микротаске: встречные эффекты флашатся синхронно (см.
 * комментарий модуля). Вложенная сборка своих записей не выполняет — это сделает внешняя.
 *
 * @param build - Сборка: подключение поведения.
 * @returns То, что вернула сборка.
 * @internal
 */
export function runAssemblyWrites<R>(build: () => R): R {
  if (assemblyQueue !== null) return build();
  const queue: AssemblyWrite[] = [];
  assemblyQueue = queue;
  let done = 0;
  try {
    const result = build();
    while (done < queue.length && done < ASSEMBLY_WRITES_LIMIT) {
      const entry = queue[done++]!;
      if (!entry.cancelled) runSafely(entry.fn, DEFER_CONTEXT);
    }
    return result;
  } finally {
    assemblyQueue = null;
    // Сборка упала или упёрлась в предел — оставшиеся записи идут обычным путём, на микротаске.
    // Отменитель, выданный при постановке, продолжает действовать: флаг проверяется при запуске.
    for (const entry of queue.slice(done)) {
      if (!entry.cancelled) {
        scheduleWrite(() => (entry.cancelled ? undefined : entry.fn()), entry.target);
      }
    }
  }
}

/**
 * Дождаться, пока отработают отложенные записи текущего тика — вместе с теми, что они породили
 * (цепочка расчётов: каждая запись будит следующий расчёт, а тот снова пишет отложенно).
 *
 * Ждёт только микротаски: запись после таймера (debounce) или после `await` в async-callback сюда не
 * входит — это уже не «тот же тик». Цепочка, которая не затихает 1000 раундов подряд, ширится
 * раунд за раундом сверх 10 000 записей или продолжает записи сверх общего потолка в 200 000
 * записей после последней записи приложения (правила пишут друг другу по кругу), обрывается с
 * ошибкой в обработчик сбоев ({@link onDeferredWriteError}) — поэтому ожидание завершается и тогда.
 *
 * Счётчик общий для рантайма, а не для одной модели: отложенные записи ставит {@link runOutsideEffect},
 * а он моделей не различает. Нужен проверкам «по действию» — отправке и переходу шага: правила должны
 * увидеть модель после записей поведения того же тика (колбэк `onChange`, сброс `resetOnDisable`).
 *
 * @returns Промис ожидания; `undefined` — отложенных записей сейчас нет, ждать нечего.
 *
 * @example
 * ```typescript
 * model.loanType = 'mortgage'; // поведение допишет зависимые поля на микротаске
 * await deferredWritesSettled();
 * const values = model.get(); // уже с записями поведения
 * ```
 */
export function deferredWritesSettled(): Promise<void> | undefined {
  if (scheduled === 0) return undefined;
  return new Promise((resolve) => {
    const check = (): void => {
      if (scheduled > 0) queueMicrotask(check);
      else resolve();
    };
    queueMicrotask(check);
  });
}

/**
 * Отложенные записи одной операции: задание выполняется на микротаске ({@link runOutsideEffect}),
 * а `cancelAll` отменяет все ещё не выполненные — при снятии операции (запись после cleanup не
 * случится) или когда новое задание делает ожидающие устаревшими (побеждает последнее).
 *
 * `schedule` принимает ручку поля, в которое пишет задание: если записи зациклятся, ошибка обрыва
 * цепочки назовёт это поле.
 *
 * @internal
 */
export function deferredWrites(): {
  schedule(job: () => void, target?: object): void;
  cancelAll(): void;
} {
  const pending = new Set<() => void>();
  return {
    schedule(job, target) {
      const cancel = scheduleWrite(() => {
        pending.delete(cancel);
        job();
      }, target);
      pending.add(cancel);
    },
    cancelAll() {
      pending.forEach((cancel) => cancel());
      pending.clear();
    },
  };
}

/**
 * Создает версию callback с поддержкой debounce, безопасную для effect
 *
 * `withDebounce` уже откладывает вызов (таймер) — этого достаточно для выхода из effect-контекста,
 * поэтому дополнительного `queueMicrotask` нет (устранён двойной defer). Сбои callback (в т.ч.
 * async-rejection) уходят в обработчик сбоев ({@link onDeferredWriteError}).
 *
 * @param callback - Функция для выполнения
 * @param withDebounce - Обёртка, откладывающая вызов (debounce)
 * @returns Обёрнутая функция
 *
 * @example
 * ```typescript
 * return effect(() => {
 *   const value = node.value.value;
 *   safeDebouncedCallback(
 *     () => callback(value, context),
 *     withDebounce
 *   )();
 * });
 * ```
 */
export function safeDebouncedCallback(
  callback: () => void | Promise<void>,
  withDebounce: (fn: () => void) => void
): () => void {
  return () => {
    withDebounce(() => runSafely(callback, 'safeDebouncedCallback'));
  };
}
