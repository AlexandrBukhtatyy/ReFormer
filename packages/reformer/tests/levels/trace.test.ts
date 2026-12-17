/**
 * Трассировка команд уровней (`commandTracer`): события для плагинов приложения.
 *
 * Строитель уровня отдаёт вызов команды хозяину, хозяин — трассировке. Она нумерует вызовы,
 * знает родителя вложенной команды и сообщает об итоге: синхронной — по возврату или исключению,
 * асинхронной — когда её промис выполнился или отклонился. Неперехваченный отказ она не глотает.
 */

import { afterEach, describe, expect, it, vi } from 'vitest';
import { buildLevel, type LevelContext } from '../../src/levels/context';
import { defineLevel } from '../../src/levels/define-level';
import { resolveEnv } from '../../src/levels/env';
import { commandTracer, type CommandEvent } from '../../src/levels/trace';
import { createApp } from '../../src/app/create-app';
import { deferred, flushMicrotasks, tick } from '../test-utils/async';

/** Уровень с трассировкой; события — в массив. */
function traced<F extends object>(setup: (ctx: LevelContext) => F, key = 'calc') {
  const events: CommandEvent[] = [];
  const level = buildLevel(defineLevel<F>({ id: 'test/trace@1', setup: setup as never })(), {
    key,
    env: resolveEnv(),
    trace: commandTracer((event) => events.push(event)),
  });
  return { face: level.face, events };
}

const phases = (events: CommandEvent[]) => events.map((e) => `${e.name}:${e.phase}`);

describe('commandTracer — синхронные команды', () => {
  it('события start/end с id, level, name, args; вложенная команда знает родителя', () => {
    const { face, events } = traced((ctx) => {
      const inner = ctx.command('inner', (n: number) => n * 2);
      const outer = ctx.command('outer', (n: number) => inner(n) + 1);
      return { outer };
    });
    expect(face.outer(2)).toBe(5);
    const [outerStart, innerStart, innerEnd, outerEnd] = events;
    expect(outerStart).toMatchObject({
      type: 'command',
      level: 'calc',
      name: 'outer',
      args: [2],
      phase: 'start',
      parent: undefined,
    });
    expect(innerStart).toMatchObject({ name: 'inner', parent: outerStart.id, phase: 'start' });
    expect(innerEnd).toMatchObject({ id: innerStart.id, phase: 'end' });
    expect(outerEnd).toMatchObject({ id: outerStart.id, phase: 'end' });
    expect(innerStart.id).toBeGreaterThan(outerStart.id);
  });

  it('ошибка команды — событие error и та же ошибка; следующая команда без родителя', () => {
    const failure = new Error('нельзя');
    const { face, events } = traced((ctx) => ({
      fail: ctx.command('fail', () => {
        throw failure;
      }),
      ok: ctx.command('ok', () => 1),
    }));
    expect(() => face.fail()).toThrow(failure);
    expect(events.at(-1)).toMatchObject({ name: 'fail', phase: 'error', error: failure });
    face.ok();
    expect(events.at(-1)).toMatchObject({ name: 'ok', parent: undefined });
  });
});

describe('commandTracer — асинхронные команды', () => {
  it('end — когда промис выполнился, до продолжения вызывающего', async () => {
    const answer = deferred<string>();
    const { face, events } = traced((ctx) => ({
      load: ctx.command('load', () => answer.promise),
    }));
    const result = face.load();
    expect(phases(events)).toEqual(['load:start']);
    answer.resolve('готово');
    const seen = await result.then((value) => [value, ...phases(events)]);
    expect(seen).toEqual(['готово', 'load:start', 'load:end']);
    expect(events[1].id).toBe(events[0].id);
  });

  it('отказ промиса — error с причиной; вызывающий получает тот же отказ', async () => {
    const failure = new Error('сеть');
    const { face, events } = traced((ctx) => ({
      save: ctx.command('save', () => Promise.reject(failure)),
    }));
    await expect(face.save()).rejects.toBe(failure);
    expect(phases(events)).toEqual(['save:start', 'save:error']);
    expect(events.at(-1)).toMatchObject({ phase: 'error', error: failure });
  });

  it('неперехваченный отказ трассировка не глотает', async () => {
    const failure = new Error('сеть');
    const unhandled: unknown[] = [];
    const onUnhandled = (reason: unknown) => void unhandled.push(reason);
    process.on('unhandledRejection', onUnhandled);
    try {
      const { face } = traced((ctx) => ({
        save: ctx.command('save', () => Promise.reject(failure)),
      }));
      void face.save();
      await tick();
      expect(unhandled).toEqual([failure]);
    } finally {
      process.off('unhandledRejection', onUnhandled);
    }
  });

  it('команда после await родителя не получает; синхронно вызванная — получает', async () => {
    const { face, events } = traced((ctx) => {
      const step = ctx.command('step', () => 1);
      const flow = ctx.command('flow', async () => {
        step();
        await flushMicrotasks(1);
        step();
      });
      return { flow };
    });
    await face.flow();
    const flowId = events[0].id;
    const steps = events.filter((e) => e.name === 'step' && e.phase === 'start');
    expect(steps.map((e) => e.parent)).toEqual([flowId, undefined]);
    expect(phases(events)).toEqual([
      'flow:start',
      'step:start',
      'step:end',
      'step:start',
      'step:end',
      'flow:end',
    ]);
  });
});

describe('commandTracer — упавший плагин', () => {
  /**
   * Уровень приложения с плагином, который бросает на заданной фазе. Трассировка исключения
   * стока не ловит: его изолирует рассылка приложения, и ошибка плагина уходит в reportError.
   */
  function faulty(phase: CommandEvent['phase']) {
    const report = vi.fn();
    vi.stubGlobal('reportError', report);
    const plugin = new Error(`плагин: ${phase}`);
    const faultyLevel = defineLevel({
      id: 'test/faulty@1',
      setup: (ctx) => ({
        double: ctx.command('double', (n: number) => n * 2),
        fail: ctx.command('fail', () => {
          throw new Error('команда');
        }),
        load: ctx.command('load', (value: string) => Promise.resolve(value)),
      }),
    });
    const app = createApp({
      levels: () => ({ faulty: faultyLevel() }),
      plugins: [
        {
          name: 'faulty',
          setup: (_app, on) =>
            on((event) => {
              if (event.type === 'command' && event.phase === phase) throw plugin;
            }),
        },
      ],
    });
    return { face: app.faulty, report, plugin };
  }

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('исключение стока на start и end не меняет итог синхронной команды', () => {
    for (const phase of ['start', 'end'] as const) {
      const { face, report, plugin } = faulty(phase);
      expect(face.double(2)).toBe(4);
      expect(report).toHaveBeenCalledWith(plugin);
    }
  });

  it('исключение стока на error — вызывающий получает ошибку команды, а не плагина', () => {
    const { face, report, plugin } = faulty('error');
    expect(() => face.fail()).toThrow('команда');
    expect(report).toHaveBeenCalledWith(plugin);
  });

  it('исключение стока на end асинхронной команды — промис с её значением', async () => {
    const { face, report, plugin } = faulty('end');
    await expect(face.load('готово')).resolves.toBe('готово');
    expect(report).toHaveBeenCalledWith(plugin);
  });
});
