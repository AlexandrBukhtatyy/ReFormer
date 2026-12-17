/**
 * Помощники тестов привязки к Angular без TestBed: инжектор окружения создаётся напрямую
 * (`createEnvironmentInjector`), код в контексте внедрения исполняется через
 * `runInInjectionContext`, инициализаторы приложения запускаются вручную — так, как их запустил бы
 * `ApplicationRef` при `createApplication`.
 *
 * У такого инжектора нет приложения Angular (`ApplicationRef`, `PendingTasks`, `TransferState` —
 * службы корня): то, что тесту нужно, он передаёт провайдерами сам. Без `ApplicationRef` рисовать
 * нечего, и привязка исполняет «после первой отрисовки» сразу.
 *
 * @module tests/angular/support
 */

import {
  APP_INITIALIZER,
  Injector,
  PLATFORM_ID,
  PendingTasks,
  createEnvironmentInjector,
  runInInjectionContext,
  type EnvironmentInjector,
} from '@angular/core';

/** Провайдеры инжектора окружения. */
export type Providers = Parameters<typeof createEnvironmentInjector>[0];

/** Корневой инжектор окружения без приложения Angular. */
export function environment(providers: Providers = []): EnvironmentInjector {
  return createEnvironmentInjector(providers, Injector.NULL as EnvironmentInjector);
}

/** Инициализаторы приложения — как их запускает `ApplicationInitStatus`. */
export function runAppInitializers(injector: EnvironmentInjector): void {
  for (const init of injector.get(APP_INITIALIZER, [])) runInInjectionContext(injector, init);
}

/** Исполнить в контексте внедрения. */
export const within = <T>(injector: Injector, run: () => T): T =>
  runInInjectionContext(injector, run);

/** Серверная платформа. */
export const SERVER: Providers = [{ provide: PLATFORM_ID, useValue: 'server' }];

/** Задачи, держащие стабильность приложения: счётчик вместо `PendingTasks` корня. */
export function pendingTasks(): { readonly count: () => number; readonly providers: Providers } {
  let open = 0;
  const tasks = {
    add: () => {
      open++;
      let done = false;
      return () => {
        if (!done) open--;
        done = true;
      };
    },
  };
  return { count: () => open, providers: [{ provide: PendingTasks, useValue: tasks }] };
}
