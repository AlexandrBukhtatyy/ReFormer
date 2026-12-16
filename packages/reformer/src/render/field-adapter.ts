/**
 * Адаптер поля — как свести value-based seam формы (`value` + `onChange(value)` + `onBlur`) к
 * контракту конкретного контрола. Чистые данные и чистые функции без слоя представления: один
 * механизм на всех, кто связывает поле с контролом, — `FormField.Control` из `@reformer/cdk` и
 * рендереры схемы на React, Vue и Angular.
 *
 * Контрол объявляет свой диалект статикой `reformerAdapter` (см. {@link getFieldAdapter}), поэтому
 * отдельные «field-версии» компонентов не нужны: в `component` поля кладётся сам компонент.
 *
 * Здесь — управляемая привязка: значение приходит контролу пропом. Неуправляемую (значение пишется
 * прямо в DOM-элемент, минуя рендер) делает привязка к React поверх этого модуля.
 *
 * @module render/field-adapter
 */

import type { ReadonlySignal } from '@preact/signals-core';

/** Источник значения неуправляемой привязки — нода поля формы (`FormControl`). */
export interface FieldValueSource {
  readonly value: ReadonlySignal<unknown>;
}

/**
 * Адаптер поля: описывает диалект контрола (`checked`/`onCheckedChange`, `value`/`onValueChange`,
 * DOM-событие в `onChange`, …). Все ключи необязательны — по умолчанию seam проходит как есть.
 *
 * @example Radix Checkbox
 * ```ts
 * const checkedAdapter: FieldAdapter = {
 *   valueProp: 'checked',
 *   changeProp: 'onCheckedChange',
 *   fromEmit: (c) => c === true,
 *   toValue: (v) => v ?? false,
 * };
 * ```
 */
export interface FieldAdapter {
  /** Проп, из которого контрол читает значение (по умолчанию `'value'`). */
  valueProp?: string;
  /** Колбэк, через который контрол эмитит изменение (по умолчанию `'onChange'`). */
  changeProp?: string;
  /**
   * Эмит контрола → значение поля (по умолчанию — как есть). `rest` — прочие props контрола
   * (например, чтобы достать `options` при резолве значения).
   */
  fromEmit?: (arg: unknown, rest: Record<string, unknown>) => unknown;
  /** Значение поля → `valueProp` контрола (коэрсия `null`/`undefined`; по умолчанию — как есть). */
  toValue?: (value: unknown) => unknown;
  /** Проброс blur нестандартным каналом (по умолчанию — `onBlur`). */
  bindBlur?: (onBlur: () => void) => Record<string, unknown>;
  /** Ключи, которые убрать из `componentProps` перед спредом в контрол. */
  strip?: string[];
  /**
   * Неуправляемая привязка: контрол — нативный элемент формы (`input`, `textarea`, `select`,
   * чекбокс, радиокнопки) либо передаёт `ref` такому элементу. Значение поля пишется прямо в
   * DOM-свойство `valueProp` (`value` или `checked`), а не пропом React: компонент поля, который не
   * читает `value` при рендере, на ввод не перерисовывается. Ввод доходит до поля через `changeProp`
   * и `fromEmit`, запись в поле извне (`setValue`, `reset`, `computeFrom`) — до элемента.
   *
   * Работает, когда seam несёт ноду поля (`seam.control`); без неё привязка управляемая. `fromEmit`
   * должен читать значение из `event.target` — так привязка сверяет показанное с полем и не
   * перетирает ввод (`5.` числового поля, текст маски). Контролы со своим состоянием (Radix,
   * комбобокс) остаются управляемыми.
   *
   * Ключ читает привязка к React (`bindFieldProps` из `@reformer/core/react`); управляемая привязка
   * этого модуля ({@link bindControlledFieldProps}) его не учитывает.
   */
  uncontrolled?: boolean;
  /**
   * Передавать ли контролу ноду формы пропом `control` (только рендерер). По умолчанию `false`:
   * issues/touched обслуживает обёртка поля. Ставь `true`, если контрол сам читает состояние поля
   * (в React — вызывает `useFormControl(control)`).
   */
  passControl?: boolean;
}

/** Компонент, объявивший свой диалект статикой. */
export interface FieldAdapterCarrier {
  reformerAdapter?: FieldAdapter;
}

/**
 * Props, которые адресованы обёртке поля, а не контролу: подпись (`label`), звёздочку
 * обязательности (`required`), описание под полем (`description`) и иконку у подписи
 * (`labelTooltip`) рисует `FormField`. Они приходят в общем мешке `componentProps`, и без среза
 * утекли бы в DOM контрола: `label="Имя"` атрибутом на `<input>`, а нативный `required` включил бы
 * проверку браузера, которая блокирует отправку формы раньше её собственной валидации.
 *
 * Исключение — контрол с inline-подписью ({@link hasInlineLabel}): `label` и `required` он рисует сам.
 */
export const FIELD_WRAPPER_ONLY_PROPS: readonly string[] = [
  'label',
  'description',
  'required',
  'labelTooltip',
];

/** Props обёртки, которые контрол с inline-подписью получает: подпись он рисует рядом с собой. */
const INLINE_LABEL_PROPS: ReadonlySet<string> = new Set(['label', 'required']);

/**
 * Рисует ли контрол подпись сам — рядом с собой (чекбокс, переключатель). Такой компонент
 * объявляет статику `reformerLayout = 'inline-label'`: обёртка поля тогда не рисует подпись
 * сверху, а `label` и `required` отдаёт контролу.
 *
 * @example
 * ```ts
 * CheckboxWithLabel.reformerLayout = 'inline-label';
 * hasInlineLabel(CheckboxWithLabel); // → true
 * ```
 */
export function hasInlineLabel(component: unknown): boolean {
  if (component == null || (typeof component !== 'function' && typeof component !== 'object')) {
    return false;
  }
  return (component as { reformerLayout?: unknown }).reformerLayout === 'inline-label';
}

/**
 * Адаптер, объявленный компонентом статикой `reformerAdapter`, либо `undefined`.
 *
 * @example
 * ```ts
 * Checkbox.reformerAdapter = checkedAdapter;
 * getFieldAdapter(Checkbox); // → checkedAdapter
 * ```
 */
export function getFieldAdapter(component: unknown): FieldAdapter | undefined {
  if (component == null || (typeof component !== 'function' && typeof component !== 'object')) {
    return undefined;
  }
  return (component as FieldAdapterCarrier).reformerAdapter;
}

/** Seam поля: текущее значение и value-based колбэки. */
export interface FieldSeam {
  /**
   * Значение поля. Неуправляемая привязка ({@link FieldAdapter.uncontrolled}) его не читает:
   * передавайте seam, где `value` читается при обращении (`seam` хука `useFormField` из
   * `@reformer/cdk`), — тогда компонент не подписан на значение.
   */
  value: unknown;
  onChange: (value: unknown) => void;
  onBlur: () => void;
  /** Нода поля — источник значения неуправляемой привязки. Без неё привязка управляемая. */
  control?: FieldValueSource;
  /**
   * Подписка на значение поля через подписку хука, который уже следит за полем
   * (`watchValueOf(useFormControl(control))`). С ней неуправляемая привязка не заводит своего
   * effect на поле. `seam` у `useFormField` из `@reformer/cdk` несёт её сам.
   */
  watch?: (listener: (value: unknown) => void) => () => void;
}

const identity = (x: unknown): unknown => x;

/**
 * Props контрола без того, что ему не адресовано: служебных ключей обёртки поля
 * ({@link FIELD_WRAPPER_ONLY_PROPS}) и ключей `strip` адаптера. Контролу с inline-подписью
 * ({@link hasInlineLabel}) `label` и `required` остаются.
 *
 * Общий первый шаг управляемой и неуправляемой привязки: порядок среза у них один. Привязка к
 * React (`bindFieldProps` из `@reformer/core/react`) берёт его отсюда для неуправляемой привязки,
 * которая кладёт значение в DOM-элемент сама.
 *
 * @param adapter - Адаптер контрола или `undefined` (value-based контрол).
 * @param componentProps - Props контрола.
 * @param component - Сам контрол: у контрола с inline-подписью `label` и `required` остаются.
 * @returns Новый объект props без служебных ключей; `componentProps` не меняется.
 *
 * @example
 * ```ts
 * import { controlPropsOf, getFieldAdapter } from '@reformer/core/render';
 *
 * const rest = controlPropsOf(getFieldAdapter(Input), { label: 'Email', placeholder: '@' }, Input);
 * // → { placeholder: '@' } — `label` рисует обёртка поля
 * ```
 */
export function controlPropsOf(
  adapter: FieldAdapter | undefined,
  componentProps: Record<string, unknown>,
  component: unknown
): Record<string, unknown> {
  const rest: Record<string, unknown> = { ...componentProps };
  const inlineLabel = hasInlineLabel(component);
  for (const key of FIELD_WRAPPER_ONLY_PROPS) {
    if (!(inlineLabel && INLINE_LABEL_PROPS.has(key))) delete rest[key];
  }
  for (const key of adapter?.strip ?? []) delete rest[key];
  return rest;
}

/** Привязка значения и колбэков поверх уже срезанных props контрола ({@link controlPropsOf}). */
function bindControlledSeam(
  adapter: FieldAdapter | undefined,
  seam: FieldSeam,
  rest: Record<string, unknown>
): Record<string, unknown> {
  if (!adapter) {
    return { ...rest, value: seam.value, onChange: seam.onChange, onBlur: seam.onBlur };
  }
  const fromEmit = adapter.fromEmit ?? identity;
  return {
    ...rest,
    [adapter.valueProp ?? 'value']: (adapter.toValue ?? identity)(seam.value),
    [adapter.changeProp ?? 'onChange']: (arg: unknown) => seam.onChange(fromEmit(arg, rest)),
    ...(adapter.bindBlur ? adapter.bindBlur(seam.onBlur) : { onBlur: seam.onBlur }),
  };
}

/**
 * Props контрола под адаптер — управляемая привязка: срезает служебные ключи обёртки и `strip`
 * адаптера, кладёт значение в `valueProp` (через `toValue`), вешает `changeProp`, который прогоняет
 * эмит контрола через `fromEmit` в value-based `onChange` поля, и пробрасывает blur (`bindBlur` либо
 * `onBlur`). Без адаптера seam проходит как есть (`value` / `onChange` / `onBlur`).
 *
 * `componentProps` спредятся ПЕРВЫМИ — seam их перекрывает при совпадении ключей.
 *
 * Слой представления здесь ни при чём: рендерер схемы на Vue или Angular получает тот же плоский
 * объект, что и рендерер на React, и раскладывает его по своим правилам. Ключ
 * {@link FieldAdapter.uncontrolled} не учитывается — неуправляемую привязку делает `bindFieldProps`
 * из `@reformer/core/react`.
 *
 * @param adapter - Адаптер контрола или `undefined` (value-based контрол).
 * @param seam - Значение поля и его колбэки.
 * @param componentProps - Прочие props контрола.
 * @param component - Сам контрол. Нужен, чтобы оставить `label` и `required` контролу с
 *   inline-подписью ({@link hasInlineLabel}); без него эти props срезаются у всех.
 * @returns Плоский объект props для контрола.
 *
 * @example Контрол с диалектом `modelValue` / `onUpdate:modelValue`
 * ```ts
 * import { bindControlledFieldProps, getFieldAdapter } from '@reformer/core/render';
 *
 * TextInput.reformerAdapter = { valueProp: 'modelValue', changeProp: 'onUpdate:modelValue' };
 *
 * const props = bindControlledFieldProps(
 *   getFieldAdapter(TextInput),
 *   { value: field.value.value, onChange: field.setValue, onBlur: field.markAsTouched },
 *   { label: 'Email', placeholder: 'you@example.com' },
 *   TextInput
 * );
 * // → { placeholder, modelValue, 'onUpdate:modelValue', onBlur } — `label` ушёл обёртке поля
 * ```
 */
export function bindControlledFieldProps(
  adapter: FieldAdapter | undefined,
  seam: FieldSeam,
  componentProps: Record<string, unknown> = {},
  component?: unknown
): Record<string, unknown> {
  return bindControlledSeam(adapter, seam, controlPropsOf(adapter, componentProps, component));
}
