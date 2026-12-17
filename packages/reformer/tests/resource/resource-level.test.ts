/**
 * `resourceLevel` — загрузка как уровень приложения.
 *
 * Тот же ресурс, что `resource()`, но собранный так, как его собирает приложение: `setup` чистый
 * (ничего не грузит и в модель не пишет), первая загрузка — в `onLoad` и на сервере, и на клиенте,
 * данные и ключ, на который они получены, — в снимке. После гидратации тот же ключ повторно не
 * грузится, новый — грузится. Команды трассируются, ожидание видит смену ключа внутри `batch`,
 * выключенная загрузка не стирает показанные данные.
 */

import { afterEach, describe, expect, it, vi } from 'vitest';
import { batch, effect, signal } from '@preact/signals-core';
import { createModel } from '../../src/model/index';
import { buildLevel, type LevelContext } from '../../src/levels/context';
import { createLevel, defineLevel } from '../../src/levels/define-level';
import { resolveEnv, type AppEnv } from '../../src/levels/env';
import { hydrateLevel, levelReady, settleLevel, snapshotLevel } from '../../src/levels/host';
import { commandTracer, type CommandEvent } from '../../src/levels/trace';
import {
  resource,
  resourceLevel,
  type Resource,
  type ResourceOptions,
} from '../../src/resource/index';
import { deferred, flushMicrotasks, type Deferred } from '../test-utils/async';

afterEach(() => {
  vi.restoreAllMocks();
});

/** Загрузчик под контролем теста: каждый вызов — свой отложенный ответ. */
function controlledLoad<K, T>() {
  const calls: { key: K; signal: AbortSignal; answer: Deferred<T> }[] = [];
  const load: ResourceOptions<T, K>['load'] = (key, ctx) => {
    const answer = deferred<T>();
    calls.push({ key, signal: ctx.signal, answer });
    return answer.promise;
  };
  return { load, calls };
}

/** Собрать уровень загрузки так, как его собирает приложение: без старта и загрузки. */
function build<T, K, E>(
  options: ResourceOptions<T, K, E>,
  host: {
    env?: Partial<AppEnv>;
    snapshot?: Record<string, unknown>;
    events?: CommandEvent[];
  } = {}
) {
  return buildLevel(resourceLevel(options), {
    key: 'user',
    env: resolveEnv(host.env),
    snapshot: host.snapshot,
    trace: host.events ? commandTracer((event) => host.events!.push(event)) : undefined,
  });
}

describe('resourceLevel — чистый setup', () => {
  it('setup ничего не грузит и не пишет в модель, из которой читает ключ', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const model = createModel({ userId: 7, name: '' });
    let writes = 0;
    const stop = effect(() => {
      void model.$.userId.value;
      void model.$.name.value;
      writes++;
    });
    const { load, calls } = controlledLoad<number, string>();
    const level = build({ key: () => model.userId, load });
    await flushMicrotasks();
    expect(calls).toHaveLength(0);
    expect(level.face.status.value).toBe('idle');
    expect(writes).toBe(1);
    expect(model.get()).toEqual({ userId: 7, name: '' });
    expect(warn).not.toHaveBeenCalled();
    expect([...level.states.keys()]).toEqual(['state', 'request']);
    level.dispose();
    stop();
  });

  it('определение — токен reformer/resource@1; createLevel — тот же ресурс, что resource()', async () => {
    expect(resourceLevel.id).toBe('reformer/resource@1');
    const res = createLevel(resourceLevel({ load: () => Promise.resolve('x') }));
    expect(res.status.value).toBe('loading');
    await res.settled();
    expect(res.data.value).toBe('x');
    res.dispose();
  });

  it('pending — тот же сигнал, что isFetching', () => {
    const res = resource({ load: () => new Promise<string>(() => {}) });
    expect(res.pending).toBe(res.isFetching);
    expect(res.pending.value).toBe(true);
    res.dispose();
  });
});

describe('resourceLevel — сервер: первая загрузка и снимок', () => {
  it('onLoad грузит и на сервере; готовность ждёт ответа; снимок — данные и ключ', async () => {
    const { load, calls } = controlledLoad<{ page: number }, string[]>();
    const level = build({ key: () => ({ page: 2 }), load }, { env: { ssr: true } });
    level.start(); // на сервере клиентской части нет
    await flushMicrotasks();
    expect(calls).toHaveLength(0);

    level.load();
    expect(level.face.status.value).toBe('loading');
    expect(level.tracked).toHaveLength(1);
    let ready = false;
    void levelReady(level).then(() => (ready = true));
    await flushMicrotasks();
    expect(calls.map((c) => c.key)).toEqual([{ page: 2 }]);
    expect(ready).toBe(false);
    calls[0]!.answer.resolve(['a', 'b']);
    await levelReady(level);
    expect(ready).toBe(true);
    expect(snapshotLevel(level)).toEqual({
      state: { status: 'ready', data: ['a', 'b'], error: null, refreshing: false },
      request: { key: { page: 2 }, answered: true },
    });
    level.dispose();
  });

  it('createLevel с env.ssr грузит без старта; dispose отменяет загрузку через AbortSignal', async () => {
    const { load, calls } = controlledLoad<void, string>();
    const res = createLevel(resourceLevel({ load }), { env: { ssr: true } });
    await flushMicrotasks();
    expect(calls).toHaveLength(1);
    res.dispose();
    expect(calls[0]!.signal.aborted).toBe(true);
    calls[0]!.answer.resolve('поздно');
    await flushMicrotasks(6);
    expect(res.status.value).toBe('loading');
  });

  it('без ключа первой загрузки нет: готовность не ждёт ничего', async () => {
    const { load, calls } = controlledLoad<number, string>();
    const level = build({ key: () => null, load }, { env: { ssr: true } });
    level.load();
    expect(level.tracked).toHaveLength(0);
    await levelReady(level);
    expect(calls).toHaveLength(0);
    expect(snapshotLevel(level)).toEqual({
      state: { status: 'idle', data: undefined, error: null, refreshing: false },
      request: null,
    });
    level.dispose();
  });
});

describe('resourceLevel — гидратация', () => {
  /** Снимок сервера: ключ 2 загружен. */
  const serverSnapshot = () => ({
    state: { status: 'ready', data: 'страница 2', error: null, refreshing: false },
    request: { key: { page: 2 }, answered: true },
  });

  it('тот же ключ после гидратации не грузится: данные из снимка видны до старта', async () => {
    const { load, calls } = controlledLoad<{ page: number }, string>();
    const level = build({ key: () => ({ page: 2 }), load }, { snapshot: serverSnapshot() });
    expect(level.face.state.value).toEqual(serverSnapshot().state);
    level.start();
    expect(level.tracked).toHaveLength(0);
    await levelReady(level);
    await flushMicrotasks();
    expect(calls).toHaveLength(0);
    expect(level.face.data.value).toBe('страница 2');
    expect(settleLevel(level)).toEqual([]);
    level.dispose();
  });

  it('другой ключ после гидратации грузится поверх данных из снимка', async () => {
    const { load, calls } = controlledLoad<{ page: number }, string>();
    const level = build({ key: () => ({ page: 3 }), load }, { snapshot: serverSnapshot() });
    level.start();
    expect(level.face.status.value).toBe('ready');
    expect(level.face.refreshing.value).toBe(true);
    await flushMicrotasks();
    expect(calls.map((c) => c.key)).toEqual([{ page: 3 }]);
    calls[0]!.answer.resolve('страница 3');
    await levelReady(level);
    expect(level.face.data.value).toBe('страница 3');
    level.dispose();
  });

  it('снимок без ответа (сервер не дождался) — тот же ключ догружается на клиенте', async () => {
    const { load, calls } = controlledLoad<{ page: number }, string>();
    const snapshot = {
      state: { status: 'loading', error: null, refreshing: false },
      request: { key: { page: 2 }, answered: false },
    };
    const level = build({ key: () => ({ page: 2 }), load }, { snapshot });
    level.start();
    await flushMicrotasks();
    expect(calls.map((c) => c.key)).toEqual([{ page: 2 }]);
    level.dispose();
  });

  it('снимок посреди перезапроса загруженного ключа — клиент догружает ключ', async () => {
    // Сервер загрузил ключ, перезапросил его (reload) и снял снимок, не дождавшись ответа.
    const server = controlledLoad<number, string>();
    const onServer = build({ key: () => 1, load: server.load }, { env: { ssr: true } });
    onServer.load();
    await flushMicrotasks();
    server.calls[0]!.answer.resolve('старое');
    await levelReady(onServer);
    onServer.face.reload();
    const snapshot = snapshotLevel(onServer);
    expect(snapshot).toEqual({
      state: { status: 'ready', data: 'старое', error: null, refreshing: true },
      request: { key: 1, answered: true },
    });
    onServer.dispose();

    const { load, calls } = controlledLoad<number, string>();
    const level = build({ key: () => 1, load }, { snapshot });
    expect(level.face.refreshing.value).toBe(true); // как на сервере: разметка совпадёт
    level.start();
    expect(level.tracked).toHaveLength(1);
    await flushMicrotasks();
    expect(calls.map((c) => c.key)).toEqual([1]);
    calls[0]!.answer.resolve('новое');
    await levelReady(level);
    expect(level.face.state.value).toEqual({
      status: 'ready',
      data: 'новое',
      error: null,
      refreshing: false,
    });
    expect(level.face.pending.value).toBe(false);
    level.dispose();
  });

  it('перезапрос из снимка продолжается как reload: данные ключа остаются и без keepPrevious', async () => {
    const { load, calls } = controlledLoad<number, string>();
    const level = build(
      { key: () => 1, load, keepPrevious: false },
      {
        snapshot: {
          state: { status: 'ready', data: 'старое', error: null, refreshing: true },
          request: { key: 1, answered: true },
        },
      }
    );
    level.start();
    const refreshing = { status: 'ready', data: 'старое', error: null, refreshing: true };
    expect(level.face.state.value).toEqual(refreshing);
    await flushMicrotasks();
    expect(calls.map((c) => c.key)).toEqual([1]);
    expect(level.face.state.value).toEqual(refreshing);
    // Ответ на ключ уже есть: правка — последнее слово, перезапрос отменяется, как после reload.
    level.face.mutate('правка');
    expect(calls[0]!.signal.aborted).toBe(true);
    expect(level.face.state.value).toEqual({
      status: 'ready',
      data: 'правка',
      error: null,
      refreshing: false,
    });
    expect(snapshotLevel(level).request).toEqual({ key: 1, answered: true });
    await flushMicrotasks();
    expect(calls).toHaveLength(1);
    level.dispose();
  });

  it('снимок посреди перезапроса после ошибки (loading с ответом) — ключ догружается', async () => {
    const { load, calls } = controlledLoad<number, string>();
    const level = build(
      { key: () => 1, load },
      {
        snapshot: {
          state: { status: 'loading', error: null, refreshing: false },
          request: { key: 1, answered: true },
        },
      }
    );
    level.start();
    await flushMicrotasks();
    expect(calls.map((c) => c.key)).toEqual([1]);
    calls[0]!.answer.resolve('данные');
    await levelReady(level);
    expect(level.face.status.value).toBe('ready');
    level.dispose();
  });

  it('загрузка из снимка при выключенной на клиенте загрузке опускается: не loading навсегда', async () => {
    const { load, calls } = controlledLoad<number, string>();
    const level = build(
      { key: () => 1, load, enabled: () => false },
      {
        snapshot: {
          state: { status: 'ready', data: 'старое', error: null, refreshing: true },
          request: { key: 1, answered: true },
        },
      }
    );
    level.start();
    await flushMicrotasks();
    expect(calls).toHaveLength(0);
    expect(level.face.state.value).toEqual({
      status: 'ready',
      data: 'старое',
      error: null,
      refreshing: false,
    });
    const empty = build(
      { key: () => 1, load, enabled: () => false },
      { snapshot: { state: { status: 'loading' }, request: null } }
    );
    empty.start();
    expect(empty.face.status.value).toBe('idle');
    expect(empty.face.pending.value).toBe(false);
    level.dispose();
    empty.dispose();
  });

  it('непонятное значение снимка отвергается: ресурс грузит как без снимка', async () => {
    const { load, calls } = controlledLoad<number, string>();
    const level = build(
      { key: () => 1, load, initialData: 'кэш' },
      { snapshot: { state: { status: 'готово' }, request: { key: 1 } } }
    );
    expect(level.face.state.value).toEqual({
      status: 'ready',
      data: 'кэш',
      error: null,
      refreshing: false,
    });
    const other = build({ key: () => 1, load }, { snapshot: { state: null, request: 'x' } });
    expect(other.face.status.value).toBe('idle');
    level.start();
    await flushMicrotasks();
    expect(calls.map((c) => c.key)).toEqual([1]);
    level.dispose();
    other.dispose();
  });

  it('ошибка из снимка — ответ: тот же ключ не грузится, данные и флаги — как в снимке', async () => {
    const { load, calls } = controlledLoad<number, string>();
    const level = build(
      { key: () => 1, load },
      {
        snapshot: {
          state: { status: 'error', error: 'нет сети', refreshing: 'да' },
          request: { key: 1, answered: true },
        },
      }
    );
    expect(level.face.state.value).toEqual({
      status: 'error',
      data: undefined,
      error: 'нет сети',
      refreshing: false,
    });
    level.start();
    await flushMicrotasks();
    expect(calls).toHaveLength(0);
    level.dispose();
  });

  it('живая гидратация (перемотка) пишет состояние и ключ: равный ключ не перезапрашивается', async () => {
    const key = signal({ page: 1 });
    const { load, calls } = controlledLoad<{ page: number }, string>();
    const level = build({ key: () => key.value, load });
    level.start();
    await flushMicrotasks();
    calls[0]!.answer.resolve('страница 1');
    await levelReady(level);
    const before = snapshotLevel(level, 'devtools');

    key.value = { page: 2 };
    await flushMicrotasks();
    calls[1]!.answer.resolve('страница 2');
    await level.face.settled();

    batch(() => {
      hydrateLevel(level, before);
      key.value = { page: 1 };
    });
    expect(level.face.data.value).toBe('страница 1');
    await flushMicrotasks();
    expect(calls).toHaveLength(2);
    level.dispose();
  });
});

describe('resourceLevel — команды, ожидание, выключение', () => {
  it('reload, abort, mutate трассируются под ключом уровня; settled — не команда', async () => {
    const events: CommandEvent[] = [];
    const { load, calls } = controlledLoad<void, string>();
    const level = build({ load }, { events });
    level.start();
    await flushMicrotasks();
    calls[0]!.answer.resolve('данные');
    await level.face.settled();
    level.face.reload();
    level.face.abort();
    level.face.mutate('правка');
    expect(events.filter((e) => e.phase === 'start').map((e) => [e.level, e.name, e.args])).toEqual(
      [
        ['user', 'reload', []],
        ['user', 'abort', []],
        ['user', 'mutate', ['правка']],
      ]
    );
    expect(level.face.data.value).toBe('правка');
    level.dispose();
  });

  it('settled внутри batch ждёт загрузки ключа, сменённого в том же batch', async () => {
    const id = signal(1);
    const res = resource({ key: () => id.value, load: (key) => Promise.resolve(`№${key}`) });
    await res.settled();
    let waiting!: Promise<void>;
    batch(() => {
      id.value = 2;
      waiting = res.settled();
    });
    await waiting;
    expect(res.data.value).toBe('№2');
    res.dispose();
  });

  it('ожидание уровня (ctx.settle) — промис идущей загрузки, без неё — ничего', async () => {
    const { load, calls } = controlledLoad<void, string>();
    const level = build({ load });
    expect(settleLevel(level)).toEqual([]);
    level.start();
    const [pending] = settleLevel(level);
    let done = false;
    void pending!.then(() => (done = true));
    await flushMicrotasks();
    expect(done).toBe(false);
    calls[0]!.answer.resolve('ok');
    await pending;
    expect(settleLevel(level)).toEqual([]);
    level.dispose();
  });

  it('выключение после ответа оставляет данные; включение грузит ключ заново поверх них', async () => {
    const on = signal(true);
    const { load, calls } = controlledLoad<void, string>();
    const res = resource({ load, enabled: () => on.value });
    await flushMicrotasks();
    calls[0]!.answer.resolve('данные');
    await res.settled();
    on.value = false;
    expect(res.state.value).toEqual({
      status: 'ready',
      data: 'данные',
      error: null,
      refreshing: false,
    });
    on.value = true;
    expect(res.status.value).toBe('ready');
    expect(res.refreshing.value).toBe(true);
    await flushMicrotasks();
    expect(calls).toHaveLength(2);
    res.dispose();
  });

  it('выключение во время перезапроса отменяет его: данные на месте, refreshing опущен', async () => {
    const on = signal(true);
    const { load, calls } = controlledLoad<void, string>();
    const res = resource({ load, enabled: () => on.value });
    await flushMicrotasks();
    calls[0]!.answer.resolve('данные');
    await res.settled();
    res.reload();
    await flushMicrotasks();
    on.value = false;
    expect(calls[1]!.signal.aborted).toBe(true);
    expect(res.data.value).toBe('данные');
    expect(res.refreshing.value).toBe(false);
    calls[1]!.answer.resolve('поздно');
    await flushMicrotasks(6);
    expect(res.data.value).toBe('данные');
    res.dispose();
  });

  it('пустой ключ, в отличие от выключения, сбрасывает данные и отменяет запрос', async () => {
    const id = signal<number | null>(1);
    const { load, calls } = controlledLoad<number, string>();
    const res = resource({ key: () => id.value, load });
    await flushMicrotasks();
    calls[0]!.answer.resolve('первый');
    await res.settled();
    res.reload();
    await flushMicrotasks();
    id.value = null;
    expect(calls[1]!.signal.aborted).toBe(true);
    expect(res.state.value).toEqual({
      status: 'idle',
      data: undefined,
      error: null,
      refreshing: false,
    });
    id.value = 1; // ключ вернулся — ответа на него больше нет, грузится снова
    await flushMicrotasks();
    expect(calls.map((c) => c.key)).toEqual([1, 1, 1]);
    res.dispose();

    // initialData к пустому ключу тоже не относится.
    const empty = resource({ key: () => null, load, initialData: 'кэш' });
    expect(empty.status.value).toBe('idle');
    expect(empty.data.value).toBeUndefined();
    empty.dispose();
  });

  it('выключение после ошибки сбрасывает ошибку: без данных — idle, с данными — ready', async () => {
    const on = signal(true);
    const { load, calls } = controlledLoad<void, string>();
    const res = resource({ load, enabled: () => on.value });
    await flushMicrotasks();
    calls[0]!.answer.reject('нет сети');
    await res.settled();
    expect(res.status.value).toBe('error');
    on.value = false;
    expect(res.state.value).toEqual({
      status: 'idle',
      data: undefined,
      error: null,
      refreshing: false,
    });
    on.value = true; // включение грузит ключ заново
    await flushMicrotasks();
    calls[1]!.answer.resolve('данные');
    await res.settled();
    res.reload();
    await flushMicrotasks();
    calls[2]!.answer.reject('снова нет сети');
    await res.settled();
    expect(res.status.value).toBe('error');
    on.value = false;
    expect(res.state.value).toEqual({
      status: 'ready',
      data: 'данные',
      error: null,
      refreshing: false,
    });
    res.dispose();
  });

  it('выключенная с начала загрузка оставляет initialData', async () => {
    const { load, calls } = controlledLoad<void, string>();
    const res = resource({ load, enabled: () => false, initialData: 'кэш' });
    await flushMicrotasks();
    expect(res.status.value).toBe('ready');
    expect(res.data.value).toBe('кэш');
    expect(calls).toHaveLength(0);
    res.dispose();
  });
});

describe('resourceLevel.setup — загрузка внутри другого уровня', () => {
  it('состояние и первая загрузка становятся частью уровня-хозяина', async () => {
    const { load, calls } = controlledLoad<number, string>();
    const pageLevel = defineLevel({
      id: 'test/page@1',
      setup(ctx: LevelContext<unknown>) {
        const rows = resourceLevel.setup(ctx, { key: () => 5, load });
        return { rows } as { rows: Omit<Resource<string, unknown>, 'dispose'> };
      },
    });
    const level = buildLevel(pageLevel(), { env: resolveEnv({ ssr: true }) });
    expect(calls).toHaveLength(0);
    level.load();
    await flushMicrotasks();
    expect(calls.map((c) => c.key)).toEqual([5]);
    calls[0]!.answer.resolve('строки');
    await levelReady(level);
    expect(level.face.rows.data.value).toBe('строки');
    expect(snapshotLevel(level).request).toEqual({ key: 5, answered: true });
    level.dispose();
  });

  /** Уровень с двумя загрузками: имена различают их состояние в снимке и команды в трассе. */
  const twoLoads = (load: ResourceOptions<string, string>['load']) =>
    defineLevel({
      id: 'test/two@1',
      setup(ctx: LevelContext<unknown>) {
        return {
          a: resourceLevel.setup(ctx, { name: 'a', key: () => 'A', load }),
          b: resourceLevel.setup(ctx, { name: 'b', key: () => 'B', load }),
        };
      },
    });

  it('две загрузки с именами — у каждой своё состояние в снимке и после гидратации', async () => {
    const server = controlledLoad<string, string>();
    const onServer = buildLevel(twoLoads(server.load)(), { env: resolveEnv({ ssr: true }) });
    onServer.load();
    await flushMicrotasks();
    server.calls[0]!.answer.resolve('данные A');
    server.calls[1]!.answer.resolve('данные B');
    await levelReady(onServer);
    const snapshot = snapshotLevel(onServer);
    expect(Object.keys(snapshot)).toEqual(['a.state', 'a.request', 'b.state', 'b.request']);
    expect(snapshot['a.request']).toEqual({ key: 'A', answered: true });
    onServer.dispose();

    const events: CommandEvent[] = [];
    const { load, calls } = controlledLoad<string, string>();
    const level = buildLevel(twoLoads(load)(), {
      key: 'page',
      env: resolveEnv(),
      snapshot,
      trace: commandTracer((event) => events.push(event)),
    });
    expect(level.face.a.data.value).toBe('данные A');
    expect(level.face.b.data.value).toBe('данные B');
    level.start();
    await flushMicrotasks();
    expect(calls).toHaveLength(0); // сервер уже загрузил обе
    level.face.b.reload();
    expect(events.filter((e) => e.phase === 'start').map((e) => [e.level, e.name])).toEqual([
      ['page', 'b.reload'],
    ]);
    expect(calls.map((c) => c.key)).toEqual([]);
    await flushMicrotasks();
    expect(calls.map((c) => c.key)).toEqual(['B']);
    level.dispose();
  });

  it('две загрузки уровня с одним именем или без имён — TypeError в режиме разработки', () => {
    const load = () => Promise.resolve('x');
    for (const name of [undefined, 'rows']) {
      const clash = defineLevel({
        id: 'test/clash@1',
        setup(ctx: LevelContext<unknown>) {
          resourceLevel.setup(ctx, { name, load });
          return resourceLevel.setup(ctx, { name, load });
        },
      });
      expect(() => buildLevel(clash(), { key: 'clash', env: resolveEnv() })).toThrow(
        name === undefined
          ? /уровень «clash»: вторая загрузка без имени/
          : /уровень «clash»: вторая загрузка «rows» делит снимок с первой/
      );
    }
  });

  it('в production повторное имя не проверяется', () => {
    vi.stubEnv('NODE_ENV', 'production');
    try {
      const load = () => new Promise<string>(() => {});
      const both = defineLevel({
        id: 'test/both@1',
        setup(ctx: LevelContext<unknown>) {
          return { a: resourceLevel.setup(ctx, { load }), b: resourceLevel.setup(ctx, { load }) };
        },
      });
      const level = buildLevel(both(), { env: resolveEnv() });
      // Без проверки вторая загрузка молча делит снимок с первой: проверка нужна в разработке.
      expect([...level.states.keys()]).toEqual(['state', 'request']);
      level.dispose();
    } finally {
      vi.unstubAllEnvs();
    }
  });
});
