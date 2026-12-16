// @vitest-environment happy-dom
/**
 * Язык интерфейса во Vue: `provideLanguage` и `useI18n`.
 *
 * Ручка перевода в контексте — `shallowRef`, который следует за уровнем языка: смена языка во время
 * работы (`language.set`, уровень языка приложения) перерисовывает компоненты, прочитавшие ручку,
 * когда словарь загрузился. Без провайдера — встроенный английский.
 */

import { afterEach, describe, expect, it } from 'vitest';
import { defineComponent, h, type Component } from 'vue';
import { signal } from '@preact/signals-core';
import { createApp } from '../../src/app/create-app';
import type { FormLocale } from '../../src/i18n/locale';
import { createLanguage, languageLevel } from '../../src/language/index';
import { provideApp } from '../../src/platforms/vue/app';
import { provideLanguage, useI18n } from '../../src/platforms/vue/language';
import { settle } from '../test-utils/async';
import { errorInSetup, mountVue, setupComponent, unmountAllVue } from '../test-utils/vue';

afterEach(() => {
  unmountAllVue();
});

const LOCALES: Record<string, FormLocale> = {
  ru: { code: 'ru', messages: { 'app.title': 'Профиль' } },
  en: { code: 'en', messages: { 'app.title': 'Profile' } },
};
const load = (code: string) => Promise.resolve(LOCALES[code]!);

/** Заголовок на ручке перевода из контекста; считает рендеры. */
function title(): { component: Component; renders: () => number } {
  let renders = 0;
  return {
    component: defineComponent({
      setup() {
        const i18n = useI18n();
        return () => {
          renders++;
          return h('h1', i18n.value.t('app.title', undefined, 'Title'));
        };
      },
    }),
    renders: () => renders,
  };
}

describe('provideLanguage и useI18n — язык переключается во время работы', () => {
  it('смена языка уровнем перерисовывает компоненты, прочитавшие ручку', async () => {
    const language = createLanguage({ load, initial: 'ru', detect: null, document: null });
    await settle();
    const view = title();
    const Root = defineComponent({
      setup() {
        const handle = provideLanguage(language);
        expect(handle.value).toBe(language.i18n.value);
        return () => h(view.component);
      },
    });
    const mounted = mountVue(Root);
    expect(mounted.container.textContent).toBe('Профиль');

    await language.set('en');
    await mounted.settle();
    expect(mounted.container.textContent).toBe('Profile');
    expect(view.renders()).toBe(2);

    // Подписка ручки снимается с провайдером: смена языка после размонтирования его не будит.
    mounted.unmount();
    await language.set('ru');
    expect(view.renders()).toBe(2);
    language.dispose();
  });

  it('уровень языка приложения: язык меняют вне Vue — компоненты следуют', async () => {
    const app = createApp({
      levels: () => ({
        language: languageLevel({ load, initial: 'en', detect: null, document: null }),
      }),
      start: 'manual',
    });
    const view = title();
    const Root = defineComponent({
      setup() {
        provideApp(app);
        // Свой provide компонент не видит (inject — у предков): лицо берётся у приложения.
        provideLanguage(app.language);
        return () => h(view.component);
      },
    });
    const mounted = mountVue(Root);
    await mounted.settle();
    expect(mounted.container.textContent).toBe('Profile');

    await app.language.set('ru');
    await mounted.settle();
    expect(mounted.container.textContent).toBe('Профиль');
    mounted.unmount();
    app.dispose();
  });

  it('без провайдера — встроенный английский: одна ручка на все компоненты', () => {
    const handles: unknown[] = [];
    mountVue(setupComponent(() => void handles.push(useI18n().value)));
    mountVue(setupComponent(() => void handles.push(useI18n().value)));
    expect(handles[0]).toBe(handles[1]);
    expect((handles[0] as { code: string }).code).toBe('en');
    // Вне setup контекста нет — тоже встроенный английский.
    expect(useI18n().value).toBe(handles[0]);
  });

  it('уровень другой копии ядра — FOREIGN_RUNTIME; вне области в разработке — ошибка', () => {
    const foreign = { [Symbol.for('reformer.app-level')]: true, i18n: signal(null) };
    expect((errorInSetup(() => provideLanguage(foreign as never)) as Error).message).toMatch(
      /FOREIGN_RUNTIME: provideLanguage: language: лицо уровня из другой копии/
    );
    const language = createLanguage({ load, initial: 'ru', detect: null, document: null });
    expect(() => provideLanguage(language)).toThrow(/provideLanguage вызван вне области Vue/);
    language.dispose();
  });
});
