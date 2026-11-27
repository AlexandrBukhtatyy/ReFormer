// @reformer-form-build a880c808577f4d63 собран сервером ReFormer из form.intent.json: форму меняют через сервер (form_build; в guided — form_start, затем form_edit), а не этот файл — правка руками отсоединит его от сборки, guided её отменит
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
import type { Order } from './model';

export const formBehavior = defineFormBehavior<Order>(({ model, schema }) => {
  disableWhen(model.$.deliveryAddress.city, () => model.deliveryMethod === 'pickup', {
    resetOnDisable: true,
  });
  disableWhen(model.$.deliveryAddress.street, () => model.deliveryMethod === 'pickup', {
    resetOnDisable: true,
  });
  disableWhen(model.$.deliveryAddress.house, () => model.deliveryMethod === 'pickup', {
    resetOnDisable: true,
  });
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
      compute(
        item.$.lineTotal,
        () => Math.round((Number(item.quantity) || 0) * (Number(item.price) || 0) * 100) / 100
      );
    })
  );
  transformValue(model.$.promoCode, (value) => String(value).toUpperCase());
  disableWhen(model.$.discount, () => model.customerType !== 'company', { resetOnDisable: true });
  compute(model.$.subtotal, () =>
    model.items.map((r) => Number(r.lineTotal) || 0).reduce((a, b) => a + b, 0)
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
  compute(
    model.$.total,
    () =>
      Math.round(Number(model.subtotal ?? 0) * (1 - Number(model.discount ?? 0) / 100) * 100) / 100
  );

  // Видимость узлов схемы — по `selector`.
  hideWhen(schema.node('birthDate'), () => model.customerType !== 'person');
  hideWhen(schema.node('company.name'), () => model.customerType !== 'company');
  hideWhen(schema.node('company.inn'), () => model.customerType !== 'company');
  hideWhen(schema.node('deliveryDate'), () => model.deliveryMethod !== 'courier');

  // События компонентов, эффекты рендера и хуки узлов схемы — по `selector`.
  onComponentEvent(schema.node('submit'), 'onClick', async () => {
    if (await validateModel(model, formValidation, { touch: true })) await submitOrder(model.get());
  });
});
