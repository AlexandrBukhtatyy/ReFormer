/**
 * Единый декларативный выбор СТРАТЕГИИ валидации — `@reformer/core/validation`.
 *
 * Стратегия решает только **КОГДА** запускать schema-валидацию и **с каким `touch`**. Движок прогона
 * не дублируется: раннер (`./run`) уже разносит ошибки по нодам, гасит валидные диффом, отменяет
 * устаревший прогон (`AbortController`) и дедуплицирует по идентичности `(model, schema)`. Реактивные
 * триггеры (`change`/`blur`) строятся тем же паттерном, что `revalidateWhen`: один `effect`, подписка на
 * ручки значений модели через {@link eachValueSignal} (без ручного перечисления зависимостей).
 *
 * С нодами стратегия соприкасается в одном месте — триггер `blur` читает счётчик уходов из поля
 * через реестр «ручка → нода». Всё остальное о нодах знает раннер.
 *
 * @module form/validation/strategy
 */

import { effect, signal, untracked, type ReadonlySignal } from '@preact/signals-core';
import { eachValueSignal } from '../../model/create-model';
import type { FormModel, PathAwareSignal } from '../../model/types';
import { GLOBAL_NODES } from '../signal-node-registry';
import {
  cancelRun,
  isTouchByValidation,
  runAndApply,
  type NodeScope,
  type ValidationTouch,
} from './run';
import type { ValidationResult, ValidationDefinition } from './types';
import { canReadNodeEnvironment } from '../../runtime-environment';

/**
 * Когда запускается schema-валидация:
 * - `submit` (по умолчанию) — только явным прогоном (`validate()`, отправка);
 * - `blur` — при потере фокуса поля (каждый уход из любого листа, и повторный тоже);
 * - `change` — на каждый ввод (с опц. `debounce`);
 * - `afterFirstSubmit` — тихо до первой попытки отправки (`run({ submit: true })`), затем live
 *   (см. `liveAfterSubmit`). Проверка без отправки (`validate()`) фазу не переключает; сброс формы
 *   (`form.reset()` сборки, {@link FormValidationController.resetPhase}) возвращает тихую фазу.
 */
export type ValidationStrategyKind = 'submit' | 'blur' | 'change' | 'afterFirstSubmit';

export interface ValidationStrategyOptions {
  /** Стратегия запуска. Default `'submit'`. */
  strategy?: ValidationStrategyKind;
  /** Debounce (мс) для live-фаз (`change` и live-часть `afterFirstSubmit`). Default `0`. */
  debounce?: number;
  /** Режим live-фазы для `afterFirstSubmit`. Default `'change'`. */
  liveAfterSubmit?: 'change' | 'blur';
  /**
   * Ноды сборки, в которые ложатся замечания и чьи уходы из поля будят `blur`. Задаёт сборка
   * `createForm`; без неё — общий реестр, то есть последняя собранная над моделью форма.
   *
   * @internal
   */
  nodes?: NodeScope;
}

/**
 * Опции полного прогона {@link FormValidationController.run}.
 */
export interface FormValidationRunOptions {
  /**
   * Какие поля пометить тронутыми: `true` (по умолчанию) — проверенные правилами; `'all'` — они же,
   * а при отказе (`invalid`, `error`) ещё и вся форма.
   */
  touch?: true | 'all';
  /**
   * Прогон — попытка отправки: переводит `afterFirstSubmit` в живую фазу. Проверка без отправки
   * (`validate()`, кнопка «Проверить») фазу не трогает.
   */
  submit?: boolean;
}

export interface FormValidationController {
  /**
   * Полный прогон схемы с раскрытием замечаний проверенных полей (`touch: true`). Попыткой
   * отправки не считается: `afterFirstSubmit` остаётся в тихой фазе. Возвращает `true` только для
   * статуса `valid`: ошибки, сбой правила и отмена дают `false`.
   */
  validate(): Promise<boolean>;
  /**
   * Полный прогон с полным результатом: по статусу отличают ошибки (`invalid`) от сбоя правила
   * (`error`) и отмены (`cancelled`). Без опций — тот же прогон, что
   * {@link FormValidationController.validate}; `{ submit: true }` — попытка отправки,
   * `{ touch: 'all' }` — при отказе раскрыть всю форму.
   */
  run(options?: FormValidationRunOptions): Promise<ValidationResult>;
  /**
   * Армировать реактивные подписки стратегии. Идемпотентно. Возвращает `dispose`. НЕ звать при SSR.
   *
   * После {@link FormValidationController.dispose} контроллер армируется ЗАНОВО: React монтирует
   * компоненты повторно (StrictMode в разработке, remount по роуту), и «одноразовый» контроллер
   * после такого цикла молча оставался бы без живой валидации.
   */
  start(): () => void;
  /**
   * Вернуть стратегию в исходную фазу — для сброса формы: `afterFirstSubmit` снова молчит до
   * следующей попытки отправки. Отложенный (`debounce`) и идущий прогоны отменяются — они о
   * значениях до сброса (идущий `validate()` или `run()` получит `cancelled`). Подписки
   * `afterFirstSubmit` снимаются до следующей попытки отправки, остальных стратегий — остаются;
   * значения и замечания не трогаются: их сбрасывает форма.
   *
   * Сборка `createForm` зовёт его сама из `form.reset()` своей формы.
   */
  resetPhase(): void;
  /**
   * Снять подписки и таймеры, отменить идущий прогон (его `validate()` или `run()` получит
   * `cancelled`). Идемпотентно; после него `start()` снова армирует стратегию.
   */
  dispose(): void;
  /** Идёт ли прогон (submit или live) — снапшот. */
  readonly isValidating: boolean;
  /** Реактивный сигнал состояния прогона (для тонкой подписки в UI). */
  readonly validating: ReadonlySignal<boolean>;
}

/**
 * Собрать контроллер валидации формы с выбранной стратегией запуска. Движок прогона — тот же, что у
 * `validateModel`.
 *
 * Фабрика ЧИСТАЯ до `start()` (никаких подписок) — безопасна для SSR/headless. Реактивные триггеры
 * арминуются только в `start()` (в React — из `useEffect`).
 *
 * @typeParam T - Форма данных модели.
 * @param model - Модель данных.
 * @param schema - Схема валидации. **Стабильная ссылка** (иначе устаревший прогон не отменится).
 * @param options - {@link ValidationStrategyOptions}.
 *
 * @example
 * ```ts
 * const ctrl = createFormValidation(model, schema, { strategy: 'afterFirstSubmit', debounce: 300 });
 * const dispose = ctrl.start();               // на клиенте
 * const ok = await ctrl.validate();           // проверка: замечания проверенных полей
 * const sent = await ctrl.run({ touch: 'all', submit: true }); // попытка отправки: живая фаза
 * dispose();
 * ```
 */
export function createFormValidation<T>(
  model: FormModel<T>,
  schema: ValidationDefinition<T>,
  options: ValidationStrategyOptions = {}
): FormValidationController {
  const { strategy = 'submit', debounce = 0, liveAfterSubmit = 'change' } = options;
  const nodes = options.nodes ?? GLOBAL_NODES;

  const _validating = signal(false);
  let inFlight = 0;
  let submitted = false;
  /** Стратегия запущена (`start()` без `dispose()`); подписки живой фазы — отдельно, в `disposeFx`. */
  let started = false;
  // Признак «стратегия армирована» — он же гарант идемпотентности start(). Отдельного флага
  // `disposed` НЕТ намеренно: контроллер переиспользуемый, см. док `start()`.
  let disposeFx: (() => void) | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;

  const run = async (touch: ValidationTouch, live = false): Promise<ValidationResult> => {
    inFlight++;
    _validating.value = true;
    try {
      // Проверка формы: выключенные поля не участвуют — как и в агрегате `valid`.
      return await runAndApply(model, schema, { touch, skipDisabled: true, nodes, live });
    } finally {
      if (--inFlight === 0) _validating.value = false;
    }
  };

  const fireLive = (): void => {
    // live-прогон НЕ метит touched — ошибки видны только по dirty/touched. Результат никто не ждёт,
    // поэтому исключение схемы ловится здесь: иначе оно осталось бы необработанным отклонением.
    // Живой прогон не спрашивает async-правила о значениях, на которые ответ уже есть.
    run(false, true).catch((error: unknown) => {
      if (/* @__PURE__ */ canReadNodeEnvironment() && process.env.NODE_ENV !== 'production') {
        console.error(
          '[@reformer/core/validation] живой прогон схемы завершился исключением',
          error
        );
      }
    });
  };
  /** Снять отложенный прогон и отменить идущий. */
  const cancelPending = (): void => {
    if (timer) {
      clearTimeout(timer);
      timer = undefined;
    }
    cancelRun(model as object, schema as object, nodes);
  };

  const fireLiveDebounced = (): void => {
    if (!debounce) {
      fireLive();
      return;
    }
    if (timer) clearTimeout(timer);
    timer = setTimeout(fireLive, debounce);
  };

  // Реактивная арматура: подписка на листья модели + прогон (пропуск инициализирующего запуска,
  // как в `revalidateWhen`). Для `afterFirstSubmit` — тишина до первой попытки отправки.
  const arm = (
    subscribe: (sig: PathAwareSignal<unknown>) => void,
    fire: () => void,
    begin?: () => void
  ): (() => void) => {
    let initial = true;
    return effect(() => {
      begin?.();
      // Листья И массивы целиком: поле-мультивыбор живёт на сигнале массива, и его `touched`
      // иначе не попал бы в подписку стратегии `blur`.
      eachValueSignal(model, subscribe); // change: sig.value | blur: уходы из поля → подписка
      if (initial) {
        initial = false;
        return;
      }
      if (strategy === 'afterFirstSubmit' && !submitted) return;
      // Синхронная часть прогона (вся схема) идёт вне отслеживания: иначе её чтения — условие
      // `validateWhen`, сигнал вне модели — стали бы триггерами живой проверки.
      untracked(fire);
    });
  };

  const controller: FormValidationController = {
    async validate() {
      return (await controller.run()).status === 'valid';
    },
    run(options) {
      // Живую фазу afterFirstSubmit включает только попытка отправки — с ней же заводятся
      // подписки, если стратегия уже запущена: до отправки им нечего делать.
      if (options?.submit) {
        submitted = true;
        if (started && !disposeFx) armLive();
      }
      return run(options?.touch ?? true);
    },
    start() {
      if (started) return () => controller.dispose(); // уже запущена — идемпотентно
      started = true;
      // `afterFirstSubmit` до первой попытки отправки молчит: подписка на все поля формы заводится
      // вместе с живой фазой, а не при монтировании.
      if (strategy !== 'afterFirstSubmit' || submitted) armLive();
      return () => controller.dispose();
    },
    resetPhase() {
      submitted = false;
      // Тихая фаза `afterFirstSubmit` подписок не держит — до следующей попытки отправки.
      if (strategy === 'afterFirstSubmit') {
        disposeFx?.();
        disposeFx = undefined;
      }
      // Отложенный и идущий прогоны — о значениях до сброса: их замечания легли бы на сброшенную
      // форму невидимыми и проявились бы при первом вводе.
      cancelPending();
    },
    dispose() {
      started = false;
      disposeFx?.();
      disposeFx = undefined;
      // Идущий прогон тоже отменяется: его async-правило иначе ответило бы уже снятой форме.
      cancelPending();
    },
    get isValidating() {
      return _validating.value;
    },
    get validating() {
      return _validating;
    },
  };

  /** Завести реактивные подписки живой фазы. */
  function armLive(): void {
    {
      const mode = strategy === 'afterFirstSubmit' ? liveAfterSubmit : strategy;
      if (mode === 'change') {
        disposeFx = arm((sig) => void sig.value, fireLiveDebounced);
      } else if (mode === 'blur') {
        // blur — уже дискретное событие; дебаунс не нужен, метка touched сама раскрывает поле.
        // Подписка — на счётчик уходов, а не на саму метку: у тронутого поля `touched` при
        // повторном уходе не меняется, и поле, уже помеченное прошлым уходом, проверкой шага или
        // отказом отправки, иначе не перепроверялось бы вовсе. У контейнера счётчика нет — там метка.
        // Метку, которую ставит сама проверка (прогон с касанием, отказ отправки), за уход из поля
        // не считаем: иначе прогон будил бы лишний живой, а тот отменял бы его самого.
        //
        // Эффект перезапускается и от смены состава массива — на него он подписан, чтобы видеть
        // уходы из новых строк, — но добавленная или удалённая строка уходом из поля не является.
        // Поэтому прогон — только когда счётчик ухода какой-то ноды вырос с прошлого раза.
        const seen = new WeakMap<object, number>();
        let left = false;
        disposeFx = arm(
          (sig) => {
            const node = nodes.get(sig) as
              | { touched: ReadonlySignal<boolean>; touches?: ReadonlySignal<number> }
              | undefined;
            if (node === undefined) return;
            const mark = node.touches?.value ?? (node.touched.value ? 1 : 0);
            const before = seen.get(node);
            if (before !== undefined && mark > before) left = true;
            seen.set(node, mark);
          },
          () => {
            if (left && !isTouchByValidation()) fireLive();
          },
          () => {
            left = false;
          }
        );
      }
      // 'submit' — реактивно ничего не арминг (работает только validate()).
    }
  }

  return controller;
}
