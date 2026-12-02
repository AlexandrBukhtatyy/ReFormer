/**
 * Модель формы «Быстрый заказ» — источник истины для всех остальных файлов.
 * Валидация, поведение и схема ссылаются на ЭТИ пути; менять их надо здесь.
 */
import { arrayOf, createModel } from '@reformer/core';

export type ItemsItem = {
  /** Артикул */
  sku: string | null;
  /** Наименование */
  title: string;
  /** Количество */
  quantity: number;
  /** Цена */
  price: number | null;
  /** Сумма по строке */
  lineTotal: number | null;
};

export type RecipientsItem = {
  /** Email получателя */
  email: string;
  /** Основной получатель */
  primary: boolean;
  /** Имя получателя */
  name: string | null;
};

export type Address = {
  /** Город */
  city: string | null;
  /** Улица */
  street: string | null;
  /** Дом */
  house: string | null;
};

export type FormShape = {
  items: ItemsItem[];
  notifyTo: RecipientsItem[];
  /** Тип покупателя */
  payerType: 'person' | 'company';
  contact: {
    /** Фамилия покупателя */
    lastName: string;
    /** Имя */
    firstName: string;
  };
  /** Email */
  email: string;
  /** Телефон */
  phone: string | null;
  /** Дата рождения */
  birthDate: string | null;
  company: {
    /** Название организации */
    name: string | null;
    /** ИНН */
    inn: string | null;
  };
  /** Способ получения */
  deliveryMethod: 'pickup' | 'courier' | 'post' | 'pickpoint';
  deliveryAddress: Address;
  /** Дата доставки */
  deliveryDate: Date | null;
  /** Адрес для счёта совпадает с адресом доставки */
  billingSame: boolean;
  billingAddress: Address;
  /** Сумма товаров */
  subtotal: number;
  /** Промокод */
  promoCode: string | null;
  /** Скидка, % */
  discount: number;
  /** Итого */
  total: number;
  /** Способ оплаты */
  paymentMethod: 'card' | 'sbp' | 'cash' | 'invoice';
  /** Email для чека */
  receiptEmail: string | null;
  /** Комментарий к заказу */
  comment: string | null;
  /** Согласен с условиями оферты */
  agreeTerms: boolean;
  /** Получать новости и акции */
  newsletter: boolean;
  /** Как вы о нас узнали */
  sources: Array<'search' | 'referral' | 'other' | 'blog'>;
  /** Стоимость доставки */
  deliveryCost: number | null;
};

/** Шаблон нового элемента массива `items`. */
const blankItemsItem = (): ItemsItem => ({
  sku: '',
  title: '',
  quantity: 1,
  price: null,
  lineTotal: null,
});

/** Шаблон нового элемента массива `notifyTo`. */
const blankRecipientsItem = (): RecipientsItem => ({
  email: '',
  primary: false,
  name: '',
});

/** Модель формы — по одной на сборку: `createForm({ model: createFormModel(), … })`. */
export const createFormModel = () =>
  createModel<FormShape>({
    items: arrayOf(blankItemsItem, [blankItemsItem(), blankItemsItem()]),
    notifyTo: arrayOf(blankRecipientsItem, [{ ...blankRecipientsItem(), primary: true }]),
    payerType: 'person',
    contact: {
      lastName: '',
      firstName: '',
    },
    email: '',
    phone: '',
    birthDate: '',
    company: {
      name: '',
      inn: '',
    },
    deliveryMethod: 'pickup',
    deliveryAddress: {
      city: '',
      street: '',
      house: '',
    },
    deliveryDate: null,
    billingSame: true,
    billingAddress: {
      city: '',
      street: '',
      house: '',
    },
    subtotal: 0,
    promoCode: '',
    discount: 0,
    total: 0,
    paymentMethod: 'card',
    receiptEmail: '',
    comment: '',
    agreeTerms: false,
    newsletter: false,
    sources: [],
    deliveryCost: null,
  });
