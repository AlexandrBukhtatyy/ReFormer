/**
 * Поведение формы «Оформление заказа» — связи над моделью и правила узлов схемы.
 * Скрытие узла НЕ убирает поле из модели: чтобы оно перестало валидироваться,
 * рядом нужен enableWhen.
 * Скрытый узел шага — условный шаг: мастер его пропускает, правила шага не проверяются.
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
import { submitOrder } from './api';
import type { FormShape } from './model';

export const formBehavior = defineFormBehavior<FormShape>(({ model, schema }) => {
  enableWhen(model.$.deliveryAddress.city, () => model.deliveryMethod !== 'pickup', {
    resetOnDisable: true,
  });
  enableWhen(model.$.deliveryAddress.street, () => model.deliveryMethod !== 'pickup', {
    resetOnDisable: true,
  });
  enableWhen(model.$.deliveryAddress.house, () => model.deliveryMethod !== 'pickup', {
    resetOnDisable: true,
  });
  resetWhen(model.$.deliveryDate, () => model.deliveryMethod !== 'courier');
  disableWhen(model.$.billingAddress.city, () => model.billingSame);
  copyFrom(model.$.deliveryAddress.city, model.$.billingAddress.city, {
    when: () => model.billingSame,
  });
  disableWhen(model.$.billingAddress.street, () => model.billingSame);
  copyFrom(model.$.deliveryAddress.street, model.$.billingAddress.street, {
    when: () => model.billingSame,
  });
  disableWhen(model.$.billingAddress.house, () => model.billingSame);
  copyFrom(model.$.deliveryAddress.house, model.$.billingAddress.house, {
    when: () => model.billingSame,
  });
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
  enableWhen(model.$.discount, () => model.customerType === 'company', { resetOnDisable: true });
  compute(
    model.$.total,
    () =>
      Math.round(
        (Number(model.subtotal ?? 0) || 0) * (1 - (Number(model.discount ?? 0) || 0) / 100) * 100
      ) / 100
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

  // Видимость узлов схемы — по `selector`.
  hideWhen(schema.node('birthDate'), () => model.customerType !== 'person');
  hideWhen(schema.node('deliveryDate'), () => model.deliveryMethod !== 'courier');

  // Условный шаг: пока узел шага скрыт, мастер шаг пропускает.
  hideWhen(schema.node('company'), () => model.customerType !== 'company');

  // События компонентов, эффекты рендера и хуки узлов схемы — по `selector`.
  onComponentEvent(schema.node('wizard'), 'onSubmit', async () => {
    await submitOrder(model.get());
  });
});
