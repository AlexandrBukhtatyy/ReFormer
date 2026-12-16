/**
 * Форма как уровень приложения: `formBundleLevel(config)` — сборка `createForm` в две фазы.
 *
 * - **`setup`** (чисто): модель, `seed`, дерево схемы, уровень формы и ноды, строки массивов по
 *   текущему составу модели. Подписок на модель нет, привязок нод в узлах модели нет: экземпляр,
 *   который так и не запустили (второй вызов фабрики в `StrictMode`, сборка на сервере), уносит
 *   сборщик мусора, и общей модели он не касается.
 * - **`onStart`** (клиент, после монтирования): ноды занимают узлы модели, массивы следят за
 *   составом строк, подключается поведение, армируется живая проверка; на первом старте — ещё и
 *   `config.setup`. Остановка снимает это в обратном порядке, следующий старт подключает заново.
 *
 * Живую часть запускает и хук формы привязки (`useFormBundle` в React, хуки рендереров Vue и
 * Angular), если получил форму-уровень: он берёт её с лица по ключу `Symbol.for`, а не армирует
 * живую проверку сам. Запуски считаются: живая часть работает, пока её держит хоть один.
 *
 * @module form/app/form-bundle-level
 */

import { defineLevel, type LevelDef, type LevelSpec } from '../../levels/define-level';
import type { DepsMap, ResolvedDeps } from '../../levels/token';
import { stageForm, type CreateFormConfig, type FormBundle } from '../form-bundle';

/**
 * Ключ запуска живой части на лице формы-уровня. `Symbol.for`: его находят хуки формы привязок —
 * и в пакетах рендереров, и у второй копии ядра — без импорта этого модуля.
 */
const LIVE = Symbol.for('reformer.form.live');

/** Ничего не делать: остановка запуска, которого не было. */
const NOOP = (): void => {};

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
 *   формы и ноды. На модель он не подписывается и в её узлы не пишет: второй экземпляр фабрики
 *   в `StrictMode` и сборка на сервере не оставляют подписок.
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
 * Привязка, которая сама владеет локальным уровнем, собирает его в рендере, а запускает после
 * монтирования: выброшенный экземпляр собран только первой фазой. Хук формы (`useFormBundle`,
 * хуки рендереров Vue и Angular) с формой-уровнем запускает его живую часть, а не армирует живую
 * проверку сам: запуск из одного места. Запуски считаются — живая часть работает, пока её держит
 * хоть один.
 *
 * @param config - Конфиг `createForm`: `initial` или `model`, `schema`, `registry`, `behavior`,
 *   `validation`, `flow`, `seed`, `setup`.
 * @returns Спецификация уровня; её лицо — {@link FormBundle}.
 *
 * @example Форма над поддеревом модели приложения
 * ```typescript
 * import { createApp } from '@reformer/core/app';
 * import { formBundleLevel } from '@reformer/core/app/form';
 *
 * const app = createApp({ model: { profile: { name: '', email: '' } } });
 * const profile = app.create(
 *   formBundleLevel({ model: app.model.profile, schema: profileSchema, behavior: profileBehavior }),
 *   { key: 'profile' }
 * );
 * await profile.submission.submit(saveProfile);
 * profile.dispose();
 * ```
 *
 * @example Хук формы запускает живую часть сам
 * ```tsx
 * const profile = useFormBundle(() => app.create(formBundleLevel({ initial, schema })));
 * return <FormRenderer form={profile} />;
 * ```
 *
 * @group Levels
 */
export const formBundleLevel = defineLevel<FormBundle<object>, CreateFormConfig<object>>({
  id: 'reformer/form@1',
  setup(ctx, config) {
    const staged = stageForm(config);
    const { bundle } = staged;
    /** Сколько запусков держат живую часть. */
    let users = 0;
    /** Остановка живой части; `undefined` — она не запущена. */
    let stop: (() => void) | undefined;
    let configured = false;
    let released = false;

    const live = (): (() => void) => {
      if (released) return NOOP;
      if (users === 0) {
        const stopForm = staged.start();
        let stopValidation: (() => void) | undefined;
        try {
          stopValidation = bundle.validation?.controller.start();
          if (!configured) {
            // Донастройка — один раз, в области уровня: созданное ею снимается с уровнем.
            ctx.scope.run(() => void config.setup?.(bundle));
            configured = true;
          }
        } catch (error) {
          stopValidation?.();
          stopForm();
          throw error;
        }
        stop = () => {
          stopValidation?.();
          stopForm();
        };
      }
      users++;
      let done = false;
      return () => {
        if (done || released) return;
        done = true;
        if (--users > 0) return;
        const halt = stop;
        stop = undefined;
        halt?.();
      };
    };

    const disposeBundle = bundle.dispose;
    const release = (): void => {
      if (released) return;
      released = true;
      const halt = stop;
      stop = undefined;
      users = 0;
      try {
        halt?.();
      } finally {
        disposeBundle();
      }
    };
    bundle.dispose = release;
    ctx.onDispose(release);
    ctx.onStart(live);
    Object.defineProperty(bundle, LIVE, { value: live });
    return bundle;
  },
}) as unknown as FormBundleLevel;
