/**
 * Поведение формы «Оформление заказа в интернет-магазине» — реактивные связи над моделью.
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
  onChange,
  resetWhen,
  syncFields,
  transformValue,
} from '@reformer/core/behaviors';
import type { FormShape } from './model';

export const formBehavior = defineFormBehavior<FormShape>(({ model }) => {
  enableWhen(model.$.birthDate, () => model.customerType === 'person');
  enableWhen(model.$.company.name, () => model.customerType === 'company');
  disableWhen(model.$.deliveryAddress.city, () => model.deliveryMethod === 'pickup', {
    resetOnDisable: true,
  });
  disableWhen(model.$.deliveryAddress.street, () => model.deliveryMethod === 'pickup', {
    resetOnDisable: true,
  });
  disableWhen(model.$.deliveryAddress.house, () => model.deliveryMethod === 'pickup', {
    resetOnDisable: true,
  });
  enableWhen(model.$.deliveryDate, () => model.deliveryMethod === 'courier');
  resetWhen(model.$.deliveryDate, () => model.deliveryMethod !== 'courier');
  copyFrom(model.$.deliveryAddress.city, model.$.billingAddress.city, {
    when: () => model.billingSame,
  });
  disableWhen(model.$.billingAddress.city, () => model.billingSame);
  copyFrom(model.$.deliveryAddress.street, model.$.billingAddress.street, {
    when: () => model.billingSame,
  });
  disableWhen(model.$.billingAddress.street, () => model.billingSame);
  copyFrom(model.$.deliveryAddress.house, model.$.billingAddress.house, {
    when: () => model.billingSame,
  });
  disableWhen(model.$.billingAddress.house, () => model.billingSame);
  applyEach(
    model.$.items,
    defineFormBehavior(({ model: item }) => {
      compute(item.$.lineTotal, () => Number(item.quantity || 0) * Number(item.price || 0));
    })
  );
  compute(model.$.subtotal, () =>
    model.items
      .map((row) => row)
      .reduce((s, r) => s + Number(r.quantity || 0) * Number(r.price || 0), 0)
  );
  transformValue(model.$.promoCode, (value) => String(value).toUpperCase());
  disableWhen(model.$.discount, () => model.customerType !== 'company', { resetOnDisable: true });
  compute(
    model.$.total,
    () => Math.round((model.subtotal ?? 0) * (1 - (model.discount ?? 0) / 100) * 100) / 100
  );
  onChange(model.$.customerType, () => {
    if (model.customerType === 'person' && model.paymentMethod === 'invoice')
      model.paymentMethod = 'card';
  });
  syncFields(model.$.receiptEmail, model.$.email);
  exclusiveFlag(model.$.recipients, (row) => row.$.primary);
  aggregateInto(model.$.recipients, (rows) =>
    rows.length === 0 || rows.some((row) => row.primary)
      ? []
      : [{ index: 0, patch: { primary: true } }]
  );
  enableWhen(model.$.company.inn, () => model.customerType === 'company');
});
