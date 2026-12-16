/**
 * Адаптер контракта привязок для Angular: зонд на `injectLevel` и `injectAppLevel` под
 * `provideReformerApp`, монтирование — настоящее приложение Angular без зоны и без TestBed
 * (`createApplication`, `createComponent`), как точка монтирования ремоута микрофронтенда.
 *
 * Компоненты зонда компилирует JIT-компилятор Angular: декоратор `Component` вызывается функцией
 * над классом. Он же доводит до рабочих частично скомпилированные объявления пакетов Angular в
 * `node_modules`, поэтому загружается первым.
 *
 * SSR и гидратации у адаптера нет: серверного движка Angular (`@angular/platform-server`) в
 * зависимостях пакета нет — сценарий гидратации для Angular пропускается.
 *
 * @module tests/bindings/adapters/angular
 */

import '@angular/compiler';
import {
  Component,
  ErrorHandler,
  InjectionToken,
  createComponent,
  inject,
  provideZonelessChangeDetection,
  signal,
} from '@angular/core';
import { createApplication } from '@angular/platform-browser';
import { injectApp, provideReformerApp } from '../../../src/platforms/angular/app';
import { injectAppLevel } from '../../../src/platforms/angular/app-level';
import { injectLevel } from '../../../src/platforms/angular/level';
import type { BindingAdapter, ProbeOptions } from '../contract/adapter';
import type { ContractApp } from '../contract/fixture';

/** Что смонтировать в зонде: передаётся провайдером точки монтирования. */
const PROBE_OPTIONS = new InjectionToken<ProbeOptions>('contract.probe-options');

/** Локальный уровень зонда: снимается вместе с этим компонентом. */
class LocalComponent {
  private readonly options = inject(PROBE_OPTIONS).local!;
  protected readonly local = injectLevel(
    injectAppLevel(this.options.spec, { key: this.options.key })
  );
}

Component({
  selector: 'reformer-contract-local',
  template: '<span data-local>{{ local.count() }}</span>',
})(LocalComponent);

/** Зонд: `count` лица `app.counter` и, если задан, локальный уровень. */
class ProbeComponent {
  private readonly options = inject(PROBE_OPTIONS);
  protected readonly counter = injectLevel(injectApp<ContractApp>().counter);
  /** Смонтирован ли компонент локального уровня: сброс снимает его, зонд остаётся. */
  readonly showLocal = signal(this.options.local !== undefined);

  /** Значение для шаблона: сначала — наблюдателю отрисовки сценария. */
  protected rendered(count: number): number {
    this.options.onRender?.(count);
    return count;
  }
}

Component({
  selector: 'reformer-contract-probe',
  imports: [LocalComponent],
  template:
    '<div data-probe><span data-count>{{ rendered(counter.count()) }}</span>' +
    '@if (showLocal()) {<reformer-contract-local />}' +
    '</div>',
})(ProbeComponent);

export const angularAdapter: BindingAdapter = {
  name: 'angular',
  async mount(app, options = {}) {
    // Ошибку перерисовки Angular отдаёт обработчику приложения: сценарий получит её из settle.
    let failure: unknown;
    const appRef = await createApplication({
      providers: [
        provideZonelessChangeDetection(),
        {
          provide: ErrorHandler,
          useValue: { handleError: (error: unknown) => (failure ??= error) },
        },
        // Снимок приложения — забота хоста: ремоут его не переносит.
        provideReformerApp(app, { transferState: false }),
        { provide: PROBE_OPTIONS, useValue: options },
      ],
    });
    const host = document.createElement('div');
    document.body.append(host);
    const probe = createComponent(ProbeComponent, {
      environmentInjector: appRef.injector,
      hostElement: host,
    });
    appRef.attachView(probe.hostView);

    const settle = async (): Promise<void> => {
      await appRef.whenStable();
      if (failure !== undefined) throw failure;
    };
    await settle();
    return {
      root: host.querySelector<HTMLElement>('[data-probe]')!,
      settle,
      async unmountLocal() {
        probe.instance.showLocal.set(false);
        await settle();
      },
      async unmount() {
        probe.destroy();
        appRef.destroy();
        host.remove();
      },
    };
  },
};
