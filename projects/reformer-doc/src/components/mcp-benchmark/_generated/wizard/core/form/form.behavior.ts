// @reformer-form-build 8d6e788dbaf0d58e собран сервером ReFormer из form.intent.json: форму меняют через сервер (form_build; в guided — form_start, затем form_edit), а не этот файл — правка руками отсоединит его от сборки, guided её отменит
/**
 * Поведение формы «Оформление заказа» — связи над моделью и правила узлов схемы.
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
  resetWhen,
  syncFields,
  transformValue,
} from '@reformer/core/behaviors';
import type { Order } from './model';

export const formBehavior = defineFormBehavior<Order>(({ model, schema }) => {
  enableWhen(model.$.birthDate, () => model.customerType === 'person');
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
  enableWhen(model.$.deliveryDate, () => model.deliveryMethod === 'courier');
  resetWhen(model.$.deliveryDate, () => model.deliveryMethod !== 'courier');
  transformValue(model.$.promoCode, (value) => (value ?? '').toUpperCase());
  enableWhen(model.$.discount, () => model.customerType === 'company', { resetOnDisable: true });
  applyEach(
    model.$.items,
    defineFormBehavior(({ model: item }) => {
      compute(
        item.$.lineTotal,
        () => Math.round((Number(item.quantity) || 0) * (Number(item.price) || 0) * 100) / 100
      );
    })
  );
  onChange(model.$.customerType, () => {
    if (model.customerType === 'person' && model.paymentMethod === 'invoice')
      model.paymentMethod = 'card';
  });
  syncFields(model.$.receiptEmail, model.$.email);
  compute(
    model.$.subtotal,
    () =>
      Math.round(
        ((Number(model.items[0]?.quantity) || 0) * (Number(model.items[0]?.price) || 0) +
          (Number(model.items[1]?.quantity) || 0) * (Number(model.items[1]?.price) || 0) +
          (Number(model.items[2]?.quantity) || 0) * (Number(model.items[2]?.price) || 0) +
          (Number(model.items[3]?.quantity) || 0) * (Number(model.items[3]?.price) || 0) +
          (Number(model.items[4]?.quantity) || 0) * (Number(model.items[4]?.price) || 0) +
          (Number(model.items[5]?.quantity) || 0) * (Number(model.items[5]?.price) || 0) +
          (Number(model.items[6]?.quantity) || 0) * (Number(model.items[6]?.price) || 0) +
          (Number(model.items[7]?.quantity) || 0) * (Number(model.items[7]?.price) || 0) +
          (Number(model.items[8]?.quantity) || 0) * (Number(model.items[8]?.price) || 0) +
          (Number(model.items[9]?.quantity) || 0) * (Number(model.items[9]?.price) || 0)) *
          100
      ) / 100
  );
  exclusiveFlag(model.$.recipients, (row) => row.$.primary);
  aggregateInto(model.$.recipients, (rows) =>
    rows.length === 0 || rows.some((row) => row.primary)
      ? []
      : [{ index: 0, patch: { primary: true } }]
  );
  compute(
    model.$.total,
    () => Math.round((model.subtotal ?? 0) * (1 - (model.discount ?? 0) / 100) * 100) / 100
  );

  // Условный шаг: пока узел шага скрыт, мастер шаг пропускает.
  hideWhen(schema.node('company'), () => model.customerType !== 'company');
});
