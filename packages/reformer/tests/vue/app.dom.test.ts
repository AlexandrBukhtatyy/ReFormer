// @vitest-environment happy-dom
/**
 * Привязка приложения `createApp` к Vue: `provideApp`, `reformerPlugin`, `useApp`, `useLevel`,
 * `useAppLevel`.
 *
 * - **Провайдер и плагин** кладут приложение в контекст и запускают его после монтирования; готовое
 *   приложение не снимают — размонтирование останавливает только свой запуск (счётчик `start()`
 *   переживает несколько провайдеров). Приложение другой копии ядра — `FOREIGN_RUNTIME`.
 * - **`useLevel`** отдаёт лицо ссылками: сигнал — `shallowRef`, заведённый при первом чтении;
 *   команда — как есть. Перерисовка — только при смене прочитанного сигнала; вызов функции лица без
 *   `ctx.command` подписывает рендер на всё лицо. Подписки снимаются с компонентом.
 * - **`useAppLevel`** собирает локальный уровень в `setup` только чистым `setup`, подключает и
 *   запускает его после монтирования, снимает при размонтировании.
 *
 * Сервер — в `ssr.test.ts`, гидратация — в контракте привязок (`tests/bindings`).
 */

import { afterEach, describe, expect, it, vi } from 'vitest';
import { createApp as createVueApp, defineComponent, effectScope, h, type Component } from 'vue';
import { computed, signal } from '@preact/signals-core';
import { createApp } from '../../src/app/create-app';
import type { AppState } from '../../src/app/types';
import { createLevel, defineLevel } from '../../src/levels/define-level';
import { provideApp, reformerPlugin, useApp, useAppLevel } from '../../src/platforms/vue/app';
import { useCoreComputed } from '../../src/platforms/vue/signals';
import { useLevel } from '../../src/platforms/vue/use-level';
import { errorInSetup, mountVue, setupComponent, unmountAllVue } from '../test-utils/vue';
import { createdEffects, liveEffects } from '../test-utils/effect-tracker';

vi.mock('@preact/signals-core', async (importOriginal) =>
  (await import('../test-utils/effect-tracker')).trackEffects(await importOriginal())
);

afterEach(() => {
  unmountAllVue();
  vi.restoreAllMocks();
});

/** Уровень настроек: сигналы, производное, команда, функция чтения и простое поле. */
function prefLevel(log: string[] = [], id = 'test/pref@1') {
  return defineLevel({
    id,
    setup(ctx) {
      const mode = signal('light');
      const size = signal(1);
      ctx.state('mode', mode);
      ctx.onStart(() => {
        log.push('start');
        return () => log.push('stop');
      });
      ctx.onDispose(() => log.push('dispose'));
      return {
        mode,
        size,
        doubled: computed(() => size.value * 2),
        setMode: ctx.command('setMode', (next: string) => (mode.value = next)),
        label: (prefix: string) => `${prefix}:${mode.value}`,
        title: 'настройки',
      };
    },
  });
}

/** Метка рантайма приложения и лиц уровней, общая для копий ядра: у лица — 'level'. */
const RUNTIME_MARK = Symbol.for('reformer.app');

const createPrefApp = (log: string[] = []) =>
  createApp({ levels: () => ({ pref: prefLevel(log)() }), start: 'manual' });

type PrefApp = ReturnType<typeof createPrefApp>;

/** Корень с провайдером приложения над `child`. */
const withApp = (app: object, child: Component): Component =>
  defineComponent({
    setup() {
      provideApp(app as AppState);
      return () => h(child);
    },
  });

/** Компонент, который считает свои рендеры. */
function counting(render: () => unknown): { component: Component; renders: () => number } {
  let renders = 0;
  return {
    component: defineComponent({
      setup: () => () => {
        renders++;
        return render();
      },
    }),
    renders: () => renders,
  };
}

describe('provideApp, reformerPlugin и useApp — контекст, старт, владение', () => {
  it('useApp отдаёт приложение; старт — после монтирования, размонтирование его не снимает', () => {
    const log: string[] = [];
    const app = createPrefApp(log);
    const seen: { app: unknown; status: string }[] = [];
    const Probe = setupComponent(() => {
      const fromContext = useApp<PrefApp>();
      seen.push({ app: fromContext, status: fromContext.inspect().status });
    });
    const mounted = mountVue(withApp(app, Probe));
    expect(seen).toEqual([{ app, status: 'idle' }]);
    expect(app.inspect()).toMatchObject({ status: 'running', starts: 1 });
    expect(log).toEqual(['start']);

    mounted.unmount();
    expect(log).toEqual(['start', 'stop']);
    // Готовое приложение провайдер не снимает: снимает тот, кто создал.
    expect(app.inspect().status).toBe('idle');
    app.dispose();
    expect(log).toEqual(['start', 'stop', 'dispose']);
  });

  it('два провайдера одного приложения: размонтирование одного не останавливает onStart', () => {
    const log: string[] = [];
    const app = createPrefApp(log);
    const host = mountVue(
      withApp(
        app,
        setupComponent(() => {})
      )
    );
    const remote = mountVue(
      withApp(
        app,
        setupComponent(() => {})
      )
    );
    expect(app.inspect().starts).toBe(2);
    remote.unmount();
    expect(log).toEqual(['start']);
    expect(app.inspect().status).toBe('running');
    host.unmount();
    expect(log).toEqual(['start', 'stop']);
  });

  it('плагин: старт после mount(), остановка при unmount(); приложение живо', () => {
    const log: string[] = [];
    const app = createPrefApp(log);
    const statuses: string[] = [];
    const Probe = setupComponent(() => void statuses.push(useApp<PrefApp>().inspect().status));
    const mounted = mountVue(Probe, [reformerPlugin(app)]);
    expect(statuses).toEqual(['idle']);
    expect(app.inspect()).toMatchObject({ status: 'running', starts: 1 });

    mounted.unmount();
    expect(log).toEqual(['start', 'stop']);
    expect(app.inspect().status).toBe('idle');
    app.dispose();
  });

  it('useApp вне провайдера и вне setup — ошибка с подсказкой; в production — коротко', () => {
    expect((errorInSetup(() => void useApp()) as Error).message).toMatch(
      /^\[@reformer\/core\] useApp вызван вне setup компонента под provideApp\(app\)/
    );
    expect(() => useApp()).toThrow(/useApp вызван вне setup/);
    vi.stubEnv('NODE_ENV', 'production');
    expect(() => useApp()).toThrow(/^\[@reformer\/core\] useApp: provideApp$/);
  });

  it('provideApp и useAppLevel вне setup компонента — ошибка: снять было бы некому', () => {
    const app = createPrefApp();
    expect(() => provideApp(app)).toThrow(/^\[@reformer\/core\] provideApp вызван вне setup/);
    // Контекст приложения Vue есть (runWithContext), а компонента нет: хуки жизни ставить некуда.
    const vueApp = createVueApp({ render: () => null }).use(reformerPlugin(app));
    expect(() => vueApp.runWithContext(() => useAppLevel(prefLevel([], 'test/page@1')()))).toThrow(
      /^\[@reformer\/core\] useAppLevel вызван вне setup/
    );
    expect(app.inspect().levels.some((level) => level.local)).toBe(false);
    vi.stubEnv('NODE_ENV', 'production');
    expect(() => provideApp(app)).toThrow(/^\[@reformer\/core\] provideApp: setup$/);
    app.dispose();
  });

  it('приложение другой копии ядра — FOREIGN_RUNTIME до монтирования', () => {
    // Метка приложения из общего реестра символов есть, а эта копия ядра его не создавала.
    const foreign = { [Symbol.for('reformer.app')]: 'app', start: vi.fn() };
    expect((errorInSetup(() => provideApp(foreign as never)) as Error).message).toMatch(
      /FOREIGN_RUNTIME: provideApp: app: приложение из другой копии/
    );
    expect(() => reformerPlugin(foreign as never)).toThrow(/FOREIGN_RUNTIME: reformerPlugin: app/);
    expect(foreign.start).not.toHaveBeenCalled();
  });
});

describe('useLevel — лицо уровня ссылками и подписка по прочитанному', () => {
  it('сигнал — ссылкой со значением, команда и простое поле — как есть', () => {
    const app = createPrefApp();
    let level!: ReturnType<typeof useLevel<PrefApp['pref']>>;
    mountVue(
      withApp(
        app,
        setupComponent(() => void (level = useLevel(app.pref)))
      )
    );
    expect(level.mode.value).toBe('light');
    expect(level.doubled.value).toBe(2);
    expect(level.setMode).toBe(app.pref.setMode);
    expect(level.title).toBe('настройки');
    // Ссылка поля одна на компонент: повторное чтение — та же ссылка.
    expect(level.mode).toBe(level.mode);
    expect(Object.keys(level)).toEqual(Object.keys(app.pref));
    expect('mode' in level).toBe(true);
    // Вид — не лицо: метки ядра на нём не видны, граница рантайма не примет его за чужое лицо.
    expect((app.pref as unknown as Record<symbol, unknown>)[RUNTIME_MARK]).toBe('level');
    expect((level as unknown as Record<symbol, unknown>)[RUNTIME_MARK]).toBeUndefined();

    level.setMode('dark');
    expect(level.mode.value).toBe('dark');
    // Вид только для чтения: запись в него — ошибка, уровень не тронут.
    expect(() => ((level as unknown as Record<string, unknown>).mode = 'x')).toThrow(TypeError);
    expect(() => delete (level as unknown as Record<string, unknown>).mode).toThrow(TypeError);
    expect(() => Object.defineProperty(level, 'mode', { value: 1 })).toThrow(TypeError);
    expect(app.pref.mode.value).toBe('dark');
  });

  it('перерисовка — только при смене прочитанного сигнала', async () => {
    const app = createPrefApp();
    let level!: ReturnType<typeof useLevel<PrefApp['pref']>>;
    const view = counting(() => h('span', level.mode.value));
    const Probe = defineComponent({
      setup() {
        level = useLevel(app.pref);
        return () => h(view.component);
      },
    });
    const mounted = mountVue(withApp(app, Probe));
    expect(view.renders()).toBe(1);

    app.pref.size.value = 5; // не прочитан
    await mounted.settle();
    expect(view.renders()).toBe(1);

    app.pref.setMode('dark');
    await mounted.settle();
    expect(view.renders()).toBe(2);
    expect(mounted.container.textContent).toBe('dark');
  });

  it('вызов функции без ctx.command подписывает рендер на всё лицо; команда — нет', async () => {
    const app = createPrefApp();
    let level!: ReturnType<typeof useLevel<PrefApp['pref']>>;
    const reader = counting(() => h('b', level.label('m')));
    const commandOnly = counting(() => h('i', typeof level.setMode));
    const Probe = defineComponent({
      setup() {
        level = useLevel(app.pref);
        return () => [h(reader.component), h(commandOnly.component)];
      },
    });
    const mounted = mountVue(withApp(app, Probe));
    // Обёртка функции стабильна; функцию лица она вызывает с текущими значениями.
    expect(level.label).toBe(level.label);
    expect(level.label).not.toBe(app.pref.label);

    app.pref.size.value = 3; // label его не читает, но вызов подписан на всё лицо
    await mounted.settle();
    expect(reader.renders()).toBe(2);
    expect(commandOnly.renders()).toBe(1);

    app.pref.setMode('dark');
    await mounted.settle();
    expect(mounted.container.querySelector('b')!.textContent).toBe('m:dark');
    expect(commandOnly.renders()).toBe(1);
  });

  it('dispose лица — команда: как есть у локального уровня и у createLevel', () => {
    const app = createPrefApp();
    const standalone = createLevel(prefLevel()());
    let local!: ReturnType<typeof useAppLevel<PrefApp['pref']>>;
    let views!: { local: { dispose: unknown }; standalone: { dispose: unknown } };
    const Probe = setupComponent(() => {
      local = useAppLevel(prefLevel([], 'test/local@1')());
      views = { local: useLevel(local), standalone: useLevel(standalone) };
    });
    mountVue(withApp(app, Probe));
    expect(views.local.dispose).toBe(local.dispose);
    expect(views.standalone.dispose).toBe(standalone.dispose);
    standalone.dispose();
  });

  it('подписки снимаются с компонентом; поле, прочитанное после снятия, — без подписки', () => {
    const app = createPrefApp();
    const live = liveEffects();
    let level!: ReturnType<typeof useLevel<PrefApp['pref']>>;
    const mounted = mountVue(
      withApp(
        app,
        setupComponent(() => {
          level = useLevel(app.pref);
          return () => h('span', `${level.mode.value} ${level.label('x')}`);
        })
      )
    );
    expect(liveEffects() - live).toBe(2); // mode и «всё лицо» для label
    mounted.unmount();
    expect(liveEffects() - live).toBe(0);

    const created = createdEffects();
    expect(level.size.value).toBe(1);
    app.pref.size.value = 2;
    expect(level.size.value).toBe(1);
    expect(level.label('y')).toBe('y:light');
    expect(createdEffects()).toBe(created);
  });

  it('вне области в разработке — ошибка; в production — работает без снятия', () => {
    const app = createPrefApp();
    expect(() => useLevel(app.pref)).toThrow(
      /^\[@reformer\/core\] useLevel вызван вне области Vue/
    );
    vi.stubEnv('NODE_ENV', 'production');
    const level = useLevel(app.pref);
    app.pref.setMode('dark');
    expect(level.mode.value).toBe('dark');
    expect(level.label('z')).toBe('z:dark');
  });

  it('лицо уровня другой копии ядра — FOREIGN_RUNTIME', () => {
    const foreign = { [Symbol.for('reformer.app')]: 'level', mode: signal('x') };
    expect(() => effectScope().run(() => useLevel(foreign))).toThrow(
      /FOREIGN_RUNTIME: useLevel: лицо уровня из другой копии/
    );
  });
});

describe('useAppLevel — локальный уровень компонента в две фазы', () => {
  /** Уровень страницы с журналом жизни. */
  function pageLevel(log: string[]) {
    return defineLevel({
      id: 'test/page@1',
      setup(ctx, options: { title: string }) {
        log.push(`setup ${options.title}`);
        const query = signal(options.title);
        ctx.state('query', query);
        ctx.onStart(() => {
          log.push('start');
          return () => log.push('stop');
        });
        ctx.onLoad(() => void log.push('load'));
        ctx.onDispose(() => log.push('dispose'));
        return { query, setQuery: ctx.command('setQuery', (next: string) => (query.value = next)) };
      },
    });
  }

  it('в setup — только setup; после монтирования — в приложении и запущен; снятие — с компонентом', () => {
    const log: string[] = [];
    const app = createPrefApp();
    const inSetup: unknown[] = [];
    let face!: { readonly query: { value: string }; setQuery(next: string): string };
    const Page = setupComponent(() => {
      face = useAppLevel(pageLevel(log)({ title: 'users' }), { key: 'users' });
      inSetup.push(app.inspect().levels.some((level) => level.local));
      const { query } = useLevel(face);
      return () => h('input', { value: query.value });
    });
    const mounted = mountVue(withApp(app, Page));
    // В setup уровень собран, но приложение о нём не знает.
    expect(inSetup).toEqual([false]);
    expect(log).toEqual(['setup users', 'start', 'load']);
    expect(app.inspect().levels.filter((level) => level.local)).toEqual([
      expect.objectContaining({ key: 'users', local: true }),
    ]);
    expect(app.snapshot().local).toEqual({ users: { query: 'users' } });

    face.setQuery('admins');
    expect(app.snapshot().local).toEqual({ users: { query: 'admins' } });

    mounted.unmount();
    expect(log).toEqual(['setup users', 'start', 'load', 'stop', 'dispose']);
    expect(app.inspect().levels.some((level) => level.local)).toBe(false);
    app.dispose();
  });

  it('приложение не запущено к подключению — уровень стартует вместе с ним', () => {
    const log: string[] = [];
    const app = createPrefApp();
    // Провайдер выше по дереву стартует приложение после потомков: подключение — раньше старта.
    const Page = setupComponent(() => void useAppLevel(pageLevel(log)({ title: 'a' })));
    mountVue(withApp(app, Page));
    expect(log).toEqual(['setup a', 'start', 'load']);
    app.dispose();
    expect(log.at(-1)).toBe('dispose');
  });
});

describe('useCoreComputed — селектор в компоненте', () => {
  it('рендер — только при смене результата', async () => {
    const app = createPrefApp();
    let length!: { readonly value: number };
    const view = counting(() => h('span', String(length.value)));
    const Probe = defineComponent({
      setup() {
        const { pref } = useApp<PrefApp>();
        length = useCoreComputed(() => pref.mode.value.length);
        return () => h(view.component);
      },
    });
    const mounted = mountVue(withApp(app, Probe));
    expect(mounted.container.textContent).toBe('5');

    app.pref.setMode('night'); // та же длина
    await mounted.settle();
    expect(view.renders()).toBe(1);

    app.pref.setMode('dark');
    await mounted.settle();
    expect(view.renders()).toBe(2);
    expect(mounted.container.textContent).toBe('4');
  });
});
