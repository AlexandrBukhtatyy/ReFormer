/**
 * Страница кросс-фреймворк проверки: демо приложения на React и `@reformer/ui-kit`.
 *
 * Состояние — общее с Vue- и Angular-страницами: `createDemoApp` из `app-demo` (модель, тема,
 * язык, вход, права, уведомления, маршрутизатор, таблица, отмена). Здесь — только вид: провайдер
 * приложения, лица уровней через `useLevel` и сценарии из обработчиков. Разметка — по
 * DOM-контракту cross-framework-e2e (раздел «Приложение»), `window.__app` — приложение для e2e.
 *
 * Адреса — история браузера под базой страницы: `/cross/app/users?page=2`. Страница идёт мимо
 * `main.tsx` playground'а: без его роутера и моков сети.
 */
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { webStorage } from '@reformer/core/app';
import { AppProvider } from '@reformer/core/react';
import { browserHistory } from '@reformer/core/router';
import { createDemoApp, exposeApp } from 'app-demo';
import { AppShell } from './layout';
import '../styles.css';

const app = createDemoApp({
  history: browserHistory({ base: '/cross/app' }),
  storage: webStorage(),
  devtools: import.meta.env.DEV,
});
exposeApp(app);

const container = document.getElementById('root');
if (!container) throw new Error('#root not found');

createRoot(container).render(
  <StrictMode>
    <AppProvider app={app}>
      <AppShell />
    </AppProvider>
  </StrictMode>
);
