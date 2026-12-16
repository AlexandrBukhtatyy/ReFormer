/**
 * `persistSignal(ctx, …)` — сохранение сигнала уровня в хранилище.
 *
 * Отдельный модуль от контекста `setup`: его код грузят только уровни, которые помнят выбор.
 * Восстановление идёт в `onStart` командой `restore`, на сервере и без хранилища — ничего.
 */

import { afterEach, describe, expect, it, vi } from 'vitest';
import { signal } from '@preact/signals-core';
import { buildLevel, type LevelContext } from '../../src/levels/context';
import { createLevel, defineLevel } from '../../src/levels/define-level';
import { resolveEnv, type AppEnv } from '../../src/levels/env';
import { levelReady } from '../../src/levels/host';
import { persistSignal } from '../../src/levels/persist-signal';
import { isReplaying, runReplaying } from '../../src/model/replay';
import type { StorageAdapter } from '../../src/levels/storage';
import { commandTracer, type CommandEvent } from '../../src/levels/trace';
import { deferred, settle } from '../test-utils/async';

afterEach(() => {
  vi.restoreAllMocks();
});

/** Уровень, setup которого — функция теста. */
function probe<F extends object>(setup: (ctx: LevelContext) => F) {
  return defineLevel<F>({ id: 'test/persist@1', setup: setup as never });
}

/** Собрать уровень без старта, как это делает контейнер. */
function build<F extends object>(
  setup: (ctx: LevelContext) => F,
  host: {
    env?: Partial<AppEnv>;
    replaying?: () => boolean;
    trace?: Parameters<typeof buildLevel>[1]['trace'];
  } = {}
) {
  return buildLevel(probe(setup)(), { ...host, env: resolveEnv(host.env) });
}

/** Хранилище в памяти со счётчиком записей и «внешней» правкой. */
function memoryStorage(initial: Record<string, unknown> = {}) {
  const data = new Map(Object.entries(initial));
  const listeners = new Set<(key: string) => void>();
  const adapter: StorageAdapter & { writes: unknown[]; external(key: string, v: unknown): void } = {
    writes: [],
    get: (key) => data.get(key),
    set(key, value) {
      adapter.writes.push(value);
      data.set(key, value);
    },
    subscribe(key, onChange) {
      const listener = (changed: string) => changed === key && onChange();
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    external(key, value) {
      data.set(key, value);
      for (const listener of [...listeners]) listener(key);
    },
  };
  return adapter;
}

const asColor = (raw: unknown) => (raw === 'red' || raw === 'blue' ? raw : undefined);

describe('persistSignal — хранилище уровня', () => {
  it('восстановление — в onStart, командой restore; изменения пишутся', () => {
    const storage = memoryStorage({ color: 'blue' });
    const events: CommandEvent[] = [];
    const level = build(
      (ctx) => {
        const color = signal('red');
        persistSignal(ctx, color, 'color', asColor);
        return { color };
      },
      { env: { storage }, trace: commandTracer((event) => events.push(event)) }
    );
    expect(level.face.color.value).toBe('red'); // setup хранилище не трогает
    const stop = level.start();
    expect(level.face.color.value).toBe('blue');
    expect(events.map((e) => `${e.name}:${e.phase}`)).toEqual(['restore:start', 'restore:end']);
    level.face.color.value = 'red';
    expect(storage.writes).toEqual(['red']);
    stop();
    level.face.color.value = 'blue';
    expect(storage.writes).toEqual(['red']); // после остановки не пишет
    level.dispose();
  });

  it('на сервере не восстанавливает и не пишет', () => {
    const storage = memoryStorage({ color: 'blue' });
    const level = build(
      (ctx) => {
        const color = signal('red');
        persistSignal(ctx, color, 'color', asColor);
        return { color };
      },
      { env: { ssr: true, storage } }
    );
    level.start();
    level.load();
    expect(level.face.color.value).toBe('red');
    level.face.color.value = 'blue';
    expect(storage.writes).toEqual([]);
  });

  it('опция storage главнее env.storage; null — не помнить; без хранилища — ничего', () => {
    const envStorage = memoryStorage({ a: 'blue' });
    const own = memoryStorage({ a: 'red' });
    const face = createLevel(
      probe((ctx) => {
        const fromOwn = signal('x');
        const off = signal('x');
        persistSignal(ctx, fromOwn, 'a', asColor, { storage: own });
        persistSignal(ctx, off, 'a', asColor, { storage: null });
        return { fromOwn, off };
      })(),
      { env: { storage: envStorage } }
    );
    expect(face.fromOwn.value).toBe('red');
    expect(face.off.value).toBe('x');
    face.dispose();

    const fromEnv = createLevel(
      probe((ctx) => {
        const color = signal('x');
        persistSignal(ctx, color, 'a', asColor);
        return { color };
      })(),
      { env: { storage: envStorage } }
    );
    expect(fromEnv.color.value).toBe('blue');
    fromEnv.dispose();

    const bare = createLevel(
      probe((ctx) => {
        const color = signal('x');
        persistSignal(ctx, color, 'a', asColor);
        return { color };
      })()
    );
    expect(bare.color.value).toBe('x');
  });

  it('source: сохраняется источник, null — нечего; правка из другой вкладки — в сигнал', () => {
    const storage = memoryStorage();
    const face = createLevel(
      probe((ctx) => {
        const requested = signal('red');
        const loaded = signal<string | null>(null);
        persistSignal(ctx, requested, 'color', asColor, { source: loaded });
        return { requested, loaded };
      })(),
      { env: { storage } }
    );
    face.requested.value = 'blue';
    expect(storage.writes).toEqual([]); // загрузившегося ещё нет
    face.loaded.value = 'blue';
    expect(storage.writes).toEqual(['blue']);
    storage.external('color', 'red');
    expect(face.requested.value).toBe('red');
    face.dispose();
  });

  it('асинхронное хранилище: восстановление — вклад в готовность', async () => {
    const answer = deferred<unknown>();
    const storage: StorageAdapter = { get: () => answer.promise, set: () => {} };
    const level = build(
      (ctx) => {
        const color = signal('red');
        persistSignal(ctx, color, 'color', asColor);
        return { color };
      },
      { env: { storage } }
    );
    level.start();
    let ready = false;
    void levelReady(level).then(() => (ready = true));
    await settle();
    expect(ready).toBe(false);
    answer.resolve('blue');
    await settle();
    expect(ready).toBe(true);
    expect(level.face.color.value).toBe('blue');
    level.dispose();
  });

  it('во время гидратации запись в хранилище пропускается', () => {
    const storage = memoryStorage();
    const level = build(
      (ctx) => {
        const color = signal('red');
        persistSignal(ctx, color, 'color', asColor);
        return { color };
      },
      { env: { storage }, replaying: isReplaying }
    );
    level.start();
    // Гидратация пишет под флагом воспроизведения модели — его же контейнер отдаёт как ctx.replaying.
    runReplaying(() => (level.face.color.value = 'blue'));
    expect(storage.writes).toEqual([]);
    level.face.color.value = 'red';
    expect(storage.writes).toEqual(['red']);
    level.dispose();
  });
});
