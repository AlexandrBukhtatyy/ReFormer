/**
 * Отмена правок поддерева модели: стек снимков.
 *
 * Снимок — значение агрегата поддерева (`model.$.<группа | массив>`). Агрегат собирается со
 * структурным шарингом: запись листа пересобирает только уровни на пути к нему, а нетронутые ветки
 * и строки остаются теми же объектами. Поэтому шаг отмены — ссылка на прежний агрегат, а не копия
 * поддерева, и снимки разных шагов делят всё, что между ними не менялось. Для модели снимки
 * дешевле журнала операций: журнал пришлось бы обращать, а снимок просто записывается обратно.
 *
 * Восстановление — запись снимка в поддерево (`set` группы или массива). Массив с ключом строки
 * (`arrayOf(blank, items, { key })`) сверяет строки по ключу: строки, которые шаг не трогал,
 * остаются прежними узлами — с их сигналами, под-моделью и формой строки.
 *
 * Хранится состояние ДО правки — его и вернёт отмена. Слить две правки в один шаг значит просто не
 * записывать вторую: состояние «до» первой уже лежит на вершине стека.
 *
 * @module undo/create-undo
 */

import {
  batch,
  computed,
  effect,
  signal,
  untracked,
  type ReadonlySignal,
  type Signal,
} from '@preact/signals-core';
import { activeCommandId, appLinkOf } from '../levels/app-link';
import type { CommandEvent } from '../levels/trace';
import { containerNodeOf } from '../model/model-signals-proxy';
import { OwnedSignal } from '../model/owned-signal';
import { isReplaying } from '../model/replay';
import { flushDeferredWrites, inDeferredWrite, writeSpan } from '../model/safe-effect';
import { getCurrentScope } from '../model/scope';
import { canReadNodeEnvironment } from '../runtime-environment';
import { isSignal } from '../signals';

/**
 * Как записи складываются в шаги отмены.
 *
 * - `'tick'` — записи до ближайшей микрозадачи: обработчик события, команда, `batch` — один шаг.
 * - `'command'` — записи одной внешней команды уровня приложения (`ctx.command`) — один шаг, даже
 *   если их несколько в одном тике; вне команд — как `'tick'`. Шаг команды — её синхронная часть:
 *   записи после `await` внутри асинхронной команды идут своими шагами, как и вложенная команда,
 *   вызванная после `await`, не получает родителя; запись сразу после вызова асинхронной команды,
 *   в том же тике, — уже не её шаг. Нужно приложение: `app` в опциях либо отмена,
 *   созданная в `setup` или `onStart` уровня, в правилах или плагине приложения.
 * - число — окно в миллисекундах: запись позже предыдущей меньше чем на окно сливается с ней
 *   (набор текста). Время — по часам окружения приложения (`env.clock`), без приложения —
 *   `Date.now()`.
 *
 * @group Undo
 */
export type UndoCoalesce = 'tick' | 'command' | number;

/**
 * Настройки {@link createUndo}.
 *
 * @group Undo
 */
export interface UndoOptions {
  /**
   * Сколько шагов отмены держать, не меньше 1; самые старые вытесняются. По умолчанию — 200,
   * `Infinity` — без предела.
   */
  readonly limit?: number;
  /** Как записи складываются в шаги. По умолчанию — `'tick'`. */
  readonly coalesce?: UndoCoalesce;
  /**
   * Приложение (`createApp`): его команды задают шаги (`coalesce: 'command'`), его часы считают
   * окно (число). Отмена, созданная в `setup` или `onStart` уровня приложения, в правилах или
   * плагине, находит приложение сама.
   */
  readonly app?: object;
}

/**
 * Отмена правок поддерева: стек шагов и управление.
 *
 * @group Undo
 */
export interface Undo {
  /** Есть что отменить. */
  readonly canUndo: ReadonlySignal<boolean>;
  /** Есть что вернуть. */
  readonly canRedo: ReadonlySignal<boolean>;
  /** Сколько шагов можно отменить. */
  readonly depth: ReadonlySignal<number>;
  /**
   * Отменить последний шаг: вернуть поддерево к состоянию до него.
   *
   * Вызывайте из обработчика события, команды или кода приложения, а не внутри `effect` и
   * `computed`: отмена пишет модель и выполняет отложенные записи правил. Внутри эффекта она
   * работает, но эффект, который сам читает поддерево, сработает на её запись снова; в режиме
   * разработки такой вызов предупреждает. То же — для {@link Undo.redo}.
   *
   * @returns `false` — отменять нечего.
   */
  undo(): boolean;
  /**
   * Вернуть отменённый шаг. Новая запись после отмены обрезает то, что можно вернуть.
   *
   * @returns `false` — возвращать нечего.
   */
  redo(): boolean;
  /**
   * Выполнить `fn` в `batch`: все её записи — один шаг, как бы ни было задано схлопывание. Шаг не
   * сливается ни с предыдущим, ни со следующим. `fn` синхронная.
   *
   * @returns То, что вернула `fn`.
   */
  transaction<R>(fn: () => R): R;
  /**
   * Граница схлопывания: следующая запись не сольётся с предыдущим шагом. Ставится там, где
   * пользователь считает действие законченным: уход фокуса с поля, отправка.
   */
  breakMerge(): void;
  /**
   * Не записывать правки в стек до {@link Undo.resume}: загрузка, служебная запись. Счётчик:
   * сколько `pause`, столько и `resume`. Отмена и возврат работают и на паузе.
   */
  pause(): void;
  /** Снова записывать правки: следующий шаг вернёт к состоянию на момент возобновления. */
  resume(): void;
  /** Очистить стек: отменять и возвращать нечего. */
  clear(): void;
  /**
   * Перестать следить за поддеревом и очистить стек. Отмена, созданная в области (`setup` уровня,
   * `scope.run`), снимается вместе с ней.
   */
  dispose(): void;
}

/** Шаг отмены: состояние поддерева до шага и ключ, с которым он записан. */
interface Step {
  readonly value: unknown;
  /** Ключ схлопывания; `undefined` — с шагом не сливается ничего. */
  key: unknown;
}

/** Глубина по умолчанию — та же, что у истории правок билдера и редактора Monaco. */
const DEFAULT_LIMIT = 200;

/**
 * Идёт ли сейчас эффект или отслеживаемый `computed`: чтение сигнала там подписывает читающего, и
 * сигнал узнаёт о первом подписчике (`watched`). Только для предупреждения в разработке: пробный
 * сигнал остаётся в зависимостях эффекта до его следующего прогона.
 */
function insideTracking(): boolean {
  let tracked = false;
  void signal(0, { watched: () => (tracked = true) }).value;
  return tracked;
}

/**
 * Отмена правок поддерева модели: стек снимков с отменой, возвратом и схлопыванием записей в шаги.
 *
 * - **Поддерево** — ручка модели: `model.$.<группа>`, `model.$.<массив>`, поле `nullable`, вся
 *   модель (`model.$`) или лист. Отмена следит за значением поддерева и записывает каждую его
 *   смену; правки вне поддерева её не касаются. Вешайте отмену на то, что правит пользователь
 *   (документ, строки таблицы), а не на всю модель приложения: тема и язык тогда не отменяются.
 * - **Шаг** — записи, слитые схлопыванием ({@link UndoCoalesce}); {@link Undo.transaction} и
 *   {@link Undo.breakMerge} задают шаги явно. Границы шагов — команда, транзакция, `breakMerge`,
 *   пауза — действуют и внутри внешнего `batch`: записи до границы отмена учитывает на ней, не
 *   дожидаясь конца `batch`.
 * - **Реакции правил** модели, отложенные на микрозадачу (нормализация `transformValue`, копия
 *   `syncFields` и цепочки таких записей), входят в шаг правки, на которую правило ответило, при
 *   любом схлопывании: одна команда — один шаг вместе с нормализацией. Реакции приходят после всех
 *   записей такта, поэтому реакции двух команд одного такта входят в шаг второй. Реакция на правку,
 *   которая в стек не пишется (пауза, гидратация), шагом не становится; реакция, поставленная в такте
 *   создания отмены (нормализация правила, созданного рядом с ней в `setup`), — начальное
 *   состояние, а не шаг.
 * - **Без записи в стек**: запись снимка при гидратации (`initialState`, `app.hydrate` — флаг
 *   воспроизведения), сами отмена и возврат, правки на паузе ({@link Undo.pause}). Гидратация и
 *   шагов не стирает: `undo()` после `app.hydrate` вернёт поддерево к состоянию до последнего шага,
 *   записанного раньше, а гидрированное значение уйдёт в возврат. Если снимок заменяет поддерево
 *   целиком (перемотка в devtools, загрузка), очистите стек — {@link Undo.clear} после
 *   `app.hydrate` или в плагине по событию `hydrate`.
 * - **Восстановление** — запись снимка в поддерево: производные поля (`computeFrom`) не
 *   пишутся, а пересчитываются; массив с ключом строки сохраняет узлы строк с тем же ключом.
 *   Правила модели (`watchField`, `transformValue`, `syncFields`) отвечают на восстановление, как
 *   на любую запись, и их записи входят в него, а не в новый шаг: правило, которое стирает поле при
 *   смене другого, сотрёт его и при отмене.
 * - `canUndo`, `canRedo`, `depth` — сигналы только для чтения: кнопки «Отменить» и «Вернуть»
 *   подписываются на них.
 *
 * @param target - Ручка поддерева модели или записываемый сигнал.
 * @param options - Глубина, схлопывание и приложение.
 * @returns Отмена: стек и управление.
 * @throws `TypeError` — `target` не ручка модели и не сигнал; `app` — не приложение `createApp`.
 *   `RangeError` — `limit` меньше 1 или не число.
 *
 * @example
 * ```typescript
 * import { arrayOf, createModel } from '@reformer/core/model';
 * import { createUndo } from '@reformer/core/undo';
 *
 * const blankRow = () => ({ id: '', text: '' });
 * const model = createModel({ title: '', rows: arrayOf(blankRow, [], { key: 'id' }) });
 * const history = createUndo(model.$.rows, { limit: 100, coalesce: 500 });
 *
 * model.rows.push({ id: 'a', text: 'Первая' });
 * history.canUndo.value; // true
 * history.undo(); // строки — как до push
 * history.redo(); // строка вернулась
 *
 * history.transaction(() => {
 *   model.rows.push({ id: 'b', text: 'Вторая' });
 *   model.rows.removeAt(0);
 * }); // один шаг
 * ```
 *
 * @group Undo
 */
export function createUndo(target: { peek(): unknown }, options: UndoOptions = {}): Undo {
  const { limit = DEFAULT_LIMIT, coalesce = 'tick', app } = options;
  const node = containerNodeOf(target);
  if (!node && !isSignal(target)) {
    let message = 'createUndo: target';
    if (/* @__PURE__ */ canReadNodeEnvironment() && process.env.NODE_ENV !== 'production') {
      message +=
        ' — не ручка модели и не сигнал. Передайте ручку поддерева: model.$.<группа>, ' +
        'model.$.<массив> или model.$ целиком (не значение model.<поле>).';
    }
    throw new TypeError(`[@reformer/core] ${message}`);
  }
  // NaN и отрицательный предел ломали стек молча: сравнение с NaN ложно — стек без предела, а с
  // отрицательным истинно всегда — стек пуст.
  if (!(limit >= 1)) {
    let message = 'createUndo: limit';
    if (/* @__PURE__ */ canReadNodeEnvironment() && process.env.NODE_ENV !== 'production') {
      message += ` — ${String(limit)}: нужно число шагов не меньше 1 (Infinity — без предела).`;
    }
    throw new RangeError(`[@reformer/core] ${message}`);
  }
  const link = appLinkOf(app);
  if (app !== undefined && !link) {
    let message = 'createUndo: app';
    if (/* @__PURE__ */ canReadNodeEnvironment() && process.env.NODE_ENV !== 'production') {
      message += ' — не приложение createApp из этой копии ядра.';
    }
    throw new TypeError(`[@reformer/core] ${message}`);
  }
  if (
    /* @__PURE__ */ canReadNodeEnvironment() &&
    process.env.NODE_ENV !== 'production' &&
    coalesce === 'command' &&
    !link
  ) {
    console.warn(
      "[@reformer/core] createUndo: coalesce 'command' без приложения — команд не видно, шаги " +
        "складываются как 'tick'. Передайте app или создайте отмену в setup уровня приложения."
    );
  }

  // Значение группы — её агрегат, а не `.value` ручки: поле группы с именем `value` его затеняет.
  const source = (node ? node.aggregate() : target) as ReadonlySignal<unknown>;
  const write = node
    ? (value: unknown): void => node.set(value)
    : (value: unknown): void => {
        (target as Signal<unknown>).value = value;
      };
  const past: Step[] = [];
  const future: Step[] = [];
  const depth = new OwnedSignal(0);
  const canRedo = new OwnedSignal(false);
  /** Значение поддерева, которое отмена уже видела: состояние «до» следующей записи. */
  let current = source.peek();
  /** Пауза: счётчик `pause` и запись самой отмены. */
  let paused = 0;
  /**
   * Такт записей ({@link writeSpan}), в котором отмена последний раз учла правку: шагом, паузой,
   * гидратацией или восстановлением. Отложенные записи правил, поставленные в этом такте, — реакции
   * на учтённую правку: они входят в неё, а не в новый шаг. Начальный такт — такт создания:
   * нормализация правил, созданных рядом с отменой, — начальное состояние, а не правка.
   */
  let span = writeSpan();
  /** Ключ окна по времени и время последней записи в нём. */
  let windowKey: object | undefined;
  let lastAt = 0;
  /**
   * Внешняя команда приложения, начатая последней: её ключ действует, пока идёт синхронная часть
   * команд ({@link activeCommandId}). Конец синхронной части асинхронной команды событием не
   * отмечен — запись сразу после её вызова, в том же такте, уже не её.
   */
  let command: number | undefined;
  /** Команда закончилась (`end`, `error`), а её записи внутри внешнего `batch` ещё учитываются. */
  let closing = false;
  /** Ключ идущей транзакции. */
  let transactionKey: object | undefined;
  /** Отмена не снята: снятая не отменяет и не возвращает. */
  let live = true;

  const sync = (): void => {
    depth.set(past.length);
    canRedo.set(future.length > 0);
  };

  /** Ключ схлопывания записи, которая идёт сейчас. */
  const keyNow = (): unknown => {
    if (transactionKey) return transactionKey;
    if (typeof coalesce === 'number') {
      const now = link ? link.env.clock.now() : Date.now();
      if (!windowKey || now - lastAt >= coalesce) windowKey = {};
      lastAt = now;
      return windowKey;
    }
    return command !== undefined && (closing || activeCommandId() !== undefined)
      ? command
      : writeSpan();
  };

  /** Поддерево сменило значение: записать прежнее шагом либо слить с вершиной. */
  const observe = (next: unknown): void => {
    if (next === current) return;
    const before = current;
    current = next;
    // Реакция правила на учтённую правку: та уже записана шагом либо не записывается вовсе.
    if (inDeferredWrite() && writeSpan() === span) return;
    span = writeSpan();
    if (paused || isReplaying()) return;
    const key = keyNow();
    if (past[past.length - 1]?.key !== key) {
      past.push({ value: before, key });
      if (past.length > limit) past.shift();
    }
    future.length = 0;
    sync();
  };

  /**
   * Учесть записи, которых эффект отмены ещё не видел: внутри внешнего `batch` он сработает только
   * после него, когда граница шага (команда, транзакция, `breakMerge`, пауза) уже пройдена. Записи
   * до границы получают ключ, действовавший до неё.
   */
  const catchUp = (): void => {
    if (live) observe(source.peek());
  };

  /** Закрыть вершину стека: следующая запись с ней не сольётся. */
  const closeTop = (): void => {
    const top = past[past.length - 1];
    if (top) top.key = undefined;
  };

  /**
   * Перенести шаг: снять с `from`, записать его состояние, прежнее положить в `to`.
   *
   * Восстановление — синхронная точка, как гидратация. Отложенные записи, поставленные до него
   * (реакции правил модели на последнюю правку), выполняются сразу и входят в последний шаг.
   * Поставленные самим восстановлением — тоже сразу и на паузе: иначе они пришли бы на микротаске
   * новым шагом и обрезали бы возврат.
   *
   * Всё — вне отслеживания: вызванная внутри эффекта отмена выполняет записи правил в его стеке, и
   * сигналы, которые они читают, подписали бы этот эффект.
   */
  const move = (from: Step[], to: Step[]): boolean => {
    if (!live) return false;
    if (
      /* @__PURE__ */ canReadNodeEnvironment() &&
      process.env.NODE_ENV !== 'production' &&
      insideTracking()
    ) {
      console.warn(
        '[@reformer/core] createUndo: undo() или redo() внутри effect или computed — отмена пишет ' +
          'модель и выполняет записи правил в чужом эффекте, а эффект, читающий поддерево, ' +
          'сработает снова. Вызывайте из обработчика события или команды.'
      );
    }
    return untracked(() => {
      flushDeferredWrites();
      // Запись внутри незакрытого `batch` отмена ещё не видела: сначала она — шагом.
      catchUp();
      const step = from.pop();
      if (!step) return false;
      const before = current;
      paused++;
      try {
        write(step.value);
        flushDeferredWrites();
      } finally {
        paused--;
      }
      // Внутри внешнего `batch` эффект отмены сработает позже: значение он увидит уже прежним.
      current = source.peek();
      span = writeSpan();
      to.push({ value: before, key: undefined });
      closeTop();
      sync();
      return true;
    });
  };

  const stop = effect(() => observe(source.value));

  const off =
    coalesce === 'command'
      ? link?.on((event) => {
          if (event.type !== 'command') return;
          const { id, parent, phase } = event as CommandEvent;
          if (parent !== undefined) return;
          // Записи до начала команды — с прежним ключом, записи до её конца — с её собственным.
          closing = phase !== 'start';
          catchUp();
          closing = false;
          command = phase === 'start' ? id : undefined;
        })
      : undefined;

  const release = (): void => {
    live = false;
    stop();
    off?.();
    past.length = future.length = 0;
    sync();
  };
  // Отмена, созданная в области (setup уровня, scope.run), снимается с ней; в снятой — сразу.
  const detach = getCurrentScope()?.add(release);

  return {
    canUndo: computed(() => depth.value > 0),
    canRedo,
    depth,
    undo: () => move(past, future),
    redo: () => move(future, past),
    transaction<R>(fn: () => R): R {
      const outer = transactionKey;
      catchUp();
      transactionKey ??= {};
      try {
        return batch(fn);
      } finally {
        catchUp();
        transactionKey = outer;
      }
    },
    breakMerge() {
      catchUp();
      closeTop();
    },
    pause() {
      catchUp();
      paused++;
    },
    resume() {
      if (paused > 0 && --paused === 0) current = source.peek();
    },
    clear() {
      past.length = future.length = 0;
      sync();
    },
    dispose() {
      detach?.();
      release();
    },
  };
}
