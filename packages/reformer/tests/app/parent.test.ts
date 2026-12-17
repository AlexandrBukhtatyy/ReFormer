/**
 * Контейнер приложения — дочернее приложение (`createApp({ parent })`): микрофронтенд со своим
 * приложением, который берёт общее у хоста.
 *
 * Зависимость уровня ищется сначала в своих уровнях, затем у родителя (и выше). Уровни родителя
 * ребёнок не снимает, снятие родителя снимает и ребёнка. Родитель видит ребёнка в обзоре
 * (`inspect().children`), его плагины — события ребёнка. Окружение ребёнка — окружение родителя с
 * его полями поверх. Свой уровень-одиночка страницы с `id` уровня родителя затеняет его — с
 * предупреждением в разработке. Два приложения с одним ключом одного физического хранилища (в том
 * числе два webStorage над одним Storage) — тоже.
 */

import { afterEach, describe, expect, it, vi } from 'vitest';
import { signal } from '@preact/signals-core';
import { createApp } from '../../src/app/create-app';
import type { AppEvent } from '../../src/app/types';
import { defineLevel } from '../../src/levels/define-level';
import { persistSignal } from '../../src/levels/persist-signal';
import { webStorage, type StorageAdapter } from '../../src/levels/storage';
import { defineToken, optional } from '../../src/levels/token';
import { themeLevel } from '../../src/theme/create-theme';

afterEach(() => {
  vi.restoreAllMocks();
});

interface Locale {
  readonly code: string;
}
const LocaleToken = defineToken<Locale>('test/locale@1');

/** Уровень хоста: язык, который нужен уровням ремоута. */
const localeLevel = defineLevel({
  id: 'test/locale-impl@1',
  provides: LocaleToken,
  setup(ctx, options: { code?: string; log?: string[] }) {
    ctx.onDispose(() => options.log?.push(`dispose locale ${options.code ?? 'ru'}`));
    return { code: options.code ?? 'ru' };
  },
});

/** Уровень ремоута: зависит от языка хоста. */
const invoicesLevel = defineLevel({
  id: 'test/invoices@1',
  deps: { locale: LocaleToken },
  setup(ctx, options: { log?: string[] }) {
    ctx.onStart(() => void options.log?.push(`start ${ctx.key}`));
    ctx.onLoad(() => void options.log?.push(`load ${ctx.key}`));
    ctx.onDispose(() => options.log?.push(`dispose ${ctx.key}`));
    return {
      title: `invoices:${ctx.deps.locale.code}`,
      refresh: ctx.command('refresh', () => 'ok'),
    };
  },
});

describe('createApp({ parent }) — зависимости', () => {
  it('зависимость — у родителя, если в своих уровнях её нет; своя — главнее', () => {
    const host = createApp({ levels: () => ({ locale: localeLevel({ code: 'fi' }) }) });
    const remote = createApp({ parent: host, levels: () => ({ invoices: invoicesLevel({}) }) });
    expect(remote.invoices.title).toBe('invoices:fi');
    // app.get ищет и у родителя.
    expect(remote.get(LocaleToken)).toBe(host.locale);

    const standalone = createApp({
      parent: host,
      levels: () => ({ locale: localeLevel({ code: 'se' }), invoices: invoicesLevel({}) }),
    });
    expect(standalone.invoices.title).toBe('invoices:se');
    expect(standalone.get(LocaleToken)).toBe(standalone.locale);
  });

  it('у родителя родителя; локальный уровень ребёнка — тоже; необязательной нет нигде — undefined', () => {
    const host = createApp({ levels: () => ({ locale: localeLevel({ code: 'de' }) }) });
    const shell = createApp({ parent: host });
    const remote = createApp({ parent: shell, levels: () => ({ invoices: invoicesLevel({}) }) });
    expect(remote.invoices.title).toBe('invoices:de');
    const page = remote.create(invoicesLevel({}), { key: 'page' });
    expect(page.title).toBe('invoices:de');

    const MissingToken = defineToken<object>('test/missing@1');
    const optionalLevel = defineLevel({
      id: 'test/optional@1',
      deps: { missing: optional(MissingToken) },
      setup: (ctx) => ({ missing: ctx.deps.missing }),
    });
    const child = createApp({ parent: remote, levels: () => ({ opt: optionalLevel() }) });
    expect(child.opt.missing).toBeUndefined();
    expect(child.get(MissingToken)).toBeUndefined();
    host.dispose();
  });

  it('определение из второго бандла (тот же id, другой объект) находится у родителя по ключу', () => {
    const host = createApp({ levels: () => ({ locale: localeLevel({ code: 'fi' }) }) });
    // Ремоут принёс свою копию определения хоста: тот же id, другой объект.
    const localeCopy = defineLevel({ id: localeLevel.id, setup: () => ({ code: 'copy' }) });
    const reportLevel = defineLevel({
      id: 'test/report@1',
      deps: { locale: localeCopy },
      setup: (ctx) => ({ code: ctx.deps.locale.code }),
    });
    const remote = createApp({ parent: host, levels: () => ({ report: reportLevel() }) });
    expect(remote.report.code).toBe('fi');
  });

  it('порядок сборки ребёнка: зависимости родителя уже собраны', () => {
    const own = defineLevel({ id: 'test/own@1', setup: () => ({ value: 1 }) });
    const both = defineLevel({
      id: 'test/both@1',
      deps: { own, locale: LocaleToken },
      setup: (ctx) => ({ text: `${ctx.deps.own.value}:${ctx.deps.locale.code}` }),
    });
    const host = createApp({ levels: () => ({ locale: localeLevel({}) }) });
    const remote = createApp({ parent: host, levels: () => ({ both: both(), own: own() }) });
    expect(remote.both.text).toBe('1:ru');
  });

  it('MISSING_DEP — нет ни у себя, ни у родителей; AMBIGUOUS_DEP — у родителя несколько', () => {
    const host = createApp();
    expect(() =>
      createApp({ parent: host, levels: () => ({ invoices: invoicesLevel({}) }) })
    ).toThrow(/MISSING_DEP: .*У родительских приложений такого уровня тоже нет/);

    const twice = createApp({
      levels: () => ({ fi: localeLevel({ code: 'fi' }), se: localeLevel({ code: 'se' }) }),
    });
    expect(() =>
      createApp({ parent: twice, levels: () => ({ invoices: invoicesLevel({}) }) })
    ).toThrow(/AMBIGUOUS_DEP: .*несколько уровней родительского приложения: fi, se/);

    vi.stubEnv('NODE_ENV', 'production');
    expect(() =>
      createApp({ parent: host, levels: () => ({ invoices: invoicesLevel({}) }) })
    ).toThrow(/^\[@reformer\/core\] MISSING_DEP: invoices ← locale$/);
  });

  it('parent — только живое приложение createApp', () => {
    expect(() => createApp({ parent: {} as never })).toThrow(/parent — не приложение createApp/);
    const host = createApp();
    host.dispose();
    expect(() => createApp({ parent: host })).toThrow(/parent снят/);

    // В production — коротко: где ошибка.
    vi.stubEnv('NODE_ENV', 'production');
    expect(() => createApp({ parent: {} as never })).toThrow(
      /^\[@reformer\/core\] createApp: parent$/
    );
    expect(() => createApp({ parent: host })).toThrow(/^\[@reformer\/core\] createApp: parent$/);
  });
});

describe('createApp({ parent }) — жизнь и снятие', () => {
  it('снятие ребёнка не трогает уровни родителя; снятие родителя снимает ребёнка', () => {
    const log: string[] = [];
    const host = createApp({ levels: () => ({ locale: localeLevel({ code: 'fi', log }) }) });
    const first = createApp({ parent: host, levels: () => ({ invoices: invoicesLevel({ log }) }) });
    first.dispose();
    expect(log).toEqual(['start invoices', 'load invoices', 'dispose invoices']);
    // Хост жив и запущен.
    expect(host.inspect().status).toBe('running');
    expect(host.inspect().children).toEqual([]);

    const second = createApp({
      parent: host,
      levels: () => ({ invoices: invoicesLevel({ log }) }),
    });
    log.length = 0;
    host.dispose();
    expect(log).toEqual(['dispose invoices', 'dispose locale fi']);
    expect(second.inspect().status).toBe('disposed');
    // Повторное снятие ребёнка ничего не делает.
    second.dispose();
  });

  it('поздний ремоут: запущенный хост, ребёнок стартует сам, app.create — сразу onStart и загрузка', () => {
    const log: string[] = [];
    const host = createApp({ levels: () => ({ locale: localeLevel({}) }) });
    expect(host.inspect().status).toBe('running');
    const page = host.create(invoicesLevel({ log }), { key: 'page' });
    expect(log).toEqual(['start page', 'load page']);
    page.dispose();

    log.length = 0;
    const remote = createApp({
      parent: host,
      levels: () => ({ invoices: invoicesLevel({ log }) }),
    });
    expect(log).toEqual(['start invoices', 'load invoices']);
    expect(remote.inspect().status).toBe('running');
    // Ребёнок со снимком ждёт старта провайдера, как любое приложение.
    log.length = 0;
    const hydrated = createApp({
      parent: host,
      levels: () => ({ invoices: invoicesLevel({ log }) }),
      initialState: { v: 1 },
    });
    expect(log).toEqual([]);
    hydrated.start();
    expect(log).toEqual(['start invoices', 'load invoices']);
  });

  it('окружение — родителя: на сервере ребёнок только грузит; свои поля окружения — поверх', () => {
    const log: string[] = [];
    const host = createApp({ levels: () => ({ locale: localeLevel({}) }), env: { ssr: true } });
    const remote = createApp({
      parent: host,
      levels: () => ({ invoices: invoicesLevel({ log }) }),
    });
    expect(remote.inspect().ssr).toBe(true);
    expect(log).toEqual(['load invoices']);

    const client = createApp({
      parent: host,
      levels: () => ({ invoices: invoicesLevel({ log }) }),
      env: { ssr: false },
    });
    expect(client.inspect().ssr).toBe(false);
  });
});

describe('createApp({ parent }) — обзор и события', () => {
  it('inspect: дети родителя; зависимость от уровня предка — с префиксом ../', () => {
    const host = createApp({ levels: () => ({ locale: localeLevel({}) }) });
    const shell = createApp({ parent: host });
    const remote = createApp({ parent: shell, levels: () => ({ invoices: invoicesLevel({}) }) });
    const tree = host.inspect();
    expect(tree.children).toHaveLength(1);
    expect(tree.children[0]!.children[0]!.levels).toEqual([
      {
        key: 'invoices',
        id: 'test/invoices@1',
        provides: undefined,
        local: false,
        deps: { locale: '../../locale' },
        state: [],
      },
    ]);
    remote.dispose();
    expect(host.inspect().children[0]!.children).toEqual([]);
  });

  it('плагины родителя видят ребёнка: собран, его события, снят; внук — вложенно', () => {
    const events: AppEvent[] = [];
    const host = createApp({
      levels: () => ({ locale: localeLevel({}) }),
      plugins: [{ name: 'log', setup: (_app, on) => on((event) => void events.push(event)) }],
    });
    const remote = createApp({ parent: host, levels: () => ({ invoices: invoicesLevel({}) }) });
    expect(events).toEqual([{ type: 'app', app: remote, phase: 'created' }]);
    events.length = 0;

    expect(remote.invoices.refresh()).toBe('ok');
    expect(events).toEqual([
      {
        type: 'child',
        app: remote,
        event: expect.objectContaining({ type: 'command', level: 'invoices', phase: 'start' }),
      },
      {
        type: 'child',
        app: remote,
        event: expect.objectContaining({ type: 'command', level: 'invoices', phase: 'end' }),
      },
    ]);

    events.length = 0;
    const nested = createApp({ parent: remote });
    expect(events).toEqual([
      { type: 'child', app: remote, event: { type: 'app', app: nested, phase: 'created' } },
    ]);

    events.length = 0;
    remote.dispose();
    expect(events).toEqual([
      { type: 'child', app: remote, event: { type: 'app', app: nested, phase: 'disposed' } },
      { type: 'app', app: remote, phase: 'disposed' },
    ]);
    // Снятый ребёнок родителю больше ничего не шлёт.
    events.length = 0;
    expect(remote.inspect().status).toBe('disposed');
    expect(events).toEqual([]);
  });

  it('ребёнок, чья сборка упала, родителю не виден', () => {
    const events: AppEvent[] = [];
    const host = createApp({
      plugins: [{ name: 'log', setup: (_app, on) => on((event) => void events.push(event)) }],
    });
    expect(() =>
      createApp({ parent: host, levels: () => ({ invoices: invoicesLevel({}) }) })
    ).toThrow(/MISSING_DEP/);
    expect(events).toEqual([]);
    expect(host.inspect().children).toEqual([]);
  });
});

describe('createApp({ parent }) — одиночки страницы', () => {
  it('своя тема ребёнка затеняет тему родителя — предупреждение в разработке', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const host = createApp({ levels: () => ({ theme: themeLevel({}) }), start: 'manual' });
    const shell = createApp({ parent: host, start: 'manual' });
    createApp({ parent: shell, levels: () => ({ look: themeLevel({}) }), start: 'manual' });
    expect(warn).toHaveBeenCalledTimes(1);
    expect(String(warn.mock.calls[0]![0])).toMatch(
      /уровень «look» \(reformer\/theme@1\) затеняет уровень родительского приложения «theme»/
    );

    // Уровень не одиночка — затенение не предупреждение; без такого уровня у предков — тоже.
    warn.mockClear();
    createApp({ parent: host, levels: () => ({ locale: localeLevel({}) }), start: 'manual' });
    createApp({
      parent: createApp({ start: 'manual' }),
      levels: () => ({ theme: themeLevel({}) }),
    });
    expect(warn).not.toHaveBeenCalled();

    vi.stubEnv('NODE_ENV', 'production');
    createApp({ parent: host, levels: () => ({ theme: themeLevel({}) }), start: 'manual' });
    expect(warn).not.toHaveBeenCalled();
  });
});

describe('хранилище — ключи двух приложений', () => {
  /** Хранилище в памяти: ключи, которые читали и писали. */
  function memoryStorage(withSubscribe = true): {
    adapter: StorageAdapter;
    data: Map<string, unknown>;
  } {
    const data = new Map<string, unknown>();
    const adapter: StorageAdapter = {
      get: (key) => data.get(key),
      set: (key, value) => void data.set(key, value),
      ...(withSubscribe ? { subscribe: () => () => {} } : {}),
    };
    return { adapter, data };
  }
  const densityLevel = defineLevel({
    id: 'test/density@1',
    setup(ctx) {
      const density = signal('comfortable');
      persistSignal(ctx, density, 'density', (raw) => (typeof raw === 'string' ? raw : undefined));
      return { density, set: (value: string) => (density.value = value) };
    },
  });

  it('ребёнок пишет в хранилище родителя под обоими префиксами — без коллизии с родителем', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const storage = memoryStorage(false);
    const host = createApp({ env: { storage: storage.adapter }, storageKey: 'host' });
    const remote = createApp({
      parent: host,
      levels: () => ({ density: densityLevel() }),
      storageKey: 'billing',
    });
    remote.density.set('cozy');
    expect([...storage.data.keys()]).toEqual(['host:billing:density']);
    expect(warn).not.toHaveBeenCalled();
  });

  it('два приложения с одним ключом одного хранилища — предупреждение в разработке', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const storage = memoryStorage();
    const first = createApp({
      levels: () => ({ density: densityLevel() }),
      env: { storage: storage.adapter },
    });
    const second = createApp({
      levels: () => ({ density: densityLevel() }),
      env: { storage: storage.adapter },
    });
    expect(warn).toHaveBeenCalledTimes(1);
    expect(String(warn.mock.calls[0]![0])).toMatch(/ключ хранилища «density» уже занят/);
    // Предупреждение — один раз на ключ, а не на каждое чтение и запись.
    second.density.set('cozy');
    expect(warn).toHaveBeenCalledTimes(1);
    first.density.set('compact');

    // Ребёнок без своего storageKey пишет ключи родителя.
    warn.mockClear();
    const host = createApp({
      levels: () => ({ density: densityLevel() }),
      env: { storage: storage.adapter },
      storageKey: 'host',
    });
    createApp({ parent: host, levels: () => ({ density: densityLevel() }) });
    expect(String(warn.mock.calls[0]![0])).toMatch(/ключ хранилища «host:density» уже занят/);
  });

  it('два webStorage над одним Storage — одно физическое хранилище: коллизия видна', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const data = new Map<string, string>();
    const area = {
      getItem: (key: string) => data.get(key) ?? null,
      setItem: (key: string, value: string) => void data.set(key, value),
      removeItem: (key: string) => void data.delete(key),
    } as unknown as Storage;
    const first = createApp({
      levels: () => ({ density: densityLevel() }),
      env: { storage: webStorage(area) },
    });
    const second = createApp({
      levels: () => ({ density: densityLevel() }),
      env: { storage: webStorage(area) },
    });
    expect(warn).toHaveBeenCalledTimes(1);
    expect(String(warn.mock.calls[0]![0])).toMatch(/ключ хранилища «density» уже занят/);

    // Свои storageKey у приложений над разными экземплярами webStorage — разные ключи.
    warn.mockClear();
    second.dispose();
    const prefixed = createApp({
      levels: () => ({ density: densityLevel() }),
      env: { storage: webStorage(area) },
      storageKey: 'billing',
    });
    prefixed.density.set('cozy');
    expect(data.get('billing:density')).toBe('"cozy"');
    expect(warn).not.toHaveBeenCalled();
    first.dispose();
    prefixed.dispose();
  });

  it('снятое приложение освобождает ключи; разные storageKey — не коллизия; в production — молча', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const storage = memoryStorage();
    const first = createApp({
      levels: () => ({ density: densityLevel() }),
      env: { storage: storage.adapter },
    });
    first.dispose();
    createApp({ levels: () => ({ density: densityLevel() }), env: { storage: storage.adapter } });
    createApp({
      levels: () => ({ density: densityLevel() }),
      env: { storage: storage.adapter },
      storageKey: 'other',
    });
    expect(warn).not.toHaveBeenCalled();

    vi.stubEnv('NODE_ENV', 'production');
    const plain = memoryStorage();
    createApp({ levels: () => ({ density: densityLevel() }), env: { storage: plain.adapter } });
    const prefixed = createApp({
      levels: () => ({ density: densityLevel() }),
      env: { storage: plain.adapter },
      storageKey: 'shop',
    });
    createApp({ levels: () => ({ density: densityLevel() }), env: { storage: plain.adapter } });
    prefixed.density.set('cozy');
    expect(plain.data.get('shop:density')).toBe('cozy');
    expect(warn).not.toHaveBeenCalled();
  });
});
