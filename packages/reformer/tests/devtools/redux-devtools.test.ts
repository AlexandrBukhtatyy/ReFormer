/**
 * Плагин Redux DevTools — журнал команд и записей модели, перемотка, маска, SSR.
 *
 * Расширение подменяется объектом с тем же протоколом (`connect` → `init`, `send`, `subscribe`):
 * тест видит каждую запись журнала и шлёт плагину кнопки монитора (`DISPATCH`).
 */

import { afterEach, describe, expect, it, vi } from 'vitest';
import { signal, type Signal } from '@preact/signals-core';
import { createApp } from '../../src/app/create-app';
import type { AppState } from '../../src/app/types';
import { reduxDevtools } from '../../src/devtools/redux-devtools';
import { defineLevel } from '../../src/levels/define-level';
import { watchField } from '../../src/model/behaviors-value';
import { deferred, flushMicrotasks } from '../test-utils/async';

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

interface Sent {
  readonly action: { readonly type: string; readonly [field: string]: unknown };
  readonly state: Record<string, unknown>;
}

/** Поддельное расширение на странице: журнал отправленного и кнопки монитора. */
function fakeExtension(options: { readonly subscribeReturns?: 'nothing' } = {}) {
  const sent: Sent[] = [];
  const inits: Record<string, unknown>[] = [];
  let listener: ((message: unknown) => void) | undefined;
  const unsubscribe = vi.fn(() => {
    listener = undefined;
  });
  const connection = {
    init: (state: Record<string, unknown>) => void inits.push(state),
    send: (action: Sent['action'], state: Record<string, unknown>) =>
      void sent.push({ action, state }),
    subscribe: (next: (message: unknown) => void) => {
      listener = next;
      return options.subscribeReturns === 'nothing' ? undefined : unsubscribe;
    },
  };
  const connect = vi.fn(() => connection);
  vi.stubGlobal('__REDUX_DEVTOOLS_EXTENSION__', { connect });
  return {
    connect,
    sent,
    inits,
    unsubscribe,
    types: () => sent.map((entry) => entry.action.type),
    /** Кнопка монитора: `DISPATCH` с действием расширения. */
    dispatch: (payload: unknown) => listener?.({ type: 'DISPATCH', payload, state: '{}' }),
    message: (message: unknown) => listener?.(message),
    get listening() {
      return listener !== undefined;
    },
  };
}

/** Счётчик с командами: синхронная, вложенная, асинхронная, упавшая, с секретом. */
const counterLevel = defineLevel({
  id: 'test/counter@1',
  setup(ctx, options: { readonly total?: Signal<number> }) {
    const total = ctx.bind(options.total, 0);
    const clicks = signal(0);
    const token = signal('');
    ctx.state('clicks', clicks);
    ctx.state('token', token, { ssr: false });
    const add = ctx.command('add', (step: number) => {
      total.write.value += step;
      clicks.value++;
    });
    return {
      total: total.view,
      clicks,
      token,
      add,
      addTwice: ctx.command('addTwice', (step: number) => {
        add(step);
        add(step);
      }),
      save: ctx.command('save', async (gate: Promise<void>) => {
        await gate;
        total.write.value = 100;
      }),
      fail: ctx.command('fail', () => {
        throw new Error('сбой');
      }),
      login: ctx.command('login', (password: string) => {
        token.value = `token-${password}`;
      }),
      pay: ctx.command('pay', (card: string) => card.length),
    };
  },
});

const createCounterApp = (plugin = reduxDevtools({ name: 'test', maxAge: 10 })) =>
  createApp({
    model: {
      counter: { total: 0 },
      profile: { name: '', city: '' },
      card: { number: '', holder: '' },
      users: [] as { name: string; password: string }[],
    },
    levels: (model) => ({ counter: counterLevel({ total: model.$.counter.total }) }),
    plugins: [plugin],
  });

describe('reduxDevtools — подключение', () => {
  it('без расширения ничего не делает', () => {
    const app = createCounterApp();
    app.counter.add(1);
    app.model.profile.name = 'Анна';
    expect(app.counter.total.value).toBe(1);
    app.dispose();
  });

  it('на сервере не подключается и при расширении на странице', () => {
    const devtools = fakeExtension();
    const app = createApp({
      model: { a: 1 },
      env: { ssr: true },
      plugins: [reduxDevtools()],
    });
    app.model.a = 2;
    expect(devtools.connect).not.toHaveBeenCalled();
    app.dispose();
  });

  it('подключается с именем, длиной журнала и поддержанными кнопками; начальное состояние — init', () => {
    const devtools = fakeExtension();
    const app = createCounterApp();
    expect(devtools.connect).toHaveBeenCalledWith({
      name: 'test',
      maxAge: 10,
      features: { jump: true, export: true },
    });
    expect(devtools.inits).toEqual([
      {
        v: 1,
        model: {
          counter: { total: 0 },
          profile: { name: '', city: '' },
          card: { number: '', holder: '' },
          users: [],
        },
        levels: { counter: { clicks: 0 } },
        local: {},
      },
    ]);
    app.dispose();
  });

  it('длина журнала по умолчанию — 50', () => {
    const devtools = fakeExtension();
    createApp({ plugins: [reduxDevtools()] }).dispose();
    expect(devtools.connect).toHaveBeenCalledWith(expect.objectContaining({ maxAge: 50 }));
  });
});

describe('reduxDevtools — команды', () => {
  it('запись уровень/команда с аргументами и снимком после команды; вложенные — внутри внешней', () => {
    const devtools = fakeExtension();
    const app = createCounterApp();
    app.counter.addTwice(2);
    expect(devtools.sent).toHaveLength(1);
    expect(devtools.sent[0]!.action).toEqual({ type: 'counter/addTwice', args: [2] });
    expect(devtools.sent[0]!.state).toMatchObject({
      model: { counter: { total: 4 } },
      levels: { counter: { clicks: 2 } },
    });
    app.dispose();
  });

  it('записи модели внутри команды отдельных записей не дают', async () => {
    const devtools = fakeExtension();
    const app = createCounterApp();
    app.counter.add(1);
    await flushMicrotasks();
    expect(devtools.types()).toEqual(['counter/add']);
    app.dispose();
  });

  it('асинхронная команда — по выполнении промиса, упавшая — с ошибкой', async () => {
    const devtools = fakeExtension();
    const app = createCounterApp();
    const gate = deferred<void>();
    const saving = app.counter.save(gate.promise);
    expect(devtools.types()).toEqual([]);
    gate.resolve();
    await saving;
    expect(devtools.sent.at(-1)!.action).toEqual({ type: 'counter/save', args: [gate.promise] });
    expect(devtools.sent.at(-1)!.state).toMatchObject({ model: { counter: { total: 100 } } });
    expect(() => app.counter.fail()).toThrow('сбой');
    expect(devtools.sent.at(-1)!.action).toEqual({
      type: 'counter/fail',
      args: [],
      error: 'Error: сбой',
    });
    app.dispose();
  });
});

describe('reduxDevtools — записи модели вне команд', () => {
  it('одна запись на изменённый верхний ключ за микрозадачу', async () => {
    const devtools = fakeExtension();
    const app = createCounterApp();
    app.model.profile.name = 'Анна';
    app.model.profile.city = 'Казань';
    app.model.card.holder = 'ANNA';
    expect(devtools.sent).toHaveLength(0);
    await flushMicrotasks();
    expect(devtools.types()).toEqual(['model/profile', 'model/card']);
    expect(devtools.sent[1]!.state).toMatchObject({
      model: { profile: { name: 'Анна', city: 'Казань' }, card: { holder: 'ANNA' } },
    });
    app.model.profile.city = 'Самара';
    await flushMicrotasks();
    expect(devtools.types()).toEqual(['model/profile', 'model/card', 'model/profile']);
    app.dispose();
  });

  it('запись до команды — в журнале до неё', () => {
    const devtools = fakeExtension();
    const app = createCounterApp();
    app.model.profile.name = 'Анна';
    app.counter.add(1);
    expect(devtools.types()).toEqual(['model/profile', 'counter/add']);
    app.dispose();
  });

  it('гидратация не из перемотки — запись @hydrate', () => {
    const devtools = fakeExtension();
    const app = createCounterApp();
    app.hydrate({
      v: 1,
      model: { profile: { name: 'Борис' } },
      levels: { counter: { clicks: 7 } },
    });
    expect(devtools.types()).toEqual(['@hydrate']);
    expect(devtools.sent[0]!.state).toMatchObject({
      model: { profile: { name: 'Борис' } },
      levels: { counter: { clicks: 7 } },
    });
    app.dispose();
  });
});

describe('reduxDevtools — перемотка', () => {
  /** Приложение с тремя записями журнала: total 1, 3, 6. */
  function withHistory() {
    const devtools = fakeExtension();
    const app = createCounterApp();
    app.counter.add(1);
    app.counter.add(2);
    app.counter.add(3);
    return { devtools, app };
  }

  it('JUMP_TO_ACTION — живая гидратация снимком записи, без новых записей', async () => {
    const { devtools, app } = withHistory();
    devtools.dispatch({ type: 'JUMP_TO_ACTION', actionId: 1 });
    expect(app.model.counter.total).toBe(1);
    expect(app.counter.clicks.value).toBe(1);
    devtools.dispatch({ type: 'JUMP_TO_ACTION', actionId: 0 });
    expect(app.model.counter.total).toBe(0);
    await flushMicrotasks();
    expect(devtools.types()).toEqual(['counter/add', 'counter/add', 'counter/add']);
    app.dispose();
  });

  it('JUMP_TO_STATE — по номеру записи, а без него — по месту в журнале', () => {
    const { devtools, app } = withHistory();
    devtools.dispatch({ type: 'JUMP_TO_STATE', actionId: 2, index: 2 });
    expect(app.model.counter.total).toBe(3);
    devtools.dispatch({ type: 'JUMP_TO_STATE', index: 1 });
    expect(app.model.counter.total).toBe(1);
    app.dispose();
  });

  it('операторы модели на перемотку не отвечают', () => {
    const devtools = fakeExtension();
    const app = createCounterApp();
    const changes: string[] = [];
    watchField(app.model.$.profile.name, (name) => void changes.push(name));
    app.counter.add(1);
    app.model.profile.name = 'Анна';
    devtools.dispatch({ type: 'JUMP_TO_ACTION', actionId: 1 });
    expect(app.model.profile.name).toBe('');
    expect(changes).toEqual(['Анна']);
    app.dispose();
  });

  it('незаписанное перед перемоткой попадает в журнал до неё', () => {
    const { devtools, app } = withHistory();
    app.model.profile.name = 'Анна';
    devtools.dispatch({ type: 'JUMP_TO_ACTION', actionId: 1 });
    expect(devtools.types().at(-1)).toBe('model/profile');
    expect(app.model.profile.name).toBe('');
    app.dispose();
  });

  it('состояние не из журнала плагина — предупреждение, приложение не меняется', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const { devtools, app } = withHistory();
    devtools.dispatch({ type: 'JUMP_TO_ACTION', actionId: 42 });
    devtools.dispatch({ type: 'JUMP_TO_STATE', index: 9 });
    devtools.dispatch({ type: 'JUMP_TO_STATE' });
    expect(app.model.counter.total).toBe(6);
    expect(warn).toHaveBeenCalledTimes(3);
    expect(warn.mock.calls[0]![0]).toContain('нет в журнале плагина');
    app.dispose();
  });

  it('в production — без предупреждения', () => {
    vi.stubEnv('NODE_ENV', 'production');
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const { devtools, app } = withHistory();
    devtools.dispatch({ type: 'JUMP_TO_ACTION', actionId: 42 });
    expect(warn).not.toHaveBeenCalled();
    app.dispose();
  });

  it('старшие записи сверх maxAge сливаются в начальное состояние', () => {
    const devtools = fakeExtension();
    const app = createCounterApp(reduxDevtools({ maxAge: 3 }));
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    app.counter.add(1);
    app.counter.add(2);
    app.counter.add(3);
    // Журнал: начальное (уже total 1), записи 2 и 3 — как в расширении.
    devtools.dispatch({ type: 'JUMP_TO_ACTION', actionId: 1 });
    expect(app.model.counter.total).toBe(6);
    devtools.dispatch({ type: 'JUMP_TO_ACTION', actionId: 0 });
    expect(app.model.counter.total).toBe(1);
    devtools.dispatch({ type: 'JUMP_TO_STATE', index: 1 });
    expect(app.model.counter.total).toBe(3);
    app.dispose();
  });

  it('COMMIT фиксирует текущее начальным, ROLLBACK возвращает к нему, RESET — к подключению', () => {
    const { devtools, app } = withHistory();
    devtools.dispatch({ type: 'COMMIT' });
    expect(devtools.inits.at(-1)).toMatchObject({ model: { counter: { total: 6 } } });
    app.counter.add(10);
    devtools.dispatch({ type: 'ROLLBACK' });
    expect(app.model.counter.total).toBe(6);
    expect(devtools.inits.at(-1)).toMatchObject({ model: { counter: { total: 6 } } });
    app.counter.add(1);
    devtools.dispatch({ type: 'RESET' });
    expect(app.model.counter.total).toBe(0);
    expect(app.counter.clicks.value).toBe(0);
    expect(devtools.inits.at(-1)).toMatchObject({ model: { counter: { total: 0 } } });
    // После фиксации номера журнала начинаются заново.
    app.counter.add(5);
    devtools.dispatch({ type: 'JUMP_TO_ACTION', actionId: 0 });
    expect(app.model.counter.total).toBe(0);
    app.dispose();
  });

  it('чужие сообщения и кнопки, которых плагин не поддерживает, пропускаются', () => {
    const { devtools, app } = withHistory();
    devtools.message({ type: 'START' });
    devtools.message({ type: 'ACTION', payload: 'counter/add' });
    devtools.dispatch({ type: 'TOGGLE_ACTION', id: 1 });
    expect(app.model.counter.total).toBe(6);
    expect(devtools.types()).toHaveLength(3);
    app.dispose();
  });
});

describe('reduxDevtools — секреты и маска', () => {
  it('секрет уровня (ssr: false) не отправляется, и перемотка его не трогает', () => {
    const devtools = fakeExtension();
    const app = createCounterApp();
    app.counter.login('pa55');
    expect(app.counter.token.value).toBe('token-pa55');
    expect(devtools.sent[0]!.state.levels).toEqual({ counter: { clicks: 0 } });
    devtools.dispatch({ type: 'JUMP_TO_ACTION', actionId: 0 });
    expect(app.counter.token.value).toBe('token-pa55');
    app.dispose();
  });

  it('аргументы login скрыты всегда, команды по маске — по маске', () => {
    const devtools = fakeExtension();
    const app = createCounterApp(reduxDevtools({ mask: ['counter/pay'] }));
    app.counter.login('pa55');
    app.counter.pay('4111');
    app.counter.add(1);
    expect(devtools.sent.map((entry) => entry.action.args)).toEqual(['[masked]', '[masked]', [1]]);
    app.dispose();
  });

  it('поля по маске заменены заглушкой; перемотка возвращает настоящие значения', async () => {
    const devtools = fakeExtension();
    const app = createCounterApp(
      reduxDevtools({ mask: ['model.card.number', 'model.users.*.password', 'model.missing.x'] })
    );
    app.model.card.number = '4111 1111';
    app.model.$.users.value = [
      { name: 'Анна', password: 'a' },
      { name: 'Борис', password: 'b' },
    ];
    await flushMicrotasks();
    const state = devtools.sent.at(-1)!.state as {
      model: { card: { number: string }; users: { name: string; password: string }[] };
    };
    expect(state.model.card.number).toBe('[masked]');
    expect(state.model.users).toEqual([
      { name: 'Анна', password: '[masked]' },
      { name: 'Борис', password: '[masked]' },
    ]);
    expect(devtools.inits[0]).toMatchObject({ model: { card: { number: '[masked]' } } });
    app.model.card.number = '';
    app.model.$.users.value = [];
    await flushMicrotasks();
    devtools.dispatch({ type: 'JUMP_TO_ACTION', actionId: 2 });
    expect(app.model.card.number).toBe('4111 1111');
    expect(app.model.users[1]!.password).toBe('b');
    app.dispose();
  });
});

describe('reduxDevtools — дочерние приложения', () => {
  const childLevel = defineLevel({
    id: 'test/child@1',
    setup(ctx) {
      const count = signal(0);
      ctx.state('count', count);
      return { count, bump: ctx.command('bump', () => void count.value++) };
    },
  });

  it('записи с меткой, снимки — в children; перемотка гидратирует и ребёнка', async () => {
    const devtools = fakeExtension();
    const host = createCounterApp();
    const child = createApp({
      parent: host,
      model: { draft: '' },
      levels: () => ({ child: childLevel() }),
    });
    const grandchild = createApp({ parent: child, model: { note: '' } });
    child.child.bump();
    child.model.draft = 'черновик';
    grandchild.model.note = 'заметка';
    await flushMicrotasks();
    child.child.bump();
    expect(devtools.types()).toEqual([
      '#1/child/bump',
      '#1/model/draft',
      '#2/model/note',
      '#1/child/bump',
    ]);
    expect(devtools.sent[0]!.state.children).toMatchObject({
      '#1': { model: { draft: '' }, levels: { child: { count: 1 } } },
      '#2': { model: { note: '' } },
    });
    devtools.dispatch({ type: 'JUMP_TO_ACTION', actionId: 1 });
    expect(child.child.count.value).toBe(1);
    expect(child.model.draft).toBe('');
    expect(grandchild.model.note).toBe('');
    host.dispose();
  });

  it('снятый ребёнок выходит из журнала; перемотка к его снимку его не трогает', async () => {
    const devtools = fakeExtension();
    const host = createCounterApp();
    const child = createApp({ parent: host, model: { draft: '' } });
    child.model.draft = 'черновик';
    await flushMicrotasks();
    child.dispose();
    host.counter.add(1);
    expect(devtools.sent.at(-1)!.state.children).toBeUndefined();
    child.model.draft = 'после снятия';
    await flushMicrotasks();
    expect(devtools.types()).toEqual(['#1/model/draft', 'counter/add']);
    devtools.dispatch({ type: 'JUMP_TO_ACTION', actionId: 1 });
    expect(child.model.draft).toBe('после снятия');
    expect(host.model.counter.total).toBe(0);
    host.dispose();
  });
});

describe('reduxDevtools — снятие', () => {
  it('снятие приложения снимает подписки на расширение и модель', async () => {
    const devtools = fakeExtension();
    const app: AppState<{ a: number }> = createApp({ model: { a: 1 }, plugins: [reduxDevtools()] });
    app.dispose();
    expect(devtools.unsubscribe).toHaveBeenCalledOnce();
    expect(devtools.listening).toBe(false);
    app.model.a = 2;
    await flushMicrotasks();
    expect(devtools.sent).toEqual([]);
  });

  it('расширение без отписки в subscribe — снятие проходит', () => {
    const devtools = fakeExtension({ subscribeReturns: 'nothing' });
    const app = createApp({ model: { a: 1 }, plugins: [reduxDevtools()] });
    expect(() => app.dispose()).not.toThrow();
    expect(devtools.unsubscribe).not.toHaveBeenCalled();
  });
});
