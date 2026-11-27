/**
 * `@reformer/ui-kit` для живых форм страницы «Замеры: с MCP и без»: весь кит как есть, только
 * визард не прокручивает окно.
 *
 * `FormWizard` по умолчанию на каждой смене шага прокручивает окно к началу (`scrollToTop`): у
 * формы на всю страницу это возврат к заголовку шага. На странице замера визард стоит посреди
 * отчёта, и «Далее» уводил читателя к началу отчёта. Модуль прогона показан байт в байт, поэтому
 * `scrollToTop={false}` в него не дописать: сборка сайта отдаёт этот модуль вместо `@reformer/ui-kit`
 * импортам файлов `_generated/` (правило в `docusaurus.config.ts`).
 */
import type { ComponentProps } from 'react';
import { FormWizard as KitFormWizard } from '@reformer/ui-kit';

export * from '@reformer/ui-kit';

function EmbeddedFormWizard(props: ComponentProps<typeof KitFormWizard>) {
  return <KitFormWizard scrollToTop={false} {...props} />;
}

// Слоты `.Indicator`, `.Step`, `.Actions`, `.Progress` и маркер рендереров `__selfManagedChildren`
// (визард сам рисует узлы шагов) — с визарда кита.
export const FormWizard = Object.assign(EmbeddedFormWizard, KitFormWizard) as typeof KitFormWizard;
