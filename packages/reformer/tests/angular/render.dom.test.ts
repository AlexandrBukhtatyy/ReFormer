// @vitest-environment happy-dom
/**
 * Привязка к Angular в настоящем приложении без зоны (`createApplication`, `createComponent`):
 * порядок первой отрисовки, старта и подключения локального уровня.
 *
 * - **Старт после первой отрисовки.** Приложение со снимком сервера (`initialState`) первым кадром
 *   рисует значения снимка, а восстановление из хранилища (`onStart`) приходит следующим кадром —
 *   как `useEffect` у React.
 * - **Локальный уровень** в конструкторе компонента только собран (`prepare`), подключается и
 *   стартует после первой отрисовки, снимается вместе с компонентом.
 * - **Шаблон** перерисовывается без зоны на смену сигнала ядра, перевода языка и сигналов,
 *   прочитанных функцией лица без `ctx.command`.
 *
 * Компоненты компилирует JIT-компилятор Angular (декоратор `Component` вызывается функцией).
 */

import '@angular/compiler';
import {
  Component,
  createComponent,
  inject,
  provideZonelessChangeDetection,
  type ApplicationRef,
  type EnvironmentProviders,
  type Provider,
  type Type,
} from '@angular/core';
import { createApplication } from '@angular/platform-browser';
import { afterEach, describe, expect, it } from 'vitest';
import { signal } from '../../src/signals';
import { createApp } from '../../src/app/create-app';
import { defineLevel } from '../../src/levels/define-level';
import { createLanguage } from '../../src/language/create-language';
import { createLocaleLoader } from '../../src/i18n/loader';
import { injectApp, provideReformerApp } from '../../src/platforms/angular/app';
import { injectAppLevel } from '../../src/platforms/angular/app-level';
import { injectLevel } from '../../src/platforms/angular/level';
import { REFORMER_LANGUAGE, provideReformerLanguage } from '../../src/platforms/angular/language';
import { settle } from '../test-utils/async';

/** Смонтированные в тесте приложения Angular — снимаются после теста. */
const mounted: (() => void)[] = [];

afterEach(() => {
  for (const unmount of mounted.splice(0)) unmount();
});

/** Смонтировать компонент в новом приложении Angular без зоны. */
async function mount(
  component: Type<unknown>,
  providers: (Provider | EnvironmentProviders)[]
): Promise<{ host: HTMLElement; appRef: ApplicationRef; destroy(): void }> {
  const appRef = await createApplication({
    providers: [provideZonelessChangeDetection(), ...providers],
  });
  const host = document.createElement('div');
  document.body.append(host);
  const ref = createComponent(component, {
    environmentInjector: appRef.injector,
    hostElement: host,
  });
  appRef.attachView(ref.hostView);
  await appRef.whenStable();
  let destroyed = false;
  const destroy = () => {
    if (destroyed) return;
    destroyed = true;
    ref.destroy();
    appRef.destroy();
    host.remove();
  };
  mounted.push(destroy);
  return { host, appRef, destroy };
}

/** Уровень темы: режим в снимке, «восстановление из хранилища» в `onStart`, функция чтения. */
const modeLevel = defineLevel({
  id: 'test/angular-mode@1',
  setup(ctx, options: { log: string[]; restored?: string; note?: { text: string } }) {
    const mode = signal('light');
    const size = signal(1);
    ctx.state('mode', mode);
    ctx.onStart(() => {
      options.log.push(`start ${ctx.key}`);
      if (options.restored !== undefined) mode.value = options.restored;
      return () => options.log.push(`stop ${ctx.key}`);
    });
    ctx.onDispose(() => options.log.push(`dispose ${ctx.key}`));
    return {
      mode,
      size,
      label: (prefix: string) => `${prefix}:${mode.value}`,
      noted: () => options.note?.text,
      setMode: ctx.command('setMode', (next: string) => void (mode.value = next)),
    };
  },
});

describe('provideReformerApp в приложении Angular — старт после первой отрисовки', () => {
  it('приложение со снимком: первый кадр — по снимку, восстановление — следующим кадром', async () => {
    const log: string[] = [];
    const frames: string[] = [];
    const app = createApp({
      levels: () => ({ mode: modeLevel({ log, restored: 'dark' }) }),
      initialState: { v: 1, levels: { mode: { mode: 'contrast' } } },
    });
    class Probe {
      protected readonly mode = injectLevel(injectApp<typeof app>().mode);
      protected frame(value: string): string {
        frames.push(value);
        return value;
      }
    }
    Component({ selector: 'test-frames', template: '<b>{{ frame(mode.mode()) }}</b>' })(Probe);

    const { host, destroy } = await mount(Probe, [provideReformerApp(app)]);
    expect(frames[0]).toBe('contrast');
    expect(host.textContent).toBe('dark');
    expect(log).toEqual(['start mode']);

    destroy();
    expect(log).toEqual(['start mode', 'stop mode']);
    expect(app.inspect().status).toBe('idle');
    app.dispose();
  });

  it('функция лица без ctx.command в шаблоне перерисовывает на смену любого сигнала лица', async () => {
    // `noted` читает простой объект, а не сигнал: перерисовку даёт только подписка на всё лицо.
    const note = { text: 'a' };
    const app = createApp({ levels: () => ({ mode: modeLevel({ log: [], note }) }) });
    class Probe {
      protected readonly mode = injectLevel(injectApp<typeof app>().mode);
    }
    Component({
      selector: 'test-reader',
      template: '<i>{{ mode.label("тема") }}</i><u>{{ mode.noted() }}</u>',
    })(Probe);

    const { host, appRef } = await mount(Probe, [provideReformerApp(app)]);
    expect(host.querySelector('i')!.textContent).toBe('тема:light');
    app.mode.setMode('dark');
    await appRef.whenStable();
    expect(host.querySelector('i')!.textContent).toBe('тема:dark');
    note.text = 'b';
    // `noted` не читает `size`, но что она читает, привязке не видно: перерисовка на всё лицо.
    app.mode.size.value = 2;
    await appRef.whenStable();
    expect(host.querySelector('u')!.textContent).toBe('b');
    app.dispose();
  });
});

describe('injectAppLevel в приложении Angular — две фазы', () => {
  it('в конструкторе только setup; после первой отрисовки — подключён и запущен; снят с компонентом', async () => {
    const log: string[] = [];
    const app = createApp();
    const seen: unknown[] = [];
    class Page {
      protected readonly page = injectLevel(injectAppLevel(modeLevel({ log }), { key: 'page' }));
      constructor() {
        // До первой отрисовки приложение уровень не знает и не стартовало его.
        seen.push(app.inspect().levels.length, [...log]);
      }
    }
    Component({ selector: 'test-page', template: '<s>{{ page.mode() }}</s>' })(Page);

    const { host, destroy } = await mount(Page, [provideReformerApp(app)]);
    expect(seen).toEqual([0, []]);
    expect(app.inspect().levels).toEqual([expect.objectContaining({ key: 'page', local: true })]);
    expect(log).toEqual(['start page']);
    expect(host.textContent).toBe('light');

    destroy();
    expect(log).toEqual(['start page', 'stop page', 'dispose page']);
    expect(app.inspect().levels).toEqual([]);
    app.dispose();
  });
});

describe('provideReformerLanguage в приложении Angular — язык во время работы', () => {
  it('смена языка перерисовывает шаблон, когда словарь загрузился', async () => {
    const table: Record<string, { code: string; messages: Record<string, string> }> = {
      en: { code: 'en', messages: { greeting: 'Hello' } },
      ru: { code: 'ru', messages: { greeting: 'Привет' } },
    };
    const language = createLanguage({
      load: createLocaleLoader([(code) => table[code] ?? null]),
      initial: 'en',
      detect: null,
      storage: null,
      document: null,
    });
    class Greeting {
      protected readonly i18n = inject(REFORMER_LANGUAGE);
    }
    Component({
      selector: 'test-greeting',
      template: '{{ i18n().t("greeting", undefined, "—") }}',
    })(Greeting);

    await settle();
    const { host, appRef } = await mount(Greeting, [provideReformerLanguage(language)]);
    expect(host.textContent).toBe('Hello');
    await language.set('ru');
    await appRef.whenStable();
    expect(host.textContent).toBe('Привет');
    language.dispose();
  });

  it('без провайдера — встроенный английский: текст по умолчанию', async () => {
    class Greeting {
      protected readonly i18n = inject(REFORMER_LANGUAGE);
    }
    Component({
      selector: 'test-default-greeting',
      template: '{{ i18n().t("greeting", undefined, "по умолчанию") }}',
    })(Greeting);
    const { host } = await mount(Greeting, []);
    expect(host.textContent).toBe('по умолчанию');
  });
});
