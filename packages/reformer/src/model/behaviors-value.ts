/**
 * Value-операции behavior на сигналах модели — чистый слой данных.
 *
 * Эти операторы читают сигналы-источники и пишут сигнал-цель — НОДЫ не нужны, реестра сигнал→нода
 * они не касаются. Цель не входит в источники → цикла нет; запись синхронная/отложенная с peek-guard
 * (idempotent). Не зависят от form-слоя.
 *
 * Операции над состоянием ноды (`enableWhen`/`disableWhen`) вынесены в
 * {@link module:form/behaviors/node} — они резолвят ноду по сигналу через реестр из `createForm`.
 *
 * @group Model
 * @module model/behaviors-value
 */

import { effect, untracked, type Signal, type ReadonlySignal } from '@preact/signals-core';
import { deferredWrites } from './safe-effect';
import { ownedByScope } from './scope';
import { markDerived, unmarkDerived } from './derived-registry';
import { isReplaying } from './replay';

/** Функция отписки от behavior-эффекта. */
export type BehaviorCleanup = () => void;

/* eslint-disable @typescript-eslint/no-explicit-any */

/**
 * Вычисляемое поле: `target = fn(...sourceValues)` при изменении источников.
 *
 * Цель помечается производной (`markDerived`), как у оператора поведения `computeFrom` из
 * `@reformer/core/behaviors`: запись данных (`model.set`, `model.patch`, гидратация) и сброс
 * (`model.reset`) её не трогают, а `isDirty()` её не учитывает — значением владеет расчёт. Цель
 * может быть и массивом целиком (`model.$.items`). Отписка снимает пометку. В поведении формы
 * нужен оператор — он ещё и защищён от циклов; примитив — для модели без формы.
 *
 * Пересчёт запускают только `sources`: сигналы, прочитанные внутри `fn` и `when`, — снимок на момент
 * пересчёта, а не зависимость.
 *
 * @group Model
 * @param sources Сигналы-источники (`model.$.a`, `model.$.b`).
 * @param target Сигнал-цель (`model.$.total`).
 * @param fn Функция вычисления значения.
 * @param options.when Опциональное условие (получает значения источников); если false — пропуск.
 * @returns Cleanup для отписки.
 *
 * @example
 * ```typescript
 * computeFrom([model.$.price, model.$.qty], model.$.total, (price, qty) => price * qty);
 * ```
 */
export function computeFrom<R>(
  sources: ReadonlySignal<any>[],
  target: Signal<R>,
  fn: (...values: any[]) => NoInfer<R>,
  options?: { when?: (...values: any[]) => boolean }
): BehaviorCleanup {
  markDerived(target); // запись данных и сброс не затирают вычисляемое поле
  let marked = true;
  const stop = effect(() => {
    const values = sources.map((s) => s.value); // подписка — только на источники
    if (options?.when && !untracked(() => options.when!(...values))) return;
    const next = untracked(() => fn(...values));
    if (target.peek() !== next) target.value = next;
  });
  return ownedByScope(() => {
    stop();
    // Отписку зовут и область, и вызывающий: пометка снимается один раз (счётчик владельцев).
    if (marked) unmarkDerived(target);
    marked = false;
  });
}

/**
 * Копирование значения `source → target` (опционально по условию/с трансформом).
 *
 * Гидратация приложения цель не переписывает: снимок уже согласован, и копирование на запись
 * снимка не отвечает.
 *
 * @group Model
 * @example
 * ```typescript
 * copyFrom(model.$.email, model.$.emailAdditional, { when: () => model.sameEmail });
 * ```
 */
export function copyFrom<T>(
  source: ReadonlySignal<T>,
  target: Signal<T>,
  options?: { when?: () => boolean; transform?: (value: T) => T }
): BehaviorCleanup {
  return ownedByScope(
    effect(() => {
      const value = source.value; // подписка на источник
      if (options?.when && !options.when()) return; // условие тоже реактивно (читает свои сигналы)
      // Гидратация пропускается после чтений: подписки на условие и источник остаются прежними.
      if (isReplaying()) return;
      const next = options?.transform ? options.transform(value) : value;
      if (target.peek() !== next) target.value = next;
    })
  );
}

/**
 * Реакция на изменение поля: вызывает `cb(value)` при каждом изменении (по умолчанию без вызова на
 * инициализации; `immediate: true` — вызвать сразу).
 *
 * Реакция зависит только от `source`: сигналы, которые колбэк читает, его не перезапускают. На
 * гидратацию приложения реакции нет: город, только что пришедший из снимка, смена страны в том же
 * снимке не стирает.
 *
 * @group Model
 * @example
 * ```typescript
 * watchField(model.$.country, async (country) => {
 *   model.city = '';
 *   // ... загрузить города
 * });
 * ```
 */
export function watchField<T>(
  source: ReadonlySignal<T>,
  cb: (value: T) => void,
  options?: { immediate?: boolean }
): BehaviorCleanup {
  let initial = true;
  return ownedByScope(
    effect(() => {
      const value = source.value; // подписка
      if (initial) {
        initial = false;
        if (!options?.immediate) return;
      } else if (isReplaying()) return;
      // Вне отслеживания: иначе каждое чтение внутри колбэка подписало бы эффект, и колбэк
      // срабатывал бы на смену чужих сигналов с прежним значением источника.
      untracked(() => cb(value));
    })
  );
}

/**
 * Трансформация значения поля (идемпотентная): при изменении пишет `transformer(value)` обратно.
 * Запись отложена (`runOutsideEffect`) во избежание «Cycle detected» (эффект читает и пишет один сигнал).
 * Значение из гидратации приложения не трансформируется: оно пришло таким, каким его сохранили.
 *
 * @group Model
 * @example
 * ```typescript
 * transformValue(model.$.promoCode, (v) => (v ?? '').toUpperCase());
 * ```
 */
export function transformValue<T>(
  target: Signal<T>,
  transformer: (value: T) => T
): BehaviorCleanup {
  let applying = false;
  const writes = deferredWrites();
  const stop = effect(() => {
    void target.value; // подписка
    // Собственная запись не зацикливает оператор; запись гидратации он не трансформирует.
    if (applying || isReplaying()) return;
    writes.schedule(() => {
      // Текущее значение, а не замкнутое при прогоне: иначе подписчик увидел бы откат к
      // преобразованию старого значения ('abc' → 'AB' → 'ABC').
      const next = transformer(target.peek());
      if (target.peek() === next) return;
      applying = true;
      try {
        target.value = next;
      } finally {
        applying = false;
      }
    }, target);
  });
  return ownedByScope(() => {
    stop();
    writes.cancelAll();
  });
}

/**
 * Опции {@link resetWhen}. Без `resetValue` поле сбрасывается в `null`, поэтому `resetValue`
 * обязателен, если `null` не входит в тип поля: `resetWhen(model.$.promoCode, cond)` для поля
 * `string` не компилируется — нужно `{ resetValue: '' }`.
 *
 * @group Behaviors
 */
export type ResetWhenOptionsArg<T> = null extends T
  ? [options?: { resetValue?: NoInfer<T> }]
  : [options: { resetValue: NoInfer<T> }];

/**
 * Сброс значения поля к `resetValue` (по умолчанию `null`), когда `condition` истинно.
 *
 * @group Model
 * @example
 * ```typescript
 * resetWhen(model.$.cardNumber, () => model.paymentType !== 'card', { resetValue: '' });
 * ```
 */
export function resetWhen<T>(
  target: Signal<T>,
  condition: () => boolean,
  ...[options]: ResetWhenOptionsArg<T>
): BehaviorCleanup {
  const resetValue = (options?.resetValue ?? null) as T;
  const writes = deferredWrites();
  const stop = effect(() => {
    condition(); // подписка на сигналы условия
    writes.schedule(() => {
      // Условие — в момент записи: если к нему оно снова ложно (сброс и загрузка данных в одном
      // обработчике), поле не стирается.
      if (condition() && target.peek() !== resetValue) target.value = resetValue;
    }, target);
  });
  return ownedByScope(() => {
    stop();
    writes.cancelAll();
  });
}

/**
 * Двусторонняя синхронизация двух полей (опционально с трансформом `a → b`).
 * Сходимость обеспечивается peek-guard'ом; флаг предотвращает лишние круги. При создании источник —
 * `a`: `b` получает его значение (через `transform`), обратной записи при создании нет. Записи в
 * оба поля в одном тике — побеждает последняя. Гидратация приложения пишет пару как есть, без
 * синхронизации: снимок её уже согласовал.
 *
 * @group Model
 * @example
 * ```typescript
 * syncFields(model.$.field1, model.$.field2);
 * ```
 */
export function syncFields<T>(
  a: Signal<T>,
  b: Signal<NoInfer<T>>,
  options?: { transform?: (value: T) => T }
): BehaviorCleanup {
  const transform = options?.transform;
  let updating = false;
  let initialB = true;
  const writes = deferredWrites();
  // Задания пишут текущее значение источника, а не замкнутое при прогоне: иначе две начальные
  // записи меняли поля местами и теряли данные. Побеждает последняя запись: новое задание
  // отменяет ожидающее — иначе начальное копирование a → b затёрло бы запись в b, сделанную в том
  // же тике сразу после создания связи.
  const d1 = effect(() => {
    void a.value;
    if (updating) return;
    writes.cancelAll();
    if (isReplaying()) return;
    writes.schedule(() => {
      updating = true;
      try {
        const current = a.peek();
        const next = transform ? transform(current) : current;
        if (b.peek() !== next) b.value = next;
      } finally {
        updating = false;
      }
    }, b);
  });
  const d2 = effect(() => {
    void b.value;
    // Первый прогон — только подписка: при создании направление одно, a → b.
    if (initialB) {
      initialB = false;
      return;
    }
    if (updating) return;
    writes.cancelAll();
    if (isReplaying()) return;
    writes.schedule(() => {
      updating = true;
      try {
        const current = b.peek();
        // Пара уже согласована — писать нечего: `a` хранит свою форму значения (телефон с
        // форматированием), и запись `b` её бы стёрла. Так выходит после сброса: он пишет поля по
        // очереди, последней срабатывает эта сторона, а значения уже совпали.
        const source = a.peek();
        if ((transform ? transform(source) : source) === current) return;
        if (source !== current) a.value = current;
      } finally {
        updating = false;
      }
    }, a);
  });
  return ownedByScope(() => {
    d1();
    d2();
    writes.cancelAll();
  });
}

/**
 * Вызывает `revalidate()` при изменении зависимостей (не на инициализации). Валидация on-demand
 * (`validateModel` из `@reformer/core/validation`), поэтому ревалидация выражается явным колбэком.
 *
 * @group Model
 * @example
 * ```typescript
 * revalidateWhen([model.$.maxAmount], () => void validateModel(model, schema));
 * ```
 */
export function revalidateWhen(
  deps: ReadonlySignal<unknown>[],
  revalidate: () => void
): BehaviorCleanup {
  let initial = true;
  const writes = deferredWrites();
  const stop = effect(() => {
    deps.forEach((d) => d.value); // подписка на зависимости
    if (initial) {
      initial = false;
      return;
    }
    writes.schedule(() => revalidate());
  });
  return ownedByScope(() => {
    stop();
    writes.cancelAll();
  });
}

/* eslint-enable @typescript-eslint/no-explicit-any */
