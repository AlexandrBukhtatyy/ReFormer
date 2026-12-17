/**
 * Словари оболочки ремоута, запущенного отдельно. Словари самого ремоута он добавляет к языку
 * приложения при монтировании (`language.extend`) — так же, как во встроенном режиме.
 */
import type { Messages } from '@reformer/core/i18n';

/** Языки оболочки. */
export const STANDALONE_LANGUAGES = ['ru', 'en'] as const;

/** Язык оболочки. */
export type StandaloneLanguage = (typeof STANDALONE_LANGUAGES)[number];

/** Словари оболочки по языкам. */
export const STANDALONE_MESSAGES: Readonly<Record<StandaloneLanguage, Messages>> = {
  ru: {
    'standalone.title': 'Ремоут «{name}» отдельно',
    'standalone.hint':
      'Своё приложение: тема, язык, вход, права, уведомления и маршрутизатор — те же уровни, что даёт хост.',
    'standalone.signin': 'Войти как {role}',
    'standalone.signout': 'Выйти',
    'standalone.theme': 'Сменить тему',
    'standalone.notices': 'Уведомления',
    'standalone.dismiss': 'Закрыть',
    'standalone.role.admin': 'администратор',
    'standalone.role.viewer': 'наблюдатель',
  },
  en: {
    'standalone.title': 'Remote “{name}” on its own',
    'standalone.hint':
      'Its own app: theme, language, sign-in, permissions, notifications and router — the same levels the host gives.',
    'standalone.signin': 'Sign in as {role}',
    'standalone.signout': 'Sign out',
    'standalone.theme': 'Toggle theme',
    'standalone.notices': 'Notifications',
    'standalone.dismiss': 'Dismiss',
    'standalone.role.admin': 'administrator',
    'standalone.role.viewer': 'viewer',
  },
};
