/**
 * Адаптер контракта привязок для React: зонд на `useLevel` и `useAppLevel` под `AppProvider`,
 * монтирование `createRoot`, SSR `renderToString` и гидратация `hydrateRoot`.
 *
 * @module tests/bindings/adapters/react
 */

import { createElement, type ReactNode } from 'react';
import { createRoot, hydrateRoot, type Root } from 'react-dom/client';
import { renderToString } from 'react-dom/server';
import type { AppState } from '../../../src/app/types';
import { AppProvider, useApp } from '../../../src/platforms/react/app/app-provider';
import { useLevel } from '../../../src/platforms/react/app/use-level';
import { useAppLevel } from '../../../src/platforms/react/app/use-app-level';
import { act } from '../../test-utils/react';
import { settle } from '../../test-utils/async';
import type { BindingAdapter, MountedProbe, ProbeOptions } from '../contract/adapter';
import type { ContractApp } from '../contract/fixture';

/** Локальный уровень зонда. */
function Local({ local }: { local: NonNullable<ProbeOptions['local']> }): ReactNode {
  const face = useAppLevel(local.spec, { key: local.key });
  return createElement('span', { 'data-local': '' }, String(useLevel(face).count));
}

/** Зонд: `count` лица `app.counter` и, если задан, локальный уровень. */
function Probe({ options }: { options: ProbeOptions }): ReactNode {
  const counter = useLevel(useApp<ContractApp>().counter);
  options.onRender?.(counter.count);
  return createElement(
    'div',
    { 'data-probe': '' },
    createElement('span', { 'data-count': '' }, String(counter.count)),
    options.local ? createElement(Local, { local: options.local }) : null
  );
}

const tree = (app: AppState, options: ProbeOptions = {}) =>
  createElement(AppProvider, { app }, createElement(Probe, { options }));

/**
 * Смонтированный зонд над корнем React. Компонент локального уровня снимается новой отрисовкой
 * корня без него: провайдер и зонд того же типа остаются смонтированными.
 */
function mounted(
  container: HTMLElement,
  root: Root,
  app: AppState,
  options: ProbeOptions
): MountedProbe {
  return {
    root: container.querySelector<HTMLElement>('[data-probe]')!,
    settle: async () => {
      await act(async () => {
        await settle();
      });
    },
    unmountLocal: async () => {
      await act(async () => root.render(tree(app, { ...options, local: undefined })));
      // Локальный уровень снимается микрозадачей после размонтирования.
      await settle();
    },
    unmount: async () => {
      act(() => root.unmount());
      // Локальный уровень снимается микрозадачей после размонтирования.
      await settle();
      container.remove();
    },
  };
}

export const reactAdapter: BindingAdapter = {
  name: 'react',
  async mount(app, options = {}) {
    const container = document.createElement('div');
    document.body.append(container);
    const root = createRoot(container);
    await act(async () => root.render(tree(app, options)));
    return mounted(container, root, app, options);
  },
  ssr: {
    render: async (app) => renderToString(tree(app)),
    async hydrate(container, app, options = {}) {
      let root!: Root;
      await act(async () => {
        root = hydrateRoot(container, tree(app, options), {
          onRecoverableError: (error) => console.error('hydration mismatch', error),
        });
      });
      return mounted(container, root, app, options);
    },
  },
};
