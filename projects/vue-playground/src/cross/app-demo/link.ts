/**
 * Ссылка маршрута демо приложения.
 */
import { defineComponent, h, type PropType } from 'vue';
import type { RouteTarget } from '@reformer/core/router';
import { useApp, useLevel } from '@reformer/core/vue';
import type { DemoRouteName } from 'app-demo';

/**
 * Цель ссылки: адрес или маршрут — либо функция, которая собирает цель при отрисовке ссылки. Цели
 * вида `userTarget(app, id)` читают строку запроса маршрутизатора: собранные в отрисовке ссылки,
 * они следуют за адресом вместе с ней.
 */
export type LinkTarget = RouteTarget<DemoRouteName> | (() => RouteTarget<DemoRouteName>);

/** Клик, который браузер обрабатывает сам: не левой кнопкой или с модификатором (новая вкладка). */
const isBrowserClick = (event: MouseEvent): boolean =>
  event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey;

/**
 * Ссылка маршрута: `href` — с базой страницы (открывается и в новой вкладке), обычный клик —
 * навигация маршрутизатора без перезагрузки. Текущая — `aria-current="page"`.
 */
export const RouteLink = defineComponent({
  name: 'RouteLink',
  props: {
    to: { type: [String, Object, Function] as PropType<LinkTarget>, required: true },
    /** Активна только при точном совпадении пути. */
    exact: { type: Boolean, default: false },
    testId: { type: String, required: true },
  },
  setup(props, { slots }) {
    const app = useApp();
    // `href` и `isActive` — функции лица: их вызов в отрисовке подписывает ссылку на адрес.
    const router = useLevel(app.router);
    return () => {
      const target = typeof props.to === 'function' ? props.to() : props.to;
      return h(
        'a',
        {
          href: router.href(target),
          'data-testid': props.testId,
          'aria-current': router.isActive(target, { exact: props.exact }) ? 'page' : undefined,
          class: 'demo-link',
          onClick: (event: MouseEvent) => {
            if (isBrowserClick(event)) return;
            event.preventDefault();
            void app.router.navigate(target);
          },
        },
        slots.default?.()
      );
    };
  },
});
