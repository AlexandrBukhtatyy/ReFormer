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
import { bindStorage, webStorage, type StorageAdapter } from '../../src/levels/storage';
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

  it('paused: пока идёт гидратация, запись пропускается', () => {
    const storage = memory();
    const color = signal('red');
    let paused = true;
    const { store } = bound(() =>
      bindStorage(color, storage, 'color', asColor, { paused: () => paused })
    );
    color.value = 'blue';
    expect(storage.writes).toEqual([]);
    paused = false;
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
