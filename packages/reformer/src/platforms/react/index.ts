/**
 * Модуль `platforms/react` — биндинги ядра к React.
 *
 * Единственное место в пакете, где есть runtime-зависимость от `react` и
 * `use-sync-external-store`: слои `model` и `form` от React свободны и в рантайме, и в типах
 * (компонент узла схемы для них — непрозрачная ссылка `ComponentRef`). Хуки читают
 * сигналы нод формы через `useSyncExternalStore` и отдают плоские снапшоты
 * ({@link FieldControlState}/{@link ArrayControlState}) в рендер.
 *
 * Состав barrel'а отдаёт вход `@reformer/core/react` (`src/react.ts`); корень `@reformer/core` его
 * не реэкспортирует.
 *
 * @group Platforms
 * @module platforms/react
 */

export { useFormControl } from './hooks/useFormControl';
export { useFormControlValue } from './hooks/useFormControlValue';
export { useArrayLength } from './hooks/useArrayLength';
export { useSignalSnapshot } from './hooks/useSignalSnapshot';
export { useComputed } from './hooks/useComputed';
export { useStore } from './hooks/useStore';
export { useFormValidation } from './hooks/use-form-validation';
export type { UseFormValidationArgs, UseFormValidationResult } from './hooks/use-form-validation';
export { useFormBundle } from './hooks/use-form-bundle';
export type { FormBundleLike } from './hooks/use-form-bundle';
// Поток шагов: снимок сигналов `FormFlow` для рендера.
export { useFormFlow } from './hooks/use-form-flow';
export type { FormFlowSnapshot } from './hooks/use-form-flow';
// Контекст сборки: бандл `createForm` для компонентов внутри рендерера (визард).
export { FormBundleContext, useFormBundleContext } from './form-bundle-context';
// Видимость узла схемы в разметке JSX: `hideWhen` / `setHidden` поведения формы.
export { useNodeHidden } from './hooks/use-node-hidden';
// Приложение `createApp`: провайдер с запуском после монтирования, приложение из контекста,
// значения лиц уровней и локальный уровень компонента.
export { AppProvider, useApp } from './app/app-provider';
export type { AppProviderProps } from './app/app-provider';
export { useLevel } from './app/use-level';
export type { LevelValues } from './app/use-level';
export { useAppLevel } from './app/use-app-level';
export type { FieldControlState, ArrayControlState } from './hooks/types';

// Связка поля с контролом: адаптер диалекта (статика `reformerAdapter`) и императивный handle.
// Общие для `FormField.Control` (@reformer/cdk) и рендерера (@reformer/renderer-react).
export {
  getFieldAdapter,
  bindFieldProps,
  hasInlineLabel,
  FIELD_WRAPPER_ONLY_PROPS,
} from './field-binding/field-adapter';
export type { FieldAdapter, FieldAdapterCarrier, FieldSeam } from './field-binding/field-adapter';
export type { FieldValueSource } from './field-binding/uncontrolled';
export { watchValueOf } from './hooks/useSignalSubscription';
export { makeElementFieldHandle, useFieldHandleRef } from './field-binding/field-handle';
export type { FieldHandle } from './field-binding/field-handle';
