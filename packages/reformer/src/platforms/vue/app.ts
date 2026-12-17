/**
 * Приложение `createApp` в дереве компонентов Vue: провайдер, плагин, доступ к приложению и
 * локальный уровень компонента.
 *
 * `provideApp` кладёт приложение в контекст (`provide`) и после монтирования вызывает
 * `app.start()`: со снимком сервера (`initialState`) приложение ждёт именно этого — до старта
 * значения сигналов равны серверным, и гидратация не расходится с HTML.
 *
 * **Владение.** Провайдер получает готовое приложение и не снимает его: снимает тот, кто создал
 * (модуль приложения, обработчик запроса на сервере, хост микрофронтенда). Размонтирование
 * останавливает только свой запуск: `start()` со счётчиком, поэтому несколько провайдеров одного
 * приложения и ремоуты хоста не останавливают друг другу `onStart`.
 *
 * @module platforms/vue/app
 */

import {
  getCurrentInstance,
  hasInjectionContext,
  inject,
  onMounted,
  onUnmounted,
  provide,
  type InjectionKey,
  type Plugin,
} from 'vue';
// Значения рантайма — голым спецификатором входа ядра: мост не делит чанков с рантаймом.
import { assertOwnRuntime } from '@reformer/core/app';
import type { AppApi, RegisteredApp } from '../../app/types';
import type { LevelSpec } from '../../levels/define-level';
import type { Store } from '../../model/scope';
import { canReadNodeEnvironment } from '../environment';

/**
 * Ключ контекста приложения. Через `Symbol.for`: две копии моста в одном приложении Vue (ссылка
 * воркспейса мимо `dedupe`) видят контекст друг друга.
 */
const APP_KEY = Symbol.for('reformer.vue.app') as InjectionKey<AppApi>;

/**
 * Компонент, в `setup` которого идёт вызов; вне `setup` — ошибка: хуки жизненного цикла Vue
 * зарегистрировать некуда, и уровень или запуск остались бы без снятия. Подсказка — только в
 * разработке: ветка с ней стоит у самого `throw`, и сборка приложения вырезает её целиком.
 */
function requireInstance(where: string): void {
  if (getCurrentInstance() !== null) return;
  let message = `${where}: setup`;
  if (/* @__PURE__ */ canReadNodeEnvironment() && process.env.NODE_ENV !== 'production') {
    message =
      `${where} вызван вне setup компонента: подключение после монтирования и снятие при ` +
      'размонтировании держатся на хуках жизненного цикла компонента.';
  }
  throw new Error(`[@reformer/core] ${message}`);
}

/**
 * Провайдер приложения `createApp` для поддерева: контекст для {@link useApp} и запуск после
 * монтирования. Вызывается в `setup` корневого компонента (или точки монтирования ремоута).
 *
 * - **Старт.** После монтирования (`onMounted`) — `app.start()`, при размонтировании — остановка
 *   этого запуска. Счётчик запусков переживает несколько провайдеров одного приложения.
 * - **Гидратация.** Приложение со снимком сервера стартует только здесь: первый рендер видит
 *   значения сервера, восстановление из хранилища и подписки на систему (`onStart`) — после.
 * - **Сервер.** Хуков жизненного цикла на сервере нет: приложение не стартует.
 * - **Владение.** Готовое приложение провайдер не снимает — снимает тот, кто его создал.
 * - **Граница рантайма.** Приложение другой копии ядра (ремоут вшил свою) — `FOREIGN_RUNTIME`.
 *
 * Плагин для всего приложения Vue — {@link reformerPlugin}. Значения лиц уровней — {@link useLevel},
 * локальное состояние компонента — {@link useAppLevel}.
 *
 * @param app - Приложение `createApp`.
 * @throws LevelError `FOREIGN_RUNTIME` — приложение другой копии ядра.
 * @throws Error — вне `setup` компонента.
 *
 * @example
 * ```ts
 * import { createSSRApp, defineComponent, h } from 'vue';
 * import { readSnapshot } from '@reformer/core/app';
 * import { provideApp } from '@reformer/core/vue';
 *
 * const app = createDemoApp(undefined, readSnapshot()); // со снимком — ждёт старта провайдера
 * const Root = defineComponent({
 *   setup() {
 *     provideApp(app);
 *     return () => h(Page);
 *   },
 * });
 * createSSRApp(Root).mount('#root');
 * ```
 *
 * @group Vue
 */
export function provideApp(app: AppApi): void {
  assertOwnRuntime(app, 'provideApp: app');
  requireInstance('provideApp');
  provide(APP_KEY, app);
  let stop: (() => void) | undefined;
  onMounted(() => {
    stop = app.start();
  });
  onUnmounted(() => {
    stop?.();
    stop = undefined;
  });
}

/**
 * Плагин Vue — {@link provideApp} для всего приложения Vue: контекст для {@link useApp} и запуск
 * после монтирования.
 *
 * Приложение стартует, когда `mount()` приложения Vue смонтировал (или гидратировал) дерево, и
 * останавливает свой запуск при `unmount()`. Серверный рендер (`renderToString`) приложение Vue не
 * монтирует — там старта нет. Готовое приложение плагин не снимает.
 *
 * @param app - Приложение `createApp`.
 * @returns Плагин для `vueApp.use(...)`.
 * @throws LevelError `FOREIGN_RUNTIME` — приложение другой копии ядра.
 *
 * @example
 * ```ts
 * import { createApp } from 'vue';
 * import { reformerPlugin } from '@reformer/core/vue';
 *
 * createApp(App).use(reformerPlugin(app)).mount('#root');
 * ```
 *
 * @group Vue
 */
export function reformerPlugin(app: AppApi): Plugin {
  assertOwnRuntime(app, 'reformerPlugin: app');
  return {
    install(vueApp) {
      vueApp.provide(APP_KEY, app);
      let stop: (() => void) | undefined;
      // У приложения Vue нет хука «смонтировано»: `mount()` синхронный и к возврату исполнил
      // `onMounted` всего дерева — старт сразу после него равен старту провайдера.
      const mount = vueApp.mount;
      vueApp.mount = (...args: Parameters<typeof mount>) => {
        const root = mount(...args);
        stop ??= app.start();
        return root;
      };
      vueApp.onUnmount(() => {
        stop?.();
        stop = undefined;
      });
    },
  };
}

/**
 * Приложение ближайшего {@link provideApp} (или {@link reformerPlugin}). Вызывается в `setup`.
 *
 * Тип — из регистрации: `declare module '@reformer/core/app' { interface Register { app: typeof
 * app } }`; без неё — общий `AppState`. Параметр типа — для приложения без регистрации
 * (микрофронтенд, тест): `useApp<BillingApp>()`.
 *
 * Функция не подписывает компонент на значения: значения лиц уровней — {@link useLevel}.
 *
 * @typeParam A - Тип приложения; по умолчанию — из регистрации.
 * @returns Приложение провайдера.
 * @throws Error — вне `setup` компонента под `provideApp` или `reformerPlugin`.
 *
 * @example
 * ```ts
 * declare module '@reformer/core/app' {
 *   interface Register {
 *     app: DemoApp;
 *   }
 * }
 *
 * const LanguageName = defineComponent({
 *   setup() {
 *     const { code } = useLevel(useApp().language); // DemoApp
 *     return () => h('span', code.value);
 *   },
 * });
 * ```
 *
 * @group Vue
 */
export function useApp<A = RegisteredApp>(): A {
  const app = hasInjectionContext() ? inject(APP_KEY, null) : null;
  if (app === null) {
    let message = 'useApp: provideApp';
    if (/* @__PURE__ */ canReadNodeEnvironment() && process.env.NODE_ENV !== 'production') {
      message =
        'useApp вызван вне setup компонента под provideApp(app): приложения в контексте нет. ' +
        'Вызовите provideApp(app) в setup корневого компонента или подключите ' +
        'reformerPlugin(app) — у ремоута микрофронтенда свой провайдер в его точке монтирования.';
    }
    throw new Error(`[@reformer/core] ${message}`);
  }
  return app as A;
}

/**
 * Локальный уровень приложения ближайшего провайдера, которым владеет компонент: состояние
 * страницы, виджета или ремоута микрофронтенда. Вызывается в `setup`.
 *
 * - **Две фазы.** В `setup` — только чистый `setup` уровня (`app.prepare`); после монтирования
 *   (`onMounted`) уровень подключается к приложению (обзор, снимок с `key`, события плагинов) и,
 *   если приложение запущено, стартует (`onStart`, первая загрузка).
 * - **Снятие** — при размонтировании компонента (`onUnmounted`).
 * - **Зависимости** — из уровней приложения по токенам.
 * - **Снимок.** С `key` уровень попадает в снимок, а его состояние при гидратации берётся из
 *   `initialState`.
 * - **Сервер.** Хуков жизненного цикла на сервере нет: уровень подключается сразу, начинает первую
 *   загрузку и снимается вместе с приложением (`app.dispose()` после рендера).
 *
 * Значения лица в рендере — {@link useLevel}.
 *
 * @typeParam F - Лицо уровня.
 * @param spec - Спецификация уровня: `filtersLevel(options)` или `level.with(deps, options)`.
 * @param options - `key` — ключ уровня в снимке приложения.
 * @returns Лицо уровня с `dispose()`.
 * @throws Error — вне `setup` компонента под `provideApp` или `reformerPlugin`.
 *
 * @example
 * ```ts
 * const UsersPage = defineComponent({
 *   setup() {
 *     const filters = useAppLevel(filtersLevel({ pageSize: 20 }), { key: 'users-filters' });
 *     const { query } = useLevel(filters);
 *     return () =>
 *       h('input', {
 *         value: query.value,
 *         onInput: (event: Event) => filters.setQuery((event.target as HTMLInputElement).value),
 *       });
 *   },
 * });
 * ```
 *
 * @group Vue
 */
export function useAppLevel<F extends object>(
  spec: LevelSpec<F>,
  options?: { readonly key?: string }
): Store<F> {
  const app = useApp<AppApi>();
  requireInstance('useAppLevel');
  const prepared = app.prepare(spec, options);
  onMounted(() => prepared.attach());
  onUnmounted(() => prepared.face.dispose());
  return prepared.face;
}
