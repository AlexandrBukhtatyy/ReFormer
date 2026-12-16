/**
 * Язык для компонентов Angular: перевод показанного языка сигналом Angular.
 *
 * Уровень языка (`app.language`, `createLanguage`) меняет язык сигналом, вне Angular. Провайдер
 * отдаёт в DI его перевод (`I18nHandle`) сигналом Angular: компонент, прочитавший его в шаблоне
 * или `computed`, перерисовывается, когда новый словарь загрузился, — язык переключается во время
 * работы, без пересоздания компонентов.
 *
 * @module platforms/angular/language
 */

import {
  DestroyRef,
  InjectionToken,
  inject,
  signal,
  type Provider,
  type Signal,
} from '@angular/core';
import type { ReadonlySignal } from '@preact/signals-core';
// Значения рантайма — голым спецификатором входа ядра: мост не делит чанков с рантаймом.
import { assertOwnRuntime } from '@reformer/core/app';
import { DEFAULT_LOCALE, createI18n } from '@reformer/core/i18n';
import type { I18nHandle } from '../../i18n/translator';
import { fromCoreSignal } from './signals';

/**
 * Перевод показанного языка сигналом Angular: `inject(REFORMER_LANGUAGE)()` — текущий
 * `I18nHandle`. Задаёт его {@link provideReformerLanguage}; без провайдера — встроенный английский.
 *
 * @example
 * ```ts
 * import { REFORMER_LANGUAGE } from '@reformer/core/angular';
 *
 * @Component({ selector: 'app-greeting', template: `{{ i18n().t('greeting', undefined, 'Hello') }}` })
 * export class Greeting {
 *   protected readonly i18n = inject(REFORMER_LANGUAGE);
 * }
 * ```
 *
 * @group Angular
 */
export const REFORMER_LANGUAGE = new InjectionToken<Signal<I18nHandle>>('reformer.language', {
  providedIn: 'root',
  factory: () => signal(createI18n(DEFAULT_LOCALE)).asReadonly(),
});

/**
 * Язык приложения или поддерева компонента: перевод уровня языка в {@link REFORMER_LANGUAGE}.
 *
 * Язык переключается во время работы: `language.set('en')` меняет язык, и когда словарь
 * загрузился, компоненты, читающие перевод, перерисовываются. Пока новый язык грузится, на экране
 * прежний. Подписка на сигнал ядра живёт, пока жив инжектор провайдера (`DestroyRef`).
 *
 * Годится и для провайдеров приложения (`bootstrapApplication`, `createApplication`), и для
 * `providers` компонента — тогда язык только у его поддерева.
 *
 * @param language - Уровень языка (`app.language`, `createLanguage`) или любое лицо с сигналом
 *   `i18n`. Лицо другой копии ядра — `FOREIGN_RUNTIME`.
 * @returns Провайдер {@link REFORMER_LANGUAGE}.
 * @throws LevelError `FOREIGN_RUNTIME` — лицо другой копии ядра.
 *
 * @example
 * ```ts
 * import { provideReformerApp, provideReformerLanguage } from '@reformer/core/angular';
 *
 * const app = createDemoApp();
 *
 * bootstrapApplication(Root, {
 *   providers: [provideReformerApp(app), provideReformerLanguage(app.language)],
 * });
 *
 * app.language.set('en'); // компоненты переключатся, когда словарь загрузится
 * ```
 *
 * @group Angular
 */
export function provideReformerLanguage(language: {
  readonly i18n: ReadonlySignal<I18nHandle>;
}): Provider {
  assertOwnRuntime(language, 'provideReformerLanguage');
  return {
    provide: REFORMER_LANGUAGE,
    useFactory: (): Signal<I18nHandle> =>
      fromCoreSignal(() => language.i18n.value, inject(DestroyRef)),
  };
}
