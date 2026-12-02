/**
 * Поведение формы «Оформление заказа» — связи над моделью и правила узлов схемы.
 * Скрытие узла НЕ убирает поле из модели: чтобы оно перестало валидироваться,
 * рядом нужен enableWhen.
 */
import {
  defineFormBehavior,
  aggregateInto,
  applyEach,
  compute,
  copyFrom,
  disableWhen,
  enableWhen,
  exclusiveFlag,
  hideWhen,
  onChange,
  onComponentEvent,
  resetWhen,
  syncFields,
  transformValue,
} from '@reformer/core/behaviors';
import { validateModel } from '@reformer/core/validation';
import { formValidation } from './form.validation';
import { submitOrder } from './api';
import type { FormShape } from './model';

export const formBehavior = defineFormBehavior<FormShape>(({ model, schema }) => {
  resetWhen(model.$.deliveryDate, () => model.deliveryMethod !== 'courier');
  applyEach(
    model.$.items,
    defineFormBehavior(({ model: item }) => {
      compute(item.$.lineTotal, () => (item.quantity || 0) * (item.price || 0));
    })
  );
  compute(model.$.subtotal, () =>
    model.items.map((row) => row).reduce((s, r) => s + (r.quantity || 0) * (r.price || 0), 0)
  );
  transformValue(model.$.promoCode, (value) => (value ?? '').toUpperCase());
  enableWhen(model.$.discount, () => model.customerType === 'company', { resetOnDisable: true });
  compute(
    model.$.total,
    () => Math.round((model.subtotal ?? 0) * (1 - (model.discount ?? 0) / 100) * 100) / 100
  );
  onChange(model.$.customerType, () => {
    if (model.customerType === 'person' && model.paymentMethod === 'invoice')
      model.paymentMethod = 'card';
  });
  syncFields(model.$.receiptEmail, model.$.email);
  disableWhen(model.$.deliveryAddress.city, () => model.deliveryMethod === 'pickup', {
    resetOnDisable: true,
  });
  copyFrom(model.$.deliveryAddress.city, model.$.billingAddress.city, {
    when: () => model.billingSame,
  });
  disableWhen(model.$.billingAddress.city, () => model.billingSame);
  disableWhen(model.$.deliveryAddress.street, () => model.deliveryMethod === 'pickup', {
    resetOnDisable: true,
  });
  copyFrom(model.$.deliveryAddress.street, model.$.billingAddress.street, {
    when: () => model.billingSame,
  });
  disableWhen(model.$.billingAddress.street, () => model.billingSame);
  disableWhen(model.$.deliveryAddress.house, () => model.deliveryMethod === 'pickup', {
    resetOnDisable: true,
  });
  copyFrom(model.$.deliveryAddress.house, model.$.billingAddress.house, {
    when: () => model.billingSame,
  });
  disableWhen(model.$.billingAddress.house, () => model.billingSame);
  exclusiveFlag(model.$.recipients, (row) => row.$.primary);
  aggregateInto(model.$.recipients, (rows) =>
    rows.length === 0 || rows.some((row) => row.primary)
      ? []
      : [{ index: 0, patch: { primary: true } }]
  );

  // Видимость узлов схемы — по `selector`.
  hideWhen(schema.node('birthDate'), () => model.customerType !== 'person');
  hideWhen(schema.node('deliveryDate'), () => model.deliveryMethod !== 'courier');
  hideWhen(schema.node('company.name'), () => model.customerType !== 'company');
  hideWhen(schema.node('company.inn'), () => model.customerType !== 'company');

  // События компонентов, эффекты рендера и хуки узлов схемы — по `selector`.
  onComponentEvent(schema.node('submit'), 'onClick', async () => {
    if (await validateModel(model, formValidation, { touch: true })) await submitOrder(model.get());
  });
});
