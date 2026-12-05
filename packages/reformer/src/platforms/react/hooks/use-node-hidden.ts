import { useMemo } from 'react';
import { computed } from '@preact/signals-core';
import type { SchemaNodeControl } from '../../../form/schema-controller';
import { useOptionalSignalSnapshot } from './useSignalSnapshot';

/**
 * Скрыт ли узел схемы — для разметки в JSX: компонент перерисовывается, когда узел скрывается или
 * показывается. Скрытие считается как у рендерера: принудительное значение (`setHidden`), иначе
 * условия `hideWhen` поведения формы, иначе узел виден (см. `SchemaNodeControl.isHidden`).
 *
 * Узел берут у сборки: `bundle.render.node(selector)` — узел корневой области. Объект узла один на
 * селектор, поэтому подписка не пересоздаётся на каждый рендер.
 *
 * `null` — узла нет (элемент без `selector`): хук возвращает `false` и не заводит ни `computed`, ни
 * подписки. Порядок хуков от этого не зависит — узел может появиться и пропасть между рендерами.
 *
 * @param node - Управление узлом схемы либо `null`.
 * @returns `true`, пока узел скрыт.
 *
 * @example Секция, которая следует `hideWhen` поведения
 * ```tsx
 * import { useFormBundleContext, useNodeHidden } from '@reformer/core/react';
 *
 * // в поведении формы: hideWhen(schema.node('company'), () => model.customerType !== 'company');
 * function CompanySection({ children }: { children: ReactNode }) {
 *   const bundle = useFormBundleContext();
 *   const hidden = useNodeHidden(bundle ? bundle.render.node('company') : null);
 *   return hidden ? null : <section>{children}</section>;
 * }
 * ```
 *
 * @group React Hooks
 */
export function useNodeHidden(node: SchemaNodeControl | null): boolean {
  // Через `computed`: компонент будит смена итога, а не каждая правка того, что читает условие.
  const hidden = useMemo(() => (node === null ? null : computed(() => node.isHidden())), [node]);
  return useOptionalSignalSnapshot(hidden) ?? false;
}
