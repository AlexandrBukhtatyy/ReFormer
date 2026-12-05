/**
 * Видимость элемента кита по узлу схемы, который он рисует, — проп `selector` у `FormField`,
 * `Section` и `FieldArraySection`.
 *
 * Разметка в JSX («React руками») рисует форму без рендерера, а условия видимости узлов задаёт
 * поведение формы: `hideWhen(schema.node('company'), …)`. Рендерер такие узлы прячет сам; здесь —
 * то же для разметки: элемент со `selector` внутри `FormBundleContext` следует видимости узла
 * корневой области сборки.
 *
 * @module ui-kit/lib/selector-hidden
 */
import { useFormBundleContext, useNodeHidden } from '@reformer/core/react';

/** Уже предупреждённые пары «компонент + селектор»: предупреждение — одно на пару. */
const warnedWithoutBundle = new Set<string>();

/**
 * Скрыт ли узел схемы, который рисует элемент кита.
 *
 * - `selector` задан, элемент внутри `FormBundleContext` — следует узлу корневой области сборки
 *   (`bundle.render.node(selector)`): условиям `hideWhen` поведения и `setHidden`;
 * - `selector` задан, контекста нет — узла не найти: элемент виден, в dev одно предупреждение;
 * - `selector` не задан — элемент виден, а хук не заводит ни вычисления, ни подписки: обёртка поля
 *   в рендерере проходит этот путь для каждого поля.
 *
 * Только корневая область: узлы строк массива и подформ живут в своих областях (модель строки),
 * через корень их не найти.
 *
 * @param selector - Селектор узла схемы; не задан — элемент узлу не привязан.
 * @param component - Имя компонента — для текста предупреждения.
 * @returns `true`, пока узел скрыт.
 */
export function useSelectorHidden(selector: string | undefined, component: string): boolean {
  const bundle = useFormBundleContext();
  if (selector && bundle === null) warnWithoutBundle(component, selector);
  return useNodeHidden(selector && bundle !== null ? bundle.render.node(selector) : null);
}

/** Предупредить в dev, что `selector` без сборки в контексте ничего не делает. */
function warnWithoutBundle(component: string, selector: string): void {
  if (process.env.NODE_ENV === 'production') return;
  const key = `${component}:${selector}`;
  if (warnedWithoutBundle.has(key)) return;
  warnedWithoutBundle.add(key);
  console.warn(
    `[ui-kit] ${component} selector="${selector}": сборки формы в контексте нет — элемент виден ` +
      'всегда. Оберните разметку в <FormBundleContext.Provider value={bundle}> из ' +
      '@reformer/core/react, и элемент последует hideWhen / setHidden узла.'
  );
}
