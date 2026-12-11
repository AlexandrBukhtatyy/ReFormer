/**
 * Схема формы «Быстрый заказ» — одно дерево узлов на все способы реализации.
 *
 * Узел привязан к модели ключом `model`: поле, массив под-форм (`item`) или подформа
 * (`part`). По этому дереву сборка `createForm` строит форму, а `FormRenderer` рисует
 * разметку. Кто рисует разметку сам, в JSX, берёт из схемы только поля.
 */
import type { FormModel, FormSchemaNode } from '@reformer/core';
import {
  Box,
  Button,
  CheckboxWithLabel,
  FieldArray,
  Input,
  InputMask,
  InputNumber,
  RadioGroupOptions,
  Section,
  SelectAsync,
  SelectMulti,
  Slider,
  SwitchWithLabel,
  Textarea,
} from '@reformer/ui-kit';
import { DatePicker } from '@reformer/ui-kit/date-picker';
import { DELIVERY_ADDRESS_CITY_OPTIONS, DELIVERY_ADDRESS_STREET_OPTIONS } from './data-sources';
import type { Order, ItemsItem, RecipientsItem } from './model';

/** Строка массива: пути — от элемента. Шаблон нового элемента объявлен в `model.ts`. */
const itemsRow = (model: FormModel<ItemsItem>): FormSchemaNode => ({
  component: 'div',
  children: [
    {
      selector: 'title',
      model: model.$.title,
      component: Input,
      componentProps: { label: 'Наименование', testId: 'items-title' },
    },
    {
      selector: 'article',
      model: model.$.article,
      component: Input,
      componentProps: { label: 'Артикул', testId: 'items-article' },
    },
    {
      selector: 'quantity',
      model: model.$.quantity,
      component: InputNumber,
      componentProps: { min: 1, max: 99, label: 'Количество', testId: 'items-quantity' },
    },
    {
      selector: 'price',
      model: model.$.price,
      component: InputNumber,
      componentProps: { min: 0, label: 'Цена', testId: 'items-price' },
    },
    {
      selector: 'lineTotal',
      model: model.$.lineTotal,
      component: InputNumber,
      componentProps: { readOnly: true, label: 'Сумма', testId: 'items-lineTotal' },
    },
  ],
});

/** Строка массива: пути — от элемента. Шаблон нового элемента объявлен в `model.ts`. */
const notifyToRow = (model: FormModel<RecipientsItem>): FormSchemaNode => ({
  component: 'div',
  children: [
    {
      selector: 'email',
      model: model.$.email,
      component: Input,
      componentProps: { label: 'Email получателя', testId: 'notifyTo-email' },
    },
    {
      selector: 'primary',
      model: model.$.primary,
      component: CheckboxWithLabel,
      componentProps: { label: 'Основной получатель', testId: 'notifyTo-primary' },
    },
  ],
});

export const formSchema = (model: FormModel<Order>): FormSchemaNode => ({
  component: Box,
  children: [
    {
      selector: 'section1',
      component: Section,
      componentProps: { title: 'Покупатель' },
      children: [
        {
          selector: 'payerType',
          model: model.$.payerType,
          component: SelectAsync,
          componentProps: {
            options: [
              { value: 'person', label: 'Физическое лицо' },
              { value: 'company', label: 'Юридическое лицо' },
            ],
            label: 'Тип покупателя',
            testId: 'payerType',
          },
        },
        {
          selector: 'contact.lastName',
          model: model.$.contact.lastName,
          component: Input,
          componentProps: { label: 'Фамилия покупателя', testId: 'contact-lastName' },
        },
        {
          selector: 'contact.firstName',
          model: model.$.contact.firstName,
          component: Input,
          componentProps: { label: 'Имя', testId: 'contact-firstName' },
        },
        {
          selector: 'email',
          model: model.$.email,
          component: Input,
          componentProps: { label: 'Email', testId: 'email' },
        },
        {
          selector: 'phone',
          model: model.$.phone,
          component: InputMask,
          componentProps: {
            mask: '+7 (999) 999-99-99',
            placeholder: '+7 (___) ___-__-__',
            label: 'Телефон',
            testId: 'phone',
          },
        },
        {
          selector: 'birthDate',
          model: model.$.birthDate,
          component: Input,
          componentProps: { type: 'date', label: 'Дата рождения', testId: 'birthDate' },
        },
      ],
    },
    {
      selector: 'company',
      component: Section,
      componentProps: { title: 'Компания' },
      children: [
        {
          selector: 'company.name',
          model: model.$.company.name,
          component: Input,
          componentProps: { label: 'Название организации', testId: 'company-name' },
        },
        {
          selector: 'company.inn',
          model: model.$.company.inn,
          component: Input,
          componentProps: { label: 'ИНН', testId: 'company-inn' },
        },
      ],
    },
    {
      selector: 'section3',
      component: Section,
      componentProps: { title: 'Доставка' },
      children: [
        {
          selector: 'deliveryMethod',
          model: model.$.deliveryMethod,
          component: SelectAsync,
          componentProps: {
            options: [
              { value: 'pickup', label: 'Самовывоз' },
              { value: 'courier', label: 'Курьер' },
              { value: 'post', label: 'Почта России' },
              { value: 'pickup_point', label: 'Пункт выдачи' },
            ],
            label: 'Способ получения',
            testId: 'deliveryMethod',
          },
        },
        {
          selector: 'deliveryAddress.city',
          model: model.$.deliveryAddress.city,
          component: SelectAsync,
          componentProps: {
            label: 'Город',
            testId: 'deliveryAddress-city',
            options: DELIVERY_ADDRESS_CITY_OPTIONS,
          },
        },
        {
          selector: 'deliveryAddress.street',
          model: model.$.deliveryAddress.street,
          component: SelectAsync,
          componentProps: {
            label: 'Улица',
            testId: 'deliveryAddress-street',
            options: DELIVERY_ADDRESS_STREET_OPTIONS,
          },
        },
        {
          selector: 'deliveryAddress.house',
          model: model.$.deliveryAddress.house,
          component: Input,
          componentProps: { label: 'Дом', testId: 'deliveryAddress-house' },
        },
        {
          selector: 'deliveryDate',
          model: model.$.deliveryDate,
          component: DatePicker,
          componentProps: { label: 'Дата доставки', testId: 'deliveryDate' },
        },
        {
          selector: 'billingSame',
          model: model.$.billingSame,
          component: CheckboxWithLabel,
          componentProps: {
            label: 'Адрес для счёта совпадает с адресом доставки',
            testId: 'billingSame',
          },
        },
        {
          selector: 'billingAddress.city',
          model: model.$.billingAddress.city,
          component: Input,
          componentProps: { label: 'Город', testId: 'billingAddress-city' },
        },
        {
          selector: 'billingAddress.street',
          model: model.$.billingAddress.street,
          component: Input,
          componentProps: { label: 'Улица', testId: 'billingAddress-street' },
        },
        {
          selector: 'billingAddress.house',
          model: model.$.billingAddress.house,
          component: Input,
          componentProps: { label: 'Дом', testId: 'billingAddress-house' },
        },
      ],
    },
    {
      selector: 'section4',
      component: Section,
      componentProps: { title: 'Товары' },
      children: [
        {
          selector: 'items',
          model: model.$.items,
          component: FieldArray,
          componentProps: {
            title: 'Товары',
            addButtonLabel: '+ Добавить товар',
            minItems: 1,
            maxItems: 10,
          },
          item: itemsRow,
        },
        {
          selector: 'subtotal',
          model: model.$.subtotal,
          disabled: true,
          component: InputNumber,
          componentProps: { readOnly: true, label: 'Сумма товаров', testId: 'subtotal' },
        },
      ],
    },
    {
      selector: 'section5',
      component: Section,
      componentProps: { title: 'Оплата' },
      children: [
        {
          selector: 'promoCode',
          model: model.$.promoCode,
          component: Input,
          componentProps: { label: 'Промокод', testId: 'promoCode' },
        },
        {
          selector: 'discount',
          model: model.$.discount,
          component: Slider,
          componentProps: { step: 5, min: 0, max: 50, label: 'Скидка, %', testId: 'discount' },
        },
        {
          selector: 'deliveryCost',
          model: model.$.deliveryCost,
          disabled: true,
          component: InputNumber,
          componentProps: { readOnly: true, label: 'Стоимость доставки', testId: 'deliveryCost' },
        },
        {
          selector: 'total',
          model: model.$.total,
          disabled: true,
          component: InputNumber,
          componentProps: { readOnly: true, label: 'Итого', testId: 'total' },
        },
        {
          selector: 'receiptEmail',
          model: model.$.receiptEmail,
          component: Input,
          componentProps: { label: 'Email для чека', testId: 'receiptEmail' },
        },
        {
          selector: 'paymentMethod',
          model: model.$.paymentMethod,
          component: RadioGroupOptions,
          componentProps: {
            options: [
              { value: 'card', label: 'Картой онлайн' },
              { value: 'sbp', label: 'СБП' },
              { value: 'cash', label: 'Наличными или картой при получении' },
              { value: 'invoice', label: 'По счёту' },
            ],
            label: 'Способ оплаты',
            testId: 'paymentMethod',
          },
        },
        {
          selector: 'comment',
          model: model.$.comment,
          component: Textarea,
          componentProps: { label: 'Комментарий к заказу', testId: 'comment' },
        },
      ],
    },
    {
      selector: 'section6',
      component: Section,
      componentProps: { title: 'Подтверждение' },
      children: [
        {
          selector: 'notifyTo',
          model: model.$.notifyTo,
          component: FieldArray,
          componentProps: {
            title: 'Кому отправлять уведомления',
            addButtonLabel: '+ Добавить получателя',
          },
          item: notifyToRow,
        },
        {
          selector: 'agreeTerms',
          model: model.$.agreeTerms,
          component: CheckboxWithLabel,
          componentProps: { label: 'Согласен с условиями оферты', testId: 'agreeTerms' },
        },
        {
          selector: 'newsletter',
          model: model.$.newsletter,
          component: SwitchWithLabel,
          componentProps: { label: 'Получать новости и акции', testId: 'newsletter' },
        },
        {
          selector: 'sources',
          model: model.$.sources,
          component: SelectMulti,
          componentProps: {
            options: [
              { value: 'search', label: 'Поиск' },
              { value: 'friends', label: 'Друзья' },
              { value: 'ads', label: 'Реклама' },
              { value: 'other', label: 'Другое' },
            ],
            label: 'Как вы о нас узнали',
            testId: 'sources',
          },
        },
      ],
    },
    {
      selector: 'submit',
      component: Button,
      componentProps: { type: 'button' },
      children: ['Оформить заказ'],
    },
  ],
});
