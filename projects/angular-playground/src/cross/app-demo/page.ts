/**
 * Страница кросс-фреймворк проверки: демо приложения на Angular и Taiga UI.
 *
 * Состояние — общее с React- и Vue-страницами: `createDemoApp` из `app-demo` (модель, тема, язык,
 * вход, права, уведомления, маршрутизатор, таблица, отмена). Здесь — только вид: приложение в DI
 * (`provideReformerApp`), лица уровней через `injectLevel` и сценарии из обработчиков. Разметка — по
 * DOM-контракту cross-framework-e2e (раздел «Приложение»), `window.__app` — приложение для e2e.
 *
 * Адреса — история браузера под базой страницы: `/cross/app/users?page=2`. Базу даёт адрес, с
 * которым страницу открыли (`pageBase`); на любой путь под ней сервер разработки Angular CLI отдаёт
 * ту же страницу, а вход playground'а (`src/main.ts`) по префиксу пути грузит этот модуль. Харнесса
 * `window.__bench` у страницы нет.
 *
 * Монтирование — как у страниц форм (../host.ts): приложение Angular без зоны, корневой компонент
 * создаётся и рисуется на месте. Приложение демо создаёт и держит страница: провайдер получает
 * готовый экземпляр и не снимает его, а запускает после первой отрисовки.
 */
import { createComponent, isDevMode, provideZonelessChangeDetection } from '@angular/core';
import { createApplication } from '@angular/platform-browser';
import { webStorage } from '@reformer/core/app';
import { provideReformerApp } from '@reformer/core/angular';
import { browserHistory } from '@reformer/core/router';
import { provideKitTaiga } from '@reformer/kit-taiga';
import { createDemoApp, exposeApp, pageBase } from 'app-demo';
import { AppShell } from './layout';

export async function start(container: HTMLElement): Promise<void> {
  const app = createDemoApp({
    history: browserHistory({ base: pageBase(location.pathname) }),
    storage: webStorage(),
    devtools: isDevMode(),
  });
  exposeApp(app);

  const application = await createApplication({
    // Анимации выключены: сценарии читают DOM сразу после покоя приложения.
    providers: [
      provideZonelessChangeDetection(),
      ...provideKitTaiga({ animations: false }),
      provideReformerApp(app),
    ],
  });
  const host = container.appendChild(document.createElement('div'));
  const shell = createComponent(AppShell, {
    environmentInjector: application.injector,
    hostElement: host,
  });
  application.attachView(shell.hostView);
  application.tick();
}
