/**
 * Словари ремоута отчётов. При монтировании ремоут добавляет их к языку приложения
 * (`app.language.extend`): уведомление ремоута — ключом этих словарей, и хост переводит его заново
 * при смене языка. Снятие — при размонтировании.
 */
import type { Messages } from '@reformer/core/i18n';

/** Словари ремоута отчётов по языкам. */
export const REPORTS_MESSAGES: Readonly<Record<string, Messages>> = {
  ru: {
    'reports.title': 'Отчёты',
    'reports.badge': 'Angular · ремоут',
    'reports.locked': 'Войдите, чтобы увидеть отчёты.',
    'reports.user': 'Отчёты для {name}',
    'reports.theme': 'Тема приложения: {theme}',
    'reports.theme.light': 'светлая',
    'reports.theme.dark': 'тёмная',
    'reports.kind.sales': 'Продажи',
    'reports.kind.users': 'Пользователи',
    'reports.kind.invoices': 'Счета',
    'reports.rows': 'Строк: {rows}',
    'reports.ready': 'Собран',
    'reports.report': 'Отчёт №{number}',
    'reports.back': 'Ко всем отчётам',
    'reports.generate': 'Собрать отчёт',
    'reports.readonly': 'Только просмотр: собирать отчёты может администратор.',
    'reports.missing': 'Такого отчёта нет.',
    'reports.notice.ready': 'Отчёт №{number} готов',
  },
  en: {
    'reports.title': 'Reports',
    'reports.badge': 'Angular · remote',
    'reports.locked': 'Sign in to see reports.',
    'reports.user': 'Reports for {name}',
    'reports.theme': 'App theme: {theme}',
    'reports.theme.light': 'light',
    'reports.theme.dark': 'dark',
    'reports.kind.sales': 'Sales',
    'reports.kind.users': 'Users',
    'reports.kind.invoices': 'Invoices',
    'reports.rows': 'Rows: {rows}',
    'reports.ready': 'Ready',
    'reports.report': 'Report #{number}',
    'reports.back': 'All reports',
    'reports.generate': 'Build report',
    'reports.readonly': 'View only: an administrator can build reports.',
    'reports.missing': 'No such report.',
    'reports.notice.ready': 'Report #{number} is ready',
  },
};
