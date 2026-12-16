// @vitest-environment happy-dom
/**
 * Обобщённая связь сигнала с хранилищем и общий слушатель события `storage`.
 *
 * `bindStorage` — то, на чём стоит `persistSignal`: источник записи (`source`), асинхронный `get`,
 * пауза на гидратацию и своя запись восстановленного значения. Подписки всех хранилищ над Web
 * Storage получают правки из других вкладок через один слушатель окна на рантайм: десять уровней с
 * хранилищем не ставят десять слушателей.
 */

import { afterEach, describe, expect, it, vi } from 'vitest';
import { signal } from '@preact/signals-core';
import { createStore } from '../../src/model/index';
import { runReplaying } from '../../src/model/replay';
import { bindStorage } from '../../src/levels/bind-storage';
import {
  claimStorageKey,
  registerStorageView,
  webStorage,
  type StorageAdapter,
} from '../../src/levels/storage';
import { deferred, settle } from '../test-utils/async';

afterEach(() => {
  vi.restoreAllMocks();
  localStorage.clear();
});

const asColor = (raw: unknown) => (raw === 'red' || raw === 'blue' ? raw : undefined);

/** Связать в области стора; стор снимает подписки. */
function bound<T>(fn: () => T) {
  let result!: T;
  const store = createStore(() => {
    result = fn();
    return {};
  });
  return { result, store };
}

describe('webStorage — общий слушатель события storage', () => {
  it('один слушатель окна на все подписки; снимается с последней', () => {
    const add = vi.spyOn(window, 'addEventListener');
    const remove = vi.spyOn(window, 'removeEventListener');
    const first = webStorage();
    const second = webStorage();
    const onTheme = vi.fn();
    const onLang = vi.fn();
    const stopTheme = first.subscribe!('theme', onTheme);
    const stopLang = second.subscribe!('lang', onLang);
    const stopTwice = second.subscribe!('theme', onTheme);
    expect(add.mock.calls.filter(([type]) => type === 'storage')).toHaveLength(1);

    window.dispatchEvent(new StorageEvent('storage', { key: 'theme', storageArea: localStorage }));
    expect(onTheme).toHaveBeenCalledTimes(2);
    expect(onLang).not.toHaveBeenCalled();

    stopTheme();
    stopTwice();
    stopTwice(); // повторная отписка ничего не делает
    expect(remove.mock.calls.filter(([type]) => type === 'storage')).toHaveLength(0);
    stopLang();
    expect(remove.mock.calls.filter(([type]) => type === 'storage')).toHaveLength(1);

    // После последней отписки слушатель ставится заново.
    const again = first.subscribe!('theme', onTheme);
    expect(add.mock.calls.filter(([type]) => type === 'storage')).toHaveLength(2);
    again();
  });

  it('подписчик, отписавшийся во время события, не мешает остальным', () => {
    const storage = webStorage();
    const calls: string[] = [];
    const stopFirst = storage.subscribe!('k', () => {
      calls.push('first');
      stopFirst();
    });
    const stopSecond = storage.subscribe!('k', () => calls.push('second'));
    window.dispatchEvent(new StorageEvent('storage', { key: 'k' }));
    window.dispatchEvent(new StorageEvent('storage', { key: 'k' }));
    expect(calls).toEqual(['first', 'second', 'second']);
    stopSecond();
  });

  it('подписка, которую сняли во время события, его уже не получает', () => {
    const storage = webStorage();
    const calls: string[] = [];
    let stopSecond = (): void => {};
    const stopFirst = storage.subscribe!('k', () => {
      calls.push('first');
      stopSecond();
    });
    stopSecond = storage.subscribe!('k', () => calls.push('second'));
    window.dispatchEvent(new StorageEvent('storage', { key: 'k' }));
    expect(calls).toEqual(['first']);
    stopFirst();
  });

  it('исключение подписки не мешает остальным: ошибка — в reportError, не из dispatchEvent', () => {
    const report = vi.fn();
    vi.stubGlobal('reportError', report);
    try {
      const storage = webStorage();
      const failure = new Error('parse');
      const second = vi.fn();
      const stopFirst = storage.subscribe!('k', () => {
        throw failure;
      });
      const stopSecond = storage.subscribe!('k', second);
      expect(() => window.dispatchEvent(new StorageEvent('storage', { key: 'k' }))).not.toThrow();
      expect(second).toHaveBeenCalledTimes(1);
      expect(report).toHaveBeenCalledWith(failure);
      stopFirst();
      stopSecond();
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('без reportError ошибка подписки уходит в таймер — к обработчику ошибок страницы', () => {
    vi.stubGlobal('reportError', undefined);
    vi.useFakeTimers();
    try {
      const failure = new Error('parse');
      const stop = webStorage().subscribe!('k', () => {
        throw failure;
      });
      window.dispatchEvent(new StorageEvent('storage', { key: 'k' }));
      expect(() => vi.runAllTimers()).toThrow(failure);
      stop();
    } finally {
      vi.useRealTimers();
      vi.unstubAllGlobals();
    }
  });
});

describe('bindStorage — источник записи, асинхронное хранилище, пауза', () => {
  function memory(initial: Record<string, unknown> = {}) {
    const data = new Map(Object.entries(initial));
    const adapter: StorageAdapter & { writes: unknown[] } = {
      writes: [],
      get: (key) => data.get(key),
      set(key, value) {
        adapter.writes.push(value);
        data.set(key, value);
      },
    };
    return adapter;
  }

  it('source: пишется источник; null — нечего; восстановленное значение не пишется обратно', () => {
    const storage = memory({ color: 'blue' });
    const requested = signal('red');
    const loaded = signal<string | null>(null);
    const { store } = bound(() =>
      bindStorage(requested, storage, 'color', asColor, { source: loaded })
    );
    expect(requested.value).toBe('blue');
    loaded.value = 'blue'; // загрузился восстановленный — эхо не пишется
    expect(storage.writes).toEqual([]);
    loaded.value = null;
    expect(storage.writes).toEqual([]);
    loaded.value = 'red';
    expect(storage.writes).toEqual(['red']);
    store.dispose();
  });

  it('write: восстановленное значение записывает свой код (команда restore)', () => {
    const storage = memory({ color: 'blue' });
    const color = signal('red');
    const write = vi.fn((value: string) => (color.value = value));
    const { store } = bound(() => bindStorage(color, storage, 'color', asColor, { write }));
    expect(write).toHaveBeenCalledWith('blue');
    expect(color.value).toBe('blue');
    store.dispose();
  });

  it('запись гидратации (флаг воспроизведения модели) в хранилище не пишется', () => {
    const storage = memory();
    const color = signal('red');
    const { store } = bound(() => bindStorage(color, storage, 'color', asColor));
    runReplaying(() => (color.value = 'blue'));
    expect(storage.writes).toEqual([]);
    color.value = 'red';
    expect(storage.writes).toEqual(['red']);
    store.dispose();
  });

  it('асинхронный get: значение записывается, когда хранилище ответит; промис возвращается', async () => {
    const answer = deferred<unknown>();
    const storage: StorageAdapter = { get: () => answer.promise, set: () => {} };
    const color = signal('red');
    const { result, store } = bound(() => bindStorage(color, storage, 'color', asColor));
    expect(result).toBeInstanceOf(Promise);
    expect(color.value).toBe('red');
    answer.resolve('blue');
    await result;
    expect(color.value).toBe('blue');
    store.dispose();
  });

  it('асинхронный get: значение сменили, пока хранилище отвечало, — новое главнее', async () => {
    const answer = deferred<unknown>();
    const storage: StorageAdapter = { get: () => answer.promise, set: () => {} };
    const color = signal('red');
    const { result, store } = bound(() => bindStorage(color, storage, 'color', asColor));
    color.value = 'blue';
    answer.resolve('red');
    await result;
    expect(color.value).toBe('blue');
    store.dispose();
  });

  it('асинхронный get: ответ после снятия не записывается', async () => {
    const answer = deferred<unknown>();
    const storage: StorageAdapter = { get: () => answer.promise, set: () => {} };
    const color = signal('red');
    const { result, store } = bound(() => bindStorage(color, storage, 'color', asColor));
    store.dispose();
    answer.resolve('blue');
    await result;
    expect(color.value).toBe('red');
  });

  it('асинхронный get отклонён — предупреждение, значение прежнее, промис не отклоняется', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const storage: StorageAdapter = {
      get: () => Promise.reject(new Error('offline')),
      set: () => {},
    };
    const color = signal('red');
    const { result, store } = bound(() => bindStorage(color, storage, 'color', asColor));
    await expect(result).resolves.toBeUndefined();
    expect(color.value).toBe('red');
    expect(warn).toHaveBeenCalledWith(
      expect.stringContaining('не прочитало выбор'),
      expect.any(Error)
    );
    store.dispose();
    await settle();
  });
});

describe('bindStorage — свой сбой чтения, своё сохранение, ответ хранилища главнее', () => {
  it('исключение get уходит в fail (по умолчанию — предупреждение), связь продолжает работать', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const failure = new Error('denied');
    const writes: unknown[] = [];
    const storage: StorageAdapter = {
      get: () => {
        throw failure;
      },
      set: (_key, value) => void writes.push(value),
    };
    const color = signal('red');
    const { store } = bound(() => bindStorage(color, storage, 'color', asColor));
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('не прочитало выбор'), failure);
    color.value = 'blue';
    expect(writes).toEqual(['blue']);
    store.dispose();

    const fail = vi.fn();
    const other = bound(() => bindStorage(signal('red'), storage, 'color', asColor, { fail }));
    expect(fail).toHaveBeenCalledWith(failure);
    other.store.dispose();
  });

  it('save заменяет запись: формат и время записи решает вызвавший', () => {
    const storage: StorageAdapter = { get: () => undefined, set: vi.fn() };
    const save = vi.fn();
    const color = signal('red');
    const { store } = bound(() => bindStorage(color, storage, 'color', asColor, { save }));
    color.value = 'blue';
    expect(save).toHaveBeenCalledWith('blue');
    expect(storage.set).not.toHaveBeenCalled();
    store.dispose();
  });

  it('квота webStorage — предупреждение, а не ошибка записи сигнала', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const quota = new DOMException('quota', 'QuotaExceededError');
    const full = {
      getItem: () => null,
      setItem: () => {
        throw quota;
      },
    } as unknown as Storage;
    const color = signal('red');
    const { store } = bound(() => bindStorage(color, webStorage(full), 'color', asColor));
    expect(() => (color.value = 'blue')).not.toThrow();
    await settle();
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('не сохранило выбор'), quota);
    store.dispose();
  });

  it('overwrite: ответ асинхронного хранилища записывается, даже если значение сменили', async () => {
    const answer = deferred<unknown>();
    const storage: StorageAdapter = { get: () => answer.promise, set: () => {} };
    const color = signal('red');
    const { result, store } = bound(() =>
      bindStorage(color, storage, 'color', asColor, { overwrite: true })
    );
    color.value = 'blue';
    answer.resolve('red');
    await result;
    expect(color.value).toBe('red');
    store.dispose();
  });

  it('overwrite — только первое чтение: ответ на правку снаружи уступает новому значению', async () => {
    const answers = [deferred<unknown>(), deferred<unknown>()];
    let reads = 0;
    let onChange!: () => void;
    const writes: unknown[] = [];
    const storage: StorageAdapter = {
      get: () => answers[reads++]!.promise,
      set: (_key, value) => void writes.push(value),
      subscribe: (_key, listener) => ((onChange = listener), () => {}),
    };
    const color = signal('red');
    const { result, store } = bound(() =>
      bindStorage(color, storage, 'color', asColor, { overwrite: true })
    );
    answers[0]!.resolve('blue');
    await result;
    expect(color.value).toBe('blue');

    onChange(); // другая вкладка записала ключ — чтение начато
    color.value = 'red'; // а здесь значение сменили до ответа: правка уже в хранилище
    expect(writes).toEqual(['red']);
    answers[1]!.resolve('blue');
    await settle();
    expect(color.value).toBe('red'); // старый ответ не разводит сигнал и хранилище
    expect(writes).toEqual(['red']);
    store.dispose();
  });
});

describe('общий хаб — учёт ключей по физической области хранения', () => {
  /** Связь с ключом в области стора. */
  const bind = (storage: StorageAdapter, key: string) =>
    bound(() => bindStorage(signal('red'), storage, key, asColor)).store;

  it('два webStorage над одним localStorage — одна область: второй живой ключ — предупреждение', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const first = bind(webStorage(), 'settings');
    expect(warn).not.toHaveBeenCalled();
    const second = bind(webStorage(), 'settings');
    expect(warn).toHaveBeenCalledTimes(1);
    expect(String(warn.mock.calls[0]![0])).toMatch(/ключ хранилища «settings» уже занят/);

    // Другой ключ и другая область (sessionStorage) — не коллизия.
    const other = bind(webStorage(), 'theme');
    const session = bind(webStorage(sessionStorage), 'settings');
    expect(warn).toHaveBeenCalledTimes(1);

    // Снятая связь освобождает ключ: новая с тем же ключом — без предупреждения, пока жива одна.
    second.dispose();
    first.dispose();
    const again = bind(webStorage(), 'settings');
    expect(warn).toHaveBeenCalledTimes(1);
    for (const store of [other, session, again]) store.dispose();
  });

  it('вид хранилища с префиксом сравнивается по физическому ключу', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const base = webStorage();
    const view: StorageAdapter = { get: (key) => base.get(`shop:${key}`), set: () => {} };
    registerStorageView(view, base, 'shop:');
    const nested: StorageAdapter = { get: () => undefined, set: () => {} };
    registerStorageView(nested, view, 'cart:');

    const viewed = bind(view, 'settings');
    const direct = bind(webStorage(), 'shop:settings');
    expect(warn).toHaveBeenCalledTimes(1);
    expect(String(warn.mock.calls[0]![0])).toMatch(/«shop:settings»/);
    const deep = bind(nested, 'x');
    const deepDirect = bind(base, 'shop:cart:x');
    expect(warn).toHaveBeenCalledTimes(2);
    for (const store of [viewed, direct, deep, deepDirect]) store.dispose();
  });

  it('своё хранилище — своя область; освобождение ключа повторно ничего не делает', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const memory: StorageAdapter = { get: () => undefined, set: () => {} };
    const release = claimStorageKey(memory, 'k');
    claimStorageKey(webStorage(), 'k')(); // другая область
    expect(warn).not.toHaveBeenCalled();
    release();
    release();
    const again = claimStorageKey(memory, 'k');
    expect(warn).not.toHaveBeenCalled();
    again();
  });

  it('в production учёта нет', () => {
    vi.stubEnv('NODE_ENV', 'production');
    try {
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
      const first = bind(webStorage(), 'settings');
      const second = bind(webStorage(), 'settings');
      expect(warn).not.toHaveBeenCalled();
      first.dispose();
      second.dispose();
    } finally {
      vi.unstubAllEnvs();
    }
  });
});
