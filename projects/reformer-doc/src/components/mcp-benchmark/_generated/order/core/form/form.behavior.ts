// @reformer-form-build 5723733aa16b853d собран сервером ReFormer из form.intent.json: форму меняют через сервер (form_build; в guided — form_start, затем form_edit), а не этот файл — правка руками отсоединит его от сборки, guided её отменит
/**
 * Поведение формы «Оформление заказа» — реактивные связи над моделью.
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
import type { Order } from './model';

export const formBehavior = defineFormBehavior<Order>(({ model }) => {
  enableWhen(model.$.birthDate, () => model.customerType === 'person');
  enableWhen(model.$.company.name, () => model.customerType === 'company');
  enableWhen(model.$.company.inn, () => model.customerType === 'company');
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
  transformValue(model.$.promoCode, (value) => String(value || '').toUpperCase());
  disableWhen(model.$.discount, () => model.customerType !== 'company', { resetOnDisable: true });
  applyEach(
    model.$.items,
    defineFormBehavior(({ model: item }) => {
      compute(item.$.lineTotal, () => (Number(item.quantity) || 0) * (Number(item.price) || 0));
    })
  );
  onChange(model.$.customerType, () => {
    if (model.customerType === 'person' && model.paymentMethod === 'invoice')
      model.paymentMethod = 'card';
  });
  syncFields(model.$.receiptEmail, model.$.email);
  compute(model.$.subtotal, () =>
    [0, 1, 2, 3, 4, 5, 6, 7, 8, 9].reduce(
      (s, i) => s + (i < model.items.length ? Number(model.items[i].lineTotal) || 0 : 0),
      0
    )
  );
  exclusiveFlag(model.$.recipients, (row) => row.$.primary);
  aggregateInto(model.$.recipients, (rows) =>
    rows.length === 0 || rows.some((row) => row.primary)
      ? []
      : [{ index: 0, patch: { primary: true } }]
  );
  compute(
    model.$.total,
    () =>
      Math.round(
        (Number(model.subtotal ?? 0) || 0) * (1 - (Number(model.discount ?? 0) || 0) / 100) * 100
      ) / 100
  );
});
