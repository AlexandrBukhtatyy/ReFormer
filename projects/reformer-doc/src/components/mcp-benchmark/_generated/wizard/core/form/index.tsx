import { createForm } from '@reformer/core';
import { useFormBundle } from '@reformer/core/react';
import { formBehavior } from './form.behavior';
import { formSchema } from './form.schema';
import { formFlow } from './form.flow';
import { formValidation } from './form.validation';
import { createFormModel, type FormShape } from './model';
import { FieldArraySection, FormField, FormWizard, type FormWizardStep } from '@reformer/ui-kit';
import type { FormGroup } from '@reformer/core';
import type { ItemsItem, RecipientsItem } from './model';
import { ValidationMessagesProvider } from '@reformer/cdk';
import { formMessages } from './form.messages';
import { submitOrder } from './api';

// Markup written by form_edit {"op":"markup"}.
function ItemsRow({ control }: { control: FormGroup<ItemsItem> }) {
  return (
    <>
      <FormField control={control.title} />
      <FormField control={control.quantity} />
      <FormField control={control.price} />
      <FormField control={control.lineTotal} />
    </>
  );
}
function RecipientsRow({ control }: { control: FormGroup<RecipientsItem> }) {
  return (
    <>
      <FormField control={control.email} />
      <FormField control={control.primary} />
    </>
  );
}
function Step1({ control }: { control: FormGroup<FormShape> }) {
  return (
    <>
      <FormField control={control.customerType} />
      <FormField control={control.contact.lastName} />
      <FormField control={control.contact.firstName} />
      <FormField control={control.email} />
      <FormField control={control.phone} />
      <FormField control={control.birthDate} />
    </>
  );
}
function CompanyStep({ control }: { control: FormGroup<FormShape> }) {
  return (
    <>
      <FormField control={control.company.name} />
      <FormField control={control.company.inn} />
    </>
  );
}
function DeliveryMethodStep({ control }: { control: FormGroup<FormShape> }) {
  return (
    <>
      <FormField control={control.deliveryMethod} />
      <FormField control={control.deliveryAddress.city} />
      <FormField control={control.deliveryAddress.street} />
      <FormField control={control.deliveryAddress.house} />
      <FormField control={control.deliveryDate} />
      <FormField control={control.billingSame} />
      <FormField control={control.billingAddress.city} />
      <FormField control={control.billingAddress.street} />
      <FormField control={control.billingAddress.house} />
    </>
  );
}
function Step3({ control }: { control: FormGroup<FormShape> }) {
  return (
    <>
      <FieldArraySection
        control={control.items}
        itemComponent={ItemsRow}
        title="Товары"
        addButtonLabel="+ Товары"
      />
      <FormField control={control.subtotal} />
    </>
  );
}
function Step4({ control }: { control: FormGroup<FormShape> }) {
  return (
    <>
      <FormField control={control.promoCode} />
      <FormField control={control.discount} />
      <FormField control={control.total} />
      <FormField control={control.paymentMethod} />
      <FormField control={control.receiptEmail} />
      <FormField control={control.comment} />
    </>
  );
}
function Step5({ control }: { control: FormGroup<FormShape> }) {
  return (
    <>
      <FieldArraySection
        control={control.recipients}
        itemComponent={RecipientsRow}
        title="Кому отправлять уведомления"
        addButtonLabel="+ Кому отправлять уведомления"
      />
      <FormField control={control.agreeTerms} />
      <FormField control={control.newsletter} />
      <FormField control={control.sources} />
    </>
  );
}
// Шаги мастера — в порядке шагов потока (form.flow.ts): шаг потока связан с шагом по месту.
const STEPS: FormWizardStep<FormShape>[] = [
  { number: 1, title: 'Покупатель', body: Step1 },
  { number: 2, title: 'Компания', body: CompanyStep },
  { number: 3, title: 'Доставка', body: DeliveryMethodStep },
  { number: 4, title: 'Товары', body: Step3 },
  { number: 5, title: 'Оплата', body: Step4 },
  { number: 6, title: 'Подтверждение', body: Step5 },
];

export function Form() {
  // Фабрика выполняется один раз: `useMemo` здесь неверен — React вправе сбросить кэш.
  const bundle = useFormBundle(() =>
    createForm<FormShape>({
      model: createFormModel(),
      schema: formSchema,
      behavior: formBehavior,
      validation: formValidation,
      flow: formFlow,
    })
  );

  return (
    <ValidationMessagesProvider messages={formMessages}>
      <FormWizard
        form={bundle.form}
        flow={bundle.flow}
        steps={STEPS}
        submitLabel="Оформить заказ"
        onSubmit={async () => {
          await bundle.submission.submit(submitOrder);
        }}
      />
    </ValidationMessagesProvider>
  );
}
