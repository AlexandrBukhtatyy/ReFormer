// @vitest-environment happy-dom
/**
 * Привязка приложения `createApp` к React: `AppProvider`, `useApp`, `useLevel`, `useAppLevel`.
 *
 * - **Провайдер** кладёт приложение в контекст и запускает его после монтирования; готовое
 *   приложение не снимает — размонтирование останавливает только свой запуск (счётчик `start()`
 *   переживает `StrictMode` и несколько провайдеров). Приложение другой копии ядра —
 *   `FOREIGN_RUNTIME`.
 * - **`useLevel`** отдаёт вид лица: сигнал — значением, команда — как есть. Перерисовка — только
 *   при смене прочитанного сигнала; чтение функции лица без `ctx.command` подписывает на всё лицо.
 * - **`useAppLevel`** собирает локальный уровень в рендере только чистым `setup`, подключает и
 *   запускает его после монтирования, снимает после размонтирования. Экземпляр, выброшенный
 *   двойным рендером `StrictMode`, не подключён и не запущен.
 *
 * Гидратация (`hydrateRoot`) — в `app-hydration.dom.test.tsx`.
 */

import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  StrictMode,
  Suspense,
  createElement,
  startTransition,
  use,
  useState,
  type ReactNode,
} from 'react';
import { renderToReadableStream, renderToString } from 'react-dom/server';
import { computed, signal } from '@preact/signals-core';
import { createApp } from '../../src/app/create-app';
import type { AppState } from '../../src/app/types';
import { createLevel, defineLevel } from '../../src/levels/define-level';
import { AppProvider, useApp } from '../../src/platforms/react/app/app-provider';
import { useLevel } from '../../src/platforms/react/app/use-level';
import { useAppLevel } from '../../src/platforms/react/app/use-app-level';
import { act, cleanup, render, renderHookCounting } from '../test-utils/react';
import { settle } from '../test-utils/async';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

/** Уровень настроек: сигналы, производное, команда, функция чтения и простое поле. */
function prefLevel(log: string[] = []) {
  return defineLevel({
    id: 'test/pref@1',
    setup(ctx, options: { restore?: string }) {
      const mode = signal('light');
      const size = signal(1);
      ctx.state('mode', mode);
      ctx.onStart(() => {
        log.push('start');
        if (options.restore !== undefined) mode.value = options.restore;
        return () => log.push('stop');
      });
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

const createPrefApp = (log: string[] = [], start: 'manual' | 'auto' = 'manual') =>
  createApp({ levels: () => ({ pref: prefLevel(log)({}) }), start });

type PrefApp = ReturnType<typeof createPrefApp>;

/** Обёртка теста: провайдер приложения. */
const withApp =
  (app: object) =>
  ({ children }: { children: ReactNode }) =>
    createElement(AppProvider, { app: app as AppState }, children);

/**
 * Хук в `StrictMode` под провайдером. `StrictMode` — корень отрисовки, а не обёртка `renderHook`:
 * из обёртки `renderHook` React эффекты дважды не запускает.
 */
function renderStrict<R>(app: object, hook: () => R): { unmount(): void } {
  const Probe = (): null => (hook(), null);
  return render(
    createElement(
      StrictMode,
      null,
      createElement(AppProvider, { app: app as AppState }, createElement(Probe))
    )
  );
}

describe('AppProvider и useApp — контекст, старт, владение', () => {
  it('useApp отдаёт приложение; старт — после монтирования, размонтирование его не снимает', () => {
    const log: string[] = [];
    const app = createPrefApp(log);
    const seen: string[] = [];
    const hook = renderHookCounting(
      () => {
        const fromContext = useApp<PrefApp>();
        seen.push(fromContext.inspect().status);
        return fromContext;
      },
      { wrapper: withApp(app) }
    );
    expect(hook.result.current).toBe(app);
    // В рендере приложение ещё не запущено — значения равны серверным.
    expect(seen[0]).toBe('idle');
    expect(app.inspect().status).toBe('running');
    expect(log).toEqual(['start']);

    hook.unmount();
    expect(log).toEqual(['start', 'stop']);
    // Готовое приложение провайдер не снимает: снимает тот, кто создал.
    expect(app.inspect().status).toBe('idle');
    app.dispose();
  });

  it('StrictMode: остановка и новый старт над тем же приложением; оно живо', () => {
    const log: string[] = [];
    const app = createPrefApp(log);
    renderStrict(app, () => useApp());
    expect(log).toEqual(['start', 'stop', 'start']);
    expect(app.inspect()).toMatchObject({ status: 'running', starts: 1 });
  });

  it('два провайдера одного приложения: размонтирование одного не останавливает onStart', () => {
    const log: string[] = [];
    const app = createPrefApp(log);
    const first = render(createElement(AppProvider, { app }, 'хост'));
    const second = render(createElement(AppProvider, { app }, 'ремоут'));
    expect(app.inspect().starts).toBe(2);
    second.unmount();
    expect(log).toEqual(['start']);
    expect(app.inspect().status).toBe('running');
    first.unmount();
    expect(log).toEqual(['start', 'stop']);
  });

  it('useApp вне провайдера — ошибка с подсказкой; в production — коротко', () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const Probe = () => (useApp(), null);
    expect(() => render(createElement(Probe))).toThrow(
      /^\[@reformer\/core\] useApp вызван вне <AppProvider app=\{app\}>/
    );
    vi.stubEnv('NODE_ENV', 'production');
    expect(() => render(createElement(Probe))).toThrow(/^\[@reformer\/core\] useApp: AppProvider$/);
  });

  it('приложение другой копии ядра — FOREIGN_RUNTIME до монтирования', () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    // Метка приложения из общего реестра символов есть, а эта копия ядра его не создавала.
    const foreign = { [Symbol.for('reformer.app')]: true, start: vi.fn() };
    expect(() => render(createElement(AppProvider, { app: foreign as never }))).toThrow(
      /FOREIGN_RUNTIME: AppProvider: app: приложение из другой копии/
    );
    expect(foreign.start).not.toHaveBeenCalled();
  });

  it('на сервере: рендер по текущим значениям, приложение не стартует', () => {
    const log: string[] = [];
    const app = createApp({
      levels: () => ({ pref: prefLevel(log)({ restore: 'dark' }) }),
      env: { ssr: true },
    });
    const Mode = () => createElement('span', null, useLevel(useApp<typeof app>().pref).mode);
    const html = renderToString(createElement(AppProvider, { app }, createElement(Mode)));
    expect(html).toBe('<span>light</span>');
    expect(log).toEqual([]);
    expect(app.inspect().status).toBe('idle');
    app.dispose();
  });
});

describe('useLevel — значения лица и подписка по прочитанному', () => {
  it('сигнал — значением, команда и простое поле — как есть', () => {
    const app = createPrefApp();
    const hook = renderHookCounting(() => useLevel(app.pref), { wrapper: withApp(app) });
    const level = hook.result.current;
    expect(level.mode).toBe('light');
    expect(level.doubled).toBe(2);
    expect(level.setMode).toBe(app.pref.setMode);
    expect(level.title).toBe('настройки');
    // Вид раскладывается и перечисляется как лицо.
    expect(Object.keys(level)).toEqual(Object.keys(app.pref));
    expect({ ...level }).toMatchObject({ mode: 'light', size: 1, doubled: 2 });
  });

  it('перерисовка — только при смене прочитанного сигнала', () => {
    const app = createPrefApp();
    const hook = renderHookCounting(() => useLevel(app.pref).mode, { wrapper: withApp(app) });
    const renders = hook.renders();

    act(() => void (app.pref.size.value = 5));
    expect(hook.renders()).toBe(renders);

    act(() => void app.pref.setMode('dark'));
    expect(hook.result.current).toBe('dark');
    expect(hook.renders()).toBe(renders + 1);
  });

  it('чтение команды не подписывает; функция без ctx.command подписывает на всё лицо', () => {
    const app = createPrefApp();
    const command = renderHookCounting(() => useLevel(app.pref).setMode, {
      wrapper: withApp(app),
    });
    const reader = renderHookCounting(() => useLevel(app.pref).label('mode'), {
      wrapper: withApp(app),
    });
    const before = { command: command.renders(), reader: reader.renders() };

    act(() => void app.pref.setMode('dark'));
    expect(command.renders()).toBe(before.command);
    expect(reader.result.current).toBe('mode:dark');

    // Сигнал, который функция не читает, тоже будит: что она читает внутри, хуку не видно.
    act(() => void (app.pref.size.value = 3));
    expect(reader.renders()).toBe(before.reader + 2);
  });

  it('dispose лица — команда: чтение не подписывает ни у локального уровня, ни у createLevel', () => {
    const app = createPrefApp();
    const local = app.create(prefLevel()({}));
    const free = createLevel(prefLevel()({}));
    const hooks = [local, free].map((face) =>
      renderHookCounting(() => useLevel(face).dispose, { wrapper: withApp(app) })
    );
    expect(hooks.map((hook) => hook.result.current)).toEqual([local.dispose, free.dispose]);
    const before = hooks.map((hook) => hook.renders());
    act(() => {
      local.setMode('dark');
      free.setMode('dark');
    });
    expect(hooks.map((hook) => hook.renders())).toEqual(before);
    free.dispose();
  });

  it('вид стабилен, пока прочитанное не сменилось; другое лицо — новая подписка', () => {
    const first = createLevel(prefLevel()({}));
    const second = createLevel(prefLevel()({ restore: 'dark' }));
    const hook = renderHookCounting((face: typeof first) => useLevel(face), {
      initialProps: first,
    });
    const view = hook.result.current;
    expect(view.mode).toBe('light');
    hook.rerender(first);
    expect(hook.result.current).toBe(view);

    // Уровень вне приложения (`createLevel`) стартует сразу: restore уже применён.
    hook.rerender(second);
    expect(hook.result.current.mode).toBe('dark');
    act(() => void second.setMode('auto'));
    expect(hook.result.current.mode).toBe('auto');
    first.dispose();
    second.dispose();
  });

  it('startTransition: запись посреди рендера перехода — без разрыва между компонентами', async () => {
    // Запись в рендере — нарочно: так значение меняется между двумя читателями одного перехода.
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const level = createLevel(prefLevel()({}));
    let writeOnce = false;
    let setTick!: (tick: number) => void;
    /* eslint-disable react-hooks/globals, react-hooks/immutability -- запись в рендере нарочно */
    const Reader = ({ id }: { id: string }) => {
      const { mode } = useLevel(level);
      if (id === 'first' && writeOnce) {
        writeOnce = false;
        level.mode.value = 'torn';
      }
      return createElement('span', { id }, mode);
    };
    const Tree = () => {
      const [tick, set] = useState(0);
      setTick = set;
      return createElement(
        'div',
        null,
        String(tick),
        createElement(Reader, { id: 'first' }),
        createElement(Reader, { id: 'second' })
      );
    };
    /* eslint-enable react-hooks/globals, react-hooks/immutability */
    const { container } = render(createElement(Tree));
    await act(async () => {
      writeOnce = true;
      startTransition(() => setTick(1));
    });
    // Первый читатель отрисовался до записи, второй — после: React заметил смену снимка до коммита
    // и перерисовал переход, поэтому в DOM оба видят одно значение.
    expect(container.textContent).toBe('1torntorn');
    level.dispose();
  });

  it('лицо уровня другой копии ядра — FOREIGN_RUNTIME', () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const foreign = { [Symbol.for('reformer.app-level')]: true, mode: signal('x') };
    expect(() => renderHookCounting(() => useLevel(foreign))).toThrow(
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

  it('в рендере — только setup; после монтирования — в приложении и запущен; снятие — после', async () => {
    const log: string[] = [];
    const app = createPrefApp();
    const local: boolean[] = [];
    const hook = renderHookCounting(
      () => {
        const page = useAppLevel(pageLevel(log)({ title: 'users' }), { key: 'users' });
        local.push(app.inspect().levels.some((level) => level.key === 'users'));
        return useLevel(page).query;
      },
      { wrapper: withApp(app) }
    );
    expect(local[0]).toBe(false);
    expect(hook.result.current).toBe('users');
    expect(log).toEqual(['setup users', 'start', 'load']);
    expect(app.snapshot().local).toEqual({ users: { query: 'users' } });

    hook.unmount();
    await settle();
    expect(log.slice(3)).toEqual(['stop', 'dispose']);
    expect(app.inspect().levels.map((level) => level.key)).toEqual(['pref']);
  });

  it('StrictMode: setup дважды, подключён и запущен один экземпляр, лишний не держится', async () => {
    const log: string[] = [];
    const app = createPrefApp();
    const hook = renderStrict(app, () => useAppLevel(pageLevel(log)({ title: 'users' })));
    await settle();
    expect(log.filter((entry) => entry.startsWith('setup'))).toHaveLength(2);
    // Подключение одно: второй эффект над тем же экземпляром ничего не добавляет. Старт и остановка —
    // вместе с перезапуском приложения провайдером (StrictMode останавливает и запускает его снова).
    expect(log.filter((entry) => entry === 'start')).toHaveLength(2);
    expect(log.filter((entry) => entry === 'stop')).toHaveLength(1);
    expect(app.inspect().levels.filter((level) => level.local)).toHaveLength(1);
    expect(log).not.toContain('dispose');

    hook.unmount();
    await settle();
    expect(log.filter((entry) => entry === 'dispose')).toHaveLength(1);
    expect(app.inspect().levels.filter((level) => level.local)).toEqual([]);
  });

  it('на сервере — подключён сразу и грузится, в снимке с ключом', () => {
    const log: string[] = [];
    const app = createApp({ env: { ssr: true } });
    const Page = () => {
      const page = useAppLevel(pageLevel(log)({ title: 'ssr' }), { key: 'page' });
      return createElement('b', null, useLevel(page).query);
    };
    expect(renderToString(createElement(AppProvider, { app }, createElement(Page)))).toBe(
      '<b>ssr</b>'
    );
    expect(log).toEqual(['setup ssr', 'load']);
    expect(app.snapshot().local).toEqual({ page: { query: 'ssr' } });
    app.dispose();
    expect(log.at(-1)).toBe('dispose');
  });

  it('потоковый рендер: повтор приостановленного компонента не собирает уровень с ключом заново', async () => {
    const log: string[] = [];
    const app = createApp({ env: { ssr: true } });
    let resolve!: () => void;
    const data = new Promise<void>((done) => (resolve = done));
    const Page = () => {
      // Первый проход приостанавливается после сборки уровня; повтор начинает компонент с нуля.
      const page = useAppLevel(pageLevel(log)({ title: 'ssr' }), { key: 'page' });
      use(data);
      return createElement('b', null, useLevel(page).query);
    };
    const stream = await renderToReadableStream(
      createElement(
        AppProvider,
        { app },
        createElement(Suspense, { fallback: null }, createElement(Page))
      )
    );
    resolve();
    await stream.allReady;
    let html = '';
    const decoder = new TextDecoder();
    for await (const chunk of stream as unknown as AsyncIterable<Uint8Array>) {
      html += decoder.decode(chunk, { stream: true });
    }
    expect(html).toContain('<b>ssr</b>');
    expect(log).toEqual(['setup ssr', 'load']);
    expect(app.inspect().levels.filter((level) => level.local)).toHaveLength(1);
    app.dispose();
  });
});
