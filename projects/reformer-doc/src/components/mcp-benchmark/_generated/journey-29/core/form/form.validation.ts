/**
 * Валидация формы «Быстрый заказ» — правила над МОДЕЛЬЮ, не в схеме разметки.
 * Правила шагов уходят в поток `formFlow` (form.flow.ts), правила вне шагов — сюда.
 * Подключение: createForm({ …, validation: formValidation, flow: formFlow }).
 */
import type { FormValidation } from '@reformer/core';
import {
  applyEach,
  defineValidation,
  validate,
  validateAsync,
  validateWhen,
} from '@reformer/core/validation';
import type { AsyncRule, Rule } from '@reformer/core/validation';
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
import type { Order, ItemsItem, RecipientsItem } from './model';

/** Асинхронная проверка поля `promoCode`. Константа модуля: ядро помнит ответ по ссылке на правило. */
const promoCodeAsyncRule: AsyncRule<Order['promoCode']> = async (value) => {
  if (!value) return null;
  await new Promise((resolve) => setTimeout(resolve, 300));
  return String(value) === 'SALE10' || String(value) === 'SALE20'
    ? null
    : { code: 'promoCode.async' };
};

/** Проверка поля `total`: читает только его значение. */
const totalWarningRule: Rule<Order['total']> = (value) =>
  value <= 100000 ? null : { code: 'total.warning', severity: 'warning' };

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
  validate(model.$.article, [pattern(/^\d{8}$/, { code: 'items.article.pattern' })]);
});

/** Правила строки массива `notifyTo`: пути — от элемента. */
const notifyToRowRules = defineValidation<RecipientsItem>(({ model }) => {
  validate(model.$.email, [
    required({ code: 'recipients.email.required' }),
    email({ code: 'recipients.email.email' }),
  ]);
});

/** Правила шага `step1` — их проверяет `next()` потока. */
export const step1Rules = defineValidation<Order>(({ model }) => {
  validate(model.$.payerType, [required({ code: 'customerType.required' })]);
  validate(model.$.contact.lastName, [
    required({ code: 'contact.lastName.required' }),
    minLength(2, { code: 'contact.lastName.minLength' }),
  ]);
  validate(model.$.contact.firstName, [
    required({ code: 'contact.firstName.required' }),
    minLength(2, { code: 'contact.firstName.minLength' }),
  ]);
  validate(model.$.email, [required({ code: 'email.required' }), email({ code: 'email.email' })]);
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

/** Правила шага `company` — их проверяет `next()` потока. */
export const companyRules = defineValidation<Order>(({ model, cross }) => {
  validateWhen(
    () => model.payerType === 'company',
    () => {
      validate(model.$.company.name, [required({ code: 'company.name.required' })]);
      validate(model.$.company.inn, [
        required({ code: 'company.inn.required' }),
        pattern(/^\d{10}$/, { code: 'company.inn.pattern' }),
      ]);
    }
  );
  cross(model.$.company.inn, (values) =>
    values.payerType !== 'company' ||
    String(values.company.inn).length !== 10 ||
    ((Number(String(values.company.inn)[0]) * 2 +
      Number(String(values.company.inn)[1]) * 4 +
      Number(String(values.company.inn)[2]) * 10 +
      Number(String(values.company.inn)[3]) * 3 +
      Number(String(values.company.inn)[4]) * 5 +
      Number(String(values.company.inn)[5]) * 9 +
      Number(String(values.company.inn)[6]) * 4 +
      Number(String(values.company.inn)[7]) * 6 +
      Number(String(values.company.inn)[8]) * 8) %
      11) %
      10 ===
      Number(String(values.company.inn)[9])
      ? null
      : { code: 'company.inn.cross' }
  );
});

/** Правила шага `step3` — их проверяет `next()` потока. */
export const step3Rules = defineValidation<Order>(({ model }) => {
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
  validateWhen(
    () => !model.billingSame,
    () => {
      validate(model.$.billingAddress.city, [required({ code: 'billingAddress.city.required' })]);
      validate(model.$.billingAddress.street, [
        required({ code: 'billingAddress.street.required' }),
      ]);
      validate(model.$.billingAddress.house, [required({ code: 'billingAddress.house.required' })]);
    }
  );
});

/** Правила шага `step4` — их проверяет `next()` потока. */
export const step4Rules = defineValidation<Order>(({ model }) => {
  validate(model.$.items, [
    minLength(1, { code: 'items.minLength' }),
    maxLength(20, { code: 'items.maxLength' }),
  ]);
  applyEach(model.$.items, itemsRowRules);
});

/** Правила шага `step5` — их проверяет `next()` потока. */
export const step5Rules = defineValidation<Order>(({ model, cross }) => {
  validateAsync(model.$.promoCode, [promoCodeAsyncRule]);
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
  validateWhen(
    () => model.paymentMethod === 'invoice',
    () => {
      validate(model.$.comment, [required({ code: 'comment.required' })]);
    }
  );
});

/** Правила шага `step6` — их проверяет `next()` потока. */
export const step6Rules = defineValidation<Order>(({ model }) => {
  validate(model.$.agreeTerms, [required({ code: 'agreeTerms.required' })]);
  applyEach(model.$.notifyTo, notifyToRowRules);
});

/** Правил вне шагов нет: все правила — у шагов потока. */
export const formValidation: FormValidation<Order> = {};
