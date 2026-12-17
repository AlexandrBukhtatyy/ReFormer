/**
 * Контейнер приложения — локальные уровни (`app.create`): уровень страницы, компонента или
 * микрофронтенда в области приложения.
 *
 * Зависимости локальный уровень берёт только из уровней приложения. Запущенное приложение сразу
 * стартует новый локальный уровень (первая загрузка и `onStart`), сервер — сразу загружает. В
 * снимок локальный уровень попадает только с ключом; пока приложение со снимком не запускалось,
 * уровень с ключом читает состояние из снимка, а после старта — пока ключ снимка не взял
 * подключённый уровень. На сервере занятый ключ отдаёт подключённый уровень того же определения.
 * Снимается своим `dispose()` и вместе с приложением.
 *
 * `app.prepare` — тот же уровень в две фазы, для привязок фреймворков: сборка в рендере ничего не
 * подключает и не запускает, подключение (`attach`) — после монтирования.
 */

import { afterEach, describe, expect, it, vi } from 'vitest';
import { signal } from '@preact/signals-core';
import { createApp } from '../../src/app/create-app';
import type { AppEvent } from '../../src/app/types';
import type { LevelContext } from '../../src/levels/context';
import { defineLevel } from '../../src/levels/define-level';
import { defineToken } from '../../src/levels/token';
import { createScope } from '../../src/model/scope';

afterEach(() => {
  vi.restoreAllMocks();
});

interface Locale {
  readonly code: string;
}
const LocaleToken = defineToken<Locale>('test/locale@1');
const localeLevel = defineLevel({
  id: 'test/locale-impl@1',
  provides: LocaleToken,
  setup: (_ctx, options: { code?: string }) => ({ code: options.code ?? 'ru' }),
});

/** Уровень страницы: журнал жизни, состояние для снимка, язык из приложения. */
function pageLevel(log: string[]) {
  return defineLevel({
    id: 'test/page@1',
    deps: { locale: LocaleToken },
    setup(ctx: LevelContext<{ locale: Locale }>, options: { title?: string }) {
      const query = signal(options.title ?? '');
      ctx.state('query', query);
      log.push(`setup ${ctx.key} ${ctx.deps.locale.code}`);
      ctx.onStart(() => {
        log.push(`start ${ctx.key}`);
        return () => log.push(`stop ${ctx.key}`);
      });
      ctx.onLoad((load) => void log.push(`load ${ctx.key}${load.hydrated ? ' hydrated' : ''}`));
      ctx.onDispose(() => log.push(`dispose ${ctx.key}`));
      return {
        query,
        dispose: () => log.push(`own dispose ${ctx.key}`),
      };
    },
  });
}

describe('app.create — сборка и запуск', () => {
  it('в запущенном приложении — сразу onStart и первая загрузка; зависимости — из приложения', () => {
    const log: string[] = [];
    const app = createApp({ levels: () => ({ locale: localeLevel({ code: 'en' }) }) });
    const page = app.create(pageLevel(log)({ title: 'users' }), { key: 'users' });
    expect(log).toEqual(['setup users en', 'start users', 'load users']);
    expect(page.query.value).toBe('users');
    expect(app.inspect().levels.at(-1)).toEqual({
      key: 'users',
      id: 'test/page@1',
      provides: undefined,
      local: true,
      deps: { locale: 'locale' },
      state: ['query'],
    });
  });

  it('до старта — только сборка; старт приложения запускает и локальные уровни', () => {
    const log: string[] = [];
    const app = createApp({ levels: () => ({ locale: localeLevel() }), start: 'manual' });
    app.create(pageLevel(log)());
    // Без ключа — id определения.
    expect(log).toEqual(['setup test/page@1 ru']);
    const stop = app.start();
    expect(log.slice(1)).toEqual(['start test/page@1', 'load test/page@1']);
    stop();
    expect(log.at(-1)).toBe('stop test/page@1');
  });

  it('на сервере — первая загрузка сразу, onStart никогда', () => {
    const log: string[] = [];
    const app = createApp({ levels: () => ({ locale: localeLevel() }), env: { ssr: true } });
    app.create(pageLevel(log)(), { key: 'page' });
    expect(log).toEqual(['setup page ru', 'load page']);
  });

  it('зависимости — только из уровней приложения: другой локальный уровень не в счёт', () => {
    const app = createApp();
    app.create(localeLevel());
    expect(() => app.create(pageLevel([])())).toThrow(
      expect.objectContaining({
        code: 'MISSING_DEP',
        message: expect.stringContaining('Локальный уровень берёт зависимости только из уровней'),
      })
    );
  });

  it('setup бросил — LEVEL_SETUP_FAILED, приложение живо; onStart бросил — уровень снят', () => {
    const events: AppEvent[] = [];
    const app = createApp({
      plugins: [{ name: 'log', setup: (_app, on) => on((event) => void events.push(event)) }],
    });
    const broken = defineLevel({
      id: 'test/broken@1',
      setup: () => {
        throw new Error('сборка');
      },
    });
    expect(() => app.create(broken())).toThrow(
      expect.objectContaining({ code: 'LEVEL_SETUP_FAILED' })
    );
    const failing = defineLevel({
      id: 'test/failing@1',
      setup(ctx) {
        ctx.onStart(() => {
          throw new Error('старт');
        });
        return {};
      },
    });
    expect(() => app.create(failing(), { key: 'failing' })).toThrow('старт');
    expect(app.inspect().levels).toEqual([]);
    expect(events).toEqual([
      { type: 'level', key: 'failing', phase: 'created' },
      { type: 'level', key: 'failing', phase: 'disposed' },
    ]);
    expect(app.inspect().status).toBe('running');
  });

  it('после снятия приложения app.create — ошибка', () => {
    const app = createApp();
    app.dispose();
    expect(() => app.create(localeLevel())).toThrow('app.create: приложение снято');
    // В production — коротко: где ошибка.
    vi.stubEnv('NODE_ENV', 'production');
    try {
      expect(() => app.create(localeLevel())).toThrow(/^\[@reformer\/core\] app\.create$/);
    } finally {
      vi.unstubAllEnvs();
    }
  });
});

describe('app.create — снятие', () => {
  it('своим dispose: сначала своё dispose лица, затем уровень; события created и disposed', () => {
    const log: string[] = [];
    const events: AppEvent[] = [];
    const app = createApp({
      levels: () => ({ locale: localeLevel() }),
      plugins: [{ name: 'log', setup: (_app, on) => on((event) => void events.push(event)) }],
    });
    const page = app.create(pageLevel(log)(), { key: 'page' });
    log.length = 0;
    page.dispose();
    expect(log).toEqual(['own dispose page', 'stop page', 'dispose page']);
    expect(events).toEqual([
      { type: 'level', key: 'page', phase: 'created' },
      { type: 'level', key: 'page', phase: 'disposed' },
    ]);
    expect(app.inspect().levels.map((level) => level.key)).toEqual(['locale']);
    // Повторное снятие уровень заново не снимает и события не шлёт.
    page.dispose();
    expect(log.filter((entry) => entry === 'dispose page')).toHaveLength(1);
    expect(events).toHaveLength(2);
    // Снятый уровень не стартует и не останавливается с приложением.
    log.length = 0;
    app.dispose();
    expect(log).toEqual([]);
  });

  it('вместе с приложением — раньше уровней приложения, плагины видят снятие', () => {
    const log: string[] = [];
    const events: AppEvent[] = [];
    const tracedLocale = defineLevel({
      id: 'test/locale-impl@1',
      provides: LocaleToken,
      setup(ctx) {
        ctx.onDispose(() => log.push('dispose locale'));
        return { code: 'ru' };
      },
    });
    const app = createApp({
      levels: () => ({ locale: tracedLocale() }),
      plugins: [
        {
          name: 'log',
          setup: (_app, on) => {
            const off = on((event) => void events.push(event));
            return () => {
              log.push('plugin cleanup');
              off();
            };
          },
        },
      ],
    });
    app.create(pageLevel(log)(), { key: 'a' });
    app.create(pageLevel(log)(), { key: 'b' });
    log.length = 0;
    app.dispose();
    expect(log).toEqual([
      'stop b',
      'dispose b',
      'stop a',
      'dispose a',
      'plugin cleanup',
      'dispose locale',
    ]);
    expect(events.filter((event) => event.type === 'level' && event.phase === 'disposed')).toEqual([
      { type: 'level', key: 'b', phase: 'disposed' },
      { type: 'level', key: 'a', phase: 'disposed' },
    ]);
  });
});

describe('app.create — снимок', () => {
  it('в снимке — только локальные уровни с ключом, в разделе local', () => {
    const app = createApp({ levels: () => ({ locale: localeLevel() }) });
    app.create(pageLevel([])({ title: 'keyed' }), { key: 'users' });
    app.create(pageLevel([])({ title: 'anonymous' }));
    expect(app.snapshot()).toEqual({
      v: 1,
      model: {},
      levels: {},
      local: { users: { query: 'keyed' } },
    });
  });

  it('до старта приложения со снимком — состояние из initialState; после старта по взятому ключу — нет', () => {
    const log: string[] = [];
    const app = createApp({
      levels: () => ({ locale: localeLevel() }),
      initialState: { v: 1, local: { users: { query: 'from server' } } },
    });
    const users = app.create(pageLevel(log)(), { key: 'users' });
    const other = app.create(pageLevel(log)(), { key: 'other' });
    const anonymous = app.create(pageLevel(log)({ title: 'own' }));
    expect(users.query.value).toBe('from server');
    expect(other.query.value).toBe('');
    expect(anonymous.query.value).toBe('own');
    log.length = 0;
    app.start();
    // Загрузка уровня, собранного со снимком, знает о гидратации.
    expect(log).toEqual([
      'start users',
      'load users hydrated',
      'start other',
      'load other hydrated',
      'start test/page@1',
      'load test/page@1',
    ]);
    // Ключ снимка взят подключённым уровнем: собранный после старта с тем же ключом — уже свой.
    const late = app.create(pageLevel([])(), { key: 'users' });
    expect(late.query.value).toBe('');
  });

  it('после старта ключ снимка отдаёт состояние сервера, пока его не взял подключённый уровень', () => {
    const log: string[] = [];
    const app = createApp({
      levels: () => ({ locale: localeLevel() }),
      initialState: { v: 1, local: { users: { query: 'from server' } } },
    });
    app.start();
    // Граница Suspense гидратируется после старта; двойной рендер StrictMode собирает два
    // экземпляра — оба по снимку, подключается один.
    const dropped = app.prepare(pageLevel(log)(), { key: 'users' });
    const kept = app.prepare(pageLevel(log)(), { key: 'users' });
    expect(dropped.face.query.value).toBe('from server');
    expect(kept.face.query.value).toBe('from server');
    kept.attach();
    expect(log.slice(-2)).toEqual(['start users', 'load users hydrated']);
    // Ключ взят: следующий уровень с ним — свой; ключа нет в снимке — загрузка без гидратации.
    expect(app.prepare(pageLevel([])(), { key: 'users' }).face.query.value).toBe('');
    app.create(pageLevel(log)(), { key: 'other' });
    expect(log.at(-1)).toBe('load other');
  });

  it('живая гидратация пишет и локальные уровни с ключом', () => {
    const app = createApp({ levels: () => ({ locale: localeLevel() }) });
    const users = app.create(pageLevel([])(), { key: 'users' });
    const anonymous = app.create(pageLevel([])({ title: 'own' }));
    app.hydrate({ v: 1, local: { users: { query: 'rewound' }, ghost: { query: 'x' } } });
    expect(users.query.value).toBe('rewound');
    expect(anonymous.query.value).toBe('own');
    app.hydrate({ v: 1 });
    expect(users.query.value).toBe('rewound');
  });
});

describe('app.prepare — локальный уровень в две фазы', () => {
  /** Приложение с журналом событий плагина. */
  function appWithEvents(options: { start?: 'manual'; ssr?: boolean } = {}) {
    const events: AppEvent[] = [];
    const app = createApp({
      levels: () => ({ locale: localeLevel() }),
      plugins: [{ name: 'log', setup: (_app, on) => on((event) => void events.push(event)) }],
      start: options.start,
      env: { ssr: options.ssr ?? false },
    });
    return { app, events };
  }

  it('сборка без подключения: только setup — ни обзора, ни событий, ни старта, ни снимка', () => {
    const log: string[] = [];
    const { app, events } = appWithEvents();
    const prepared = app.prepare(pageLevel(log)({ title: 'draft' }), { key: 'page' });
    expect(log).toEqual(['setup page ru']);
    expect(prepared.face.query.value).toBe('draft');
    expect(app.inspect().levels.map((level) => level.key)).toEqual(['locale']);
    expect(app.snapshot().local).toEqual({});
    expect(events).toEqual([]);
  });

  it('attach в запущенном приложении — как create: обзор, событие, onStart; повтор — ничего', () => {
    const log: string[] = [];
    const { app, events } = appWithEvents();
    const prepared = app.prepare(pageLevel(log)(), { key: 'page' });
    prepared.attach();
    prepared.attach();
    expect(log).toEqual(['setup page ru', 'start page', 'load page']);
    expect(events).toEqual([{ type: 'level', key: 'page', phase: 'created' }]);
    expect(app.inspect().levels.map((level) => level.key)).toEqual(['locale', 'page']);
    expect(app.snapshot().local).toEqual({ page: { query: '' } });
  });

  it('до подключения уровень не держит ни приложение, ни область, в которой его собрали', () => {
    const log: string[] = [];
    const app = createApp({ levels: () => ({ locale: localeLevel() }) });
    const outer = createScope();
    outer.run(() => app.prepare(pageLevel(log)()));
    outer.dispose();
    app.dispose();
    // Неподключённый экземпляр (выброшенный двойным рендером StrictMode) никто не снимает: снимать
    // в нём нечего, и сборщик мусора забирает его целиком.
    expect(log).toEqual(['setup test/page@1 ru']);
  });

  it('attach до старта — уровень ждёт старта приложения вместе с остальными', () => {
    const log: string[] = [];
    const { app } = appWithEvents({ start: 'manual' });
    const prepared = app.prepare(pageLevel(log)());
    prepared.attach();
    expect(log).toEqual(['setup test/page@1 ru']);
    const stop = app.start();
    expect(log.slice(1)).toEqual(['start test/page@1', 'load test/page@1']);
    stop();
  });

  it('снятие до attach — только уровень: событий нет, attach после снятия ничего не делает', () => {
    const log: string[] = [];
    const { app, events } = appWithEvents();
    const prepared = app.prepare(pageLevel(log)(), { key: 'page' });
    prepared.face.dispose();
    expect(log).toEqual(['setup page ru', 'own dispose page', 'dispose page']);
    prepared.attach();
    expect(log).toHaveLength(3);
    expect(events).toEqual([]);
    expect(app.inspect().levels).toHaveLength(1);
  });

  it('снятие после attach — как у create: событие disposed, уровень уходит из обзора', () => {
    const log: string[] = [];
    const { app, events } = appWithEvents();
    const prepared = app.prepare(pageLevel(log)(), { key: 'page' });
    prepared.attach();
    prepared.face.dispose();
    expect(log.slice(-3)).toEqual(['own dispose page', 'stop page', 'dispose page']);
    expect(events.at(-1)).toEqual({ type: 'level', key: 'page', phase: 'disposed' });
    expect(app.inspect().levels.map((level) => level.key)).toEqual(['locale']);
  });

  it('на сервере — подключён сразу и грузится, attach ничего не добавляет', () => {
    const log: string[] = [];
    const { app, events } = appWithEvents({ ssr: true });
    const prepared = app.prepare(pageLevel(log)(), { key: 'page' });
    expect(log).toEqual(['setup page ru', 'load page']);
    expect(events).toEqual([{ type: 'level', key: 'page', phase: 'created' }]);
    prepared.attach();
    expect(events).toHaveLength(1);
    expect(app.snapshot().local).toEqual({ page: { query: '' } });
  });

  it('на сервере занятый ключ того же определения — подключённый уровень, без новой загрузки', () => {
    const log: string[] = [];
    const { app, events } = appWithEvents({ ssr: true });
    // Потоковый рендер повторяет приостановленный компонент с нуля: prepare с тем же ключом.
    const first = app.prepare(pageLevel(log)(), { key: 'page' });
    const retry = app.prepare(pageLevel(log)(), { key: 'page' });
    expect(retry.face).toBe(first.face);
    retry.attach();
    expect(log).toEqual(['setup page ru', 'load page']);
    expect(events).toHaveLength(1);
    // create — так же; другой ключ, уровень без ключа и другое определение — свои экземпляры.
    expect(app.create(pageLevel(log)(), { key: 'page' })).toBe(first.face);
    const other = defineLevel({ id: 'test/other@1', setup: () => ({}) });
    expect(app.create(other(), { key: 'page' })).not.toBe(first.face);
    app.create(pageLevel(log)(), { key: 'second' });
    app.create(pageLevel(log)());
    app.create(pageLevel(log)());
    expect(log.filter((line) => line.startsWith('load'))).toEqual([
      'load page',
      'load second',
      'load test/page@1',
      'load test/page@1',
    ]);
    // Снятый уровень ключ освобождает: следующий собирается заново.
    first.face.dispose();
    expect(app.prepare(pageLevel(log)(), { key: 'page' }).face).not.toBe(first.face);
    expect(log.at(-1)).toBe('load page');
  });

  it('с ключом до старта — состояние из initialState, как у create', () => {
    const app = createApp({
      levels: () => ({ locale: localeLevel() }),
      initialState: { v: 1, local: { page: { query: 'server' } } },
    });
    const prepared = app.prepare(pageLevel([])(), { key: 'page' });
    expect(prepared.face.query.value).toBe('server');
  });

  it('снятое приложение: prepare — ошибка, attach подготовленного — ничего', () => {
    const log: string[] = [];
    const app = createApp({ levels: () => ({ locale: localeLevel() }) });
    const prepared = app.prepare(pageLevel(log)());
    app.dispose();
    prepared.attach();
    expect(log).toEqual(['setup test/page@1 ru']);
    expect(() => app.prepare(pageLevel(log)())).toThrow('app.prepare: приложение снято');
  });

  it('onStart бросил при attach — уровень снят, событие disposed, ошибка всплывает', () => {
    const { app, events } = appWithEvents();
    const failing = defineLevel({
      id: 'test/failing@1',
      setup(ctx) {
        ctx.onStart(() => {
          throw new Error('старт');
        });
        return {};
      },
    });
    const prepared = app.prepare(failing());
    expect(() => prepared.attach()).toThrow('старт');
    expect(events.map((event) => event.type === 'level' && event.phase)).toEqual([
      'created',
      'disposed',
    ]);
    expect(app.inspect().levels.map((level) => level.key)).toEqual(['locale']);
  });

  it('замороженное лицо в production — исходный TypeError, собранный уровень снят', () => {
    vi.stubEnv('NODE_ENV', 'production');
    const disposed = vi.fn();
    const frozen = defineLevel({
      id: 'test/frozen@1',
      setup(ctx) {
        ctx.onDispose(disposed);
        return Object.freeze({});
      },
    });
    const app = createApp();
    expect(() => app.prepare(frozen())).toThrow(TypeError);
    expect(disposed).toHaveBeenCalledTimes(1);
    expect(app.inspect().levels).toEqual([]);
  });
});

describe('команды уровня — метка для привязок фреймворков', () => {
  it('ctx.command помечает функцию: Symbol.for(reformer.command); прочие функции лица — нет', () => {
    const counter = defineLevel({
      id: 'test/counter@1',
      setup(ctx) {
        const count = signal(0);
        return {
          count,
          add: ctx.command('add', () => ++count.value),
          twice: () => count.value * 2,
        };
      },
    });
    const app = createApp({ levels: () => ({ counter: counter() }) });
    const mark = Symbol.for('reformer.command');
    expect((app.counter.add as unknown as Record<symbol, unknown>)[mark]).toBe(true);
    expect(mark in app.counter.twice).toBe(false);
    // Метка не меняет вызов и не перечисляется.
    expect(app.counter.add()).toBe(1);
    expect(Object.keys(app.counter.add)).toEqual([]);
    // dispose, который хозяин добавляет лицу, — тоже команда: и у подготовленного уровня.
    const prepared = app.prepare(counter());
    expect((prepared.face.dispose as unknown as Record<symbol, unknown>)[mark]).toBe(true);
    expect((app.create(counter()).dispose as unknown as Record<symbol, unknown>)[mark]).toBe(true);
  });
});
