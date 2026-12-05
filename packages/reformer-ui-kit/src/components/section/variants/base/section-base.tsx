/**
 * Section - секция с заголовком для RenderSchema
 *
 * @module reformer/ui-kit/components/section
 */

import type { ComponentProps, ReactNode } from 'react';
import { useSelectorHidden } from '@/lib/selector-hidden';

/**
 * Props компонента Section: свои (`title`, `titleAs`, `titleClassName`, `selector`) и атрибуты
 * `<section>` — `id`, `role`, `aria-*`, `data-*`, обработчики; они доходят до элемента.
 * HTML-атрибут `title` (всплывающая подсказка) недоступен: имя занято заголовком секции.
 */
export interface SectionProps extends Omit<ComponentProps<'section'>, 'title' | 'children'> {
  /**
   * Узел схемы, который рисует секция, — его `selector`. Внутри `FormBundleContext` секция
   * следует видимости узла корневой области сборки (`hideWhen` поведения, `setHidden`): скрыт —
   * не рисуется вместе с содержимым. Вне контекста секция видна, в dev — предупреждение. Узлы
   * строк массива и подформ (своя область — модель строки) так не адресуются. В DOM не попадает.
   */
  selector?: string;
  /** Заголовок секции */
  title?: string;
  /** HTML элемент для заголовка (h1-h6). По умолчанию h3 */
  titleAs?: 'h1' | 'h2' | 'h3' | 'h4' | 'h5' | 'h6';
  /** CSS класс для контейнера */
  className?: string;
  /** CSS класс для заголовка */
  titleClassName?: string;
  /** Дочерние элементы */
  children?: ReactNode;
}

/**
 * Section - секция формы с заголовком.
 *
 * Семантический `<section>`-контейнер для группировки связанных полей
 * с опциональным заголовком (`titleAs` управляет уровнем `h1`-`h6`).
 *
 * @example Заголовок h2 + сетка из двух колонок (M1: лист = `value` + `component`)
 * ```typescript
 * import { Section, Input } from '@reformer/ui-kit';
 *
 * {
 *   component: Section,
 *   componentProps: {
 *     title: 'Личные данные',
 *     titleAs: 'h2',
 *     titleClassName: 'text-xl font-bold',
 *     className: 'grid grid-cols-2 gap-4',
 *   },
 *   children: [
 *     { model: model.$.firstName, component: Input },
 *     { model: model.$.lastName, component: Input },
 *   ],
 * }
 * ```
 *
 * @example Section без заголовка (только обёртка)
 * ```typescript
 * import { Section, Input } from '@reformer/ui-kit';
 *
 * {
 *   component: Section,
 *   componentProps: { className: 'space-y-4 mt-4' },
 *   children: [
 *     { model: model.$.address, component: Input },
 *     { model: model.$.city, component: Input },
 *   ],
 * }
 * ```
 *
 * @example Разметка в JSX: секция следует `hideWhen` узла схемы
 * ```tsx
 * import { FormBundleContext } from '@reformer/core/react';
 * import { FormField, Section } from '@reformer/ui-kit';
 *
 * // поведение формы: hideWhen(schema.node('company'), () => model.customerType !== 'company');
 * <FormBundleContext.Provider value={bundle}>
 *   <FormField control={bundle.form.customerType} />
 *   <Section title="Компания" selector="company">
 *     <FormField control={bundle.form.companyName} />
 *   </Section>
 * </FormBundleContext.Provider>;
 * ```
 */
export function Section({
  selector,
  title,
  titleAs: TitleTag = 'h3',
  className,
  titleClassName,
  children,
  ...props
}: SectionProps): ReactNode {
  const hidden = useSelectorHidden(selector, 'Section');
  if (hidden) return null;
  return (
    <section data-slot="section" className={className} {...props}>
      {title && (
        <TitleTag data-slot="section-title" className={titleClassName}>
          {title}
        </TitleTag>
      )}
      {children}
    </section>
  );
}
