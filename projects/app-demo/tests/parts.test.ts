/**
 * Части демо по отдельности: поддельный сервер входа, хранилище настроек, кодек страницы, права
 * ролей и публикация приложения для e2e.
 */
import { describe, expect, it } from 'vitest';
import { createApp, type Clock } from '@reformer/core/app';
import { authLevel } from '@reformer/core/auth';
import { arrayOf } from '@reformer/core/model';
import {
  DEMO_ACCOUNTS,
  DEMO_MESSAGES,
  DemoAuthError,
  demoAuthTransport,
  demoRules,
  editsLevel,
  exposeApp,
  pageBase,
  memoryStorage,
  pageCodec,
  parseSettings,
  readStoredSettings,
} from '../src';
import { makeApp } from './support';

const call = (signal = new AbortController().signal) => ({ signal, fetch });

/** Часы, которые двигает тест. */
function manualClock(): Clock & { advance(ms: number): void } {
  let now = 0;
  const timers = new Set<{ at: number; callback: () => void }>();
  return {
    now: () => now,
    setTimeout(callback, ms) {
      const timer = { at: now + ms, callback };
      timers.add(timer);
      return () => void timers.delete(timer);
    },
    advance(ms) {
      now += ms;
      for (const timer of [...timers]) {
        if (timer.at <= now) {
          timers.delete(timer);
          timer.callback();
        }
      }
    },
  };
}

describe('поддельный сервер входа', () => {
  it('отвечает по часам: вход пишет сессию, восстановление её читает', async () => {
    const clock = manualClock();
    const storage = memoryStorage();
    const transport = demoAuthTransport({ storage, key: 's', latency: 500, clock });
    const pending = transport.login({ login: 'viewer', password: 'viewer' }, call());
    clock.advance(499);
    expect(storage.get('s')).toBeUndefined();
    clock.advance(1);
    const result = await pending;
    expect(result.user).toEqual(DEMO_ACCOUNTS.viewer!.account);
    expect(result.session).toEqual({ accessToken: 'demo-token-viewer', login: 'viewer' });

    const restored = transport.restore!(call());
    clock.advance(500);
    expect((await restored)?.user?.login).toBe('viewer');
  });

  it('отмена: вход не пишет сессию, уже отменённый вызов отклоняется сразу', async () => {
    const storage = memoryStorage();
    const transport = demoAuthTransport({ storage, key: 's', latency: 50 });
    const controller = new AbortController();
    const pending = transport.login({ login: 'admin', password: 'admin' }, call(controller.signal));
    controller.abort(new Error('вытеснен'));
    await expect(pending).rejects.toThrow('вытеснен');
    expect(storage.get('s')).toBeUndefined();
    await expect(transport.restore!(call(controller.signal))).rejects.toThrow('вытеснен');
  });

  it('неверный пароль — DemoAuthError с кодом', async () => {
    const transport = demoAuthTransport({ storage: null, key: 's', latency: 0 });
    const error = await Promise.resolve(
      transport.login({ login: 'viewer', password: 'admin' }, call())
    ).catch((reason: unknown) => reason);
    expect(error).toBeInstanceOf(DemoAuthError);
    expect((error as DemoAuthError).code).toBe('INVALID_CREDENTIALS');
  });

  it('восстановление: нет сессии или чужое имя — никто не вошёл; без хранилища — тоже', async () => {
    const storage = memoryStorage({ s: { login: 'toString' } });
    const transport = demoAuthTransport({ storage, key: 's', latency: 0 });
    expect(await transport.restore!(call())).toBeNull();
    storage.set('s', 'admin');
    expect(await transport.restore!(call())).toBeNull();
    const memoryless = demoAuthTransport({ storage: null, key: 's', latency: 0 });
    expect(await memoryless.restore!(call())).toBeNull();
    await memoryless.logout!(null, call());
  });

  it('выход без remove у хранилища стирает сессию записью undefined', async () => {
    const values = new Map<string, unknown>([['s', { login: 'admin' }]]);
    const storage = {
      get: (key: string) => values.get(key),
      set: (key: string, value: unknown) => void values.set(key, value),
    };
    const transport = demoAuthTransport({ storage, key: 's', latency: 0 });
    await transport.logout!({ login: 'admin' }, call());
    expect(values.get('s')).toBeUndefined();
  });
});

describe('настройки в хранилище', () => {
  it('parseSettings берёт годные поля', () => {
    expect(parseSettings({ theme: 'dark', lang: 'en' })).toEqual({ theme: 'dark', lang: 'en' });
    expect(parseSettings({ theme: 'sepia', lang: 'en' })).toEqual({ lang: 'en' });
    expect(parseSettings({ theme: 'light', lang: 'fr' })).toEqual({ theme: 'light' });
    expect(parseSettings({ theme: 1 })).toBeUndefined();
    expect(parseSettings(null)).toBeUndefined();
    expect(parseSettings('dark')).toBeUndefined();
  });

  it('readStoredSettings читает конверт persist синхронно', () => {
    const storage = memoryStorage({ 'app-demo:settings': { v: 0, data: { theme: 'dark' } } });
    expect(readStoredSettings(storage)).toEqual({ theme: 'dark' });
    expect(readStoredSettings(storage, 'other')).toBeUndefined();
    const async = { get: () => Promise.resolve({ v: 0, data: { theme: 'dark' } }), set() {} };
    expect(readStoredSettings(async)).toBeUndefined();
  });

  it('memoryStorage копирует значения', () => {
    const value = { a: [1] };
    const storage = memoryStorage();
    storage.set('k', value);
    value.a.push(2);
    expect(storage.get('k')).toEqual({ a: [1] });
    storage.set('k', undefined);
    expect(storage.get('k')).toBeUndefined();
  });
});

describe('маршруты и права', () => {
  it('кодек страницы — с единицы в адресе, с нуля в модели', () => {
    expect(pageCodec.parse('2')).toBe(1);
    expect(pageCodec.parse('1')).toBe(0);
    for (const raw of ['0', '-1', '1.5', ' 2', '', 'x', '9999999999']) {
      expect(pageCodec.parse(raw)).toBeUndefined();
    }
    expect(pageCodec.format(0)).toBe('1');
    expect(pageCodec.format(2)).toBe('3');
  });

  it('права ролей', () => {
    expect(demoRules(null)).toEqual([]);
    expect(demoRules(DEMO_ACCOUNTS.admin!.account)).toEqual([{ action: 'manage', subject: 'all' }]);
    expect(demoRules(DEMO_ACCOUNTS.viewer!.account)).toEqual([{ action: 'read', subject: 'User' }]);
  });

  it('словари языков с одним набором ключей', () => {
    expect(Object.keys(DEMO_MESSAGES.en).sort()).toEqual(Object.keys(DEMO_MESSAGES.ru).sort());
  });
});

describe('уровень отмены', () => {
  it('по умолчанию шаги — у пользователя уровня входа', async () => {
    const app = createApp({
      model: { items: arrayOf(() => ({ id: 0 }), [{ id: 1 }], { key: 'id' }) },
      levels: (model) => ({
        auth: authLevel({ transport: demoAuthTransport({ storage: null, key: 's', latency: 0 }) }),
        edits: editsLevel({ target: model.$.items, limit: 2 }),
      }),
    });
    await app.ready;
    await app.auth.login({ login: 'admin', password: 'admin' });
    app.model.items.push({ id: 2 });
    expect(app.edits.depth.value).toBe(1);
    await app.auth.logout();
    expect(app.edits.depth.value).toBe(0);
    app.dispose();
  });

  it('без уровня входа шаги общие; clear забывает их', () => {
    const app = createApp({
      model: { items: arrayOf(() => ({ id: 0 }), [], { key: 'id' }) },
      levels: (model) => ({ edits: editsLevel({ target: model.$.items }) }),
    });
    app.model.items.push({ id: 1 });
    expect(app.edits.canUndo.value).toBe(true);
    app.edits.clear();
    expect(app.edits.canUndo.value).toBe(false);
    app.dispose();
  });
});

describe('pageBase', () => {
  it('база — путь до сегмента страницы, без него — корень', () => {
    expect(pageBase('/cross/app/')).toBe('/cross/app');
    expect(pageBase('/cross/app/users/7')).toBe('/cross/app');
    expect(pageBase('/site/react/app')).toBe('/site/react/app');
    expect(pageBase('/benchmark-apps/vue/app/login')).toBe('/benchmark-apps/vue/app');
    expect(pageBase('/cross/demo/users', 'demo')).toBe('/cross/demo');
    expect(pageBase('/')).toBe('');
    expect(pageBase('/cross/registration/')).toBe('');
  });
});

describe('exposeApp', () => {
  it('публикует приложение в window.__app и снимает только своё', () => {
    const one = makeApp().app;
    const two = makeApp().app;
    const unexposeOne = exposeApp(one);
    expect((globalThis as { __app?: unknown }).__app).toBe(one);
    const unexposeTwo = exposeApp(two);
    unexposeOne();
    expect((globalThis as { __app?: unknown }).__app).toBe(two);
    unexposeTwo();
    expect('__app' in globalThis).toBe(false);
  });
});
