/**
 * Валидация формы «Быстрый заказ» — правила над МОДЕЛЬЮ, не в схеме разметки.
 * Подключение: createForm({ …, validation: formValidation }).
 */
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
import type { FormShape, ItemsItem, RecipientsItem } from './model';

/** Асинхронная проверка поля `promoCode`. Константа модуля: ядро помнит ответ по ссылке на правило. */
const promoCodeAsyncRule: AsyncRule<FormShape['promoCode']> = async (value) => {
  if (!value) return null;
  await new Promise((resolve) => setTimeout(resolve, 300));
  return value === 'SALE10' || value === 'SALE20' ? null : { code: 'promoCode.async' };
};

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


export const formValidation = defineValidation<FormShape>(({ model, cross }) => {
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
  validate(model.$.phone, [pattern(/^\+7 \(\d\d\d\) \d\d\d-\d\d-\d\d$/)]);
  validateWhen(
    () => model.payerType === 'person',
    () => {
      validate(model.$.birthDate, [
        required({ code: 'birthDate.required' }),
        minAge(18, { code: 'birthDate.minAge' }),
      ]);
    }
  );
  validateWhen(
    () => model.payerType === 'company',
    () => {
      validate(model.$.company.name, [required({ code: 'company.name.required' })]);
      validate(model.$.company.inn, [
        required({ code: 'company.inn.required' }),
        pattern(/^\d{10}$/, { code: 'company.inn.pattern' }),
      ]);
      cross(model.$.company.inn, (values) => {
        const s = String((values.company && values.company.inn) || '');
        return (
          !/^\d{10}$/.test(s)
            ? true
            : ([0, 1, 2, 3, 4, 5, 6, 7, 8].reduce(
                (t, i) => t + [2, 4, 10, 3, 5, 9, 4, 6, 8][i] * Number(s[i]),
                0
              ) %
                11) %
                10 ===
              Number(s[9])
        )
          ? null
          : { code: 'company.inn.cross' };
      });
      validate(model.$.discount, [
        min(0, { code: 'discount.min' }),
        max(50, { code: 'discount.max' }),
      ]);
    }
  );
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
  validate(model.$.items, [
    minLength(1, { code: 'items.minLength' }),
    maxLength(20, { code: 'items.maxLength' }),
  ]);
  validateAsync(model.$.promoCode, [promoCodeAsyncRule]);
  validate(model.$.total, [totalWarningRule]);
  validate(model.$.paymentMethod, [required({ code: 'paymentMethod.required' })]);
  cross(model.$.paymentMethod, (values) =>
    values.paymentMethod !== 'invoice' || values.payerType === 'company'
      ? null
      : { code: 'paymentMethod.cross' }
  );
  validate(model.$.receiptEmail, [email({ code: 'receiptEmail.email' })]);
  validate(model.$.notifyTo, [minLength(1)]);
  validate(model.$.agreeTerms, [agreeTermsCrossRule]);
  validateWhen(
    () => model.paymentMethod === 'invoice',
    () => {
      validate(model.$.comment, [required({ code: 'comment.required' })]);
    }
  );
  validate(model.$.comment, [maxLength(500, { code: 'comment.maxLength' })]);
  applyEach(model.$.items, itemsRowRules);
  applyEach(model.$.notifyTo, notifyToRowRules);
});
