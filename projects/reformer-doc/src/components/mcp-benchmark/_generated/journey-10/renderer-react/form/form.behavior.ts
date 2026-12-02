/**
 * Поведение формы «Быстрый заказ» — связи над моделью и правила узлов схемы.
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
import type { FormShape } from './model';

export const formBehavior = defineFormBehavior<FormShape>(({ model, schema }) => {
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
  disableWhen(model.$.billingAddress.city, () => model.billingSame);
  disableWhen(model.$.billingAddress.street, () => model.billingSame);
  disableWhen(model.$.billingAddress.house, () => model.billingSame);
  applyEach(
    model.$.items,
    defineFormBehavior(({ model: item }) => {
      compute(item.$.lineTotal, () => (Number(item.quantity) || 0) * (Number(item.price) || 0));
    })
  );
  compute(model.$.subtotal, () =>
    model.items.map((row) => row).reduce((s, r) => s + (Number(r.lineTotal) || 0), 0)
  );
  transformValue(model.$.promoCode, (value) => (value ?? '').toUpperCase());
  disableWhen(model.$.discount, () => model.payerType !== 'company', { resetOnDisable: true });
  onChange(model.$.payerType, () => {
    if (model.payerType === 'person' && model.paymentMethod === 'invoice')
      model.paymentMethod = 'card';
  });
  exclusiveFlag(model.$.notifyTo, (row) => row.$.primary);
  aggregateInto(model.$.notifyTo, (rows) =>
    rows.length === 0 || rows.some((row) => row.primary)
      ? []
      : [{ index: 0, patch: { primary: true } }]
  );
  copyFrom(model.$.deliveryAddress.city, model.$.billingAddress.city, {
    when: () => model.billingSame,
  });
  copyFrom(model.$.deliveryAddress.street, model.$.billingAddress.street, {
    when: () => model.billingSame,
  });
  copyFrom(model.$.deliveryAddress.house, model.$.billingAddress.house, {
    when: () => model.billingSame,
  });
  compute(model.$.deliveryCost, () =>
    model.deliveryMethod === 'courier'
      ? 500
      : model.deliveryMethod === 'post'
        ? 300
        : model.deliveryMethod === 'pickpoint'
          ? 150
          : 0
  );
  compute(
    model.$.total,
    () =>
      Math.round(
        ((model.subtotal ?? 0) * (1 - (model.discount ?? 0) / 100) + (model.deliveryCost ?? 0)) *
          100
      ) / 100
  );
  syncFields(model.$.receiptEmail, model.$.email);

  // Видимость узлов схемы — по `selector`.
  hideWhen(schema.node('company.name'), () => model.payerType !== 'company');
  hideWhen(schema.node('company.inn'), () => model.payerType !== 'company');
  hideWhen(schema.node('deliveryDate'), () => model.deliveryMethod !== 'courier');
  hideWhen(schema.node('sources'), () => model.newsletter !== true);

  // События компонентов, эффекты рендера и хуки узлов схемы — по `selector`.
  onComponentEvent(schema.node('submit'), 'onClick', async () => {
    if (await validateModel(model, formValidation, { touch: true })) await submitOrder(model.get());
  });
});
