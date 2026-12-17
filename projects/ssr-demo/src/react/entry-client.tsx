/**
 * Клиентский вход React: гидратация страницы сервера.
 *
 * 1. Снимок — при загрузке модуля, до рендера: `readSnapshot()` читает и удаляет `<script>`.
 * 2. Словарь языка сервера (`<html lang>`) — в кэш загрузчика до сборки: первый рендер на том же
 *    языке и с тем же порядком строк таблицы, что HTML сервера.
 * 3. Приложение со снимком (`initialState`) само не стартует: до старта значения равны серверным.
 * 4. `hydrateRoot`; `AppProvider` стартует приложение после монтирования — восстановление входа
 *    и настроек из cookie, тема на документе, подписки на историю.
 */
import { StrictMode } from 'react';
import { hydrateRoot } from 'react-dom/client';
import { readSnapshot } from '@reformer/core/app';
import { AppProvider } from '@reformer/core/react';
import { browserHistory } from '@reformer/core/router';
import { createDemoApp, demoLocaleLoader, exposeApp } from 'app-demo';
import { cookieStorage, documentCookies } from '../cookie-storage';
import { Shell } from './shell';

const initialState = readSnapshot();
const load = demoLocaleLoader();
await load.preload(document.documentElement.lang);

const app = createDemoApp({
  history: browserHistory(),
  storage: cookieStorage(documentCookies(document)),
  initialState,
  load,
  devtools: import.meta.env.DEV,
});
exposeApp(app); // window.__app: e2e ждёт старта и await window.__app.settled()

const container = document.getElementById('root');
if (!container) throw new Error('#root not found');

hydrateRoot(
  container,
  <StrictMode>
    <AppProvider app={app}>
      <Shell />
    </AppProvider>
  </StrictMode>
);
