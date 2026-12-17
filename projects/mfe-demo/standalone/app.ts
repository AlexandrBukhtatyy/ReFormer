/**
 * Своё приложение ремоута, запущенного отдельно (топология «своё приложение»): тот же набор
 * уровней, который во встроенном режиме даёт хост, — тема, язык, вход, права, уведомления и
 * маршрутизатор. Ремоут монтируется в него той же точкой `mount(element, { app })`, поэтому его код
 * не различает, кто дал приложение.
 */
import { createApp, type StorageAdapter } from '@reformer/core/app';
import { authLevel, type AuthTransport } from '@reformer/core/auth';
import { createLocaleLoader } from '@reformer/core/i18n';
import { languageLevel } from '@reformer/core/language';
import { notificationsLevel } from '@reformer/core/notifications';
import { permissionsLevel, type PermissionRule } from '@reformer/core/permissions';
import { browserHistory, routerLevel, type HistoryAdapter } from '@reformer/core/router';
import { themeLevel } from '@reformer/core/theme';
import { REMOTES, type HostRole, type HostUser, type RemoteName } from '../contract';
import { STANDALONE_LANGUAGES, STANDALONE_MESSAGES, type StandaloneLanguage } from './messages';

/** База истории страниц ремоутов, запущенных отдельно: `/standalone/billing/…`. */
export const STANDALONE_BASE = '/standalone';

/** Данные входа отдельного запуска: только роль — пароль разработчику не нужен. */
export interface StandaloneCredentials {
  /** Роль пользователя разработчика. */
  readonly role: HostRole;
}

/** Пользователи разработчика по ролям. */
const DEV_USERS: Readonly<Record<HostRole, HostUser>> = {
  admin: { login: 'dev-admin', name: 'Dev', role: 'admin' },
  viewer: { login: 'dev-viewer', name: 'Dev Viewer', role: 'viewer' },
};

/**
 * Вход разработчика: без сервера, по выбранной роли. Сессия живёт до перезагрузки страницы.
 *
 * @returns Транспорт уровня входа.
 */
export function standaloneTransport(): AuthTransport<HostUser, StandaloneCredentials> {
  return {
    login: async ({ role }) => ({ session: {}, user: DEV_USERS[role] }),
  };
}

/**
 * Права ролей, как у хоста: администратор — всё, наблюдатель — только просмотр.
 *
 * @param user - Вошедший или `null`.
 * @returns Правила уровня прав.
 */
export function standaloneRules(user: HostUser | null): readonly PermissionRule[] {
  if (user?.role === 'admin') return [{ action: 'manage', subject: 'all' }];
  if (user?.role === 'viewer') return [{ action: 'read', subject: 'all' }];
  return [];
}

/** Настройки {@link createStandaloneApp}. */
export interface StandaloneAppOptions {
  /** Ремоут: его раздел — маршрут приложения с остатком пути. */
  readonly remote: RemoteName;
  /** История: по умолчанию — браузера под {@link STANDALONE_BASE}; в тестах — в памяти. */
  readonly history?: HistoryAdapter;
  /** Хранилище темы и языка; по умолчанию `null` — ничего не помнить. */
  readonly storage?: StorageAdapter | null;
  /** Начальный язык. По умолчанию русский. */
  readonly lang?: StandaloneLanguage;
}

/**
 * Собрать своё приложение ремоута.
 *
 * @param options - Ремоут, история, хранилище и язык.
 * @returns Корневое приложение `createApp` с уровнями, которые ремоут берёт у хоста.
 *
 * @example
 * ```typescript
 * const app = createStandaloneApp({ remote: 'billing', storage: webStorage() });
 * const unmount = await mount(element, { app }); // та же точка, что во встроенном режиме
 * ```
 */
export function createStandaloneApp(options: StandaloneAppOptions) {
  const load = createLocaleLoader([
    (code) => STANDALONE_MESSAGES[code as StandaloneLanguage] ?? null,
  ]);
  return createApp({
    levels: () => ({
      theme: themeLevel({}),
      language: languageLevel({
        load,
        initial: options.lang ?? 'ru',
        supported: STANDALONE_LANGUAGES,
        fallback: 'en',
        detect: null,
      }),
      auth: authLevel({ transport: standaloneTransport(), channel: null }),
      permissions: permissionsLevel({ rules: standaloneRules }),
      notifications: notificationsLevel({ max: 3, duration: 6000 }),
      router: routerLevel({
        routes: [
          { name: 'home', path: '/' },
          { name: 'remote', path: `${REMOTES[options.remote].base}/*` },
        ],
        history: options.history ?? browserHistory({ base: STANDALONE_BASE }),
      }),
    }),
    env: { storage: options.storage ?? null },
    storageKey: `mfe-standalone-${options.remote}`,
  });
}

/** Своё приложение ремоута. */
export type StandaloneApp = ReturnType<typeof createStandaloneApp>;
