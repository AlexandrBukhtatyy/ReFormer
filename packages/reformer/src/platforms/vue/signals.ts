/**
 * Мост сигналов ядра в реактивность Vue: значение из сигналов ядра как `shallowRef`.
 *
 * Состояние живёт в сигналах `@preact/signals-core`: Vue о них не знает, и чтение сигнала в
 * рендер-функции компонент на него не подписывает. Мост читает сигналы в effect ядра и кладёт
 * результат в `shallowRef` — на него рендер-функция подписывается обычным способом.
 *
 * Только `shallowRef`: глубокая реактивность Vue оборачивает объект в прокси, а ноды формы, ручки
 * модели и сами сигналы ядро сопоставляет по ссылке. Прокси вместо исходного объекта эту связь рвёт
 * молча.
 *
 * **Сервер.** Серверный рендерер Vue (`renderToString`) не останавливает области компонентов, и
 * effect, заведённый в `setup`, пережил бы запрос. Поэтому при рендере на сервере мост читает
 * значение один раз и effect не заводит: страница после рендера не меняется.
 *
 * **Область.** Подписка снимается вместе с областью, в которой вызван мост (`setup` компонента,
 * `effectScope`). Вне области её снять некому — в разработке это ошибка, а не тихая утечка.
 *
 * @module platforms/vue/signals
 */

import { effect, untracked } from '@reformer/core/signals';
import {
  getCurrentScope,
  hasInjectionContext,
  inject,
  onScopeDispose,
  shallowRef,
  ssrContextKey,
  type EffectScope,
  type ShallowRef,
} from 'vue';
import { canReadNodeEnvironment } from '../environment';

/**
 * Идёт ли рендер на сервере. Серверный рендерер кладёт в приложение контекст SSR
 * (`renderToString`, потоковые рендеры) — его видно из `setup` и рендера компонента.
 *
 * @returns Рендер на сервере.
 * @internal
 */
export function isServerRender(): boolean {
  return hasInjectionContext() && inject(ssrContextKey, null) !== null;
}

/**
 * Текущая область Vue; вне области в разработке — ошибка: подписку моста снять было бы некому.
 *
 * @param where - Вызванная функция — для сообщения.
 * @returns Текущая область; в production вне области — `undefined`.
 * @internal
 */
export function requireScope(where: string): EffectScope | undefined {
  const scope = getCurrentScope();
  if (
    scope === undefined &&
    /* @__PURE__ */ canReadNodeEnvironment() &&
    process.env.NODE_ENV !== 'production'
  ) {
    throw new Error(
      `[@reformer/core] ${where} вызван вне области Vue: подписку на сигналы ядра снять было бы ` +
        'некому, и она жила бы, пока живы сигналы. Вызывайте его в setup компонента или внутри ' +
        'effectScope().run(), который потом остановите.'
    );
  }
  return scope;
}

/**
 * Effect ядра → `shallowRef`: первое значение готово сразу, подписка снимается с текущей областью.
 *
 * @param read - Чтение сигналов ядра.
 * @returns Ссылка, в которую пишет только effect.
 * @internal
 */
export function bridgeSignals<T>(read: () => T): ShallowRef<T> {
  const target = shallowRef<T>(undefined as T);
  const dispose = effect(() => {
    target.value = read();
  });
  if (getCurrentScope() !== undefined) onScopeDispose(dispose);
  return target;
}

/**
 * Значение из сигналов ядра без подписки: ссылка с текущим значением, которая больше не меняется.
 *
 * @param read - Чтение сигналов ядра.
 * @returns Ссылка с текущим значением.
 * @internal
 */
export const readOnce = <T>(read: () => T): ShallowRef<T> => shallowRef(untracked(read));

/**
 * Мост с проверками: на сервере — одно чтение, на клиенте — effect в текущей области; вне области в
 * разработке — ошибка с именем вызванной функции.
 *
 * @param where - Вызванная функция — для сообщения.
 * @param read - Чтение сигналов ядра.
 * @returns Ссылка, в которую пишет только мост.
 * @internal
 */
export function scopedSignalRef<T>(where: string, read: () => T): Readonly<ShallowRef<T>> {
  if (isServerRender()) return readOnce(read);
  requireScope(where);
  return bridgeSignals(read);
}

/**
 * Значение, вычисленное из сигналов ядра, как `shallowRef` Vue.
 *
 * `read` исполняется в effect ядра: каждый прочитанный в ней сигнал становится зависимостью, и
 * смена любого пересчитывает значение. Первое значение готово сразу — effect ядра синхронный.
 * Значение с той же ссылкой перерисовку не вызывает.
 *
 * - **Область.** Подписка снимается вместе с областью, в которой вызван мост: `setup` компонента
 *   или `effectScope`. Вызов вне области в разработке — ошибка: подписку снять было бы некому.
 * - **Сервер.** При рендере на сервере (`renderToString`) мост читает значение один раз и effect не
 *   заводит: области компонентов серверный рендерер не останавливает.
 * - Реактивные значения Vue внутри `read` зависимостями не становятся: читайте в ней сигналы ядра.
 *
 * @typeParam T - Тип значения.
 * @param read - Чтение сигналов ядра.
 * @returns Ссылка только для чтения; пишет в неё один мост.
 * @throws Error — в разработке, если вызван вне области Vue.
 *
 * @example
 * ```ts
 * import { defineComponent, h } from 'vue';
 * import { useSignalValue } from '@reformer/core/vue';
 *
 * export const Total = defineComponent({
 *   setup() {
 *     const total = useSignalValue(() => cart.model.$.items.value.length);
 *     return () => h('span', String(total.value));
 *   },
 * });
 * ```
 *
 * @group Vue
 */
export function useSignalValue<T>(read: () => T): Readonly<ShallowRef<T>> {
  return scopedSignalRef('useSignalValue', read);
}

/**
 * Вычисленное значение из сигналов и моделей ядра — селектор для Vue: компонент перерисовывается,
 * только когда меняется результат `fn`, а не всё, что `fn` прочитал.
 *
 * `fn` исполняется в effect ядра: всё, что она читает (`model.$.x.value`, другие сигналы), —
 * зависимость. Объект из агрегата модели (`model.$.items.value.find(…)`) равенства не требует:
 * строка, которую правка не тронула, — тот же объект. Если `fn` каждый раз собирает новый объект
 * или массив (`map`, `filter`, `{ ... }`), передайте `isEqual` (например `shallowEqual` из
 * `@reformer/core/model`) — при равном результате ссылка остаётся прежней, и перерисовки нет.
 *
 * Область и сервер — как у {@link useSignalValue}.
 *
 * @typeParam T - Тип результата.
 * @param fn - Вычисление над сигналами и моделями ядра.
 * @param isEqual - Равенство результатов. По умолчанию — по ссылке.
 * @returns Ссылка только для чтения с текущим результатом `fn`.
 * @throws Error — в разработке, если вызван вне области Vue.
 *
 * @example
 * ```ts
 * import { shallowEqual } from '@reformer/core/model';
 * import { useCoreComputed } from '@reformer/core/vue';
 *
 * // в setup: новый массив на каждый пересчёт — с равенством
 * const titles = useCoreComputed(
 *   () => cart.model.$.items.value.map((item) => item.title),
 *   shallowEqual
 * );
 * ```
 *
 * @group Vue
 */
export function useCoreComputed<T>(
  fn: () => T,
  isEqual?: (previous: T, next: T) => boolean
): Readonly<ShallowRef<T>> {
  let previous: { readonly value: T } | undefined;
  return scopedSignalRef('useCoreComputed', () => {
    const next = fn();
    // Прежняя ссылка: `shallowRef` не видит смены, и рендер не просыпается.
    if (previous !== undefined && isEqual?.(previous.value, next)) return previous.value;
    previous = { value: next };
    return next;
  });
}
