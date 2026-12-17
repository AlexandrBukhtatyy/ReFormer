/**
 * Приложение демо — один модуль для хостов на React, Vue и Angular.
 *
 * Модель держит данные приложения: настройки, фильтры списка, справочник пользователей и профиль
 * вошедшего. Уровни стоят над ней: тема и язык привязаны к полям настроек, вход пишет профиль,
 * права следуют за вошедшим, таблица читает справочник, её страница — поле фильтров, связанное с
 * адресом. Хост только рисует лица уровней и зовёт сценарии (`./scenarios`).
 */
import {
  createApp,
  type AppEnv,
  type AppPlugin,
  type AppSnapshot,
  type StorageAdapter,
} from '@reformer/core/app';
import { authLevel } from '@reformer/core/auth';
import { reduxDevtools } from '@reformer/core/devtools';
import { createLocaleLoader, type LocaleLoader, type LocaleSource } from '@reformer/core/i18n';
import { LanguageToken, languageLevel } from '@reformer/core/language';
import { arrayOf, nullable } from '@reformer/core/model';
import { notificationsLevel } from '@reformer/core/notifications';
import { permissionsLevel } from '@reformer/core/permissions';
import { persist } from '@reformer/core/persist';
import { codecs, routerLevel, type HistoryAdapter, type RouteDef } from '@reformer/core/router';
import { tableLevel, type SortEntry } from '@reformer/core/table';
import { themeLevel } from '@reformer/core/theme';
import { demoAuthTransport } from './auth-transport';
import {
  DEMO_USERS,
  PAGE_SIZE,
  type DemoAccount,
  type DemoLanguage,
  type DemoSettings,
  type DemoUser,
} from './data';
import { editsLevel } from './edits-level';
import { DEMO_LANGUAGES, DEMO_MESSAGES } from './messages';
import { DEMO_ROUTES, demoRules, pageCodec, type DemoRouteName } from './routes';
import { DEFAULT_STORAGE_KEY, SESSION_KEY, SETTINGS_KEY, parseSettings } from './storage';

/** Настройки {@link createDemoApp}. */
export interface DemoAppOptions {
  /**
   * История маршрутизатора: на странице — `browserHistory({ base })`, на сервере и в тестах —
   * `memoryHistory(url)`. Не задана — история браузера, без `window` — память с адресом `/`.
   */
  readonly history?: HistoryAdapter;
  /**
   * Маршруты хоста сверх маршрутов демо: разделы микрофронтендов с остатком пути —
   * `{ name: 'billing', path: '/billing/*', meta: { auth: true } }`. Защита раздела и ответ
   * сервера на его адрес — у маршрутизатора хоста; ремоут берёт вид `router.scope('/billing')`.
   */
  readonly routes?: readonly RouteDef[];
  /**
   * Хранилище окружения: настройки (`persist`) и «cookie сессии» поддельного сервера входа. На
   * странице — `webStorage()`, на сервере — cookie запроса. По умолчанию `null`: ничего не помнить.
   */
  readonly storage?: StorageAdapter | null;
  /** Снимок с сервера: гидратация при сборке, старт — в провайдере после монтирования. */
  readonly initialState?: AppSnapshot;
  /** Сеть окружения: `app.auth.fetch` и загрузки уровней; на сервере — с cookie запроса. */
  readonly fetch?: typeof fetch;
  /** Остальное окружение: сервер (`ssr`), часы, документ. */
  readonly env?: Partial<Pick<AppEnv, 'ssr' | 'clock' | 'document'>>;
  /**
   * Настройки на сборке — например, прочитанные сервером из cookie (`readStoredSettings`): тогда
   * разметка сервера сразу в теме и на языке пользователя.
   */
  readonly settings?: Partial<DemoSettings>;
  /** Задержка ответа поддельного сервера входа, мс. По умолчанию 300. */
  readonly latency?: number;
  /** Время показа уведомлений, мс; `null` — до закрытия. По умолчанию 6000. */
  readonly noticeDuration?: number | null;
  /**
   * Канал вкладок уровня входа: выход в одной вкладке разлогинивает другие. По умолчанию
   * `${storageKey}.auth`; `null` — без синхронизации.
   */
  readonly authChannel?: string | null;
  /** Источники словарей ниже словарей демо: подписи кита компонентов хоста. */
  readonly locales?: readonly LocaleSource[];
  /**
   * Загрузчик словарей — {@link demoLocaleLoader}; с ним `locales` не читаются: источники хоста —
   * в самом загрузчике. Нужен клиенту SSR: словарь языка сервера грузится до сборки приложения
   * (`await load.preload(lang)`), и первый рендер гидратации совпадает с HTML сервера. По умолчанию
   * — свой загрузчик приложения над `locales`.
   */
  readonly load?: LocaleLoader;
  /** Плагин Redux DevTools. Хост включает его в режиме разработки. */
  readonly devtools?: boolean;
  /** Свои плагины приложения. */
  readonly plugins?: readonly AppPlugin[];
  /** Префикс ключей хранилища. По умолчанию `'app-demo'`. */
  readonly storageKey?: string;
  /** Старт: `auto` (по умолчанию) — сразу на клиенте без снимка, `manual` — `app.start()`. */
  readonly start?: 'auto' | 'manual';
}

/**
 * Загрузчик словарей демо: словари модуля (`DEMO_MESSAGES`) поверх источников хоста.
 *
 * Свой загрузчик нужен, когда словарь должен лежать в кэше до сборки приложения, — на клиенте SSR.
 * Уровень языка показывает локаль из кэша загрузчика сразу, а без неё первый рендер гидратации
 * разошёлся бы с HTML сервера: ключи вместо текстов, коллация таблицы другого языка.
 *
 * @param locales - Источники ниже словарей демо: подписи кита компонентов хоста.
 * @returns Загрузчик для опции `load` {@link createDemoApp}.
 *
 * @example
 * ```typescript
 * import { readSnapshot } from '@reformer/core/app';
 * import { createDemoApp, demoLocaleLoader } from 'app-demo';
 *
 * const load = demoLocaleLoader();
 * await load.preload(document.documentElement.lang); // язык, с которым страницу отдал сервер
 * const app = createDemoApp({ initialState: readSnapshot(), load });
 * ```
 */
export function demoLocaleLoader(locales: readonly LocaleSource[] = []): LocaleLoader {
  return createLocaleLoader([...locales, (code) => DEMO_MESSAGES[code as DemoLanguage] ?? null]);
}

/** Пустая строка справочника — шаблон `push()`. */
const blankUser = (): DemoUser => ({ id: 0, name: '', email: '', city: '' });

/**
 * Собрать приложение демо. На каждый вызов — новое приложение: на сервере — на запрос, в тестах —
 * на тест, на странице — одно на страницу.
 *
 * Уровни (ключ → лицо): `theme`, `language`, `auth`, `permissions`, `notifications`, `router`,
 * `users` (таблица справочника), `edits` (отмена правок справочника). Модель — `settings`,
 * `filters` (`page`, `q`, `sorting`), `users`, `profile`.
 *
 * @param options - История, хранилище, снимок и окружение.
 * @returns Приложение `createApp`.
 *
 * @example
 * ```typescript
 * import { webStorage } from '@reformer/core/app';
 * import { browserHistory } from '@reformer/core/router';
 * import { createDemoApp, exposeApp, pageBase } from 'app-demo';
 *
 * const app = createDemoApp({
 *   history: browserHistory({ base: pageBase(location.pathname) }), // /cross/app
 *   storage: webStorage(),
 *   devtools: import.meta.env.DEV,
 * });
 * exposeApp(app); // window.__app для e2e
 * ```
 */
export function createDemoApp(options: DemoAppOptions = {}) {
  const storageKey = options.storageKey ?? DEFAULT_STORAGE_KEY;
  const storage = options.storage ?? null;
  // Словари демо — поверх источников хоста (подписи кита).
  const load = options.load ?? demoLocaleLoader(options.locales);
  const plugins: AppPlugin[] = [...(options.plugins ?? [])];
  if (options.devtools) plugins.unshift(reduxDevtools({ name: storageKey }));

  return createApp({
    model: {
      settings: { theme: 'system', lang: 'ru', ...options.settings } as DemoSettings,
      filters: {
        page: 0,
        q: '',
        sorting: [{ id: 'name', desc: false }] as SortEntry[],
      },
      users: arrayOf(blankUser, [...DEMO_USERS], { key: 'id' }),
      profile: nullable<DemoAccount>(null),
    },
    levels: (model) => ({
      // Тема и язык помнятся вместе с настройками (persist ниже), своё хранилище им не нужно.
      theme: themeLevel({ preference: model.$.settings.theme, storage: null }),
      language: languageLevel({
        lang: model.$.settings.lang,
        load,
        supported: DEMO_LANGUAGES,
        fallback: 'en',
        detect: null,
        storage: null,
      }),
      auth: authLevel({
        transport: demoAuthTransport({
          storage,
          key: `${storageKey}:${SESSION_KEY}`,
          latency: options.latency ?? 300,
          clock: options.env?.clock,
        }),
        user: model.$.profile,
        channel: options.authChannel === undefined ? `${storageKey}.auth` : options.authChannel,
      }),
      // Пользователь правил — auth.user: уровень входа находится по токену.
      permissions: permissionsLevel({ rules: demoRules }),
      notifications: notificationsLevel({
        max: 3,
        duration: options.noticeDuration === undefined ? 6000 : options.noticeDuration,
      }),
      // Имена маршрутов хоста сверх демо — строки: подсказки имён демо остаются.
      router: routerLevel<DemoRouteName | (string & {})>({
        routes: [...DEMO_ROUTES, ...(options.routes ?? [])],
        history: options.history,
        forbidden: '/users',
      }),
      // Коллация сортировки — язык приложения: смена языка пересортирует таблицу.
      users: tableLevel.with({ language: LanguageToken }, ({ language }) => ({
        data: model.$.users,
        columns: [
          { id: 'name', sortable: true, filterable: true, filter: model.$.filters.q },
          { id: 'email' },
          { id: 'city', sortable: true },
        ],
        getRowKey: (user: DemoUser) => user.id,
        pageSize: PAGE_SIZE,
        state: { pageIndex: model.$.filters.page, sorting: model.$.filters.sorting },
        locale: () => language.code.value,
      })),
      // Шаги отмены — у вошедшего: профиль пишет уровень входа, смена имени для входа (выход,
      // в том числе в другой вкладке, вход другого) забывает шаги прежнего.
      edits: editsLevel({
        target: model.$.users,
        owner: () => model.$.profile.value?.login ?? null,
      }),
    }),
    rules: (app) => {
      // Ключ — `${storageKey}:settings`; восстановление — при старте на клиенте.
      persist(app.model.$.settings, { key: SETTINGS_KEY, parse: parseSettings });
      // Адрес ↔ поле модели ↔ таблица: ?page=2&q=ann переживает перезагрузку и «назад».
      app.router.bindQuery('page', app.model.$.filters.page, pageCodec, { default: 0 });
      app.router.bindQuery('q', app.model.$.filters.q, codecs.string, {
        default: '',
        replace: true,
      });
    },
    env: { ...options.env, storage, fetch: options.fetch },
    storageKey,
    initialState: options.initialState,
    start: options.start,
    plugins,
  });
}

/** Приложение демо. */
export type DemoApp = ReturnType<typeof createDemoApp>;

// Привязки фреймворков (`useApp`, `injectApp`) берут тип приложения из регистрации. Регистрация
// глобальная: она действует во всём TS-проекте, который импортирует модуль, а не только на
// странице демо. Страница того же проекта со своим `createApp` берёт тип своего приложения явно —
// `useApp<OtherApp>()`, иначе `useApp()` молча вернёт тип демо.
declare module '@reformer/core/app' {
  interface Register {
    app: DemoApp;
  }
}
