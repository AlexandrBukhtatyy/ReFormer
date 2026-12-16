/**
 * Лицо уровня и локальный уровень компонента в Angular (`@reformer/core/angular`): `injectLevel`,
 * `injectAppLevel`, `provideReformerLanguage` — без TestBed.
 *
 * - **`injectLevel`** отдаёт вид лица: сигнал ядра — сигналом Angular, команда — как есть, функция
 *   без `ctx.command` — обёрткой, чей вызов подписывает читателя на все сигналы лица. Мосты
 *   снимаются с владельцем. Лицо другой копии ядра — `FOREIGN_RUNTIME`.
 * - **`injectAppLevel`** собирает уровень чистым `setup`, подключает после первой отрисовки (у
 *   инжектора без приложения Angular — сразу), снимает со снятием владельца; на сервере держит
 *   стабильность, пока загрузка уровня не затихнет.
 * - **`provideReformerLanguage`** переключает перевод во время работы.
 */

import { computed as angularComputed } from '@angular/core';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { computed, signal } from '../../src/signals';
import { createApp } from '../../src/app/create-app';
import { createLevel, defineLevel } from '../../src/levels/define-level';
import { createLanguage } from '../../src/language/create-language';
import { createI18n } from '../../src/i18n/translator';
import { DEFAULT_LOCALE } from '../../src/i18n/locale';
import { createLocaleLoader } from '../../src/i18n/loader';
import { provideReformerApp } from '../../src/platforms/angular/app';
import { injectAppLevel } from '../../src/platforms/angular/app-level';
import { injectLevel } from '../../src/platforms/angular/level';
import { REFORMER_LANGUAGE, provideReformerLanguage } from '../../src/platforms/angular/language';
import { flushMicrotasks, settle } from '../test-utils/async';
import { SERVER, environment, pendingTasks, runAppInitializers, within } from './support';

afterEach(() => {
  vi.restoreAllMocks();
});

/** Уровень настроек: сигналы, производное, команда, функция чтения и простое поле. */
const prefLevel = defineLevel({
  id: 'test/angular-pref@1',
  setup(ctx) {
    const mode = signal('light');
    const size = signal(1);
    return {
      mode,
      size,
      doubled: computed(() => size.value * 2),
      setMode: ctx.command('setMode', (next: string) => void (mode.value = next)),
      label: (prefix: string) => `${prefix}:${mode.value}`,
      title: 'настройки',
    };
  },
});

describe('injectLevel — вид лица уровня', () => {
  it('сигнал — сигналом Angular, команда и простое поле — как есть', () => {
    const level = createLevel(prefLevel());
    const injector = environment();
    const view = within(injector, () => injectLevel(level));
    expect(view.mode()).toBe('light');
    expect(view.doubled()).toBe(2);
    expect(view.setMode).toBe(level.setMode);
    expect(view.dispose).toBe(level.dispose);
    expect(view.title).toBe('настройки');
    expect(Object.isFrozen(view)).toBe(true);

    view.setMode('dark');
    level.size.value = 4;
    expect(view.mode()).toBe('dark');
    expect(view.doubled()).toBe(8);
    injector.destroy();
    level.dispose();
  });

  it('функция без ctx.command подписывает читателя на всё лицо', () => {
    const level = createLevel(prefLevel());
    const injector = environment();
    const view = within(injector, () => injectLevel(level));
    const renders = vi.fn(() => view.label('тема'));
    const text = angularComputed(renders);
    expect(text()).toBe('тема:light');
    level.mode.value = 'dark';
    expect(text()).toBe('тема:dark');
    // Подписка на всё лицо: смена сигнала, которого функция не читает, тоже пересчитывает.
    level.size.value = 2;
    text();
    expect(renders).toHaveBeenCalledTimes(3);
    injector.destroy();
    level.dispose();
  });

  it('команда не подписывает: вычисление, вызвавшее команду, от лица не зависит', () => {
    const level = createLevel(prefLevel());
    const injector = environment();
    const view = within(injector, () => injectLevel(level));
    const reads = vi.fn(() => typeof view.setMode);
    const kind = angularComputed(reads);
    kind();
    level.mode.value = 'dark';
    kind();
    expect(reads).toHaveBeenCalledTimes(1);
    injector.destroy();
    level.dispose();
  });

  it('мосты снимаются с владельцем; options.injector — вне контекста внедрения', () => {
    const level = createLevel(prefLevel());
    const injector = environment();
    const view = injectLevel(level, { injector });
    expect(view.mode()).toBe('light');
    injector.destroy();
    level.mode.value = 'dark';
    // Снятый мост больше не подписан: сигнал Angular остаётся последним значением.
    expect(view.mode()).toBe('light');
    level.dispose();
  });

  it('лицо без функций чтения — без моста «всё лицо»', () => {
    const face = { count: signal(1), note: 'x' };
    const injector = environment();
    const view = within(injector, () => injectLevel(face));
    expect(view.count()).toBe(1);
    expect(view.note).toBe('x');
    injector.destroy();
  });

  it('лицо уровня другой копии ядра — FOREIGN_RUNTIME', () => {
    const foreign = { [Symbol.for('reformer.app-level')]: true, mode: signal('x') };
    const injector = environment();
    expect(() => within(injector, () => injectLevel(foreign))).toThrow(
      /FOREIGN_RUNTIME: injectLevel: лицо уровня из другой копии/
    );
    injector.destroy();
  });
});

/** Уровень страницы с журналом жизни и загрузкой по желанию. */
const pageLevel = defineLevel({
  id: 'test/angular-page@1',
  setup(ctx, options: { log: string[]; load?: () => Promise<string> }) {
    const query = signal('');
    ctx.state('query', query);
    options.log.push('setup');
    ctx.onStart(() => {
      options.log.push('start');
      return () => options.log.push('stop');
    });
    if (options.load) {
      const load = options.load;
      ctx.onLoad(async () => {
        query.value = await load();
      });
    }
    ctx.onDispose(() => options.log.push('dispose'));
    return { query, setQuery: ctx.command('setQuery', (next: string) => (query.value = next)) };
  },
});

describe('injectAppLevel — локальный уровень компонента', () => {
  it('без приложения Angular: подключён и запущен сразу, снимается с владельцем', () => {
    const log: string[] = [];
    const app = createApp({ start: 'manual' });
    const root = environment([provideReformerApp(app)]);
    runAppInitializers(root);
    const component = environment([provideReformerApp(app)]);

    const face = within(component, () => injectAppLevel(pageLevel({ log }), { key: 'page' }));
    expect(log).toEqual(['setup', 'start']);
    expect(app.inspect().levels).toEqual([expect.objectContaining({ key: 'page', local: true })]);
    face.setQuery('abc');
    expect(app.snapshot().local).toEqual({ page: { query: 'abc' } });

    component.destroy();
    expect(log).toEqual(['setup', 'start', 'stop', 'dispose']);
    expect(app.inspect().levels).toEqual([]);
    root.destroy();
    app.dispose();
  });

  it('снимок сервера: уровень с key берёт своё состояние из initialState', () => {
    const log: string[] = [];
    const app = createApp({
      initialState: { v: 1, local: { page: { query: 'с сервера' } } },
    });
    const injector = environment([provideReformerApp(app)]);
    const face = injectAppLevel(pageLevel({ log }), { key: 'page', injector });
    expect(face.query.value).toBe('с сервера');
    injector.destroy();
    app.dispose();
  });

  it('на сервере: подключён сразу, стабильность ждёт его загрузки', async () => {
    const log: string[] = [];
    let finish!: (value: string) => void;
    const tasks = pendingTasks();
    const app = createApp({ env: { ssr: true } });
    const injector = environment([...SERVER, ...tasks.providers, provideReformerApp(app)]);
    const face = within(injector, () =>
      injectAppLevel(
        pageLevel({ log, load: () => new Promise<string>((resolve) => (finish = resolve)) }),
        { key: 'page' }
      )
    );
    expect(app.inspect().levels).toEqual([expect.objectContaining({ key: 'page' })]);
    expect(tasks.count()).toBe(1);
    finish('загружено');
    await app.settled();
    await flushMicrotasks();
    expect(tasks.count()).toBe(0);
    expect(face.query.value).toBe('загружено');
    expect(log).toEqual(['setup']);
    injector.destroy();
    app.dispose();
  });

  it('без провайдера приложения — ошибка injectApp', () => {
    const injector = environment();
    expect(() => within(injector, () => injectAppLevel(pageLevel({ log: [] })))).toThrow(
      /injectApp вызван без provideReformerApp/
    );
    injector.destroy();
  });
});

describe('provideReformerLanguage — язык во время работы', () => {
  it('перевод переключается, когда словарь загрузился', async () => {
    const table: Record<string, { code: string; messages: Record<string, string> }> = {
      en: { code: 'en', messages: { greeting: 'Hello' } },
      ru: { code: 'ru', messages: { greeting: 'Привет' } },
    };
    const load = createLocaleLoader([(code) => table[code] ?? null]);
    const language = createLanguage({
      load,
      initial: 'en',
      detect: null,
      storage: null,
      document: null,
    });
    const injector = environment([provideReformerLanguage(language)]);
    const i18n = within(injector, () => injector.get(REFORMER_LANGUAGE));
    const text = angularComputed(() => i18n().t('greeting', undefined, '—'));
    await settle();
    expect(text()).toBe('Hello');

    await language.set('ru');
    expect(text()).toBe('Привет');
    injector.destroy();
    language.dispose();
  });

  it('без провайдера — встроенный английский корня; лицо другой копии — FOREIGN_RUNTIME', () => {
    const fallback = REFORMER_LANGUAGE as unknown as { ɵprov: { factory: () => () => unknown } };
    expect(fallback.ɵprov.factory()()).toEqual(createI18n(DEFAULT_LOCALE));
    const foreign = { [Symbol.for('reformer.app-level')]: true, i18n: signal(null) };
    expect(() => provideReformerLanguage(foreign as never)).toThrow(/FOREIGN_RUNTIME/);
  });
});
