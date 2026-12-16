// @vitest-environment happy-dom
/**
 * Контракт привязки React к приложению `createApp` (`tests/bindings/contract`): `AppProvider`,
 * `useLevel`, `useAppLevel`, `hydrateRoot`. Вторая часть — одно приложение в двух корнях React
 * сразу, как хост и ремоут микрофронтенда.
 */

import { createElement, type ReactNode } from 'react';
import { createRoot, hydrateRoot, type Root } from 'react-dom/client';
import { renderToString } from 'react-dom/server';
import type { AppState } from '../../src/app/types';
import { AppProvider, useApp } from '../../src/platforms/react/app/app-provider';
import { useLevel } from '../../src/platforms/react/app/use-level';
import { useAppLevel } from '../../src/platforms/react/app/use-app-level';
import { act } from '../test-utils/react';
import { settle } from '../test-utils/async';
import type { BindingAdapter, MountedProbe, ProbeOptions } from './contract/adapter';
import type { ContractApp } from './contract/fixture';
import { describeBindingContract, describeSharedAppContract } from './contract/scenarios';

/** Локальный уровень зонда. */
function Local({ local }: { local: NonNullable<ProbeOptions['local']> }): ReactNode {
  const face = useAppLevel(local.spec, { key: local.key });
  return createElement('span', { 'data-local': String(useLevel(face).count) });
}

/** Зонд: `count` лица `app.counter` и, если задан, локальный уровень. */
function Probe({ options }: { options: ProbeOptions }): ReactNode {
  const counter = useLevel(useApp<ContractApp>().counter);
  return createElement(
    'div',
    { 'data-probe': '', 'data-count': String(counter.count) },
    options.local ? createElement(Local, { local: options.local }) : null
  );
}

const tree = (app: AppState, options: ProbeOptions = {}) =>
  createElement(AppProvider, { app }, createElement(Probe, { options }));

/** Смонтированный зонд над корнем React. */
function mounted(container: HTMLElement, root: Root): MountedProbe {
  return {
    root: container.querySelector<HTMLElement>('[data-probe]')!,
    settle: async () => {
      await act(async () => {
        await settle();
      });
    },
    unmount: async () => {
      act(() => root.unmount());
      // Локальный уровень снимается микрозадачей после размонтирования.
      await settle();
      container.remove();
    },
  };
}

const reactAdapter: BindingAdapter = {
  name: 'react',
  async mount(app, options) {
    const container = document.createElement('div');
    document.body.append(container);
    const root = createRoot(container);
    await act(async () => root.render(tree(app, options)));
    return mounted(container, root);
  },
  ssr: {
    render: async (app) => renderToString(tree(app)),
    async hydrate(container, app) {
      let root!: Root;
      await act(async () => {
        root = hydrateRoot(container, tree(app), {
          onRecoverableError: (error) => console.error('hydration mismatch', error),
        });
      });
      return mounted(container, root);
    },
  },
};

describeBindingContract(reactAdapter);
// Хост и ремоут на React: два корня, одно приложение.
describeSharedAppContract([reactAdapter, { ...reactAdapter, name: 'react (ремоут)' }]);
