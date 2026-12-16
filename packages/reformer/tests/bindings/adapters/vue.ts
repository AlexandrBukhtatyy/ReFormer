/**
 * Адаптер контракта привязок для Vue: зонд на `useLevel` и `useAppLevel` под `provideApp`,
 * монтирование `createApp`, SSR `renderToString` и гидратация `createSSRApp(...).mount()`.
 *
 * @module tests/bindings/adapters/vue
 */

import {
  createApp,
  createSSRApp,
  defineComponent,
  h,
  nextTick,
  type App,
  type Component,
  type PropType,
} from 'vue';
import { renderToString } from 'vue/server-renderer';
import type { AppState } from '../../../src/app/types';
import { provideApp, useApp, useAppLevel } from '../../../src/platforms/vue/app';
import { useLevel } from '../../../src/platforms/vue/use-level';
import { settle } from '../../test-utils/async';
import type { BindingAdapter, MountedProbe, ProbeOptions } from '../contract/adapter';
import type { ContractApp } from '../contract/fixture';

type LocalOptions = NonNullable<ProbeOptions['local']>;

/** Локальный уровень зонда. */
const Local = defineComponent({
  props: { local: { type: Object as PropType<LocalOptions>, required: true } },
  setup(props) {
    const { count } = useLevel(useAppLevel(props.local.spec, { key: props.local.key }));
    return () => h('span', { 'data-local': '' }, String(count.value));
  },
});

/** Зонд: `count` лица `app.counter` и, если задан, локальный уровень. */
const Probe = defineComponent({
  props: { options: { type: Object as PropType<ProbeOptions>, required: true } },
  setup(props) {
    const { count } = useLevel(useApp<ContractApp>().counter);
    return () => {
      props.options.onRender?.(count.value);
      return h('div', { 'data-probe': '' }, [
        h('span', { 'data-count': '' }, String(count.value)),
        props.options.local ? h(Local, { local: props.options.local }) : null,
      ]);
    };
  },
});

/** Корень: провайдер приложения над зондом. */
const root = (app: AppState, options: ProbeOptions = {}): Component =>
  defineComponent({
    setup() {
      provideApp(app);
      return () => h(Probe, { options });
    },
  });

/** Смонтированный зонд над приложением Vue. */
function mounted(container: HTMLElement, vueApp: App): MountedProbe {
  return {
    root: container.querySelector<HTMLElement>('[data-probe]')!,
    settle: async () => {
      await settle();
      await nextTick();
    },
    unmount: async () => {
      vueApp.unmount();
      await settle();
      container.remove();
    },
  };
}

export const vueAdapter: BindingAdapter = {
  name: 'vue',
  async mount(app, options) {
    const container = document.createElement('div');
    document.body.append(container);
    const vueApp = createApp(root(app, options));
    vueApp.mount(container);
    return mounted(container, vueApp);
  },
  ssr: {
    render: (app) => renderToString(createSSRApp(root(app))),
    async hydrate(container, app, options) {
      const vueApp = createSSRApp(root(app, options));
      vueApp.mount(container);
      return mounted(container, vueApp);
    },
  },
};
