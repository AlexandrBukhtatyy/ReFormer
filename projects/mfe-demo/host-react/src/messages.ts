/**
 * Словари оболочки хоста — источник локали ниже словарей демо (`createDemoApp({ locales })`).
 * Вход, роли, тема и уведомления берут ключи демо (`DEMO_MESSAGES`); словари ремоутов добавляют
 * сами ремоуты при монтировании.
 */
import type { LocaleSource, Messages } from '@reformer/core/i18n';

const MESSAGES: Readonly<Record<string, Messages>> = {
  ru: {
    'mfe.title': 'Микрофронтенды',
    'mfe.nav.billing': 'Счета',
    'mfe.nav.reports': 'Отчёты',
    'mfe.home.text':
      'Хост на React владеет приложением. Ремоуты на Vue и Angular берут у него вход, права, тему, язык, уведомления и вид маршрутизатора, а своё состояние держат локальными уровнями.',
    'mfe.panel.billing': 'Раздел /billing — ремоут на Vue',
    'mfe.panel.reports': 'Раздел /reports — ремоут на Angular',
    'mfe.remote.loading': 'Загрузка ремоута…',
    'mfe.remote.error': 'Ремоут не подключился: {message}',
    'mfe.remote.off': 'Ремоут снят.',
    'mfe.remote.unmount': 'Снять',
    'mfe.remote.mount': 'Подключить',
    'mfe.runtime.ok': 'Рантайм ядра на странице — одна копия.',
    'mfe.runtime.duplicate': 'На странице несколько копий рантайма ядра.',
  },
  en: {
    'mfe.title': 'Micro-frontends',
    'mfe.nav.billing': 'Invoices',
    'mfe.nav.reports': 'Reports',
    'mfe.home.text':
      'The React host owns the app. The Vue and Angular remotes take sign-in, permissions, theme, language, notifications and a router view from it, and keep their own state in local levels.',
    'mfe.panel.billing': 'Section /billing — a Vue remote',
    'mfe.panel.reports': 'Section /reports — an Angular remote',
    'mfe.remote.loading': 'Loading the remote…',
    'mfe.remote.error': 'The remote failed to mount: {message}',
    'mfe.remote.off': 'The remote is unmounted.',
    'mfe.remote.unmount': 'Unmount',
    'mfe.remote.mount': 'Mount',
    'mfe.runtime.ok': 'One copy of the core runtime on the page.',
    'mfe.runtime.duplicate': 'Several copies of the core runtime on the page.',
  },
};

/** Источник словарей оболочки хоста для загрузчика языка приложения. */
export const hostMessages: LocaleSource = (code) => MESSAGES[code] ?? null;
