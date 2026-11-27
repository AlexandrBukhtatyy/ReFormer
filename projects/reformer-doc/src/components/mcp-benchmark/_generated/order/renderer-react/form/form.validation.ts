// @reformer-form-build 3628ab6620b1d0bd собран сервером ReFormer из form.intent.json: форму меняют через сервер (form_build; в guided — form_start, затем form_edit), а не этот файл — правка руками отсоединит его от сборки, guided её отменит
/**
 * Валидация формы «Оформление заказа в интернет-магазине» — правила над МОДЕЛЬЮ, не в схеме разметки.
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

/** Проверка поля `company.inn`: читает только его значение. */
const companyInnCrossRule: Rule<Order['company']['inn']> = (value) => {
  const s = String(value);
  const t =
    Number(s.charAt(0)) * 2 +
    Number(s.charAt(1)) * 4 +
    Number(s.charAt(2)) * 10 +
    Number(s.charAt(3)) * 3 +
    Number(s.charAt(4)) * 5 +
    Number(s.charAt(5)) * 9 +
    Number(s.charAt(6)) * 4 +
    Number(s.charAt(7)) * 6 +
    Number(s.charAt(8)) * 8;
  return s.length !== 10 || Number(s.charAt(9)) === (t % 11) % 10
    ? null
    : { code: 'company.inn.cross' };
};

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
});

/** Правила строки массива `recipients`: пути — от элемента. */
const recipientsRowRules = defineValidation<RecipientsItem>(({ model }) => {
  validate(model.$.email, [
    required({ code: 'recipients.email.required' }),
    email({ code: 'recipients.email.email' }),
  ]);
});

export const formValidation = defineValidation<Order>(({ model, cross }) => {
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
  validateWhen(
    () => model.customerType === 'company',
    () => {
      validate(model.$.company.name, [required({ code: 'company.name.required' })]);
      validate(model.$.company.inn, [
        required({ code: 'company.inn.required' }),
        pattern(/^\d{10}$/, { code: 'company.inn.pattern' }),
      ]);
      validate(model.$.discount, [
        min(0, { code: 'discount.min' }),
        max(30, { code: 'discount.max' }),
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
  validateAsync(model.$.promoCode, [promoCodeAsyncRule]);
  validate(model.$.total, [totalWarningRule]);
  validate(model.$.paymentMethod, [required({ code: 'paymentMethod.required' })]);
  cross(model.$.paymentMethod, (values) =>
    values.paymentMethod !== 'invoice' || values.customerType === 'company'
      ? null
      : { code: 'paymentMethod.cross' }
  );
  validate(model.$.receiptEmail, [email({ code: 'receiptEmail.email' })]);
  validate(model.$.comment, [maxLength(500, { code: 'comment.maxLength' })]);
  validate(model.$.agreeTerms, [required({ code: 'agreeTerms.required' })]);
  validate(model.$.items, [
    minLength(1, { code: 'items.minLength' }),
    maxLength(10, { code: 'items.maxLength' }),
  ]);
  validate(model.$.company.inn, [companyInnCrossRule]);
  applyEach(model.$.items, itemsRowRules);
  applyEach(model.$.recipients, recipientsRowRules);
});
