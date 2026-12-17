/**
 * Страница кросс-фреймворк проверки: демо приложения на Vue и Vuetify.
 *
 * Состояние — общее с React- и Angular-страницами: `createDemoApp` из `app-demo` (модель, тема,
 * язык, вход, права, уведомления, маршрутизатор, таблица, отмена). Здесь — только вид: плагин
 * приложения, лица уровней через `useLevel` и сценарии из обработчиков. Разметка — по DOM-контракту
 * cross-framework-e2e (раздел «Приложение»), `window.__app` — приложение для e2e.
 *
 * Адреса — история браузера под базой страницы: `/cross/app/users?page=2`. Базу даёт адрес, с
 * которым страницу открыли (`pageBase`): сервер разработки отдаёт её под `/cross/app/`, prod-сборка
 * стека — под `/<стек>/app/`. Харнесса `window.__bench` у страницы нет: готовность — появление
 * `window.__app` и его `settled()`.
 */
import { createApp } from 'vue';
import 'vuetify/styles';
import { webStorage } from '@reformer/core/app';
import { browserHistory } from '@reformer/core/router';
import { reformerPlugin } from '@reformer/core/vue';
import { createKitVuetify } from '@reformer/kit-vuetify';
import { createDemoApp, exposeApp, pageBase } from 'app-demo';
import { AppShell } from './layout';
import '../cross.css';
import './app-demo.css';

const app = createDemoApp({
  history: browserHistory({ base: pageBase(location.pathname) }),
  storage: webStorage(),
  devtools: import.meta.env.DEV,
});
exposeApp(app);

const container = document.getElementById('root');
if (!container) throw new Error('#root not found');

// Плагин приложения кладёт его в контекст для `useApp()` и держит свой запуск, пока смонтировано
// приложение Vue. Анимации Vuetify выключены, как на страницах форм: сценарии читают DOM сразу
// после покоя приложения.
createApp(AppShell)
  .use(createKitVuetify({ animations: false }))
  .use(reformerPlugin(app))
  .mount(container);
