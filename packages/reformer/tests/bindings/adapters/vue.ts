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
  shallowRef,
  type App,
  type Component,
  type PropType,
  type ShallowRef,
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

/**
 * Корень: провайдер приложения над зондом. Параметры зонда — в ссылке: без локального уровня
 * зонд перерисовывается без его компонента, а провайдер и зонд остаются.
 */
const root = (app: AppState, options: ShallowRef<ProbeOptions>): Component =>
  defineComponent({
    setup() {
      provideApp(app);
      return () => h(Probe, { options: options.value });
    },
  });

/** Смонтированный зонд над приложением Vue. */
function mounted(
  container: HTMLElement,
  vueApp: App,
  options: ShallowRef<ProbeOptions>
): MountedProbe {
  const settleAll = async (): Promise<void> => {
    await settle();
    await nextTick();
  };
  return {
    root: container.querySelector<HTMLElement>('[data-probe]')!,
    settle: settleAll,
    unmountLocal: async () => {
      options.value = { ...options.value, local: undefined };
      await nextTick();
      await settleAll();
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
  async mount(app, options = {}) {
    const container = document.createElement('div');
    document.body.append(container);
    const probeOptions = shallowRef(options);
    const vueApp = createApp(root(app, probeOptions));
    vueApp.mount(container);
    return mounted(container, vueApp, probeOptions);
  },
  ssr: {
    render: (app) => renderToString(createSSRApp(root(app, shallowRef({})))),
    async hydrate(container, app, options = {}) {
      const probeOptions = shallowRef<ProbeOptions>(options);
      const vueApp = createSSRApp(root(app, probeOptions));
      vueApp.mount(container);
      return mounted(container, vueApp, probeOptions);
    },
  },
};
