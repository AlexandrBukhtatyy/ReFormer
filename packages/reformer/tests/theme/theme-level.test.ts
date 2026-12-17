// @vitest-environment happy-dom
/**
 * Уровень темы на наборе уровня: `themeLevel` и чистый `setup`.
 *
 * `setup` темы только объявляет: на сервере и до гидратации он не читает хранилище, системную
 * тему и документ и не пишет в привязанное поле модели. Всё это делает старт — `onStart`, только на
 * клиенте: восстановление выбора (команда `restore`), подписка на систему, применение к документу.
 * Ещё здесь — снимок своего выбора, трассировка команд, перезапуск (`StrictMode`), окружение
 * приложения (хранилище, документ) и скрипт против мигания `inlineScript()` из конфига уровня.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createModel } from '../../src/model/index';
import { buildLevel } from '../../src/levels/context';
import { createLevel } from '../../src/levels/define-level';
import { resolveEnv, type AppEnv } from '../../src/levels/env';
import { levelReady, snapshotLevel } from '../../src/levels/host';
import type { StorageAdapter } from '../../src/levels/storage';
import { commandTracer, type CommandEvent } from '../../src/levels/trace';
import {
  documentTheme,
  fixedSystemTheme,
  themeLevel,
  webStorage,
  type SystemThemeSource,
  type ThemeKind,
  type ThemeOptions,
  type ThemePreference,
} from '../../src/theme/index';
import { createApp } from '../../src/app/index';
import { deferred } from '../test-utils/async';

beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
  const root = document.documentElement;
  root.className = '';
  root.removeAttribute('data-theme');
  root.style.colorScheme = '';
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

/** Собрать уровень темы без старта, как это делает контейнер приложения. */
function build(
  options: ThemeOptions,
  host: {
    env?: Partial<AppEnv>;
    snapshot?: Record<string, unknown>;
    trace?: Parameters<typeof buildLevel>[1]['trace'];
  } = {}
) {
  return buildLevel(themeLevel(options), { ...host, env: resolveEnv(host.env) });
}

/** Хранилище в памяти: чтения и записи под счётом. */
function memoryStorage(initial: Record<string, unknown> = {}) {
  const data = new Map(Object.entries(initial));
  const adapter: StorageAdapter & { reads: number; writes: unknown[] } = {
    reads: 0,
    writes: [],
    get(key) {
      adapter.reads++;
      return data.get(key);
    },
    set(key, value) {
      adapter.writes.push(value);
      data.set(key, value);
    },
  };
  return adapter;
}

/** Цель темы, которая запоминает применённое. */
function recordingTarget() {
  const applied: ThemeKind[] = [];
  return { applied, apply: (theme: ThemeKind) => void applied.push(theme) };
}

/** Источник системной темы, который считает чтения и подписки. */
function countingSystem(initial: ThemeKind) {
  const source = fixedSystemTheme(initial);
  const counter = { reads: 0, subscribed: 0 };
  const counted: SystemThemeSource & { set(theme: ThemeKind): void } = {
    current() {
      counter.reads++;
      return source.current();
    },
    subscribe(onChange) {
      counter.subscribed++;
      const stop = source.subscribe(onChange);
      return () => {
        counter.subscribed--;
        stop();
      };
    },
    set: (theme) => source.set(theme),
  };
  return Object.assign(counted, { counter });
}

describe('themeLevel — setup чистый', () => {
  it('setup не пишет в привязанное поле, не трогает хранилище, систему и цель — это старт', () => {
    const warn = vi.spyOn(console, 'warn');
    const model = createModel({ settings: { theme: 'light' as ThemePreference } });
    const storage = memoryStorage({ 'reformer.theme': 'dark' });
    const system = countingSystem('dark');
    const target = recordingTarget();
    const level = build({ preference: model.$.settings.theme, storage, system, target });

    expect(model.settings.theme).toBe('light');
    expect(storage.reads).toBe(0);
    expect(system.counter).toEqual({ reads: 0, subscribed: 0 });
    expect(target.applied).toEqual([]);
    expect(level.face.system.value).toBe('light'); // до старта система не спрошена
    expect(warn).not.toHaveBeenCalled(); // предупреждения о записи в setup нет

    const stop = level.start();
    expect(model.settings.theme).toBe('dark'); // восстановлено на старте
    expect(level.face.system.value).toBe('dark');
    expect(system.counter.subscribed).toBe(1);
    // Хранилище и система прочитаны до цели: к документу сразу применяется итог.
    expect(target.applied).toEqual(['dark']);
    stop();
    level.dispose();
  });

  it('setup не вызывает matchMedia и не трогает документ: адаптеры по умолчанию — старт', () => {
    const matchMedia = vi.fn(() => ({
      matches: true,
      addEventListener: () => {},
      removeEventListener: () => {},
    }));
    vi.stubGlobal('matchMedia', matchMedia);
    const level = build({});
    expect(matchMedia).not.toHaveBeenCalled();
    expect(document.documentElement.classList.contains('dark')).toBe(false);
    level.start();
    expect(matchMedia).toHaveBeenCalledTimes(1);
    expect(document.documentElement.classList.contains('dark')).toBe(true);
    level.dispose();
  });

  it('на сервере (env.ssr) — ни matchMedia, ни хранилища, ни документа', () => {
    const matchMedia = vi.fn();
    vi.stubGlobal('matchMedia', matchMedia);
    const getItem = vi.spyOn(Storage.prototype, 'getItem');
    localStorage.setItem('reformer.theme', '"dark"');
    const theme = createLevel(themeLevel({ initial: 'light' }), {
      env: { ssr: true, storage: webStorage() },
    });
    expect(theme.resolved.value).toBe('light');
    expect(matchMedia).not.toHaveBeenCalled();
    expect(getItem).not.toHaveBeenCalled();
    expect(document.documentElement.style.colorScheme).toBe('');
    theme.dispose();
  });
});

describe('themeLevel — снимок и команды', () => {
  it('свой выбор уходит в снимок и пишется из снимка до старта; негодное значение — мимо', () => {
    const level = build({ system: null, target: null });
    expect(snapshotLevel(level)).toEqual({ preference: 'system' });
    level.dispose();

    const hydrated = build({ system: null, target: null }, { snapshot: { preference: 'dark' } });
    expect(hydrated.face.resolved.value).toBe('dark');
    hydrated.dispose();

    const broken = build(
      { system: null, target: null, initial: 'light' },
      { snapshot: { preference: 'blue' } }
    );
    expect(broken.face.preference.value).toBe('light');
    broken.dispose();
  });

  it('привязанный выбор в снимок уровня не попадает: его источник — модель', () => {
    const model = createModel({ settings: { theme: 'dark' as ThemePreference } });
    const level = build({ preference: model.$.settings.theme, system: null, target: null });
    expect(snapshotLevel(level)).toEqual({});
    level.dispose();
  });

  it('set, toggle и restore — команды в трассе, без батча', () => {
    const events: CommandEvent[] = [];
    const level = build(
      { system: null, target: null, storage: memoryStorage({ 'reformer.theme': 'dark' }) },
      { trace: commandTracer((event) => events.push(event)) }
    );
    level.start();
    level.face.set('system');
    level.face.toggle();
    expect(events.filter((e) => e.phase === 'start').map((e) => [e.name, e.args])).toEqual([
      ['restore', ['dark']],
      ['set', ['system']],
      ['toggle', []],
    ]);
    expect(level.face.preference.value).toBe('dark');
    level.dispose();
  });
});

describe('themeLevel — старт и остановка', () => {
  it('перезапуск (StrictMode) не удваивает подписку на систему и применение к цели', () => {
    const system = countingSystem('light');
    const target = recordingTarget();
    const level = build({ system, target });
    level.start()();
    const stop = level.start();
    expect(system.counter.subscribed).toBe(1);
    target.applied.length = 0;
    system.set('dark');
    expect(target.applied).toEqual(['dark']);
    stop();
    expect(system.counter.subscribed).toBe(0);
    system.set('light');
    expect(target.applied).toEqual(['dark']); // остановленный уровень не применяет
    expect(level.face.system.value).toBe('dark'); // и помнит последнюю тему системы
    level.dispose();
  });

  it('асинхронное хранилище: выбор — по его ответу, это вклад в готовность', async () => {
    const answer = deferred<unknown>();
    const storage: StorageAdapter = { get: () => answer.promise, set: () => {} };
    const level = build({ system: null, target: null, storage });
    level.start();
    expect(level.face.preference.value).toBe('system');
    answer.resolve('dark');
    await levelReady(level);
    expect(level.face.preference.value).toBe('dark');
    level.dispose();
  });
});

describe('themeLevel — окружение приложения', () => {
  it('хранилище по умолчанию — env.storage; storage: null его выключает', () => {
    const storage = memoryStorage({ 'reformer.theme': 'dark' });
    const fromEnv = build({ system: null, target: null }, { env: { storage } });
    fromEnv.start();
    expect(fromEnv.face.preference.value).toBe('dark');
    fromEnv.face.set('light');
    expect(storage.writes).toEqual(['light']);
    fromEnv.dispose();

    const off = build({ system: null, target: null, storage: null }, { env: { storage } });
    off.start();
    expect(off.face.preference.value).toBe('system');
    off.dispose();
  });

  it('цель по умолчанию — документ окружения, а не глобальный', () => {
    const own = document.implementation.createHTMLDocument('preview');
    const level = build({ system: null, initial: 'dark' }, { env: { document: own } });
    level.start();
    expect(own.documentElement.classList.contains('dark')).toBe(true);
    expect(own.documentElement.style.colorScheme).toBe('dark');
    expect(document.documentElement.classList.contains('dark')).toBe(false);
    level.dispose();
  });

  it('маркер и color-scheme цели по умолчанию — из опций уровня', () => {
    const level = build({
      system: null,
      initial: 'dark',
      attribute: 'data-theme',
      colorScheme: false,
    });
    level.start();
    const root = document.documentElement;
    expect(root.getAttribute('data-theme')).toBe('dark');
    expect(root.classList.contains('dark')).toBe(false);
    expect(root.style.colorScheme).toBe('');
    level.dispose();
  });

  it('env.document: null — документ не трогается', () => {
    const level = build({ system: null, initial: 'dark' }, { env: { document: null } });
    level.start();
    expect(document.documentElement.classList.contains('dark')).toBe(false);
    level.dispose();
  });

  it('documentTheme без root — корень глобального документа', () => {
    documentTheme()!.apply('dark');
    expect(document.documentElement.classList.contains('dark')).toBe(true);
  });

  it('documentTheme с заданным root работает и без глобального document', () => {
    const root = document.createElement('div');
    vi.stubGlobal('document', undefined);
    documentTheme({ root })!.apply('dark');
    expect(root.classList.contains('dark')).toBe(true);
    expect(root.style.colorScheme).toBe('dark');
  });
});

/** Выполнить скрипт против мигания на текущем документе — как его выполнит браузер в `<head>`. */
function runScript(script: string): void {
  new Function(script)();
}

/** Подменить `matchMedia`: системная тема скрипта. */
function stubSystem(dark: boolean): void {
  vi.stubGlobal(
    'matchMedia',
    vi.fn(() => ({ matches: dark }))
  );
}

/** Подменить `document.cookie` на чтение. */
function stubCookie(value: string): void {
  Object.defineProperty(document, 'cookie', { configurable: true, get: () => value });
}

describe('themeLevel — inlineScript()', () => {
  afterEach(() => {
    delete (document as { cookie?: string }).cookie;
  });

  /** Скрипт уровня на сервере: setup без старта, как при рендере страницы. */
  function scriptOf(options: ThemeOptions, env: Partial<AppEnv> = {}, script = {}): string {
    const theme = createLevel(themeLevel(options), { env: { ssr: true, ...env } });
    const code = theme.inlineScript(script);
    theme.dispose();
    return code;
  }

  it('без хранилища — выбор уровня на момент вызова; «как в системе» — по matchMedia', () => {
    stubSystem(true);
    localStorage.setItem('reformer.theme', '"light"'); // уровень ничего не помнит — скрипт тоже
    runScript(scriptOf({}));
    const root = document.documentElement;
    expect(root.classList.contains('dark')).toBe(true);
    expect(root.style.colorScheme).toBe('dark');

    const model = createModel({ settings: { theme: 'light' as ThemePreference } });
    runScript(scriptOf({ preference: model.$.settings.theme }));
    expect(root.classList.contains('dark')).toBe(false);
    expect(root.style.colorScheme).toBe('light');
  });

  it('с хранилищем — localStorage по ключу из конфига; негодное значение — выбор уровня', () => {
    stubSystem(false);
    localStorage.setItem('ui.theme', '"dark"');
    const script = scriptOf({ storage: webStorage(), storageKey: 'ui.theme' });
    expect(script).toContain('"ui.theme"');
    runScript(script);
    expect(document.documentElement.classList.contains('dark')).toBe(true);

    localStorage.setItem('ui.theme', '"blue"');
    runScript(scriptOf({ storageKey: 'ui.theme', initial: 'light' }, { storage: webStorage() }));
    expect(document.documentElement.classList.contains('dark')).toBe(false);

    localStorage.setItem('ui.theme', '{битый');
    runScript(scriptOf({ storage: webStorage(), storageKey: 'ui.theme', initial: 'dark' }));
    expect(document.documentElement.classList.contains('dark')).toBe(true);
  });

  it('sessionStorage и отказ хранилища: скрипт не бросает и ставит маркер', () => {
    sessionStorage.setItem('reformer.theme', '"dark"');
    runScript(scriptOf({ storage: webStorage(sessionStorage) }, {}, { storage: 'sessionStorage' }));
    expect(document.documentElement.classList.contains('dark')).toBe(true);

    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('SecurityError');
    });
    runScript(scriptOf({ storage: webStorage(), initial: 'light' }));
    expect(document.documentElement.classList.contains('dark')).toBe(false);
  });

  it('маркер data-theme и color-scheme: false — из опций уровня', () => {
    stubSystem(false);
    const root = document.documentElement;
    runScript(scriptOf({ initial: 'dark', attribute: 'data-theme', colorScheme: false }));
    expect(root.getAttribute('data-theme')).toBe('dark');
    expect(root.classList.contains('dark')).toBe(false);
    expect(root.style.colorScheme).toBe('');
    runScript(scriptOf({ attribute: 'data-theme' })); // система светлая
    expect(root.getAttribute('data-theme')).toBe('light');
    expect(root.style.colorScheme).toBe('light');
  });

  it('cookie (SSR): значение в JSON или строкой, закодированное или нет', () => {
    stubSystem(false);
    const cookie = { storage: 'cookie' as const };
    const root = document.documentElement;
    stubCookie('a=1; reformer.theme=%22dark%22; b=2');
    runScript(scriptOf({}, { storage: webStorage() }, cookie));
    expect(root.classList.contains('dark')).toBe(true);

    stubCookie('reformer.theme=light');
    runScript(scriptOf({ initial: 'dark' }, {}, cookie));
    expect(root.classList.contains('dark')).toBe(false);

    stubCookie('xreformer.theme=dark; reformer.theme=%E0%A4%A'); // битое кодирование — выбор уровня
    runScript(scriptOf({ initial: 'light' }, {}, cookie));
    expect(root.classList.contains('dark')).toBe(false);

    stubCookie('');
    runScript(scriptOf({ initial: 'dark' }, {}, cookie));
    expect(root.classList.contains('dark')).toBe(true);
  });

  it('storage: null — скрипт не читает хранилище даже у уровня с хранилищем', () => {
    localStorage.setItem('reformer.theme', '"dark"');
    const script = scriptOf({ storage: webStorage(), initial: 'light' }, {}, { storage: null });
    expect(script).not.toContain('reformer.theme');
    runScript(script);
    expect(document.documentElement.classList.contains('dark')).toBe(false);
  });

  it('без matchMedia «как в системе» — светлая, как у уровня', () => {
    vi.stubGlobal('matchMedia', undefined);
    runScript(scriptOf({}));
    expect(document.documentElement.style.colorScheme).toBe('light');
  });

  it('приложение со storageKey: скрипт читает тот ключ, что пишет уровень, — с префиксом', async () => {
    const system = fixedSystemTheme('light');
    const root = document.documentElement;
    const shop = createApp({
      env: { storage: webStorage() },
      storageKey: 'shop',
      levels: () => ({ theme: themeLevel({ initial: 'light', system }) }),
    });
    await shop.ready;
    shop.theme.set('dark');
    expect(localStorage.getItem('shop:reformer.theme')).toBe('"dark"');
    expect(localStorage.getItem('reformer.theme')).toBeNull();
    const script = shop.theme.inlineScript();
    expect(script).toContain('"shop:reformer.theme"');
    runScript(script);
    expect(root.classList.contains('dark')).toBe(true);

    // Дочернее приложение над хранилищем родителя — префиксы обоих, от исходного хранилища.
    const billing = createApp({
      parent: shop,
      storageKey: 'billing',
      levels: () => ({ theme: themeLevel({ storageKey: 'ui.theme', system }) }),
    });
    expect(billing.theme.inlineScript()).toContain('"shop:billing:ui.theme"');
    // Cookie — по тому же полному имени: закодированному, как пишет хранилище на cookie
    // (двоеточие в имени cookie недопустимо), или как есть.
    stubCookie('a=1; shop%3Areformer.theme=%22light%22');
    runScript(shop.theme.inlineScript({ storage: 'cookie' }));
    expect(root.classList.contains('dark')).toBe(false);
    // Выбор уровня — dark: светлая тема видна, только если cookie нашлась.
    root.classList.add('dark');
    stubCookie('shop:reformer.theme=light');
    runScript(shop.theme.inlineScript({ storage: 'cookie' }));
    expect(root.classList.contains('dark')).toBe(false);
    billing.dispose();
    shop.dispose();
  });

  it('ключ с </script> не закрывает тег, но читается тем же', () => {
    const key = '</script><script>alert(1)</script>';
    const script = scriptOf({ storage: webStorage(), storageKey: key });
    expect(script).not.toContain('</script');
    stubSystem(false);
    localStorage.setItem(key, '"dark"');
    runScript(script);
    expect(document.documentElement.classList.contains('dark')).toBe(true);
  });
});
