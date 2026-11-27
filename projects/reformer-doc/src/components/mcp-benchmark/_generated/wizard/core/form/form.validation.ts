// @reformer-form-build ee2a8292b2a84f25 собран сервером ReFormer из form.intent.json: форму меняют через сервер (form_build; в guided — form_start, затем form_edit), а не этот файл — правка руками отсоединит его от сборки, guided её отменит
/**
 * Валидация формы «Оформление заказа» — правила над МОДЕЛЬЮ, не в схеме разметки.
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
  return value === 'SALE10' || value === 'SALE20' ? null : { code: 'promoCode.async' };
};

/** Проверка поля `total`: читает только его значение. */
const totalWarningRule: Rule<Order['total']> = (value) =>
  value <= 100000 ? null : { code: 'total.warning', severity: 'warning' };

/** Правила строки массива `items`: пути — от элемента. */
const itemsRowRules = defineValidation<ItemsItem>(({ model }) => {
  validate(model.$.title, [required({ code: 'items.title.required' })]);
  validate(model.$.quantity, [
    required({ code: 'items.quantity.required' }),
    min(1, { code: 'items.quantity.min' }),
    max(99, { code: 'items.quantity.max' }),
    integer({ code: 'items.quantity.integer' }),
  ]);
  validate(model.$.price, [
    required({ code: 'items.price.required' }),
    min(0, { code: 'items.price.min' }),
  ]);
});

/** Правила строки массива `recipients`: пути — от элемента. */
const recipientsRowRules = defineValidation<RecipientsItem>(({ model }) => {
  validate(model.$.email, [
    required({ code: 'recipients.email.required' }),
    email({ code: 'recipients.email.email' }),
  ]);
});

/** Правила шага `step1` — их проверяет `next()` потока. */
export const step1Rules = defineValidation<Order>(({ model }) => {
  validate(model.$.customerType, [required({ code: 'customerType.required' })]);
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
    required({ code: 'phone.required' }),
    pattern(/^\+7 \(\d{3}\) \d{3}-\d{2}-\d{2}$/, { code: 'phone.pattern' }),
  ]);
  validateWhen(
    () => model.customerType === 'person',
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
    () => model.customerType === 'company',
    () => {
      validate(model.$.company.name, [required({ code: 'company.name.required' })]);
      validate(model.$.company.inn, [
        required({ code: 'company.inn.required' }),
        pattern(/^\d{10}$/, { code: 'company.inn.pattern' }),
      ]);
    }
  );
  cross(model.$.company.inn, (values) => {
    const s = String(values.company.inn || '');
    const w = [2, 4, 10, 3, 5, 9, 4, 6, 8];
    const t =
      w[0] * Number(s[0]) +
      w[1] * Number(s[1]) +
      w[2] * Number(s[2]) +
      w[3] * Number(s[3]) +
      w[4] * Number(s[4]) +
      w[5] * Number(s[5]) +
      w[6] * Number(s[6]) +
      w[7] * Number(s[7]) +
      w[8] * Number(s[8]);
    return values.customerType !== 'company' ||
      !/^\d{10}$/.test(s) ||
      (t % 11) % 10 === Number(s[9])
      ? null
      : { code: 'company.inn.cross' };
  });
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
    () => !model.billingSame,
    () => {
      validate(model.$.billingAddress.city, [required({ code: 'billingAddress.city.required' })]);
      validate(model.$.billingAddress.street, [
        required({ code: 'billingAddress.street.required' }),
      ]);
      validate(model.$.billingAddress.house, [required({ code: 'billingAddress.house.required' })]);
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
export const step4Rules = defineValidation<Order>(({ model }) => {
  validate(model.$.items, [
    minLength(1, { code: 'items.minLength' }),
    maxLength(10, { code: 'items.maxLength' }),
  ]);
  applyEach(model.$.items, itemsRowRules);
});

/** Правила шага `step5` — их проверяет `next()` потока. */
export const step5Rules = defineValidation<Order>(({ model, cross }) => {
  validateAsync(model.$.promoCode, [promoCodeAsyncRule]);
  validateWhen(
    () => model.customerType === 'company',
    () => {
      validate(model.$.discount, [
        min(0, { code: 'discount.min' }),
        max(30, { code: 'discount.max' }),
      ]);
    }
  );
  validate(model.$.total, [totalWarningRule]);
  validate(model.$.paymentMethod, [required({ code: 'paymentMethod.required' })]);
  cross(model.$.paymentMethod, (values) =>
    !(values.paymentMethod === 'invoice' && values.customerType !== 'company')
      ? null
      : { code: 'paymentMethod.cross' }
  );
  validate(model.$.receiptEmail, [email({ code: 'receiptEmail.email' })]);
  validate(model.$.comment, [maxLength(500, { code: 'comment.maxLength' })]);
});

/** Правила шага `step6` — их проверяет `next()` потока. */
export const step6Rules = defineValidation<Order>(({ model }) => {
  validate(model.$.agreeTerms, [required({ code: 'agreeTerms.required' })]);
  applyEach(model.$.recipients, recipientsRowRules);
});

/** Правил вне шагов нет: все правила — у шагов потока. */
export const formValidation: FormValidation<Order> = {};
