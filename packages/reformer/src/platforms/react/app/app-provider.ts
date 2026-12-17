/**
 * Приложение `createApp` в дереве React: провайдер и доступ к приложению.
 *
 * `AppProvider` кладёт приложение в контекст и после монтирования вызывает `app.start()`: со
 * снимком сервера (`initialState`) приложение ждёт именно этого — до старта значения сигналов равны
 * серверным, и гидратация не расходится с HTML. Перед стартом провайдер запоминает значения лиц
 * уровней — из них `useLevel` собирает серверный снимок границ `Suspense`, гидратированных позже.
 *
 * **Владение.** Провайдер получает готовое приложение и не снимает его: снимает тот, кто создал
 * (модуль приложения, обработчик запроса на сервере, хост микрофронтенда). Размонтирование
 * останавливает только свой запуск: `start()` со счётчиком, поэтому `StrictMode`, несколько
 * провайдеров одного приложения и ремоуты хоста не останавливают друг другу `onStart`.
 *
 * @module platforms/react/app/app-provider
 */

import {
  createContext,
  createElement,
  useContext,
  useEffect,
  type ReactElement,
  type ReactNode,
} from 'react';
// Значения рантайма — голым спецификатором входа ядра: мост не делит чанков с рантаймом.
import { assertOwnRuntime } from '@reformer/core/app';
import type { AppApi, RegisteredApp } from '../../../app/types';
import { canReadNodeEnvironment } from '../../environment';
import { rememberServerValues } from './use-level';

/** Контекст приложения; вне провайдера — `null`. */
const AppContext = createContext<AppApi | null>(null);
AppContext.displayName = 'ReformerAppContext';

/**
 * Свойства {@link AppProvider}.
 *
 * @group React Hooks
 */
export interface AppProviderProps {
  /**
   * Приложение `createApp`. Провайдер его не создаёт и не снимает: снимает тот, кто создал.
   * Приложение другой копии ядра — ошибка `FOREIGN_RUNTIME`.
   */
  readonly app: AppApi;
  readonly children?: ReactNode;
}

/**
 * Провайдер приложения `createApp`: контекст для {@link useApp} и запуск после монтирования.
 *
 * - **Старт.** После монтирования — `app.start()`, при размонтировании — остановка этого запуска.
 *   Счётчик запусков переживает `StrictMode` и несколько провайдеров одного приложения.
 * - **Гидратация.** Приложение со снимком сервера стартует только здесь: первый рендер видит
 *   значения сервера, восстановление из хранилища и подписки на систему (`onStart`) — после.
 *   Перед стартом провайдер запоминает значения лиц уровней для серверного снимка `useLevel`.
 * - **Владение.** Готовое приложение провайдер не снимает — снимает тот, кто его создал.
 * - **Граница рантайма.** Приложение другой копии ядра (ремоут вшил свою) — `FOREIGN_RUNTIME`.
 *
 * Локальное состояние страницы — {@link useAppLevel}, значения лиц уровней — {@link useLevel}.
 *
 * @param props - Приложение и дерево.
 * @returns Провайдер контекста приложения.
 *
 * @example
 * ```tsx
 * import { hydrateRoot } from 'react-dom/client';
 * import { readSnapshot } from '@reformer/core/app';
 * import { AppProvider } from '@reformer/core/react';
 *
 * const app = createDemoApp(undefined, readSnapshot()); // со снимком — ждёт старта провайдера
 * hydrateRoot(
 *   document.getElementById('root')!,
 *   <AppProvider app={app}>
 *     <Root />
 *   </AppProvider>
 * );
 * ```
 *
 * @group React Hooks
 */
export function AppProvider({ app, children }: AppProviderProps): ReactElement {
  assertOwnRuntime(app, 'AppProvider: app');
  useEffect(() => {
    rememberServerValues(app);
    return app.start();
  }, [app]);
  return createElement(AppContext.Provider, { value: app }, children);
}

/**
 * Приложение ближайшего {@link AppProvider}.
 *
 * Тип — из регистрации: `declare module '@reformer/core/app' { interface Register { app: typeof
 * app } }`; без неё — общий `AppState`. Параметр типа — для приложения без регистрации
 * (микрофронтенд, тест): `useApp<BillingApp>()`.
 *
 * Хук не подписывает компонент на значения: значения лиц уровней в рендере — {@link useLevel}.
 *
 * @typeParam A - Тип приложения; по умолчанию — из регистрации.
 * @returns Приложение провайдера.
 * @throws Error — вне `AppProvider`.
 *
 * @example
 * ```tsx
 * declare module '@reformer/core/app' {
 *   interface Register {
 *     app: DemoApp;
 *   }
 * }
 *
 * function LanguageName() {
 *   const app = useApp(); // DemoApp
 *   return <span>{useLevel(app.language).code}</span>;
 * }
 * ```
 *
 * @group React Hooks
 */
export function useApp<A = RegisteredApp>(): A {
  const app = useContext(AppContext);
  if (app === null) {
    let message = 'useApp: AppProvider';
    if (/* @__PURE__ */ canReadNodeEnvironment() && process.env.NODE_ENV !== 'production') {
      message =
        'useApp вызван вне <AppProvider app={app}>: приложения в контексте нет. Оберните дерево ' +
        'в AppProvider с приложением createApp — у ремоута микрофронтенда свой провайдер в его ' +
        'точке монтирования.';
    }
    throw new Error(`[@reformer/core] ${message}`);
  }
  return app as A;
}
