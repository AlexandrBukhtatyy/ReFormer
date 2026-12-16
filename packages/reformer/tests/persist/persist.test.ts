// @vitest-environment happy-dom
/**
 * `persist` — сохранение сигнала или ручки модели в хранилище (`@reformer/core/persist`).
 *
 * Значение лежит в конверте `{ v, data }`: версия формата и данные, другая версия проходит
 * `migrate`. Восстановление синхронное и асинхронное; запись — сразу или серией (`debounce`,
 * `flush`); правка из другой вкладки восстанавливает значение; отказ хранилища — в `onError`, а не
 * в тишину. В `setup` уровня и в `rules` приложения `persist` живёт по жизненному циклу уровня:
 * хранилище окружения с префиксом `storageKey`, восстановление при старте на клиенте, на сервере —
 * ничего. Гидратация приложения в хранилище не пишет. Два живых сохранения с одним физическим
 * ключом — предупреждение в режиме разработки.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { computed, signal } from '@preact/signals-core';
import { createApp } from '../../src/app/create-app';
import { createLevel, defineLevel } from '../../src/levels/define-level';
import { webStorage, type StorageAdapter } from '../../src/levels/storage';
import { createModel } from '../../src/model/create-model';
import { arrayOf, nullable } from '../../src/model/model-nodes';
import { modelOf } from '../../src/model/model-value-proxy';
import { runReplaying } from '../../src/model/replay';
import { createScope } from '../../src/model/scope';
import { persist, type Persistence } from '../../src/persist/index';
import { advance, deferred, settle, useFakeClock } from '../test-utils/async';

/** Связи теста: снимаются после него, чтобы ключи не оставались занятыми. */
const opened: Persistence[] = [];
const track = (persistence: Persistence): Persistence => (opened.push(persistence), persistence);

beforeEach(() => {
  localStorage.clear();
});
afterEach(() => {
  for (const persistence of opened.splice(0)) persistence.dispose();
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

/** Хранилище в памяти: записи, удаления и «внешняя» правка ключа. */
function memoryStorage(initial: Record<string, unknown> = {}) {
  const data = new Map(Object.entries(initial));
  const listeners = new Set<(key: string) => void>();
  const adapter = {
    data,
    writes: [] as unknown[],
    get: vi.fn((key: string) => data.get(key)),
    set: vi.fn((key: string, value: unknown) => {
      adapter.writes.push(value);
      data.set(key, value);
    }),
    remove: vi.fn((key: string) => void data.delete(key)),
    subscribe(key: string, onChange: () => void) {
      const listener = (changed: string): void => {
        if (changed === key) onChange();
      };
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
    external(key: string, value: unknown) {
      data.set(key, value);
      for (const listener of [...listeners]) listener(key);
    },
  } satisfies StorageAdapter & Record<string, unknown>;
  return adapter;
}

/** Хранилище, которое отвечает промисами: чтение — когда тест решит. */
function asyncStorage() {
  const answer = deferred<unknown>();
  const writes: unknown[] = [];
  const adapter: StorageAdapter = {
    get: () => answer.promise,
    set: async (_key, value) => void writes.push(value),
  };
  return { adapter, answer, writes };
}

const asColor = (data: unknown) => (data === 'red' || data === 'blue' ? data : undefined);
const envelope = (data: unknown, v = 0) => ({ v, data });

describe('persist — вне приложения: восстановление и запись', () => {
  it('синхронное хранилище: конверт текущей версии восстанавливается сразу, изменения пишутся', async () => {
    const storage = memoryStorage({ color: envelope('blue') });
    const color = signal('red');
    const saved = track(persist(color, { key: 'color', storage, parse: asColor }));
    expect(color.value).toBe('blue');
    expect(saved.restored.value).toBe(true);
    await expect(saved.ready).resolves.toBeUndefined();
    expect(storage.writes).toEqual([]); // восстановленное обратно не пишется

    color.value = 'red';
    expect(storage.writes).toEqual([envelope('red')]);
    // Флаг восстановления только читается: его меняет сама связь.
    expect(() => ((saved.restored as { value: boolean }).value = false)).toThrow(TypeError);
  });

  it('по умолчанию — webStorage(): значение в localStorage в JSON, конверт с версией', () => {
    localStorage.setItem('draft', JSON.stringify({ v: 3, data: 'черновик' }));
    const draft = signal('');
    track(persist(draft, { key: 'draft', version: 3 }));
    expect(draft.value).toBe('черновик');
    draft.value = 'новый';
    expect(JSON.parse(localStorage.getItem('draft')!)).toEqual({ v: 3, data: 'новый' });
  });

  it('ничего не сохранено, не конверт, негодные данные — значение цели прежнее', () => {
    for (const raw of [undefined, null, 'blue', { data: 'blue' }, { v: '0', data: 'blue' }]) {
      const storage = memoryStorage({ color: raw });
      const color = signal('red');
      const saved = track(persist(color, { key: 'color', storage, parse: asColor }));
      expect(color.value).toBe('red');
      expect(saved.restored.value).toBe(true);
      saved.dispose();
    }
    const storage = memoryStorage({ color: envelope('green') });
    const color = signal('red');
    track(persist(color, { key: 'color', storage, parse: asColor }));
    expect(color.value).toBe('red');
  });

  it('storage: null — ничего не помнить; восстановление сразу закончено', async () => {
    const color = signal('red');
    const saved = track(persist(color, { key: 'color', storage: null }));
    expect(saved.restored.value).toBe(true);
    await saved.ready;
    color.value = 'blue';
    await expect(saved.flush()).resolves.toBeUndefined();
    await expect(saved.clear()).resolves.toBeUndefined();
    expect(localStorage.length).toBe(0);
  });

  it('в области — снимается с ней; dispose останавливает запись, повторный — ничего', () => {
    const storage = memoryStorage();
    const color = signal('red');
    const scope = createScope();
    const saved = scope.run(() => persist(color, { key: 'color', storage }));
    color.value = 'blue';
    scope.dispose();
    color.value = 'red';
    expect(storage.writes).toEqual([envelope('blue')]);

    const own = persist(color, { key: 'own', storage });
    own.dispose();
    own.dispose();
    color.value = 'blue';
    expect(storage.writes).toEqual([envelope('blue')]);
    saved.dispose();
  });
});

describe('persist — асинхронное хранилище', () => {
  it('восстанавливает, когда хранилище ответит; ready и restored — после ответа', async () => {
    const { adapter, answer, writes } = asyncStorage();
    const color = signal('red');
    const saved = track(persist(color, { key: 'color', storage: adapter, parse: asColor }));
    expect(saved.restored.value).toBe(false);
    expect(color.value).toBe('red');
    answer.resolve(envelope('blue'));
    await saved.ready;
    expect(color.value).toBe('blue');
    expect(saved.restored.value).toBe(true);
    expect(writes).toEqual([]);
    color.value = 'red';
    await settle();
    expect(writes).toEqual([envelope('red')]);
  });

  it('запись — после восстановления; сохранённое главнее изменения, сделанного за это время', async () => {
    const { adapter, answer, writes } = asyncStorage();
    const color = signal('red');
    const saved = track(persist(color, { key: 'color', storage: adapter, parse: asColor }));
    color.value = 'blue';
    await settle();
    expect(writes).toEqual([]); // хранилище ещё не ответило — не пишем
    answer.resolve(envelope('red'));
    await saved.ready;
    expect(color.value).toBe('red');
    // То, что получилось после восстановления, записано: в хранилище — значение на экране.
    expect(writes).toEqual([envelope('red')]);
  });

  it('ничего не сохранено — изменение, сделанное за время ответа, пишется после него', async () => {
    const { adapter, answer, writes } = asyncStorage();
    const color = signal('red');
    const saved = track(persist(color, { key: 'color', storage: adapter }));
    color.value = 'blue';
    answer.resolve(undefined);
    await saved.ready;
    await settle();
    expect(writes).toEqual([envelope('blue')]);
  });

  it('группа: поле, изменённое за время ответа, не теряет сохранённые остальные поля', async () => {
    const { adapter, answer, writes } = asyncStorage();
    const model = createModel({ settings: { theme: 'light', lang: 'ru' } });
    const saved = track(persist(model.$.settings, { key: 'settings', storage: adapter }));
    model.settings.lang = 'en'; // например, язык определили на клиенте
    answer.resolve(envelope({ theme: 'dark', lang: 'ru' }));
    await saved.ready;
    await settle();
    expect(model.get().settings).toEqual({ theme: 'dark', lang: 'ru' });
    expect(writes).toEqual([envelope({ theme: 'dark', lang: 'ru' })]);
  });

  it('отказ чтения — в onError; восстановление закончено, значение прежнее', async () => {
    const failure = new Error('offline');
    const onError = vi.fn();
    const color = signal('red');
    const saved = track(
      persist(color, {
        key: 'color',
        storage: { get: () => Promise.reject(failure), set: () => {} },
        onError,
      })
    );
    await saved.ready;
    expect(onError).toHaveBeenCalledWith(failure);
    expect(saved.restored.value).toBe(true);
    expect(color.value).toBe('red');
  });

  it('снятие до ответа: ответ не записывается, ready завершается', async () => {
    const { adapter, answer, writes } = asyncStorage();
    const color = signal('red');
    const saved = persist(color, { key: 'color', storage: adapter, parse: asColor });
    saved.dispose();
    await saved.ready;
    answer.resolve(envelope('blue'));
    await settle();
    expect(color.value).toBe('red');
    expect(saved.restored.value).toBe(false);
    expect(writes).toEqual([]);
  });
});

describe('persist — версия и миграция', () => {
  it('данные другой версии проходят migrate, затем parse', () => {
    const storage = memoryStorage({ settings: envelope({ dark: true }, 1) });
    const settings = signal<{ theme: string }>({ theme: 'light' });
    const migrate = vi.fn((from: number, data: unknown) =>
      from === 1 ? { theme: (data as { dark: boolean }).dark ? 'dark' : 'light' } : undefined
    );
    const parse = vi.fn((data: unknown) => data as { theme: string });
    track(persist(settings, { key: 'settings', storage, version: 2, migrate, parse }));
    expect(migrate).toHaveBeenCalledWith(1, { dark: true });
    expect(parse).toHaveBeenCalledWith({ theme: 'dark' });
    expect(settings.value).toEqual({ theme: 'dark' });

    // Запись — уже в текущей версии.
    settings.value = { theme: 'light' };
    expect(storage.writes).toEqual([envelope({ theme: 'light' }, 2)]);
  });

  it('без migrate данные другой версии не читаются; migrate → undefined — тоже', () => {
    const storage = memoryStorage({ color: envelope('blue', 1) });
    const plain = signal('red');
    track(persist(plain, { key: 'color', storage, version: 2 }));
    expect(plain.value).toBe('red');

    const other = memoryStorage({ color: envelope('blue', 5) });
    const migrated = signal('red');
    track(
      persist(migrated, { key: 'color', storage: other, version: 2, migrate: () => undefined })
    );
    expect(migrated.value).toBe('red');
  });

  it('ошибка migrate или parse — в onError, значение прежнее', () => {
    const failure = new Error('битые данные');
    const onError = vi.fn();
    const storage = memoryStorage({ a: envelope('x', 1), b: envelope('x') });
    const viaMigrate = signal('red');
    track(
      persist(viaMigrate, {
        key: 'a',
        storage,
        version: 2,
        migrate: () => {
          throw failure;
        },
        onError,
      })
    );
    const viaParse = signal('red');
    track(
      persist(viaParse, {
        key: 'b',
        storage,
        parse: () => {
          throw failure;
        },
        onError,
      })
    );
    expect(onError).toHaveBeenCalledTimes(2);
    expect(viaMigrate.value).toBe('red');
    expect(viaParse.value).toBe('red');
  });
});

describe('persist — задержка записи и flush', () => {
  it('debounce: серия изменений — одна запись последнего значения', async () => {
    useFakeClock();
    const storage = memoryStorage();
    const draft = signal('');
    track(persist(draft, { key: 'draft', storage, debounce: 300 }));
    draft.value = 'a';
    await advance(200);
    draft.value = 'ab';
    await advance(200);
    expect(storage.writes).toEqual([]);
    await advance(100);
    expect(storage.writes).toEqual([envelope('ab')]);
  });

  it('flush пишет сейчас; без отложенной записи — ничего; dispose пишет отложенное', async () => {
    useFakeClock();
    const storage = memoryStorage();
    const draft = signal('');
    const saved = persist(draft, { key: 'draft', storage, debounce: 300 });
    draft.value = 'a';
    await saved.flush();
    expect(storage.writes).toEqual([envelope('a')]);
    await saved.flush();
    await advance(300);
    expect(storage.writes).toEqual([envelope('a')]);

    draft.value = 'b';
    saved.dispose();
    expect(storage.writes).toEqual([envelope('a'), envelope('b')]);
    await advance(300);
    expect(storage.writes).toHaveLength(2);
  });

  it('скрытие страницы пишет отложенное; после снятия слушателя нет', async () => {
    useFakeClock();
    const storage = memoryStorage();
    const draft = signal('');
    const saved = persist(draft, { key: 'draft', storage, debounce: 1000 });
    draft.value = 'a';
    document.dispatchEvent(new Event('visibilitychange'));
    expect(storage.writes).toEqual([envelope('a')]);
    saved.dispose();
    const remove = vi.spyOn(document, 'removeEventListener');
    const again = persist(draft, { key: 'draft', storage, debounce: 1000 });
    again.dispose();
    expect(remove).toHaveBeenCalledWith('visibilitychange', expect.any(Function));
  });

  it('правка из другой вкладки главнее отложенной записи', async () => {
    useFakeClock();
    const storage = memoryStorage();
    const color = signal('red');
    track(persist(color, { key: 'color', storage, debounce: 300, parse: asColor }));
    color.value = 'blue';
    storage.external('color', envelope('red'));
    expect(color.value).toBe('red');
    await advance(300);
    expect(storage.writes).toEqual([]);
  });
});

describe('persist — другая вкладка', () => {
  it('событие storage общего хаба восстанавливает значение, эхо не пишется', () => {
    const color = signal('red');
    track(persist(color, { key: 'color', parse: asColor }));
    localStorage.setItem('color', JSON.stringify(envelope('blue')));
    window.dispatchEvent(new StorageEvent('storage', { key: 'color', storageArea: localStorage }));
    expect(color.value).toBe('blue');
    expect(JSON.parse(localStorage.getItem('color')!)).toEqual(envelope('blue'));

    // Ключ удалили в другой вкладке — значение на экране остаётся.
    localStorage.removeItem('color');
    window.dispatchEvent(new StorageEvent('storage', { key: 'color', storageArea: localStorage }));
    expect(color.value).toBe('blue');
  });

  it('асинхронное хранилище: изменение за время ответа на правку снаружи главнее ответа', async () => {
    const answers = [deferred<unknown>(), deferred<unknown>()];
    let reads = 0;
    let onChange!: () => void;
    const writes: unknown[] = [];
    const storage: StorageAdapter = {
      get: () => answers[reads++]!.promise,
      set: async (_key, value) => void writes.push(value),
      subscribe: (_key, listener) => ((onChange = listener), () => {}),
    };
    const color = signal('red');
    const saved = track(persist(color, { key: 'color', storage, parse: asColor }));
    answers[0]!.resolve(envelope('blue'));
    await saved.ready;
    expect(color.value).toBe('blue');

    onChange(); // правка из другой вкладки (BroadcastChannel) — чтение начато
    color.value = 'red'; // пользователь правит до ответа: правка пишется
    await settle();
    expect(writes).toEqual([envelope('red')]);
    answers[1]!.resolve(envelope('blue'));
    await settle();
    // Старый ответ не применяется: цель и хранилище не расходятся.
    expect(color.value).toBe('red');
    expect(writes).toEqual([envelope('red')]);
  });
});

describe('persist — отказ записи', () => {
  it('исключение и отклонённый промис set — в onError', async () => {
    const failure = new Error('quota');
    const onError = vi.fn();
    const throwing = signal('red');
    track(
      persist(throwing, {
        key: 'a',
        storage: {
          get: () => undefined,
          set: () => {
            throw failure;
          },
        },
        onError,
      })
    );
    const rejecting = signal('red');
    track(
      persist(rejecting, {
        key: 'b',
        storage: { get: () => undefined, set: () => Promise.reject(failure) },
        onError,
      })
    );
    throwing.value = 'blue';
    rejecting.value = 'blue';
    await settle();
    expect(onError.mock.calls).toEqual([[failure], [failure]]);
  });

  it('квота Web Storage — не тишина: без onError отказ уходит в reportError', async () => {
    const report = vi.fn();
    vi.stubGlobal('reportError', report);
    const quota = new DOMException('quota', 'QuotaExceededError');
    const full = {
      getItem: () => null,
      setItem: () => {
        throw quota;
      },
    } as unknown as Storage;
    const draft = signal('');
    track(persist(draft, { key: 'draft', storage: webStorage(full) }));
    draft.value = 'длинный черновик';
    await settle();
    expect(report).toHaveBeenCalledWith(quota);
  });
});

describe('persist — группа и массив модели', () => {
  it('группа восстанавливается patch: поля, которых нет в данных, остаются', () => {
    const storage = memoryStorage({ settings: envelope({ theme: 'dark', extra: 1 }) });
    const model = createModel({ settings: { theme: 'light', pageSize: 20 } });
    track(persist(model.$.settings, { key: 'settings', storage }));
    expect(model.get().settings).toEqual({ theme: 'dark', pageSize: 20 });
    expect(storage.writes).toEqual([]); // восстановленное обратно не пишется

    model.settings.pageSize = 50;
    expect(storage.writes).toEqual([envelope({ theme: 'dark', pageSize: 50 })]);

    // Правка из другой вкладки — тоже patch и без эха.
    storage.external('settings', envelope({ pageSize: 10 }));
    expect(model.get().settings).toEqual({ theme: 'dark', pageSize: 10 });
    expect(storage.writes).toHaveLength(1);
  });

  it("restore: 'set' — группа записывается целиком через set под-модели", () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const storage = memoryStorage({ settings: envelope({ theme: 'dark' }) });
    const model = createModel({ settings: { theme: 'light', note: 'x' } });
    track(persist(model.$.settings, { key: 'settings', storage, restore: 'set' }));
    expect(model.settings.theme).toBe('dark');
    // set ждёт объект целиком: о неполных данных он предупреждает, patch — нет.
    expect(String(warn.mock.calls[0]?.[0])).toMatch(/model.settings.set/);

    warn.mockClear();
    const full = memoryStorage({ settings: envelope({ theme: 'dark', note: 'y' }) });
    const other = createModel({ settings: { theme: 'light', note: 'x' } });
    track(persist(other.$.settings, { key: 'settings', storage: full, restore: 'set' }));
    expect(modelOf(other.$.settings).get()).toEqual({ theme: 'dark', note: 'y' });
    expect(warn).not.toHaveBeenCalled();
  });

  it('массив с ключом: восстановление и правка снаружи сохраняют узлы строк по ключу', () => {
    const storage = memoryStorage({
      users: envelope([
        { id: 1, name: 'Анна' },
        { id: 2, name: 'Борис' },
      ]),
    });
    const model = createModel({
      users: arrayOf(null, [{ id: 1, name: 'анна' }], { key: 'id' }),
    });
    const anna = model.users.at(0);
    track(persist(model.$.users, { key: 'users', storage }));
    expect(model.get().users).toEqual([
      { id: 1, name: 'Анна' },
      { id: 2, name: 'Борис' },
    ]);
    expect(model.users.at(0)).toBe(anna);
    const boris = model.users.at(1);

    storage.external('users', envelope([{ id: 2, name: 'Борис' }]));
    expect(model.users.at(0)).toBe(boris);
    expect(storage.writes).toEqual([]);

    model.users.push({ id: 3, name: 'Вера' });
    expect(storage.writes).toEqual([
      envelope([
        { id: 2, name: 'Борис' },
        { id: 3, name: 'Вера' },
      ]),
    ]);
  });

  it('лист модели восстанавливается как сигнал', () => {
    const storage = memoryStorage({ theme: envelope('dark') });
    const model = createModel({ settings: { theme: 'light' } });
    track(persist(model.$.settings.theme, { key: 'theme', storage }));
    expect(model.settings.theme).toBe('dark');
  });
});

describe('persist — цель только для чтения', () => {
  it('computed и view уровня — понятная ошибка в разработке; хранилище не тронуто', () => {
    const storage = memoryStorage({ total: envelope(5) });
    const count = signal(1);
    const total = computed(() => count.value * 2);
    expect(() => persist(total, { key: 'total', storage })).toThrow(
      /persist\('total'\): цель только для чтения/
    );
    const owner = track(persist(signal(''), { key: 'owner', storage }));
    expect(() => persist(owner.restored, { key: 'restored', storage })).toThrow(TypeError);
    expect(storage.get).toHaveBeenCalledTimes(1); // только чтение 'owner'
  });

  it('лист, массив, группа, поле nullable и сигнал — записываемые цели; в production проверки нет', () => {
    const model = createModel({
      settings: { theme: 'light', pageSize: 20 },
      tags: [] as string[],
      owner: nullable(() => ({ name: '' })),
    });
    const draft = signal('');
    const storage = memoryStorage({
      settings: envelope({ pageSize: 50 }),
      tags: envelope(['a']),
      owner: envelope({ name: 'Ann' }),
      draft: envelope('typed'),
    });
    expect(() => {
      track(persist(model.$.settings, { key: 'settings', storage }));
      track(persist(model.$.settings.theme, { key: 'theme', storage }));
      track(persist(model.$.tags, { key: 'tags', storage }));
      track(persist(model.$.owner, { key: 'owner', storage }));
      track(persist(draft, { key: 'draft', storage }));
    }).not.toThrow();
    expect(model.settings).toEqual({ theme: 'light', pageSize: 50 });
    expect(model.$.tags.peek()).toEqual(['a']);
    expect(model.owner).toEqual({ name: 'Ann' });
    expect(draft.value).toBe('typed');

    vi.stubEnv('NODE_ENV', 'production');
    expect(() =>
      track(
        persist(
          computed(() => 1),
          { key: 'derived', storage }
        )
      )
    ).not.toThrow();
  });
});

describe('persist — clear', () => {
  it('удаляет значение и отложенную запись; значение цели прежнее', async () => {
    useFakeClock();
    const storage = memoryStorage({ draft: envelope('a') });
    const draft = signal('');
    const saved = track(persist(draft, { key: 'draft', storage, debounce: 300 }));
    draft.value = 'b';
    await saved.clear();
    expect(storage.remove).toHaveBeenCalledWith('draft');
    expect(storage.data.has('draft')).toBe(false);
    await advance(300);
    expect(storage.writes).toEqual([]);
    expect(draft.value).toBe('b');
  });

  it('хранилище без remove — set(key, undefined); отказ — в onError', async () => {
    const set = vi.fn();
    const draft = signal('');
    const saved = track(persist(draft, { key: 'draft', storage: { get: () => undefined, set } }));
    await saved.clear();
    expect(set).toHaveBeenCalledWith('draft', undefined);

    const failure = new Error('denied');
    const onError = vi.fn();
    const failing = track(
      persist(signal(''), {
        key: 'x',
        storage: { get: () => undefined, set: () => {}, remove: () => Promise.reject(failure) },
        onError,
      })
    );
    await failing.clear();
    expect(onError).toHaveBeenCalledWith(failure);

    // localStorage: ключ удалён.
    localStorage.setItem('draft', '1');
    await track(persist(signal(''), { key: 'draft' })).clear();
    expect(localStorage.getItem('draft')).toBeNull();
  });
});

describe('persist — в приложении', () => {
  interface Settings {
    theme: string;
    pageSize: number;
  }
  const initial = (): { settings: Settings } => ({ settings: { theme: 'light', pageSize: 20 } });

  it('в rules: хранилище окружения с префиксом storageKey, восстановление — командой при старте', async () => {
    const storage = memoryStorage({ 'shop:settings': envelope({ theme: 'dark' }) });
    const events: string[] = [];
    let saved!: Persistence;
    const app = createApp({
      model: initial(),
      env: { storage },
      storageKey: 'shop',
      start: 'manual',
      rules: (app) => {
        saved = persist(app.model.$.settings, { key: 'settings' });
      },
      plugins: [
        {
          name: 'trace',
          setup: (_app, on) =>
            on((event) => {
              if (event.type === 'command')
                events.push(`${event.level}/${event.name}:${event.phase}`);
            }),
        },
      ],
    });
    // setup чистый: до старта хранилище не тронуто.
    expect(storage.get).not.toHaveBeenCalled();
    expect(saved.restored.value).toBe(false);
    app.start();
    expect(storage.get).toHaveBeenCalledWith('shop:settings');
    expect(app.model.settings.theme).toBe('dark');
    expect(saved.restored.value).toBe(true);
    expect(events).toEqual(['app/restore:start', 'app/restore:end']);

    app.model.settings.pageSize = 50;
    expect(storage.data.get('shop:settings')).toEqual(envelope({ theme: 'dark', pageSize: 50 }));
    // clear — тоже по ключу с префиксом.
    await saved.clear();
    expect(storage.remove).toHaveBeenCalledWith('shop:settings');
    expect(storage.data.has('shop:settings')).toBe(false);
    app.dispose();
    app.model.settings.pageSize = 10;
    expect(storage.writes).toHaveLength(1); // приложение снято — не пишет
  });

  it('в setup уровня: остановка пишет отложенное и снимает связь, повторный старт читает снова', async () => {
    useFakeClock();
    const storage = memoryStorage({ density: envelope('compact') });
    const densityLevel = defineLevel({
      id: 'test/density@1',
      setup() {
        const density = signal('comfortable');
        const saved = persist(density, { key: 'density', debounce: 100 });
        return { density, saved };
      },
    });
    const app = createApp({
      levels: () => ({ ui: densityLevel() }),
      env: { storage },
      start: 'manual',
    });
    const stop = app.start();
    expect(app.ui.density.value).toBe('compact');
    app.ui.density.value = 'cozy';
    stop();
    expect(storage.writes).toEqual([envelope('cozy')]); // остановка записала отложенное
    app.ui.density.value = 'compact';
    await advance(100);
    expect(storage.writes).toHaveLength(1);

    storage.data.set('density', envelope('wide'));
    app.start();
    expect(app.ui.density.value).toBe('wide');
    app.dispose();
    await app.ui.saved.ready;
  });

  it('связь, снятая до старта уровня, при старте не восстанавливает и не пишет', async () => {
    const storage = memoryStorage({ settings: envelope({ theme: 'dark' }) });
    let saved!: Persistence;
    const app = createApp({
      model: initial(),
      env: { storage },
      start: 'manual',
      rules: (app) => {
        saved = persist(app.model.$.settings, { key: 'settings' });
      },
    });
    saved.dispose();
    await saved.ready;
    app.start();
    expect(storage.get).not.toHaveBeenCalled();
    expect(app.model.settings.theme).toBe('light');
    app.model.settings.theme = 'dark';
    expect(storage.writes).toEqual([]);
    app.dispose();
  });

  it('асинхронное хранилище окружения — вклад в app.ready', async () => {
    const { adapter, answer } = asyncStorage();
    const app = createApp({
      model: initial(),
      env: { storage: adapter },
      rules: (app) => void persist(app.model.$.settings, { key: 'settings' }),
    });
    let ready = false;
    void app.ready.then(() => (ready = true));
    await settle();
    expect(ready).toBe(false);
    answer.resolve(envelope({ theme: 'dark' }));
    await app.ready;
    expect(app.model.settings.theme).toBe('dark');
    app.dispose();
  });

  it('гидратация приложения в хранилище не пишет', () => {
    const storage = memoryStorage();
    const app = createApp({
      model: initial(),
      env: { storage },
      rules: (app) => void persist(app.model.$.settings, { key: 'settings' }),
    });
    app.hydrate({ v: 1, model: { settings: { theme: 'dark', pageSize: 5 } } });
    expect(app.model.settings.theme).toBe('dark');
    expect(storage.writes).toEqual([]);
    app.model.settings.theme = 'light';
    expect(storage.writes).toEqual([envelope({ theme: 'light', pageSize: 5 })]);
    app.dispose();

    // Вне приложения — тот же флаг модели.
    const draft = signal('');
    const own = memoryStorage();
    track(persist(draft, { key: 'draft', storage: own }));
    runReplaying(() => (draft.value = 'из снимка'));
    expect(own.writes).toEqual([]);
  });

  it('на сервере хранилище не читается и не пишется; ready — сразу', async () => {
    const storage = memoryStorage({ settings: envelope({ theme: 'dark' }) });
    let saved!: Persistence;
    const app = createApp({
      model: initial(),
      env: { ssr: true, storage },
      rules: (app) => {
        saved = persist(app.model.$.settings, { key: 'settings', debounce: 10 });
      },
    });
    app.start();
    app.model.settings.theme = 'blue';
    await saved.ready;
    await saved.flush();
    await saved.clear();
    expect(saved.restored.value).toBe(false);
    expect(storage.get).not.toHaveBeenCalled();
    expect(storage.set).not.toHaveBeenCalled();
    expect(storage.remove).not.toHaveBeenCalled();
    expect(app.model.settings.theme).toBe('blue');
    app.dispose();
  });

  it('снимок с сервера: до start() значения серверные, восстановление — после монтирования', () => {
    const storage = memoryStorage({ settings: envelope({ theme: 'dark' }) });
    const app = createApp({
      model: initial(),
      env: { storage },
      initialState: { v: 1, model: { settings: { theme: 'system', pageSize: 20 } } },
      rules: (app) => void persist(app.model.$.settings, { key: 'settings' }),
    });
    expect(app.model.settings.theme).toBe('system');
    app.start();
    expect(app.model.settings.theme).toBe('dark');
    app.dispose();
  });

  it('env.storage: null — ничего не помнить; восстановление при старте закончено', async () => {
    let saved!: Persistence;
    const app = createApp({
      model: initial(),
      rules: (app) => {
        saved = persist(app.model.$.settings, { key: 'settings' });
      },
    });
    await saved.ready;
    expect(saved.restored.value).toBe(true);
    app.model.settings.theme = 'dark';
    expect(localStorage.length).toBe(0);
    app.dispose();
  });

  it('createLevel вне приложения — окружение уровня: хранилище из env', () => {
    const storage = memoryStorage({ n: envelope(5) });
    const counterLevel = defineLevel({
      id: 'test/counter@1',
      setup() {
        const count = signal(0);
        persist(count, { key: 'n' });
        return { count };
      },
    });
    const counter = createLevel(counterLevel(), { env: { storage } });
    expect(counter.count.value).toBe(5);
    counter.dispose();
  });
});

describe('persist — в onStart, onLoad и команде уровня', () => {
  it('в onStart: хранилище окружения с префиксом, остановка снимает связь, старт заводит новую', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const storage = memoryStorage({ 'shop:v': envelope('a') });
    let saved!: Persistence;
    const valueLevel = defineLevel({
      id: 'test/start-persist@1',
      setup(ctx) {
        const v = signal('');
        ctx.onStart(() => {
          saved = persist(v, { key: 'v' });
        });
        return { v };
      },
    });
    const app = createApp({
      levels: () => ({ ui: valueLevel() }),
      env: { storage },
      storageKey: 'shop',
      start: 'manual',
    });
    const stop = app.start();
    expect(storage.get).toHaveBeenCalledWith('shop:v');
    expect(app.ui.v.value).toBe('a');
    expect(saved.restored.value).toBe(true);
    app.ui.v.value = 'b';
    expect(storage.data.get('shop:v')).toEqual(envelope('b'));
    expect(localStorage.length).toBe(0); // не webStorage() и не ключ без префикса

    stop();
    app.ui.v.value = 'c';
    expect(storage.writes).toEqual([envelope('b')]); // остановка сняла связь
    app.start(); // onStart заново: новая связь, ключ прежней освобождён
    expect(app.ui.v.value).toBe('b');
    expect(warn).not.toHaveBeenCalled();
    app.dispose();
  });

  it('в onStart: env.storage: null — ничего не помнить, а не webStorage()', async () => {
    let saved!: Persistence;
    const valueLevel = defineLevel({
      id: 'test/start-null@1',
      setup(ctx) {
        const v = signal('a');
        ctx.onStart(() => {
          saved = persist(v, { key: 'v' });
        });
        return { v };
      },
    });
    localStorage.setItem('v', JSON.stringify(envelope('из localStorage')));
    const app = createApp({ levels: () => ({ ui: valueLevel() }) });
    await saved.ready;
    expect(saved.restored.value).toBe(true);
    expect(app.ui.v.value).toBe('a');
    app.ui.v.value = 'b';
    expect(JSON.parse(localStorage.getItem('v')!)).toEqual(envelope('из localStorage'));
    app.dispose();
  });

  it('в команде: до старта — восстановление при старте, после — сразу; снятие — с уровнем', () => {
    const storage = memoryStorage({ 'shop:v': envelope('a'), 'shop:w': envelope('x') });
    const valueLevel = defineLevel({
      id: 'test/command-persist@1',
      setup(ctx) {
        const v = signal('');
        const w = signal('');
        return {
          v,
          w,
          rememberV: ctx.command('rememberV', () => persist(v, { key: 'v' })),
          rememberW: ctx.command('rememberW', () => persist(w, { key: 'w' })),
        };
      },
    });
    const app = createApp({
      levels: () => ({ ui: valueLevel() }),
      env: { storage },
      storageKey: 'shop',
      start: 'manual',
    });
    const early = app.ui.rememberV();
    expect(storage.get).not.toHaveBeenCalled();
    expect(early.restored.value).toBe(false);
    app.start();
    expect(app.ui.v.value).toBe('a');
    expect(early.restored.value).toBe(true);

    const late = app.ui.rememberW();
    expect(storage.get).toHaveBeenCalledWith('shop:w');
    expect(app.ui.w.value).toBe('x');
    expect(late.restored.value).toBe(true);
    app.ui.w.value = 'y';
    expect(storage.data.get('shop:w')).toEqual(envelope('y'));

    app.dispose();
    app.ui.v.value = 'b';
    app.ui.w.value = 'z';
    expect(storage.writes).toEqual([envelope('y')]);
    expect(localStorage.length).toBe(0);
  });

  it('в onLoad: на клиенте — хранилище окружения, на сервере — ничего', async () => {
    const make = () =>
      defineLevel({
        id: 'test/load-persist@1',
        setup(ctx) {
          const v = signal('');
          const box: { saved?: Persistence } = {};
          ctx.onLoad(() => {
            box.saved = persist(v, { key: 'v' });
          });
          return { v, box };
        },
      });
    const client = memoryStorage({ v: envelope('a') });
    const app = createApp({ levels: () => ({ ui: make()() }), env: { storage: client } });
    expect(app.ui.v.value).toBe('a');
    app.ui.v.value = 'b';
    expect(client.data.get('v')).toEqual(envelope('b'));
    app.dispose();

    const server = memoryStorage({ v: envelope('a') });
    const ssr = createApp({
      levels: () => ({ ui: make()() }),
      env: { ssr: true, storage: server },
    });
    await ssr.ready;
    await ssr.ui.box.saved!.ready;
    ssr.ui.v.value = 'b';
    expect(server.get).not.toHaveBeenCalled();
    expect(server.set).not.toHaveBeenCalled();
    expect(localStorage.length).toBe(0);
    ssr.dispose();
  });
});

describe('persist — коллизия ключей (режим разработки)', () => {
  it('два живых persist с одним ключом над одним localStorage — предупреждение', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    track(persist(signal(''), { key: 'draft' }));
    track(persist(signal(''), { key: 'draft', storage: webStorage() }));
    expect(warn).toHaveBeenCalledTimes(1);
    expect(String(warn.mock.calls[0]![0])).toMatch(/ключ хранилища «draft» уже занят/);
  });

  it('ключ приложения — storageKey:key: с persist вне приложения он сталкивается по полному ключу', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const app = createApp({
      model: { settings: { theme: 'light' } },
      env: { storage: webStorage() },
      storageKey: 'shop',
      rules: (app) => void persist(app.model.$.settings, { key: 'settings' }),
    });
    track(persist(signal(''), { key: 'settings' }));
    expect(warn).not.toHaveBeenCalled();
    track(persist(signal(''), { key: 'shop:settings' }));
    expect(warn).toHaveBeenCalledTimes(1);
    expect(String(warn.mock.calls[0]![0])).toMatch(/«shop:settings»/);
    app.dispose();
  });

  it('снятый persist освобождает ключ; в production учёта нет', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    persist(signal(''), { key: 'draft' }).dispose();
    track(persist(signal(''), { key: 'draft' }));
    expect(warn).not.toHaveBeenCalled();

    vi.stubEnv('NODE_ENV', 'production');
    track(persist(signal(''), { key: 'other' }));
    track(persist(signal(''), { key: 'other' }));
    expect(warn).not.toHaveBeenCalled();
  });
});
