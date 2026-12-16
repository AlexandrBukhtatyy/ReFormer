/**
 * Мост сигналов ядра в сигналы Angular: `fromCoreSignal` и `injectCoreComputed`.
 *
 * Состояние живёт в сигналах `@preact/signals-core`: Angular о них не знает, и чтение такого
 * сигнала в шаблоне шаблон на него не подписывает. Мост читает сигналы в эффекте ядра и отдаёт
 * результат сигналом Angular — на него шаблон подписывается обычным способом, а смена значения сама
 * планирует перерисовку: зона для этого не нужна.
 *
 * **Один долгоживущий эффект.** Эффект ядра заводится один раз, при первом чтении, и живёт до
 * снятия владельца (`DestroyRef`). На смену сигнала ядра он не пересоздаётся, а сам пересчитывает
 * значение: вычисление Angular (`current`) идёт внутри эффекта, поэтому одно исполнение `read` видят
 * оба графа — сигналы ядра запоминает эффект, сигналы Angular — вычисление.
 *
 * @module platforms/angular/signals
 */

import {
  DestroyRef,
  computed,
  inject,
  signal,
  untracked,
  type Injector,
  type Signal,
} from '@angular/core';
// Значения рантайма — голым спецификатором входа ядра: мост не делит чанков с рантаймом.
import { effect, signal as coreSignal } from '@reformer/core/signals';

/**
 * Мост: значение `read` сигналом Angular, подписка на сигналы ядра — одним эффектом ядра.
 *
 * Если пересчёт запустила смена сигнала Angular (новый вход компонента), вычисление прошло вне
 * эффекта ядра, и его зависимости ядро не видело: эффект перечитывает их в ближайшей микрозадаче.
 * Значение при этом уже новое; окно в одну микрозадачу касается только подписки — запись в новый
 * сигнал ядра внутри окна перерисовку не потеряет, она придёт с перечитыванием. Перерисовка Angular
 * без зоны идёт позже микрозадач, поэтому шаблон окна не видит.
 *
 * @param read - Чтение сигналов.
 * @param owner - Владелец подписки.
 * @param equal - Равенство значений: при равном результате сигнал не меняется.
 */
function bridge<T>(
  read: () => T,
  owner: DestroyRef,
  equal?: (previous: T, next: T) => boolean
): Signal<T> {
  // Счётчик смен сигналов ядра: его чтение делает вычисление ниже зависимым от них.
  const revision = signal(0);
  // Просьба перечитать зависимости: эффект ядра читает её и перезапускается на запись.
  const retrack = coreSignal(0);
  let stop: (() => void) | undefined;
  let insideEffect = false;
  let retrackQueued = false;
  let destroyed = false;

  const current = computed(
    () => {
      revision();
      // Вычисление вне эффекта ядра (сменился сигнал Angular): эффект перечитает зависимости.
      if (stop !== undefined && !insideEffect && !retrackQueued) {
        retrackQueued = true;
        queueMicrotask(() => {
          retrackQueued = false;
          if (!destroyed) retrack.value++;
        });
      }
      return read();
    },
    equal === undefined ? undefined : { equal }
  );

  owner.onDestroy(() => {
    destroyed = true;
    stop?.();
    stop = undefined;
  });

  return computed(() => {
    if (stop === undefined && !destroyed) {
      let first = true;
      stop = effect(() => {
        void retrack.value;
        // Эффект ядра может проснуться внутри чужого реактивного контекста Angular (запись в
        // сигнал ядра из эффекта Angular): ни запись счётчика, ни вычисление не должны стать его
        // зависимостями.
        untracked(() => {
          // Повторный проход: сменился сигнал ядра — пересчёт значения внутри этого же эффекта.
          if (!first) revision.update((count) => count + 1);
          first = false;
          insideEffect = true;
          try {
            current();
          } catch {
            // Ошибку `read` вычисление Angular запомнило: её получит тот, кто прочтёт сигнал, а не
            // код, записавший сигнал ядра.
          } finally {
            insideEffect = false;
          }
        });
      });
    }
    return current();
  });
}

/**
 * Значение, вычисленное из сигналов ядра, как сигнал Angular.
 *
 * `read` может читать и сигналы ядра, и сигналы Angular (вход компонента с нодой поля): смена
 * любого пересчитывает значение. Подписка на сигналы ядра — один долгоживущий эффект ядра на всё
 * время жизни моста: при смене сигнала ядра он не пересоздаётся, а сам пересчитывает значение —
 * `read` исполняется один раз на смену.
 *
 * Мост ленивый: эффект заводится при первом чтении, поэтому `read` вправе обращаться к
 * обязательным входам, которых в конструкторе ещё нет, а значение, которое никто не читал, не
 * считается. Подписка снимается вместе с владельцем: по умолчанию это контекст внедрения, в котором
 * вызван мост (конструктор или инициализатор поля компонента, директивы, сервиса).
 *
 * Если пересчёт запустила смена сигнала Angular, новые зависимости ядра эффект перечитывает в
 * ближайшей микрозадаче — до перерисовки, так что шаблон этого не замечает.
 *
 * @typeParam T - Тип значения.
 * @param read - Чтение сигналов.
 * @param destroyRef - Владелец подписки; вне контекста внедрения передаётся явно.
 * @returns Сигнал только для чтения.
 *
 * @example
 * ```ts
 * import { fromCoreSignal } from '@reformer/core/angular';
 *
 * class FieldError {
 *   readonly control = input.required<FormControl<unknown>>();
 *   readonly shown = fromCoreSignal(() => this.control().shouldShowError.value);
 * }
 * ```
 *
 * @group Angular
 */
export function fromCoreSignal<T>(read: () => T, destroyRef?: DestroyRef): Signal<T> {
  return bridge(read, destroyRef ?? inject(DestroyRef));
}

/**
 * Вычисленное значение из сигналов и моделей ядра — селектор для Angular: шаблон перерисовывается,
 * только когда меняется результат `read`, а не всё, что `read` прочитал.
 *
 * Как {@link fromCoreSignal}, но в стиле `inject*` Angular: владелец — текущий контекст внедрения
 * или `options.injector`, а `options.equal` сравнивает результаты. Если `read` каждый раз собирает
 * новый объект или массив (`map`, `filter`, `{ ... }`), передайте `equal` (например `shallowEqual`
 * из `@reformer/core/model`) — при равном результате сигнал не сменится.
 *
 * @typeParam T - Тип результата.
 * @param read - Вычисление над сигналами и моделями ядра (и сигналами Angular).
 * @param options - `equal` — равенство результатов; `injector` — владелец вне контекста внедрения.
 * @returns Сигнал Angular с результатом `read`.
 *
 * @example
 * ```ts
 * import { injectApp, injectCoreComputed } from '@reformer/core/angular';
 * import { shallowEqual } from '@reformer/core/model';
 *
 * @Component({ selector: 'app-titles', template: `{{ titles().join(', ') }}` })
 * export class Titles {
 *   private readonly app = injectApp<ShopApp>();
 *   protected readonly titles = injectCoreComputed(
 *     () => this.app.model.$.items.value.map((item) => item.title),
 *     { equal: shallowEqual }
 *   );
 * }
 * ```
 *
 * @group Angular
 */
export function injectCoreComputed<T>(
  read: () => T,
  options: {
    readonly equal?: (previous: T, next: T) => boolean;
    readonly injector?: Injector;
  } = {}
): Signal<T> {
  const owner = options.injector ? options.injector.get(DestroyRef) : inject(DestroyRef);
  return bridge(read, owner, options.equal);
}
