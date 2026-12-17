/**
 * Ремоут отчётов на Angular: `mount(element, { app }) → unmount` и запуск отдельно.
 *
 * - **Без зоны** — `provideZonelessChangeDetection()`: `zone.js` ремоута патчил бы `Promise` и
 *   таймеры всей страницы, включая хост. Сигналы ядра доходят до шаблонов мостом `injectLevel`.
 * - **Без Angular Router** — у истории один владелец, маршрутизатор хоста; страницы — по его виду
 *   `scope('/reports')` в уровне отчётов.
 * - **Монтирование** — как кросс-страницы angular-playground: `createApplication` с провайдерами
 *   ремоута, `createComponent(…, { hostElement })` и `attachView`. Размонтирование — `destroy()`
 *   компонента и приложения Angular.
 * - **Приложение хоста** — готовым экземпляром в `provideReformerApp(app, { transferState: false })`:
 *   ремоут его не снимает, только запускает после первой отрисовки и останавливает свой запуск;
 *   снимок приложения — забота хоста.
 *
 * Бандл вшивает Angular и мост `@reformer/core/angular`; входы рантайма ядра и
 * `@preact/signals-core` — внешние (`externalDependencies` в angular.json), их разрешает import map.
 */
import {
  createComponent,
  provideZonelessChangeDetection,
  type ApplicationRef,
} from '@angular/core';
import { createApplication } from '@angular/platform-browser';
import { assertOwnRuntime } from '@reformer/core/app';
import { provideReformerApp } from '@reformer/core/angular';
import type { RemoteMountOptions, Unmount } from '../../contract';
import { startStandalone } from '../../standalone';
import { REPORTS_MESSAGES } from './messages';
import { reportsLevel } from './reports-level';
import { REPORTS_LEVEL, ReportsRoot } from './reports-view';

/**
 * Встроить ремоут отчётов в хост.
 *
 * @param element - Элемент хоста: его содержимое — ремоута.
 * @param options - Приложение хоста.
 * @returns Размонтирование.
 */
export async function mount(element: HTMLElement, { app }: RemoteMountOptions): Promise<Unmount> {
  assertOwnRuntime(app, 'reports: mount');
  const reports = app.create(reportsLevel(), { key: 'reports' });
  const removeMessages = app.language.extend(REPORTS_MESSAGES);
  let appRef: ApplicationRef;
  try {
    appRef = await createApplication({
      providers: [
        provideZonelessChangeDetection(),
        provideReformerApp(app, { transferState: false }),
        { provide: REPORTS_LEVEL, useValue: reports },
      ],
    });
  } catch (error) {
    removeMessages();
    reports.dispose();
    throw error;
  }
  const host = element.appendChild(element.ownerDocument.createElement('div'));
  const page = createComponent(ReportsRoot, {
    environmentInjector: appRef.injector,
    hostElement: host,
  });
  appRef.attachView(page.hostView);
  appRef.tick();
  return () => {
    page.destroy();
    appRef.destroy();
    host.remove();
    reports.dispose();
    removeMessages();
  };
}

/**
 * Запустить ремоут отчётов отдельно: своё приложение и оболочка разработчика.
 *
 * @param element - Куда рисовать.
 * @returns Снятие.
 */
export function standalone(element: HTMLElement): Promise<Unmount> {
  return startStandalone(element, { name: 'reports', mount });
}
