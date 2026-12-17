/**
 * Приложение `createApp` в DI Angular: провайдеры окружения и доступ к приложению.
 *
 * **Владение.** Готовый экземпляр (ремоут микрофронтенда получает его от хоста, сервер — от
 * обработчика запроса) провайдер не снимает: снимает тот, кто создал. Фабрику провайдер вызывает
 * сам — на клиенте один раз, на сервере на каждый запрос (у каждого запроса свой инжектор) — и
 * снимает результат вместе с инжектором окружения (`DestroyRef`).
 *
 * **Старт.** Только на клиенте: инициализатор приложения (`provideAppInitializer`) ставит
 * `app.start()` на после первой отрисовки (`afterNextRender`) — как `useEffect` у React: первый кадр
 * гидратации видит значения снимка сервера, а восстановление из хранилища и подписки на систему
 * (`onStart`) приходят после. Остановка запуска — в `DestroyRef`; `start()` со счётчиком, поэтому
 * размонтирование одного ремоута не останавливает `onStart` хоста и других ремоутов.
 *
 * **SSR.** На сервере (`PLATFORM_ID` — `server`) фабрика получает запрос (`REQUEST`), приложение
 * держит стабильность Angular (`PendingTasks`), пока не затихнут загрузки (`app.settled`), а снимок
 * уходит клиенту через `TransferState`. На клиенте фабрика получает его как `initialState`.
 *
 * @module platforms/angular/app
 */

import {
  ApplicationRef,
  DestroyRef,
  InjectionToken,
  Injector,
  PLATFORM_ID,
  PendingTasks,
  REQUEST,
  TransferState,
  afterNextRender,
  inject,
  makeEnvironmentProviders,
  makeStateKey,
  provideAppInitializer,
  type EnvironmentProviders,
} from '@angular/core';
// Значения рантайма — голым спецификатором входа ядра: мост не делит чанков с рантаймом.
import { assertOwnRuntime, decodeSnapshot, encodeSnapshot } from '@reformer/core/app';
import type { AppApi, AppSnapshot, RegisteredApp } from '../../app/types';
import { canReadNodeEnvironment } from '../environment';

/**
 * Приложение в инжекторе окружения. Внутренний токен: снаружи приложение берут через
 * {@link injectApp}.
 */
const REFORMER_APP = new InjectionToken<AppApi>('reformer.app');

/**
 * Предел ожидания загрузок на сервере (`provideReformerApp({ timeout })`) — его берёт и локальный
 * уровень компонента.
 */
const REFORMER_APP_TIMEOUT = new InjectionToken<number | undefined>('reformer.app-timeout');

/** Ключ снимка в `TransferState` по умолчанию. */
const DEFAULT_TRANSFER_KEY = 'reformer-app';

/**
 * Что фабрика приложения получает от провайдера.
 *
 * @group Angular
 */
export interface ReformerAppContext {
  /** Сервер: платформа Angular — серверная (`PLATFORM_ID`). Для `createApp({ env: { ssr } })`. */
  readonly ssr: boolean;
  /**
   * Запрос, который рисует сервер (`REQUEST`): cookie для хранилища, заголовки для `fetch`. На
   * клиенте и без серверного движка Angular — `null`.
   */
  readonly request: Request | null;
  /**
   * Снимок сервера из `TransferState` — для `createApp({ initialState })`. Без SSR, на сервере и с
   * `transferState: false` — `undefined`.
   */
  readonly initialState: AppSnapshot | undefined;
}

/**
 * Настройки {@link provideReformerApp}.
 *
 * @group Angular
 */
export interface ReformerAppOptions {
  /**
   * Снимок приложения через `TransferState`: сервер пишет его при сериализации состояния Angular,
   * клиент отдаёт фабрике как `initialState`. Строка — свой ключ (несколько приложений на странице);
   * `false` — снимок не переносить (ремоут микрофронтенда: снимок — забота хоста). По умолчанию —
   * ключ `'reformer-app'`.
   */
  readonly transferState?: boolean | string;
  /**
   * Предел ожидания загрузок на сервере, мс: стабильность Angular (и отрисовка ответа) ждёт
   * `app.settled({ timeout })`. Незавершённые загрузки уходят в снимок как идущие и догружаются на
   * клиенте. Не задан — ждать, пока всё не затихнет; висящая загрузка тогда держит ответ.
   */
  readonly timeout?: number;
}

/**
 * Сервер Angular: платформа `server`.
 *
 * @param injector - Инжектор вызова.
 * @internal
 */
export const isServerPlatform = (injector: Injector): boolean =>
  injector.get(PLATFORM_ID, null, { optional: true }) === 'server';

/**
 * Исполнить после первой отрисовки приложения Angular — или сразу, если приложения Angular у
 * инжектора нет (инжектор окружения без `createApplication`: рисовать там нечего).
 *
 * @param injector - Инжектор вызова: владелец ожидания.
 * @param run - Что исполнить.
 * @internal
 */
export function afterFirstRender(injector: Injector, run: () => void): void {
  if (injector.get(ApplicationRef, null, { optional: true }) === null) run();
  else afterNextRender(run, { injector });
}

/**
 * Держать стабильность приложения Angular на сервере, пока приложение не затихнет: серверный
 * движок Angular отдаёт разметку и сериализует `TransferState` только стабильного приложения.
 *
 * @param app - Приложение.
 * @param injector - Инжектор вызова.
 * @internal
 */
export function holdUntilSettled(app: AppApi, injector: Injector): void {
  const pending = injector.get(PendingTasks, null, { optional: true });
  if (pending === null) return;
  const done = pending.add();
  const timeout = injector.get(REFORMER_APP_TIMEOUT, null, { optional: true }) ?? undefined;
  // `settled` не отклоняется: ошибки загрузок уровни держат в своём состоянии.
  void app.settled({ timeout }).then(done);
}

/**
 * Провайдеры приложения `createApp` для `bootstrapApplication`, `createApplication` или
 * `createEnvironmentInjector`: готовый экземпляр или фабрика.
 *
 * - **Владение.** Готовый экземпляр провайдер не снимает — снимает тот, кто его создал (хост
 *   микрофронтенда, обработчик запроса). Фабрику провайдер вызывает сам и снимает приложение вместе
 *   с инжектором окружения.
 * - **Старт** — только на клиенте, после первой отрисовки; остановка запуска — со снятием
 *   инжектора. Счётчик `start()` переживает несколько провайдеров одного приложения (хост и ремоуты).
 * - **SSR.** На сервере фабрика вызывается на каждый запрос и получает его (`context.request`);
 *   стабильность Angular ждёт `app.settled({ timeout })`, снимок уходит клиенту через
 *   `TransferState`, и на клиенте фабрика получает его в `context.initialState`.
 * - **Граница рантайма.** Приложение другой копии ядра (ремоут вшил свою) — `FOREIGN_RUNTIME`.
 *
 * Мост рассчитан на приложения без зоны (`provideZonelessChangeDetection`): сигналы ядра доходят
 * до шаблонов через сигналы Angular. С `zone.js` он тоже работает, но ремоуту микрофронтенда зона
 * запрещена — она патчит `Promise` и таймеры всей страницы, включая хост.
 *
 * @typeParam A - Тип приложения.
 * @param appOrFactory - Готовое приложение (не снимается) или фабрика (снимается с инжектором).
 * @param options - Перенос снимка (`transferState`) и предел ожидания на сервере (`timeout`).
 * @returns Провайдеры окружения.
 * @throws LevelError `FOREIGN_RUNTIME` — приложение другой копии ядра.
 *
 * @example Приложение с SSR: фабрика на запрос, снимок через TransferState
 * ```ts
 * import { provideZonelessChangeDetection } from '@angular/core';
 * import { provideReformerApp } from '@reformer/core/angular';
 *
 * export const appConfig: ApplicationConfig = {
 *   providers: [
 *     provideZonelessChangeDetection(),
 *     provideReformerApp(
 *       ({ ssr, request, initialState }) =>
 *         createDemoApp({ ssr, storage: cookieStorage(request) }, initialState),
 *       { timeout: 2000 }
 *     ),
 *   ],
 * };
 * ```
 *
 * @example Ремоут микрофронтенда: приложение хоста, без снятия
 * ```ts
 * export async function mount(element: HTMLElement, { app }: { app: AppState }) {
 *   const appRef = await createApplication({
 *     providers: [
 *       provideZonelessChangeDetection(),
 *       provideReformerApp(app, { transferState: false }),
 *     ],
 *   });
 *   const page = createComponent(BillingPage, {
 *     environmentInjector: appRef.injector,
 *     hostElement: element,
 *   });
 *   appRef.attachView(page.hostView);
 *   return () => {
 *     page.destroy();
 *     appRef.destroy(); // свой запуск остановлен, приложение хоста живо
 *   };
 * }
 * ```
 *
 * @group Angular
 */
export function provideReformerApp<A extends AppApi>(
  appOrFactory: A | ((context: ReformerAppContext) => A),
  options: ReformerAppOptions = {}
): EnvironmentProviders {
  if (typeof appOrFactory !== 'function') assertOwnRuntime(appOrFactory, 'provideReformerApp: app');
  const { transferState = true } = options;
  const transferKey =
    transferState === false
      ? undefined
      : makeStateKey<unknown>(transferState === true ? DEFAULT_TRANSFER_KEY : transferState);

  return makeEnvironmentProviders([
    { provide: REFORMER_APP_TIMEOUT, useValue: options.timeout },
    {
      provide: REFORMER_APP,
      useFactory: (): A => {
        const ssr = isServerPlatform(inject(Injector));
        const transfer =
          transferKey === undefined ? null : inject(TransferState, { optional: true });
        let app: A;
        if (typeof appOrFactory === 'function') {
          let initialState: AppSnapshot | undefined;
          if (!ssr && transfer?.hasKey(transferKey!)) {
            initialState = decodeSnapshot(transfer.get(transferKey!, null));
            // Снимок — одной сборке: приложение, собранное заново (горячая замена), его не берёт.
            transfer.remove(transferKey!);
          }
          app = appOrFactory({
            ssr,
            request: inject(REQUEST, { optional: true }),
            initialState,
          });
          inject(DestroyRef).onDestroy(() => app.dispose());
          assertOwnRuntime(app, 'provideReformerApp: app');
        } else {
          app = appOrFactory;
        }
        if (ssr && transfer !== null) {
          // Снимок берётся при сериализации состояния Angular — когда приложение стабильно.
          transfer.onSerialize(transferKey!, () => encodeSnapshot(app.snapshot()));
        }
        return app;
      },
    },
    provideAppInitializer(() => {
      const app = inject(REFORMER_APP);
      const injector = inject(Injector);
      if (isServerPlatform(injector)) return holdUntilSettled(app, injector);
      const destroyRef = inject(DestroyRef);
      // Снятие инжектора до первой отрисовки отменяет ожидание вместе с ним: старта не будет.
      afterFirstRender(injector, () => destroyRef.onDestroy(app.start()));
    }),
  ]);
}

/**
 * Приложение из {@link provideReformerApp} ближайшего инжектора.
 *
 * Тип — из регистрации: `declare module '@reformer/core/app' { interface Register { app: typeof
 * app } }`; без неё — общий `AppState`. Параметр типа — для приложения без регистрации
 * (микрофронтенд, тест): `injectApp<BillingApp>()`.
 *
 * Значения лиц уровней в шаблоне — {@link injectLevel}: само приложение компонент на сигналы не
 * подписывает.
 *
 * @typeParam A - Тип приложения; по умолчанию — из регистрации.
 * @param options - `injector` — вне контекста внедрения.
 * @returns Приложение провайдера.
 * @throws Error — провайдера приложения нет.
 *
 * @example
 * ```ts
 * import { injectApp, injectLevel } from '@reformer/core/angular';
 *
 * @Component({ selector: 'app-language-name', template: `{{ language.code() }}` })
 * export class LanguageName {
 *   protected readonly language = injectLevel(injectApp().language); // тип — из Register
 * }
 * ```
 *
 * @group Angular
 */
export function injectApp<A = RegisteredApp>(options: { readonly injector?: Injector } = {}): A {
  const app = options.injector
    ? options.injector.get(REFORMER_APP, null, { optional: true })
    : inject(REFORMER_APP, { optional: true });
  if (app === null) {
    let message = 'injectApp: provideReformerApp';
    if (/* @__PURE__ */ canReadNodeEnvironment() && process.env.NODE_ENV !== 'production') {
      message =
        'injectApp вызван без provideReformerApp: приложения в инжекторе нет. Добавьте ' +
        'provideReformerApp(app) в провайдеры приложения — у ремоута микрофронтенда свои ' +
        'провайдеры в его точке монтирования (createApplication).';
    }
    throw new Error(`[@reformer/core] ${message}`);
  }
  return app as A;
}
