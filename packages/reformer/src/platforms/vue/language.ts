/**
 * Язык интерфейса в дереве компонентов Vue: ручка перевода как `shallowRef`, которая следует за
 * уровнем языка.
 *
 * `provideLanguage(language)` кладёт в контекст ссылку на ручку показанного языка
 * (`language.i18n`): смена языка во время работы (`language.set('en')`, поле модели, к которому
 * привязан уровень) меняет ссылку, и компоненты, прочитавшие её в рендере, перерисовываются.
 *
 * @module platforms/vue/language
 */

import {
  hasInjectionContext,
  inject,
  provide,
  shallowRef,
  type InjectionKey,
  type ShallowRef,
} from 'vue';
import type { ReadonlySignal } from '@preact/signals-core';
// Значения рантайма — голым спецификатором входа ядра: мост не делит чанков с рантаймом.
import { assertOwnRuntime } from '@reformer/core/app';
import { DEFAULT_LOCALE, createI18n } from '@reformer/core/i18n';
import type { I18nHandle } from '../../i18n/translator';
import { scopedSignalRef } from './signals';

/** Ключ контекста языка; через `Symbol.for` — общий для копий моста. */
const LANGUAGE_KEY = Symbol.for('reformer.vue.language') as InjectionKey<
  Readonly<ShallowRef<I18nHandle>>
>;

/** Ручка «провайдера нет»: встроенный английский. Заводится при первом запросе. */
let builtin: Readonly<ShallowRef<I18nHandle>> | undefined;

/**
 * Язык интерфейса для поддерева: ручка перевода показанного языка как `shallowRef`. Вызывается в
 * `setup`.
 *
 * Ссылка следует за уровнем языка: смена языка во время работы — `language.set('en')` или запись в
 * поле модели, к которому привязан уровень, — меняет ручку, когда словарь загрузился, и компоненты,
 * прочитавшие её в рендере ({@link useI18n}), перерисовываются. Пока новый язык грузится, на экране
 * прежний. На сервере ссылка — ручка языка на момент рендера.
 *
 * @param language - Уровень языка: `app.language`, `createLanguage(...)` или любое лицо с сигналом
 *   `i18n`.
 * @returns Та же ссылка, что получат потомки.
 * @throws LevelError `FOREIGN_RUNTIME` — уровень другой копии ядра.
 * @throws Error — в разработке, если вызван вне области Vue.
 *
 * @example
 * ```ts
 * import { defineComponent, h } from 'vue';
 * import { provideLanguage, useApp, useI18n } from '@reformer/core/vue';
 *
 * const Root = defineComponent({
 *   setup() {
 *     provideLanguage(useApp().language);
 *     return () => h(Title);
 *   },
 * });
 *
 * const Title = defineComponent({
 *   setup() {
 *     const i18n = useI18n();
 *     return () => h('h1', i18n.value.t('app.title'));
 *   },
 * });
 * ```
 *
 * @group Vue
 */
export function provideLanguage(language: {
  readonly i18n: ReadonlySignal<I18nHandle>;
}): Readonly<ShallowRef<I18nHandle>> {
  assertOwnRuntime(language, 'provideLanguage: language');
  const handle = scopedSignalRef('provideLanguage', () => language.i18n.value);
  provide(LANGUAGE_KEY, handle);
  return handle;
}

/**
 * Ручка перевода ближайшего {@link provideLanguage} как `shallowRef`: перевод ключей приложения,
 * форматирование чисел, дат и размеров. Без провайдера — встроенный английский с пустым словарём.
 *
 * Читайте `.value` в рендере: смена языка перерисует компонент.
 *
 * @returns Ссылка только для чтения на ручку показанного языка.
 *
 * @example
 * ```ts
 * const Price = defineComponent({
 *   props: { amount: { type: Number, required: true } },
 *   setup(props) {
 *     const i18n = useI18n();
 *     return () => h('span', i18n.value.number(props.amount, { style: 'currency', currency: 'EUR' }));
 *   },
 * });
 * ```
 *
 * @group Vue
 */
export function useI18n(): Readonly<ShallowRef<I18nHandle>> {
  const provided = hasInjectionContext() ? inject(LANGUAGE_KEY, null) : null;
  return provided ?? (builtin ??= shallowRef(createI18n(DEFAULT_LOCALE)));
}
