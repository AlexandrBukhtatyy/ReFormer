/**
 * Хост микрофронтенда на React: владеет приложением `createDemoApp` (модуль `app-demo`) и монтирует
 * ремоуты счетов (Vue) и отчётов (Angular) по контракту `mount(element, { app }) → unmount`.
 *
 * Приложение создаёт и снимает хост: `AppProvider` и провайдеры ремоутов получают готовый экземпляр
 * и только запускают его (`start()` со счётчиком), поэтому размонтирование ремоута не останавливает
 * `onStart` уровней хоста. Адреса — история браузера от корня сайта: `/billing/2`, `/reports/3`.
 * Разделы ремоутов — маршруты хоста с остатком пути и `meta.auth`: адрес раздела без входа
 * маршрутизатор хоста уводит на вход с `next`, а после входа возвращает обратно.
 *
 * Для e2e: `window.__app` — приложение (`exposeApp`), `window.__mfe.checkRuntime` — копии рантайма
 * ядра на странице (`@reformer/form-registry/guard`).
 */
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { webStorage } from '@reformer/core/app';
import { AppProvider } from '@reformer/core/react';
import { browserHistory } from '@reformer/core/router';
import { checkRuntime } from '@reformer/form-registry/guard';
import { createDemoApp, exposeApp } from 'app-demo';
import { REMOTES } from '../../contract';
import { hostMessages } from './messages';
import { HostShell } from './shell';
import './styles.css';

declare global {
  interface Window {
    /** Проверки страницы для e2e. */
    __mfe?: { readonly checkRuntime: typeof checkRuntime };
  }
}

/** Разделы ремоутов: защита и ответ на адрес раздела — у хоста, ремоуту — вид `scope(base)`. */
const REMOTE_ROUTES = [
  { name: 'billing', path: `${REMOTES.billing.base}/*`, meta: { auth: true } },
  { name: 'reports', path: `${REMOTES.reports.base}/*`, meta: { auth: true } },
];

const app = createDemoApp({
  history: browserHistory(),
  routes: REMOTE_ROUTES,
  storage: webStorage(),
  // Свои ключи хранилища и канал вкладок: на одном origin с демо приложения они не пересекаются.
  storageKey: 'mfe-demo',
  locales: [hostMessages],
});
exposeApp(app);
window.__mfe = { checkRuntime };

const container = document.getElementById('root');
if (!container) throw new Error('#root not found');

createRoot(container).render(
  <StrictMode>
    <AppProvider app={app}>
      <HostShell />
    </AppProvider>
  </StrictMode>
);
