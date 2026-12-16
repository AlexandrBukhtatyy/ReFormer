/**
 * Форма как уровень приложения: `formBundleLevel(config)` — сборка `createForm` в две фазы.
 *
 * - **`setup`** (чисто): модель, `seed`, дерево схемы, уровень формы и ноды, строки массивов по
 *   текущему составу модели. Подписок на модель нет, привязок нод в узлах модели нет: экземпляр,
 *   который собрали, но не запустили (сборка на сервере, выброшенный экземпляр у хозяина, который
 *   его не регистрирует и не запускает), общей модели не касается.
 * - **`onStart`** (клиент, после монтирования): ноды занимают узлы модели, массивы следят за
 *   составом строк, подключается поведение, армируется живая проверка; на первом старте — ещё и
 *   `config.setup`. Остановка снимает это в обратном порядке, следующий старт подключает заново.
 *
 * Живую часть запускает и хук формы привязки (`useFormBundle` в React, хуки рендереров Vue и
 * Angular), если получил форму-уровень: он берёт её с лица по ключу `Symbol.for`, а не армирует
 * живую проверку сам. Запуски считаются: живая часть работает, пока её держит хоть один.
 *
 * Две фазы не спасают от второго вызова фабрики в `StrictMode`, если уровень создаёт `app.create`
 * в рендере: приложение регистрирует и запускает оба экземпляра (см. JSDoc `formBundleLevel`).
 *
 * @module form/app/form-bundle-level
 */

import { defineLevel, type LevelDef, type LevelSpec } from '../../levels/define-level';
import type { DepsMap, ResolvedDeps } from '../../levels/token';
import type { CreateFormConfig, FormBundle } from '../form-bundle';
import { stageForm } from './stage-form';

/**
 * Ключ запуска живой части на лице формы-уровня. `Symbol.for`: его находят хуки формы привязок —
 * и в пакетах рендереров, и у второй копии ядра — без импорта этого модуля.
 */
const LIVE = Symbol.for('reformer.form.live');

/**
 * Определение формы-уровня: вызов с конфигом `createForm` даёт спецификацию для
 * `app.create(spec, { key })`, привязок фреймворков или `createLevel`.
 *
 * @group Levels
 */
export interface FormBundleLevel extends Omit<
  LevelDef<FormBundle<object>, CreateFormConfig<object>>,
  'with'
> {
  /** Спецификация с конфигом — тем же, что у `createForm`. */
  <T extends object>(config: CreateFormConfig<T>): LevelSpec<FormBundle<T>>;
  /**
   * Спецификация, конфиг которой зависит от других уровней: например, модель формы — поддерево
   * модели приложения, а правила — от уровня прав.
   *
   * @param deps - Зависимости конфига: имя → токен.
   * @param config - Конфиг по лицам зависимостей.
   */
  with<E extends DepsMap, T extends object>(
    deps: E,
    config: (deps: ResolvedDeps<E>) => CreateFormConfig<T>
  ): LevelSpec<FormBundle<T>>;
}

/**
 * Форма как уровень приложения: та же сборка, что у `createForm`, в две фазы — чистый `setup` и
 * живая часть в `onStart`.
 *
 * - `setup` строит модель (или берёт переданную), выполняет `seed`, строит дерево схемы, уровень
 *   формы и ноды. На модель он не подписывается и в её узлы не пишет: сборка на сервере и
 *   экземпляр, который собрали, но не запустили, подписок не оставляют.
 * - `onStart` (только клиент) подключает поведение (его первые записи — до возврата), запускает
 *   синхронизацию строк массивов и живую проверку, а на первом старте вызывает `config.setup` —
 *   в области уровня. Остановка снимает поведение (с откатом его правок узлов), синхронизацию и
 *   живую проверку; следующий старт подключает их заново.
 * - Лицо — бандл формы ({@link FormBundle}): `form`, `model`, `render`, `submission`, `flow`,
 *   `validate`. `dispose()` снимает форму и уровень; уровень приложения снимается и с
 *   приложением.
 *
 * Пока уровень не запущен, поведения нет: первый кадр (и HTML с сервера) показывает форму без
 * его правок — без скрытия узлов, выключения полей и расчётов. Первый кадр, уже согласованный с
 * поведением, даёт `createForm`: его поведение подключается при сборке.
 *
 * Хук формы (`useFormBundle`, хуки рендереров Vue и Angular) с формой-уровнем запускает его живую
 * часть, а не армирует живую проверку сам: запуск из одного места. Запуски считаются — живая
 * часть работает, пока её держит хоть один.
 *
 * **`StrictMode` и `app.create` в рендере.** `StrictMode` разработки вызывает фабрику хука React
 * дважды и один экземпляр выбрасывает. `app.create` регистрирует в приложении оба, и приложение
 * запускает выброшенный — сразу, если оно запущено, или при следующем `app.start()`: его
 * поведение пишет в модель, ноды занимают узлы модели, а снимает его только `app.dispose()`. Две
 * фазы это снимают только у хозяина, который собирает уровень в рендере без регистрации в
 * приложении и запускает его после монтирования: выброшенный им экземпляр собран одной первой
 * фазой и ничего не держит. Без такого хозяина форму над моделью приложения в `StrictMode`
 * создают вне рендера — например, в обработчике маршрута — и снимают при уходе со страницы. В
 * production фабрика вызывается один раз, и ограничения нет.
 *
 * @param config - Конфиг `createForm`: `initial` или `model`, `schema`, `registry`, `behavior`,
 *   `validation`, `flow`, `seed`, `setup`.
 * @returns Спецификация уровня; её лицо — {@link FormBundle}.
 *
 * @example Форма над поддеревом модели приложения — создаётся вне рендера, снимается при уходе
 * ```typescript
 * import { createApp } from '@reformer/core/app';
 * import { formBundleLevel } from '@reformer/core/app/form';
 *
 * const app = createApp({ model: { profile: { name: '', email: '' } } });
 * // Обработчик маршрута страницы профиля: форма — до рендера страницы.
 * const profile = app.create(
 *   formBundleLevel({ model: app.model.profile, schema: profileSchema, behavior: profileBehavior }),
 *   { key: 'profile' }
 * );
 * // Страница рендерит готовую форму: <FormRenderer form={profile} />
 * await profile.submission.submit(saveProfile);
 * profile.dispose(); // уход со страницы
 * ```
 *
 * @group Levels
 */
export const formBundleLevel = defineLevel<FormBundle<object>, CreateFormConfig<object>>({
  id: 'reformer/form@1',
  setup(ctx, config) {
    // Донастройка — в области уровня: созданное ею снимается с уровнем.
    const { bundle, start } = stageForm(config, (built) =>
      ctx.scope.run(() => void config.setup?.(built))
    );
    // Снятие уровня (и приложения) снимает форму; хозяин добавит лицу своё dispose поверх этого.
    ctx.onDispose(bundle.dispose);
    ctx.onStart(start);
    Object.defineProperty(bundle, LIVE, { value: start });
    return bundle;
  },
}) as unknown as FormBundleLevel;
