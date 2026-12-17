// @vitest-environment happy-dom
/**
 * Гидратация приложения `createApp` в React (`hydrateRoot`) без расхождений с HTML сервера.
 *
 * Сервер рисует приложение без `onStart` и отдаёт снимок; клиент собирает приложение по снимку и
 * не стартует его сам — старт делает `AppProvider` после монтирования. Поэтому первый рендер
 * гидратации видит значения сервера, а восстановление на клиенте (хранилище, система) приходит
 * следующим рендером.
 *
 * Отдельный случай — граница `Suspense`: React гидратирует её отдельным проходом, уже после
 * эффектов корня, то есть после старта приложения. Значения к этому моменту клиентские, и хук,
 * который отдаёт текущее значение как серверное, разошёлся бы с HTML — React выбросил бы разметку
 * границы и нарисовал её заново (контрольный тест на `useSignalSnapshot`). `useLevel` собирает
 * серверный снимок из значений, которые `AppProvider` запомнил перед стартом.
 */

import { afterEach, describe, expect, it, vi } from 'vitest';
import { StrictMode, Suspense, createElement, type ReactNode } from 'react';
import { hydrateRoot, type Root } from 'react-dom/client';
import { renderToString } from 'react-dom/server';
import { signal } from '@preact/signals-core';
import { createApp } from '../../src/app/create-app';
import type { AppSnapshot } from '../../src/app/types';
import { defineLevel } from '../../src/levels/define-level';
import { AppProvider, useApp } from '../../src/platforms/react/app/app-provider';
import { useLevel } from '../../src/platforms/react/app/use-level';
import { useAppLevel } from '../../src/platforms/react/app/use-app-level';
import { useSignalSnapshot } from '../../src/platforms/react/hooks/useSignalSnapshot';
import { act } from '../test-utils/react';

/** Уровень темы: на клиенте `onStart` восстанавливает выбор из хранилища. */
const modeLevel = defineLevel({
  id: 'test/mode@1',
  setup(ctx, options: { initial?: string; restored?: string }) {
    const mode = signal(options.initial ?? 'light');
    ctx.state('mode', mode);
    ctx.onStart(() => {
      if (options.restored !== undefined) mode.value = options.restored;
    });
    return { mode, set: ctx.command('set', (next: string) => (mode.value = next)) };
  },
});

const createModeApp = (options: { ssr?: boolean; initialState?: AppSnapshot } = {}) =>
  createApp({
    levels: () => ({ mode: modeLevel({ restored: 'dark' }) }),
    env: { ssr: options.ssr ?? false },
    initialState: options.initialState,
  });

type ModeApp = ReturnType<typeof createModeApp>;

/** Значение темы через `useLevel`. */
function Mode({ id }: { id: string }): ReactNode {
  return createElement('span', { id }, useLevel(useApp<ModeApp>().mode).mode);
}

/** Контроль: то же значение хуком без серверного снимка из значений до старта. */
function RawMode({ id }: { id: string }): ReactNode {
  return createElement('span', { id }, useSignalSnapshot(useApp<ModeApp>().mode.mode));
}

/** Сервер: HTML и снимок; приложение снимается после рендера. */
function serverRender(tree: (app: ModeApp) => ReactNode): { html: string; state: AppSnapshot } {
  const app = createModeApp({ ssr: true });
  const html = renderToString(createElement(AppProvider, { app }, tree(app)));
  const state = app.snapshot();
  app.dispose();
  return { html, state };
}

/** Клиент: гидратация того же дерева над HTML сервера; ошибки гидратации — в журнал. */
async function hydrate(
  html: string,
  state: AppSnapshot,
  tree: (app: ModeApp) => ReactNode
): Promise<{ app: ModeApp; container: HTMLElement; errors: unknown[]; root: Root }> {
  const container = document.createElement('div');
  container.innerHTML = html;
  document.body.append(container);
  const errors: unknown[] = [];
  vi.spyOn(console, 'error').mockImplementation((...args) => void errors.push(args));
  const app = createModeApp({ initialState: state });
  let root!: Root;
  await act(async () => {
    root = hydrateRoot(container, createElement(AppProvider, { app }, tree(app)), {
      onRecoverableError: (error) => void errors.push(error),
    });
  });
  return { app, container, errors, root };
}

const text = (container: HTMLElement, id: string) => container.querySelector(`#${id}`)?.textContent;

afterEach(() => {
  vi.restoreAllMocks();
  document.body.innerHTML = '';
});

describe('гидратация приложения — hydrateRoot без расхождений', () => {
  it('первый рендер — по снимку сервера, восстановление на клиенте — следующим рендером', async () => {
    const tree = () => createElement(Mode, { id: 'mode' });
    const { html, state } = serverRender(tree);
    expect(html).toBe('<span id="mode">light</span>');
    expect(state.levels).toEqual({ mode: { mode: 'light' } });

    const { app, container, errors, root } = await hydrate(html, state, tree);
    expect(errors).toEqual([]);
    // После монтирования провайдер запустил приложение: onStart восстановил выбор.
    expect(app.inspect().status).toBe('running');
    expect(text(container, 'mode')).toBe('dark');

    act(() => void app.mode.set('auto'));
    expect(text(container, 'mode')).toBe('auto');
    act(() => root.unmount());
    app.dispose();
  });

  it('граница Suspense, гидратированная после старта, рисует значения сервера', async () => {
    const tree = () => [
      createElement(Mode, { key: 'shell', id: 'shell' }),
      createElement(
        Suspense,
        { key: 'boundary', fallback: null },
        createElement(Mode, { id: 'boundary' })
      ),
    ];
    const { html, state } = serverRender(tree);
    expect(html).toContain('<!--$--><span id="boundary">light</span><!--/$-->');

    const { app, container, errors, root } = await hydrate(html, state, tree);
    expect(errors).toEqual([]);
    expect(text(container, 'shell')).toBe('dark');
    expect(text(container, 'boundary')).toBe('dark');
    act(() => root.unmount());
    app.dispose();
  });

  it('StrictMode и локальный уровень с ключом: без расхождений, состояние локального — из снимка', async () => {
    /** Локальный уровень страницы: начальное значение на сервере и клиенте разное. */
    function Local(): ReactNode {
      const app = useApp<ModeApp>();
      const initial = app.inspect().ssr ? 'server' : 'client';
      const local = useAppLevel(modeLevel({ initial, restored: 'local-dark' }), { key: 'local' });
      return createElement('b', { id: 'local' }, useLevel(local).mode);
    }
    const tree = () =>
      createElement(StrictMode, null, createElement(Mode, { id: 'shell' }), createElement(Local));
    const { html, state } = serverRender(tree);
    expect(html).toBe('<span id="shell">light</span><b id="local">server</b>');
    expect(state.local).toEqual({ local: { mode: 'server' } });

    const { app, container, errors, root } = await hydrate(html, state, tree);
    // Двойной рендер StrictMode собирает два локальных уровня — оба по снимку, подключён один.
    expect(errors).toEqual([]);
    expect(app.inspect().levels.filter((level) => level.local)).toHaveLength(1);
    expect(text(container, 'shell')).toBe('dark');
    expect(text(container, 'local')).toBe('local-dark');
    act(() => root.unmount());
    app.dispose();
  });

  it('локальный уровень с ключом в границе Suspense, гидратированной после старта, — из снимка', async () => {
    /** Локальный уровень страницы: начальное значение на сервере и клиенте разное. */
    function Local(): ReactNode {
      const app = useApp<ModeApp>();
      const initial = app.inspect().ssr ? 'server' : 'client';
      const local = useAppLevel(modeLevel({ initial, restored: 'local-dark' }), { key: 'local' });
      return createElement('b', { id: 'local' }, useLevel(local).mode);
    }
    const tree = () =>
      createElement(
        StrictMode,
        null,
        createElement(Mode, { id: 'shell' }),
        createElement(Suspense, { fallback: null }, createElement(Local))
      );
    const { html, state } = serverRender(tree);
    expect(html).toContain('<!--$--><b id="local">server</b><!--/$-->');
    expect(state.local).toEqual({ local: { mode: 'server' } });

    const { app, container, errors, root } = await hydrate(html, state, tree);
    // Граница гидратируется после старта приложения: ключ снимка ещё не взят подключённым
    // уровнем, поэтому уровень собран по снимку сервера, и разметка сервера не выброшена.
    expect(errors).toEqual([]);
    expect(app.inspect().levels.filter((level) => level.local)).toHaveLength(1);
    expect(text(container, 'shell')).toBe('dark');
    expect(text(container, 'local')).toBe('local-dark');
    act(() => root.unmount());
    app.dispose();
  });

  it('контроль: хук без значений до старта в той же границе расходится с HTML', async () => {
    const tree = () => [
      createElement(Mode, { key: 'shell', id: 'shell' }),
      createElement(
        Suspense,
        { key: 'boundary', fallback: null },
        createElement(RawMode, { id: 'boundary' })
      ),
    ];
    const { html, state } = serverRender(tree);

    const { app, container, errors, root } = await hydrate(html, state, tree);
    // Граница гидратируется после старта: сервер нарисовал light, клиент уже dark — React
    // выбрасывает её разметку и рисует заново. Без этого контроля тест выше ничего не доказывал бы.
    expect(errors.length).toBeGreaterThan(0);
    expect(text(container, 'boundary')).toBe('dark');
    act(() => root.unmount());
    app.dispose();
  });
});
