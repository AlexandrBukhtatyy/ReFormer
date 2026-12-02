/**
 * Валидация формы «Быстрый заказ» — правила над МОДЕЛЬЮ, не в схеме разметки.
 * Правила шагов уходят в поток `formFlow` (form.flow.ts), правила вне шагов — сюда.
 * Подключение: createForm({ …, validation: formValidation, flow: formFlow }).
 */
import type { FormValidation } from '@reformer/core';
import { applyEach, defineValidation, validate, validateWhen } from '@reformer/core/validation';
import type { Rule } from '@reformer/core/validation';
import {
  email,
  futureDate,
  integer,
  max,
  maxLength,
  min,
  minAge,
  minLength,
  pattern,
  required,
} from '@reformer/core/validators';
import type { FormShape, ItemsItem, RecipientsItem } from './model';



/** Проверка поля `total`: читает только его значение. */
const totalWarningRule: Rule<FormShape['total']> = (value) =>
  value <= 100000 ? null : { code: 'total.warning', severity: 'warning' };

/** Проверка поля `agreeTerms`: читает только его значение. */
const agreeTermsCrossRule: Rule<FormShape['agreeTerms']> = (value) =>
  value === true ? null : { code: 'agreeTerms.cross' };

/** Правила строки массива `items`: пути — от элемента. */
const itemsRowRules = defineValidation<ItemsItem>(({ model }) => {
  validate(model.$.title, [required({ code: 'items.title.required' })]);
  validate(model.$.quantity, [
    required({ code: 'items.quantity.required' }),
    integer({ code: 'items.quantity.integer' }),
    min(1, { code: 'items.quantity.min' }),
    max(99, { code: 'items.quantity.max' }),
  ]);
  validate(model.$.price, [
    required({ code: 'items.price.required' }),
    min(0, { code: 'items.price.min' }),
  ]);
  validate(model.$.sku, [pattern(/^\d{8}$/, { code: 'items.sku.pattern' })]);
});

/** Правила строки массива `notifyTo`: пути — от элемента. */
const notifyToRowRules = defineValidation<RecipientsItem>(({ model }) => {
  validate(model.$.email, [
    required({ code: 'recipients.email.required' }),
    email({ code: 'recipients.email.email' }),
  ]);
});

/** Правила шага `step1` — их проверяет `next()` потока. */
export const step1Rules = defineValidation<FormShape>(({ model }) => {
  validate(model.$.payerType, [required({ code: 'customerType.required' })]);
  validate(model.$.contact.lastName, [
    required({ code: 'contact.lastName.required' }),
    minLength(2, { code: 'contact.lastName.minLength' }),
  ]);
  validate(model.$.contact.firstName, [
    required({ code: 'contact.firstName.required' }),
    minLength(2, { code: 'contact.firstName.minLength' }),
  ]);
  validate(model.$.email, [notDisposable(), required({ code: 'email.required' }), email({ code: 'email.email' })]);
  validate(model.$.phone, [
    pattern(/^\+7 \(\d{3}\) \d{3}-\d{2}-\d{2}$/, { code: 'phone.pattern' }),
  ]);
  validateWhen(
    () => model.payerType === 'person',
    () => {
      validate(model.$.birthDate, [
        required({ code: 'birthDate.required' }),
        minAge(18, { code: 'birthDate.minAge' }),
      ]);
    }
  );
});


/** Правила шага `step3` — их проверяет `next()` потока. */
export const step3Rules = defineValidation<FormShape>(({ model }) => {
  validate(model.$.deliveryMethod, [required({ code: 'deliveryMethod.required' })]);
  validateWhen(
    () => model.deliveryMethod !== 'pickup',
    () => {
      validate(model.$.deliveryAddress.city, [required({ code: 'deliveryAddress.city.required' })]);
      validate(model.$.deliveryAddress.street, [
        required({ code: 'deliveryAddress.street.required' }),
      ]);
      validate(model.$.deliveryAddress.house, [
        required({ code: 'deliveryAddress.house.required' }),
      ]);
    }
  );
  validateWhen(
    () => model.deliveryMethod === 'courier',
    () => {
      validate(model.$.deliveryDate, [
        required({ code: 'deliveryDate.required' }),
        futureDate({ code: 'deliveryDate.futureDate' }),
      ]);
    }
  );
});

/** Правила шага `step4` — их проверяет `next()` потока. */
export const step4Rules = defineValidation<FormShape>(({ model }) => {
  validate(model.$.items, [
    minLength(1, { code: 'items.minLength' }),
    maxLength(20, { code: 'items.maxLength' }),
  ]);
  applyEach(model.$.items, itemsRowRules);
});
/** Правила шага `giftWrapStep` — их проверяет `next()` потока. */
export const giftWrapStepRules = defineValidation<FormShape>(({ model }) => {
  validateWhen(
    () => model.giftWrap === true,
    () => {
      validate(model.$.giftMessage, [
        maxLength(200, { code: 'giftMessage.maxLength' }),
        required({ code: 'giftMessage.required' }),
      ]);
    }
  );
});

/** Правила шага `step5` — их проверяет `next()` потока. */
export const step5Rules = defineValidation<FormShape>(({ model, cross }) => {
  validateWhen(
    () => model.payerType === 'company',
    () => {
      validate(model.$.discount, [
        min(0, { code: 'discount.min' }),
        max(50, { code: 'discount.max' }),
      ]);
    }
  );
  validate(model.$.total, [totalWarningRule]);
  validate(model.$.paymentMethod, [required({ code: 'paymentMethod.required' })]);
  cross(model.$.paymentMethod, (values) =>
    values.paymentMethod !== 'invoice' || values.payerType === 'company'
      ? null
      : { code: 'paymentMethod.cross' }
  );
  validate(model.$.receiptEmail, [email({ code: 'receiptEmail.email' })]);
});

/** Правила шага `step6` — их проверяет `next()` потока. */
export const step6Rules = defineValidation<FormShape>(({ model }) => {
  validate(model.$.agreeTerms, [agreeTermsCrossRule]);
  validateWhen(
    () => model.paymentMethod === 'invoice',
    () => {
      validate(model.$.comment, [required({ code: 'comment.required' })]);
    }
  );
  validate(model.$.comment, [maxLength(500, { code: 'comment.maxLength' })]);
  applyEach(model.$.notifyTo, notifyToRowRules);
});

/** Правил вне шагов нет: все правила — у шагов потока. */
/** Одноразовая почта не подходит — правка человека между запросами. */
const notDisposable = () => (value: string | null) =>
  value?.toLowerCase().endsWith('@mailinator.com') ? { code: 'email.disposable' } : null;

export const formValidation: FormValidation<FormShape> = {};
