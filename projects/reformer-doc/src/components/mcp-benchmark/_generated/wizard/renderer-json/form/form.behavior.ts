// @reformer-form-build e69e3b027473b1a1 собран сервером ReFormer из form.intent.json: форму меняют через сервер (form_build; в guided — form_start, затем form_edit), а не этот файл — правка руками отсоединит его от сборки, guided её отменит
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
  disableWhen(model.$.billingAddress.city, () => model.billingSame);
  disableWhen(model.$.billingAddress.street, () => model.billingSame);
  disableWhen(model.$.billingAddress.house, () => model.billingSame);
  transformValue(model.$.promoCode, (value) => (value ?? '').toUpperCase());
  enableWhen(model.$.discount, () => model.customerType === 'company', { resetOnDisable: true });
  applyEach(
    model.$.items,
    defineFormBehavior(({ model: item }) => {
      compute(
        item.$.lineTotal,
        () => Math.round((item.quantity || 0) * (item.price || 0) * 100) / 100
      );
    })
  );
  onChange(model.$.customerType, () => {
    if (model.customerType === 'person' && model.paymentMethod === 'invoice')
      model.paymentMethod = 'card';
  });
  syncFields(model.$.receiptEmail, model.$.email);
  compute(model.$.subtotal, () =>
    Array.from(model.items).reduce((s, r) => s + (r.lineTotal || 0), 0)
  );
  exclusiveFlag(model.$.recipients, (row) => row.$.primary);
  aggregateInto(model.$.recipients, (rows) =>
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
  compute(
    model.$.total,
    () => Math.round((model.subtotal ?? 0) * (1 - (model.discount ?? 0) / 100) * 100) / 100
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
