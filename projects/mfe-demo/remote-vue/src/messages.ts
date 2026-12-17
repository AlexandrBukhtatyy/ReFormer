/**
 * Словари ремоута счетов. При монтировании ремоут добавляет их к языку приложения
 * (`app.language.extend`): ключи переводит язык хоста и переводит заново при его смене. Снятие — при
 * размонтировании.
 */
import type { Messages } from '@reformer/core/i18n';

/** Словари ремоута счетов по языкам. */
export const BILLING_MESSAGES: Readonly<Record<string, Messages>> = {
  ru: {
    'billing.title': 'Счета',
    'billing.badge': 'Vue · ремоут',
    'billing.locked': 'Войдите, чтобы увидеть счета.',
    'billing.user': 'Счета для {name}',
    'billing.theme': 'Тема приложения: {theme}',
    'billing.theme.light': 'светлая',
    'billing.theme.dark': 'тёмная',
    'billing.col.number': 'Номер',
    'billing.col.customer': 'Покупатель',
    'billing.col.amount': 'Сумма',
    'billing.col.status': 'Статус',
    'billing.status.open': 'К оплате',
    'billing.status.paid': 'Оплачен',
    'billing.invoice': 'Счёт {number}',
    'billing.back': 'Ко всем счетам',
    'billing.pay': 'Оплатить',
    'billing.readonly': 'Только просмотр: оплачивать может администратор.',
    'billing.missing': 'Такого счёта нет.',
    'billing.notice.paid': 'Счёт {number} оплачен',
  },
  en: {
    'billing.title': 'Invoices',
    'billing.badge': 'Vue · remote',
    'billing.locked': 'Sign in to see invoices.',
    'billing.user': 'Invoices for {name}',
    'billing.theme': 'App theme: {theme}',
    'billing.theme.light': 'light',
    'billing.theme.dark': 'dark',
    'billing.col.number': 'Number',
    'billing.col.customer': 'Customer',
    'billing.col.amount': 'Amount',
    'billing.col.status': 'Status',
    'billing.status.open': 'Due',
    'billing.status.paid': 'Paid',
    'billing.invoice': 'Invoice {number}',
    'billing.back': 'All invoices',
    'billing.pay': 'Pay',
    'billing.readonly': 'View only: an administrator can pay.',
    'billing.missing': 'No such invoice.',
    'billing.notice.paid': 'Invoice {number} is paid',
  },
};
