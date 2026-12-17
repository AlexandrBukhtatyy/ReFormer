/**
 * Сборка формы в компоненте Vue: владение и доступ из дерева рендерера.
 *
 * @module renderer-vue/platform/form-bundle
 */

import { inject, markRaw, onMounted, onScopeDispose } from 'vue';
import type { FormBundle } from '@reformer/core';
import { FORM_BUNDLE } from '../context';

/** Минимум, который ожидается от сборки: живая проверка и снятие — оба необязательны. */
export interface FormBundleLike {
  validation?: { controller: { start(): () => void } };
  /** Снять сборку: поведение, подписки нод, живую проверку. */
  dispose?(): void;
}

/**
 * Ключ живой части формы-уровня (`formBundleLevel` из `@reformer/core/app/form`) на её лице.
 * `Symbol.for` — тот же ключ, что у ядра, без импорта модуля формы-уровня.
 */
const FORM_LIVE = Symbol.for('reformer.form.live');

/**
 * Живая часть сборки: у формы-уровня — её собственный запуск (поведение, синхронизация строк
 * массивов, живая проверка; со счётчиком запусков), у остальных форм — живая проверка.
 */
function startLive(bundle: FormBundleLike): (() => void) | undefined {
  const live = (bundle as { [FORM_LIVE]?: () => () => void })[FORM_LIVE];
  return live ? live() : bundle.validation?.controller.start();
}

/**
 * Собрать форму один раз на компонент и снять её вместе с ним.
 *
 * Фабрика вызывается в `setup` — один раз. Живая проверка запускается на монтировании (на сервере
 * хук монтирования не исполняется, и стратегия молчит), при снятии компонента останавливается, а
 * сборка снимается: поведение формы, подписки нод и идущие проверки не переживают компонент.
 *
 * Форму-уровень (`formBundleLevel` из `@reformer/core/app/form`) компонент держит привязкой
 * локального уровня ядра — `useAppLevel(formBundleLevel(config), { key })` из
 * `@reformer/core/vue`, а не этим хуком: в `setup` — только первая фаза, без регистрации в
 * приложении; на монтировании уровень подключается к приложению (обзор, снимок с `key`), и его
 * живую часть запускает приложение; снимается с компонентом. Лицо уровня — та же сборка, её
 * отдают рендереру как есть, не оборачивая в `ref()` и `reactive()`.
 *
 * Если фабрика этого хука вернула форму-уровень, хук на монтировании запускает её живую часть —
 * поведение, синхронизацию строк и живую проверку, — а не одну проверку. Форму, которую уже
 * запустило приложение (`app.create` в запущенном приложении), он держит вторым запуском: живая
 * часть подключена один раз.
 *
 * Сборка помечается `markRaw`: реактивность Vue не оборачивает её в прокси, даже если она попадёт
 * в `ref()` или `reactive()`. Ядро сопоставляет ноды и ручки модели по ссылке.
 *
 * @param factory - Фабрика сборки, обычно `() => createForm({…})`. Сборкой владеет компонент,
 *   поэтому фабрика собирает НОВУЮ форму, а не отдаёт чужую, живущую дольше него.
 * @returns Сборка — одна на время жизни компонента.
 *
 * @example
 * ```ts
 * setup() {
 *   const bundle = useFormBundle(() => createForm({ schema, registry, initial }));
 *   return () => h(FormRenderer, { form: bundle });
 * }
 * ```
 */
export function useFormBundle<B extends FormBundleLike>(factory: () => B): B {
  const bundle = markRaw(factory() as B & object) as B;
  let stop: (() => void) | undefined;
  onMounted(() => {
    stop = startLive(bundle);
  });
  onScopeDispose(() => {
    stop?.();
    bundle.dispose?.();
  });
  return bundle;
}

/**
 * Сборка формы, внутри которой отрисован компонент; `null` — компонент стоит вне рендерера.
 * Компонент реестра берёт отсюда форму и отправку: `bundle.form.reset()`,
 * `bundle.submission.submit(handler)`.
 *
 * @typeParam T - Форма данных модели.
 */
export function useFormBundleContext<T = unknown>(): FormBundle<T> | null {
  return inject(FORM_BUNDLE, null) as FormBundle<T> | null;
}
