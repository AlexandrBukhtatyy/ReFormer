/**
 * Контейнер приложения — плагины, события и обзор.
 *
 * Плагин подключается после сборки уровней и правил, до первой загрузки и старта: он видит
 * команды `onLoad` и `onStart` (восстановление из хранилища). События — команды уровней
 * (`start`, `end`, `error` с номером вызова и родителем), локальные уровни (`created`,
 * `disposed`) и живая гидратация. Исключение плагина не доходит до команды и других плагинов.
 * Обзор (`inspect`) показывает жизненный цикл, уровни, их ключи и зависимости.
 */

import { afterEach, describe, expect, it, vi } from 'vitest';
import { signal } from '@preact/signals-core';
import { createApp } from '../../src/app/create-app';
import type { AppEvent, AppPlugin } from '../../src/app/types';
import { defineLevel } from '../../src/levels/define-level';
import { persistSignal } from '../../src/levels/persist-signal';
import { defineToken, optional } from '../../src/levels/token';
import { deferred, flushMicrotasks } from '../test-utils/async';

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

/** Плагин-журнал: все события по порядку. */
function recorder(): { plugin: AppPlugin; events: AppEvent[] } {
  const events: AppEvent[] = [];
  return {
    events,
    plugin: { name: 'recorder', setup: (_app, on) => on((event) => void events.push(event)) },
  };
}

/** Команды без лишних полей: фаза, уровень, имя, родитель — для сравнения порядка. */
const brief = (events: readonly AppEvent[]): string[] =>
  events.map((event) =>
    event.type === 'command'
      ? `${event.phase} ${event.level}.${event.name}${event.parent === undefined ? '' : ' nested'}`
      : event.type === 'level'
        ? `${event.phase} ${event.key}`
        : event.type
  );

const counterLevel = defineLevel({
  id: 'test/counter@1',
  setup(ctx) {
    const count = signal(0);
    const add = ctx.command('add', (step: number) => (count.value += step));
    return {
      count,
      add,
      addTwice: ctx.command('addTwice', (step: number) => {
        add(step);
        add(step);
      }),
      save: ctx.command('save', (gate: Promise<void>) => gate.then(() => count.value)),
      fail: ctx.command('fail', () => {
        throw new Error('команда');
      }),
    };
  },
});

describe('плагины — команды', () => {
  it('start и end с номером, уровнем, именем и аргументами; вложенная — с родителем', () => {
    const { plugin, events } = recorder();
    const app = createApp({ levels: () => ({ counter: counterLevel() }), plugins: [plugin] });
    app.counter.addTwice(2);
    expect(app.counter.count.value).toBe(4);
    expect(brief(events)).toEqual([
      'start counter.addTwice',
      'start counter.add nested',
      'end counter.add nested',
      'start counter.add nested',
      'end counter.add nested',
      'end counter.addTwice',
    ]);
    const [outer, inner] = events as Extract<AppEvent, { type: 'command' }>[];
    expect(outer).toMatchObject({
      type: 'command',
      level: 'counter',
      args: [2],
      parent: undefined,
    });
    expect(inner!.parent).toBe(outer!.id);
    expect(inner!.id).toBeGreaterThan(outer!.id);
  });

  it('асинхронная команда — end по итогу промиса; ошибка — error с причиной', async () => {
    const { plugin, events } = recorder();
    const app = createApp({ levels: () => ({ counter: counterLevel() }), plugins: [plugin] });
    const gate = deferred<void>();
    const saved = app.counter.save(gate.promise);
    expect(brief(events)).toEqual(['start counter.save']);
    gate.resolve();
    await expect(saved).resolves.toBe(0);
    expect(brief(events)).toEqual(['start counter.save', 'end counter.save']);
    events.length = 0;
    expect(() => app.counter.fail()).toThrow('команда');
    expect(events).toEqual([
      expect.objectContaining({ phase: 'start', name: 'fail' }),
      expect.objectContaining({ phase: 'error', name: 'fail', error: new Error('команда') }),
    ]);
  });

  it('видит команды старта: восстановление из хранилища; команды правил — уровень app', () => {
    const { plugin, events } = recorder();
    const app = createApp({
      model: { city: 'Oslo' },
      rules: (faces, ctx) => {
        persistSignal(ctx, faces.model.$.city, 'city', (raw) =>
          typeof raw === 'string' ? raw : undefined
        );
      },
      env: { storage: { get: () => 'Rome', set: () => {} } },
      plugins: [plugin],
    });
    expect(app.model.city).toBe('Rome');
    expect(events).toEqual([
      expect.objectContaining({ phase: 'start', level: 'app', name: 'restore', args: ['Rome'] }),
      expect.objectContaining({ phase: 'end', level: 'app', name: 'restore' }),
    ]);
  });

  it('исключение плагина не доходит до команды и других плагинов — уходит в reportError', () => {
    const reported = vi.fn();
    vi.stubGlobal('reportError', reported);
    const failure = new Error('плагин');
    const { plugin, events } = recorder();
    const app = createApp({
      levels: () => ({ counter: counterLevel() }),
      plugins: [
        {
          name: 'broken',
          setup: (_app, on) =>
            on(() => {
              throw failure;
            }),
        },
        plugin,
      ],
    });
    expect(app.counter.add(1)).toBe(1);
    expect(brief(events)).toEqual(['start counter.add', 'end counter.add']);
    expect(reported).toHaveBeenCalledTimes(2);
    expect(reported).toHaveBeenCalledWith(failure);
  });
});

describe('плагины — подключение и снятие', () => {
  it('setup получает приложение с уровнями; отписка прекращает события', () => {
    let seen: unknown;
    const events: AppEvent[] = [];
    let off: (() => void) | undefined;
    const app = createApp({
      levels: () => ({ counter: counterLevel() }),
      plugins: [
        {
          name: 'inspector',
          setup(target, on) {
            seen = target.inspect().levels.map((level) => level.key);
            off = on((event) => void events.push(event));
          },
        },
      ],
    });
    expect(seen).toEqual(['counter']);
    app.counter.add(1);
    expect(events).toHaveLength(2);
    off!();
    app.counter.add(1);
    expect(events).toHaveLength(2);
  });

  it('очистки плагинов — при снятии, в обратном порядке, после локальных уровней', () => {
    const log: string[] = [];
    const plugin = (name: string): AppPlugin => ({
      name,
      setup: () => () => void log.push(`cleanup ${name}`),
    });
    const app = createApp({ plugins: [plugin('first'), plugin('second')] });
    const page = defineLevel({
      id: 'test/page@1',
      setup(ctx) {
        ctx.onDispose(() => log.push('dispose page'));
        return {};
      },
    });
    app.create(page());
    app.dispose();
    expect(log).toEqual(['dispose page', 'cleanup second', 'cleanup first']);
  });

  it('плагин бросил при подключении — приложение снято, ошибка всплывает', () => {
    const log: string[] = [];
    const level = defineLevel({
      id: 'test/level@1',
      setup(ctx) {
        ctx.onDispose(() => log.push('dispose level'));
        return {};
      },
    });
    expect(() =>
      createApp({
        levels: () => ({ level: level() }),
        plugins: [
          {
            name: 'broken',
            setup: () => {
              throw new Error('подключение');
            },
          },
        ],
      })
    ).toThrow('подключение');
    expect(log).toEqual(['dispose level']);
  });

  it('событие hydrate — после живой гидратации', () => {
    const { plugin, events } = recorder();
    const app = createApp({ model: { name: '' }, plugins: [plugin] });
    app.hydrate({ v: 1, model: { name: 'ann' } });
    expect(events).toEqual([{ type: 'hydrate' }]);
  });
});

describe('inspect', () => {
  it('жизненный цикл, ключи, токены, зависимости и состояние для снимка', async () => {
    const SessionToken = defineToken<{ user: string }>('test/session@1');
    const session = defineLevel({
      id: 'test/session-impl@1',
      provides: SessionToken,
      setup(ctx) {
        const user = ctx.owned('ann');
        const secret = signal('');
        ctx.state('user', user.view);
        ctx.state('secret', secret, { ssr: false });
        return { user: 'ann' };
      },
    });
    const greeting = defineLevel({
      id: 'test/greeting@1',
      deps: { session: SessionToken, counter: optional(counterLevel) },
      setup: () => ({}),
    });
    const app = createApp({
      levels: () => ({ greeting: greeting(), session: session() }),
      start: 'manual',
    });
    expect(app.inspect()).toEqual({
      status: 'idle',
      starts: 0,
      ssr: false,
      hydrated: false,
      levels: [
        {
          key: 'session',
          id: 'test/session-impl@1',
          provides: 'test/session@1',
          local: false,
          deps: {},
          state: ['user', 'secret'],
        },
        {
          key: 'greeting',
          id: 'test/greeting@1',
          provides: undefined,
          local: false,
          deps: { session: 'session', counter: undefined },
          state: [],
        },
      ],
      children: [],
    });
    // Обзор — копия: правка не трогает приложение.
    const inspection = app.inspect();
    (inspection.levels[1]!.deps as Record<string, string>).session = 'x';
    expect(app.inspect().levels[1]!.deps.session).toBe('session');
    app.start();
    expect(app.inspect()).toMatchObject({ status: 'running', starts: 1 });
    app.dispose();
    await flushMicrotasks();
    expect(app.inspect()).toMatchObject({ status: 'disposed', starts: 0 });
  });
});
