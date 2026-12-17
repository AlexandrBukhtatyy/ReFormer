/**
 * Приложение `createApp` в DI Angular (`@reformer/core/angular`): `provideReformerApp` и
 * `injectApp` без TestBed.
 *
 * - **Владение.** Готовый экземпляр провайдер стартует и останавливает, но не снимает; фабрику
 *   вызывает один раз и снимает результат вместе с инжектором.
 * - **Старт** — только на клиенте; на сервере приложение держит стабильность Angular
 *   (`PendingTasks`), пока не затихнет, и пишет снимок в `TransferState`.
 * - **Снимок с сервера** фабрика получает из `TransferState` как `initialState`; ключ удаляется.
 * - **Граница рантайма** — `FOREIGN_RUNTIME` для приложения другой копии ядра.
 */

import { REQUEST, TransferState, makeStateKey } from '@angular/core';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createApp } from '../../src/app/create-app';
import { encodeSnapshot } from '../../src/app/snapshot-codec';
import type { AppSnapshot } from '../../src/app/types';
import { defineLevel } from '../../src/levels/define-level';
import { signal } from '../../src/signals';
import {
  injectApp,
  provideReformerApp,
  type ReformerAppContext,
} from '../../src/platforms/angular/app';
import { flushMicrotasks } from '../test-utils/async';
import { SERVER, environment, pendingTasks, runAppInitializers, within } from './support';

afterEach(() => {
  vi.restoreAllMocks();
});

/** Уровень-счётчик: состояние в снимке, журнал старта, остановки и снятия, загрузка по желанию. */
const counterLevel = defineLevel({
  id: 'test/angular-counter@1',
  setup(ctx, options: { log: string[]; load?: () => Promise<number> }) {
    const count = signal(0);
    ctx.state('count', count);
    ctx.onStart(() => {
      options.log.push('start');
      return () => options.log.push('stop');
    });
    if (options.load) {
      const load = options.load;
      ctx.onLoad(async () => {
        count.value = await load();
      });
    }
    ctx.onDispose(() => options.log.push('dispose'));
    return { count, add: ctx.command('add', () => void count.value++) };
  },
});

const createCounterApp = (
  options: {
    log?: string[];
    ssr?: boolean;
    initialState?: AppSnapshot;
    load?: () => Promise<number>;
  } = {}
) =>
  createApp({
    levels: () => ({ counter: counterLevel({ log: options.log ?? [], load: options.load }) }),
    env: { ssr: options.ssr ?? false },
    initialState: options.initialState,
    start: 'manual',
  });

/** Хранилище переноса состояния — как у платформы, но без документа. */
const transferState = () => {
  const state = new TransferState();
  return { state, providers: [{ provide: TransferState, useValue: state }] };
};

describe('provideReformerApp — владение и старт', () => {
  it('готовый экземпляр: старт в инициализаторе, остановка с инжектором, снятия нет', () => {
    const log: string[] = [];
    const app = createCounterApp({ log });
    const injector = environment([provideReformerApp(app)]);
    runAppInitializers(injector);

    expect(within(injector, () => injectApp())).toBe(app);
    expect(app.inspect()).toMatchObject({ status: 'running', starts: 1 });
    expect(log).toEqual(['start']);

    injector.destroy();
    expect(log).toEqual(['start', 'stop']);
    expect(app.inspect().status).toBe('idle');
    app.dispose();
    expect(log.at(-1)).toBe('dispose');
  });

  it('фабрика: вызывается один раз, приложение снимается вместе с инжектором', () => {
    const log: string[] = [];
    const factory = vi.fn((context: ReformerAppContext) => {
      expect(context).toEqual({ ssr: false, request: null, initialState: undefined });
      return createCounterApp({ log });
    });
    const injector = environment([provideReformerApp(factory)]);
    runAppInitializers(injector);
    const app = within(injector, () => injectApp<ReturnType<typeof createCounterApp>>());
    expect(within(injector, () => injectApp())).toBe(app);
    expect(factory).toHaveBeenCalledTimes(1);
    expect(app.inspect().status).toBe('running');

    injector.destroy();
    expect(app.inspect().status).toBe('disposed');
    expect(log).toContain('dispose');
  });

  it('два провайдера одного приложения: снятие одного не останавливает onStart', () => {
    const log: string[] = [];
    const app = createCounterApp({ log });
    const host = environment([provideReformerApp(app)]);
    const remote = environment([provideReformerApp(app)]);
    runAppInitializers(host);
    runAppInitializers(remote);
    expect(app.inspect().starts).toBe(2);

    remote.destroy();
    expect(app.inspect()).toMatchObject({ status: 'running', starts: 1 });
    expect(log).toEqual(['start']);
    host.destroy();
    expect(log).toEqual(['start', 'stop']);
    app.dispose();
  });

  it('инжектор снят до инициализаторов: старта нет, фабрика не вызывалась', () => {
    const factory = vi.fn(() => createCounterApp());
    const injector = environment([provideReformerApp(factory)]);
    injector.destroy();
    expect(factory).not.toHaveBeenCalled();
  });
});

describe('provideReformerApp — граница рантайма', () => {
  it('готовый экземпляр другой копии ядра — FOREIGN_RUNTIME при сборке провайдеров', () => {
    const foreign = { [Symbol.for('reformer.app')]: 'app', start: vi.fn(), dispose: vi.fn() };
    expect(() => provideReformerApp(foreign as never)).toThrow(
      /FOREIGN_RUNTIME: provideReformerApp: app: приложение из другой копии/
    );
    expect(foreign.start).not.toHaveBeenCalled();
  });

  it('фабрика отдала приложение другой копии — FOREIGN_RUNTIME; созданное снимается с инжектором', () => {
    const foreign = { [Symbol.for('reformer.app')]: 'app', start: vi.fn(), dispose: vi.fn() };
    const injector = environment([provideReformerApp(() => foreign as never)]);
    expect(() => runAppInitializers(injector)).toThrow(/FOREIGN_RUNTIME/);
    expect(foreign.start).not.toHaveBeenCalled();
    injector.destroy();
    expect(foreign.dispose).toHaveBeenCalledTimes(1);
  });
});

describe('provideReformerApp — SSR и TransferState', () => {
  it('сервер: фабрика получает запрос, старта нет, стабильность ждёт загрузок, снимок — в TransferState', async () => {
    const log: string[] = [];
    let finish!: (value: number) => void;
    const load = () => new Promise<number>((resolve) => (finish = resolve));
    const request = new Request('https://example.test/users');
    const tasks = pendingTasks();
    const transfer = transferState();
    const factory = vi.fn((context: ReformerAppContext) => {
      expect(context.request).toBe(request);
      expect(context.ssr).toBe(true);
      return createCounterApp({ log, ssr: context.ssr, load });
    });
    const injector = environment([
      ...SERVER,
      ...tasks.providers,
      ...transfer.providers,
      { provide: REQUEST, useValue: request },
      provideReformerApp(factory),
    ]);
    runAppInitializers(injector);
    const app = within(injector, () => injectApp<ReturnType<typeof createCounterApp>>());
    expect(app.inspect()).toMatchObject({ status: 'idle', ssr: true });
    expect(tasks.count()).toBe(1);

    finish(5);
    await app.settled();
    await flushMicrotasks();
    expect(tasks.count()).toBe(0);
    expect(log).toEqual([]);

    // Сериализация состояния Angular (`toJson`) забирает снимок приложения.
    const json = JSON.parse(transfer.state.toJson()) as Record<string, unknown>;
    expect(json['reformer-app']).toEqual(encodeSnapshot(app.snapshot()));
    expect(app.snapshot().levels).toEqual({ counter: { count: 5 } });
    injector.destroy();
    expect(app.inspect().status).toBe('disposed');
  });

  it('сервер: timeout отпускает стабильность, пока загрузка висит', async () => {
    vi.useFakeTimers();
    try {
      const tasks = pendingTasks();
      const app = createCounterApp({ ssr: true, load: () => new Promise<number>(() => {}) });
      const injector = environment([
        ...SERVER,
        ...tasks.providers,
        provideReformerApp(app, { timeout: 100 }),
      ]);
      runAppInitializers(injector);
      expect(tasks.count()).toBe(1);
      await vi.advanceTimersByTimeAsync(100);
      expect(tasks.count()).toBe(0);
      injector.destroy();
      // Готовый экземпляр снимает его создатель.
      expect(app.inspect().status).toBe('idle');
      app.dispose();
    } finally {
      vi.useRealTimers();
    }
  });

  it('сервер без PendingTasks и TransferState (инжектор без приложения Angular) — не ломается', () => {
    const app = createCounterApp({ ssr: true });
    const injector = environment([...SERVER, provideReformerApp(app)]);
    runAppInitializers(injector);
    expect(app.inspect().status).toBe('idle');
    injector.destroy();
    app.dispose();
  });

  it('клиент: фабрика получает снимок сервера из TransferState, ключ удаляется', () => {
    const server = createCounterApp({ ssr: true });
    server.counter.count.value = 7;
    const encoded = encodeSnapshot(server.snapshot());
    server.dispose();

    const transfer = transferState();
    transfer.state.set(makeStateKey<unknown>('reformer-app'), encoded);
    const log: string[] = [];
    const factory = vi.fn(({ initialState }: ReformerAppContext) =>
      createCounterApp({ log, initialState })
    );
    const injector = environment([...transfer.providers, provideReformerApp(factory)]);
    const app = within(injector, () => injectApp<ReturnType<typeof createCounterApp>>());
    expect(factory.mock.calls[0]![0].initialState).toEqual(server.snapshot());
    expect(app.counter.count.value).toBe(7);
    expect(app.inspect().hydrated).toBe(true);
    expect(transfer.state.hasKey(makeStateKey('reformer-app'))).toBe(false);

    runAppInitializers(injector);
    expect(log).toEqual(['start']);
    injector.destroy();
  });

  it('свой ключ снимка; transferState: false — TransferState не трогается', () => {
    const encoded = encodeSnapshot({ v: 1, levels: { counter: { count: 3 } } });
    const transfer = transferState();
    transfer.state.set(makeStateKey<unknown>('billing'), encoded);
    transfer.state.set(makeStateKey<unknown>('reformer-app'), encoded);

    const own = environment([
      ...transfer.providers,
      provideReformerApp(({ initialState }) => createCounterApp({ initialState }), {
        transferState: 'billing',
      }),
    ]);
    const billing = within(own, () => injectApp<ReturnType<typeof createCounterApp>>());
    expect(billing.counter.count.value).toBe(3);
    expect(transfer.state.hasKey(makeStateKey('billing'))).toBe(false);

    const factory = vi.fn((context: ReformerAppContext) => createCounterApp(context));
    const off = environment([
      ...transfer.providers,
      provideReformerApp(factory, { transferState: false }),
    ]);
    within(off, () => injectApp());
    expect(factory.mock.calls[0]![0].initialState).toBeUndefined();
    expect(transfer.state.hasKey(makeStateKey('reformer-app'))).toBe(true);
    own.destroy();
    off.destroy();
  });

  it('готовый экземпляр на клиенте снимок не читает: его гидратирует создатель', () => {
    const transfer = transferState();
    transfer.state.set(makeStateKey<unknown>('reformer-app'), { v: 1 });
    const app = createCounterApp();
    const injector = environment([...transfer.providers, provideReformerApp(app)]);
    within(injector, () => injectApp());
    expect(transfer.state.hasKey(makeStateKey('reformer-app'))).toBe(true);
    injector.destroy();
    app.dispose();
  });
});

describe('injectApp — без провайдера', () => {
  it('ошибка с подсказкой; в production — коротко', () => {
    const injector = environment();
    expect(() => within(injector, () => injectApp())).toThrow(
      /^\[@reformer\/core\] injectApp вызван без provideReformerApp/
    );
    vi.stubEnv('NODE_ENV', 'production');
    expect(() => injectApp({ injector })).toThrow(
      /^\[@reformer\/core\] injectApp: provideReformerApp$/
    );
    injector.destroy();
  });

  it('options.injector — вне контекста внедрения', () => {
    const app = createCounterApp();
    const injector = environment([provideReformerApp(app)]);
    expect(injectApp({ injector })).toBe(app);
    injector.destroy();
    app.dispose();
  });
});
