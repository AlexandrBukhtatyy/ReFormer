/**
 * Монтирование компонентов Vue в DOM-тестах — без `@vue/test-utils`, на голом `createApp`.
 *
 * Каждый смонтированный корень запоминается: `unmountAllVue()` в `afterEach` снимает то, что тест
 * не снял сам.
 *
 * @module test-utils/vue
 */

import { createApp, defineComponent, nextTick, type Component, type Plugin } from 'vue';
import { settle } from './async';

/** Смонтированное приложение Vue. */
export interface MountedVue {
  /** Контейнер в документе. */
  readonly container: HTMLElement;
  /** Дождаться перерисовки после записи в сигнал. */
  settle(): Promise<void>;
  /** Размонтировать приложение Vue и убрать контейнер. Повторный вызов ничего не делает. */
  unmount(): void;
}

const mounted = new Set<MountedVue>();

/**
 * Смонтировать компонент в новый контейнер документа.
 *
 * @param component - Корневой компонент.
 * @param plugins - Плагины приложения Vue.
 */
export function mountVue(component: Component, plugins: readonly Plugin[] = []): MountedVue {
  const container = document.createElement('div');
  document.body.append(container);
  const vueApp = createApp(component);
  for (const plugin of plugins) vueApp.use(plugin);
  vueApp.mount(container);
  const handle: MountedVue = {
    container,
    settle: async () => {
      await settle();
      await nextTick();
    },
    unmount: () => {
      if (!mounted.delete(handle)) return;
      vueApp.unmount();
      container.remove();
    },
  };
  mounted.add(handle);
  return handle;
}

/**
 * Компонент без разметки, который исполняет `setup` теста: для проверки функций, которые
 * вызываются в `setup`.
 *
 * @param setup - Тело `setup`; возвращает рендер-функцию или ничего.
 */
export const setupComponent = (setup: () => (() => unknown) | void): Component =>
  defineComponent({ setup: () => setup() ?? (() => null) }) as Component;

/**
 * Ошибка, которую бросил код в `setup` смонтированного компонента. Ловится внутри `setup`: Vue в
 * разработке пробрасывает ошибку `setup` наружу, не вернув текущий компонент и область, — и
 * следующие тесты файла шли бы «внутри» упавшего компонента.
 *
 * @param run - Код `setup`.
 * @param wrap - Обёртка над компонентом (провайдер), по умолчанию — никакой.
 * @returns Брошенное; `undefined` — ничего не брошено.
 */
export function errorInSetup(
  run: () => void,
  wrap: (component: Component) => Component = (component) => component
): unknown {
  let error: unknown;
  mountVue(
    wrap(
      setupComponent(() => {
        try {
          run();
        } catch (caught) {
          error = caught;
        }
      })
    )
  );
  return error;
}

/** Снять всё, что смонтировал тест. */
export function unmountAllVue(): void {
  for (const handle of [...mounted]) handle.unmount();
}
