import { createForm } from '@reformer/core';
import { useFormBundle, FormBundleContext } from '@reformer/core/react';
import { formBehavior } from './form.behavior';
import { formSchema } from './form.schema';
import { formFlow } from './form.flow';
import { formValidation } from './form.validation';
import { createFormModel, type Order } from './model';
import { FieldArraySection, FormField, FormWizard, type FormWizardStep } from '@reformer/ui-kit';
import type { FormGroup } from '@reformer/core';
import type { ItemsItem, RecipientsItem } from './model';
import { ValidationMessagesProvider } from '@reformer/cdk';
import { formMessages } from './form.messages';
import { submitOrder, showServerErrors } from './api';

// Markup written by form_edit {"op":"markup"}.
function ItemsRow({ control }: { control: FormGroup<ItemsItem> }) {
  return (
    <>
      <FormField control={control.title} />
      <FormField control={control.article} />
      <FormField control={control.quantity} />
      <FormField control={control.price} />
      <FormField control={control.lineTotal} />
    </>
  );
}
function NotifyToRow({ control }: { control: FormGroup<RecipientsItem> }) {
  return (
    <>
      <FormField control={control.email} />
      <FormField control={control.primary} />
    </>
  );
}
function Step1({ control }: { control: FormGroup<Order> }) {
  return (
    <>
      <FormField control={control.payerType} />
      <FormField control={control.contact.lastName} />
      <FormField control={control.contact.firstName} />
      <FormField control={control.email} />
      <FormField control={control.phone} />
      <FormField control={control.birthDate} />
    </>
  );
}
function CompanyStep({ control }: { control: FormGroup<Order> }) {
  return (
    <>
      <FormField control={control.company.name} />
      <FormField control={control.company.inn} />
    </>
  );
}
function Step3({ control }: { control: FormGroup<Order> }) {
  return (
    <>
      <FormField control={control.deliveryMethod} />
      <FormField control={control.deliveryAddress.city} />
      <FormField control={control.deliveryAddress.street} />
      <FormField control={control.deliveryAddress.house} />
      <FormField control={control.deliveryDate} selector="deliveryDate" />
      <FormField control={control.billingSame} />
      <FormField control={control.billingAddress.city} />
      <FormField control={control.billingAddress.street} />
      <FormField control={control.billingAddress.house} />
    </>
  );
}
function Step4({ control }: { control: FormGroup<Order> }) {
  return (
    <>
      <FieldArraySection
        control={control.items}
        itemComponent={ItemsRow}
        title="Товары"
        addButtonLabel="+ Добавить товар"
      />
      <FormField control={control.subtotal} />
    </>
  );
}
function Step5({ control }: { control: FormGroup<Order> }) {
  return (
    <>
      <FormField control={control.promoCode} />
      <FormField control={control.discount} />
      <FormField control={control.deliveryCost} />
      <FormField control={control.total} />
      <FormField control={control.receiptEmail} />
      <FormField control={control.paymentMethod} />
      <FormField control={control.comment} />
    </>
  );
}
function Step6({ control }: { control: FormGroup<Order> }) {
  return (
    <>
      <FieldArraySection
        control={control.notifyTo}
        itemComponent={NotifyToRow}
        title="Кому отправлять уведомления"
        addButtonLabel="+ Добавить получателя"
      />
      <FormField control={control.agreeTerms} />
      <FormField control={control.newsletter} />
      <FormField control={control.sources} selector="sources" />
    </>
  );
}
// Шаги мастера — в порядке шагов потока (form.flow.ts): шаг потока связан с шагом по месту.
const STEPS: FormWizardStep<Order>[] = [
  { number: 1, title: 'Покупатель', body: Step1 },
  { number: 2, title: 'Компания', body: CompanyStep },
  { number: 3, title: 'Доставка', body: Step3 },
  { number: 4, title: 'Товары', body: Step4 },
  { number: 5, title: 'Оплата', body: Step5 },
  { number: 6, title: 'Подтверждение', body: Step6 },
];

export function OrderForm() {
  // Фабрика выполняется один раз: `useMemo` здесь неверен — React вправе сбросить кэш.
  const bundle = useFormBundle(() =>
    createForm<Order>({
      model: createFormModel(),
      schema: formSchema,
      behavior: formBehavior,
      validation: formValidation,
      flow: formFlow,
    })
  );

  return (
    <FormBundleContext.Provider value={bundle}>
      <ValidationMessagesProvider messages={formMessages}>
        <FormWizard
          form={bundle.form}
          flow={bundle.flow}
          steps={STEPS}
          submitLabel="Оформить заказ"
          onSubmit={async (values) => showServerErrors(bundle.form, await submitOrder(values))}
        />
      </ValidationMessagesProvider>
    </FormBundleContext.Provider>
  );
}
