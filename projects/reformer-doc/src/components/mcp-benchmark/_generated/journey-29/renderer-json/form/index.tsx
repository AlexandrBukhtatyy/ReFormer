import { createForm } from '@reformer/core';
import { useFormBundle } from '@reformer/core/react';
import { ValidationMessagesProvider } from '@reformer/cdk';
import { FormRenderer } from '@reformer/renderer-react';
import type { JsonFormSchema } from '@reformer/renderer-json';
import { formBehavior } from './form.behavior';
import { formMessages } from './form.messages';
import schemaDocument from './form.schema.json';
import { formFlow } from './form.flow';
import { formValidation } from './form.validation';
import { createFormModel, type Order } from './model';
import { createRegistry } from './registry';

const registry = createRegistry();
const formSchema = schemaDocument as unknown as JsonFormSchema<Order>;

export function OrderForm() {
  // Фабрика выполняется один раз: `useMemo` здесь неверен — React вправе сбросить кэш.
  const bundle = useFormBundle(() =>
    createForm<Order>({
      model: createFormModel(),
      schema: formSchema,
      registry,
      behavior: formBehavior,
      validation: formValidation,
      flow: formFlow,
    })
  );

  // Обёртка поля приходит из реестра (`FIELD_WRAPPER`).
  return (
    <ValidationMessagesProvider messages={formMessages}>
      <FormRenderer form={bundle} />
    </ValidationMessagesProvider>
  );
}
