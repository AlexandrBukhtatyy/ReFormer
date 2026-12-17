/**
 * Типы контейнера приложения: состояние приложения, снимок, события плагинов, обзор.
 *
 * @module app/types
 */

import type { Store } from '../model/scope';
import type { Model, ModelApi } from '../model/types';
import type { LevelContext } from '../levels/context';
import type { LevelSpec } from '../levels/define-level';
import type { AppEnv } from '../levels/env';
import type { Token } from '../levels/token';
import type { CommandEvent } from '../levels/trace';

/**
 * Уровни приложения: ключ → спецификация (`themeLevel(options)`, `tableLevel.with(deps, …)`).
 *
 * @group App
 */
export type AppLevels = Readonly<Record<string, LevelSpec>>;

/**
 * Лица уровней по ключам.
 *
 * @typeParam L - Уровни приложения.
 * @group App
 */
export type LevelFaces<L> = {
  readonly [K in keyof L]: L[K] extends LevelSpec<infer F> ? F : never;
};

/**
 * Значения модели: из готовой модели — тип её значений, из начального объекта — он сам.
 *
 * @typeParam M - Готовая модель (`createModel(...)`) или начальный объект.
 * @group App
 */
export type ModelValueOf<M> = M extends ModelApi<infer V> ? V : M;

/**
 * Модель и лица уровней — то, что получают правила приложения (`rules`).
 *
 * @typeParam M - Значения модели.
 * @typeParam L - Уровни приложения.
 * @group App
 */
export type AppFaces<M, L> = { readonly model: Model<M> } & LevelFaces<L>;

/**
 * Снимок приложения: значения модели, состояние уровней (`ctx.state`) и локальных уровней с
 * ключом в одной точке времени. Состояние уровня, привязанное к полю модели, в снимок уровня не
 * попадает — его источник модель.
 *
 * Сервер отдаёт снимок клиенту в HTML (`serializeSnapshot`), клиент читает его (`readSnapshot`) и
 * гидратирует по нему приложение (`initialState`).
 *
 * @group App
 */
export interface AppSnapshot {
  /** Версия формата снимка. Снимок другой версии `decodeSnapshot` не читает. */
  readonly v: 1;
  /** Значения модели (`model.get()`). */
  readonly model?: unknown;
  /** Состояние уровней: ключ уровня → имя `ctx.state` → значение. Правила приложения — `app`. */
  readonly levels?: Readonly<Record<string, Readonly<Record<string, unknown>>>>;
  /** Состояние локальных уровней с ключом (`app.create(spec, { key })`). */
  readonly local?: Readonly<Record<string, Readonly<Record<string, unknown>>>>;
}

/**
 * Событие приложения для плагинов.
 *
 * - `command` — вызов команды уровня: `start`, затем `end` или `error` (см. {@link CommandEvent}).
 * - `level` — локальный уровень (`app.create`) собран (`created`) или снят (`disposed`), в том
 *   числе при снятии приложения. Уровни приложения видны в `app.inspect()`.
 * - `hydrate` — живая гидратация (`app.hydrate`) завершилась.
 * - `app` — дочернее приложение (`createApp({ parent })`) собрано (`created`) или снято
 *   (`disposed`).
 * - `child` — событие дочернего приложения: `app` — ребёнок, `event` — его событие (у внука —
 *   снова `child`). Так плагины корневого приложения (devtools) видят всё дерево.
 *
 * @group App
 */
export type AppEvent =
  | CommandEvent
  | { readonly type: 'level'; readonly key: string; readonly phase: 'created' | 'disposed' }
  | { readonly type: 'hydrate' }
  | { readonly type: 'app'; readonly app: AppState; readonly phase: 'created' | 'disposed' }
  | { readonly type: 'child'; readonly app: AppState; readonly event: AppEvent };

/**
 * Подписка плагина на события приложения.
 *
 * @param listener - Получатель событий. Исключение получателя не доходит до команды и других
 *   плагинов — оно уходит в обработчик ошибок страницы (`reportError`).
 * @returns Отписка.
 *
 * @group App
 */
export type AppEventSubscribe = (listener: (event: AppEvent) => void) => () => void;

/**
 * Плагин приложения: devtools, отмена, журнал команд.
 *
 * `setup` вызывается после сборки уровней и правил, до первой загрузки и старта — поэтому плагин
 * видит команды `onLoad` и `onStart`. Уровни приложения он находит в `app.inspect()`. Возвращённая
 * функция вызывается при снятии приложения — после снятия локальных уровней.
 *
 * @example
 * ```typescript
 * const commandLog: AppPlugin = {
 *   name: 'command-log',
 *   setup: (app, on) =>
 *     on((event) => {
 *       if (event.type === 'command' && event.phase === 'error') {
 *         console.error(`${event.level}.${event.name}`, event.args, event.error);
 *       }
 *     }), // отписка — очистка при снятии приложения
 * };
 *
 * const app = createApp({ levels, plugins: [commandLog] });
 * ```
 *
 * @group App
 */
export interface AppPlugin {
  /** Имя плагина. */
  readonly name: string;
  /**
   * Подключить плагин.
   *
   * @param app - Приложение.
   * @param on - Подписка на события; подписки снимаются вместе с приложением.
   * @returns Очистка при снятии приложения.
   */
  setup(app: AppState, on: AppEventSubscribe): void | (() => void);
}

/**
 * Уровень в обзоре приложения ({@link AppApi.inspect}).
 *
 * @group App
 */
export interface AppLevelInspection {
  /** Ключ: имя в `levels`; у локального уровня — ключ из `app.create` или `id` определения. */
  readonly key: string;
  /** `id` определения. */
  readonly id: string;
  /** Ключ абстрактного токена, который реализует уровень (`provides`). */
  readonly provides: string | undefined;
  /** Локальный уровень (`app.create`). */
  readonly local: boolean;
  /**
   * Зависимости: имя → ключ уровня, который её дал; уровень родителя — с префиксом `../` (у
   * родителя родителя — `../../`); `undefined` — необязательной нет.
   */
  readonly deps: Readonly<Record<string, string | undefined>>;
  /** Имена состояния для снимка (`ctx.state`), кроме привязанного к модели. */
  readonly state: readonly string[];
}

/**
 * Обзор приложения: жизненный цикл и уровни.
 *
 * @group App
 */
export interface AppInspection {
  /** `idle` — собрано, не запущено; `running` — запущено; `disposed` — снято. */
  readonly status: 'idle' | 'running' | 'disposed';
  /** Сколько запусков (`start()`) не остановлено. */
  readonly starts: number;
  /** Сборка на сервере. */
  readonly ssr: boolean;
  /** Собрано со снимком (`initialState`). */
  readonly hydrated: boolean;
  /** Уровни в порядке сборки, затем локальные — в порядке создания. */
  readonly levels: readonly AppLevelInspection[];
  /** Живые дочерние приложения (`createApp({ parent })`) в порядке создания. */
  readonly children: readonly AppInspection[];
}

/**
 * Локальный уровень, собранный, но ещё не подключённый к приложению ({@link AppApi.prepare}).
 *
 * @typeParam F - Лицо уровня.
 * @group App
 */
export interface PreparedLevel<F extends object> {
  /** Лицо уровня с `dispose()`: снимает уровень, подключённый или нет. */
  readonly face: Store<F>;
  /**
   * Подключить уровень к приложению: в обзор, снимок (с `key`) и события плагинов; запущенное
   * приложение сразу стартует его. Повторный вызов и вызов после снятия ничего не делают.
   */
  attach(): void;
}

/**
 * Управление приложением: готовность, снимок, гидратация, запуск, локальные уровни, обзор.
 *
 * @group App
 */
export interface AppApi {
  /**
   * Готовность: все загрузки уровней (`ctx.onLoad`, `ctx.track`), начатые к моменту чтения, и
   * добавленные, пока ждём. Не отклоняется: ошибки загрузок уровни держат в своём состоянии.
   * На сервере загрузки идут сразу после сборки, на клиенте — после первого `start()`. Каждое
   * чтение — новое ожидание.
   */
  readonly ready: Promise<void>;
  /**
   * Дождаться, пока всё затихнет: загрузки, отложенные записи модели и хуки `ctx.settle` — до 10
   * раундов (работа одного раунда может начать новую). Не отклоняется.
   *
   * С `timeout` ожидание отпускает и тогда, когда работа не затихла за `timeout` мс по часам
   * окружения (`env.clock`): висящая загрузка не вешает ответ сервера. Незавершённые загрузки
   * уходят в снимок как идущие (`status: 'loading'`) и догружаются на клиенте при старте, а
   * `dispose()` отменяет их запросы.
   *
   * @param options - `timeout` — предел ожидания, мс.
   */
  settled(options?: { readonly timeout?: number }): Promise<void>;
  /**
   * Снимок приложения.
   *
   * @param options - `for: 'ssr'` (по умолчанию) — без состояния с `ssr: false` (секреты);
   *   `'devtools'` — всё.
   */
  snapshot(options?: { readonly for?: 'ssr' | 'devtools' }): AppSnapshot;
  /**
   * Живая гидратация (перемотка в devtools): записать снимок в модель и уровни. Запись идёт с
   * флагом `ctx.replaying` (правила уровней и хранилище на неё не отвечают), в одном `batch`, а
   * отложенные записи модели выполняются до возврата. Точку отсчёта `reset()` не меняет.
   */
  hydrate(snapshot: AppSnapshot): void;
  /**
   * Запустить клиентскую часть уровней. Счётчик: первый запуск вызывает `onStart` и первую
   * загрузку уровней, последняя остановка — их очистку. Так переживаются `StrictMode` и несколько
   * провайдеров одного приложения. На сервере уровни не стартуют.
   *
   * @returns Остановка; повторный вызов ничего не делает.
   */
  start(): () => void;
  /**
   * Локальный уровень (страницы, компонента, микрофронтенда) в области приложения.
   *
   * - Зависимости — из уровней приложения, затем его родителя (`parent`), по токену.
   * - Если приложение запущено — сразу первая загрузка и `onStart`; на сервере — первая загрузка.
   * - С `key` — в снимке (раздел `local`). Состояние из `initialState` уровень берёт, пока
   *   приложение не запускалось, а после старта — если ключ снимка ещё не взял подключённый уровень:
   *   границу `Suspense` React гидратирует после старта, и уровень в ней собирается позже.
   * - На сервере ключ — одно место в снимке: уровень того же определения (`id`) с занятым ключом
   *   не собирается заново, возвращается подключённый. Так потоковый рендер, повторяющий
   *   приостановленный компонент с нуля, не загружает данные второй раз.
   * - Снимается своим `dispose()` и вместе с приложением.
   *
   * @param spec - Спецификация уровня.
   * @param options - `key` — ключ в снимке.
   */
  create<F extends object>(spec: LevelSpec<F>, options?: { readonly key?: string }): Store<F>;
  /**
   * Локальный уровень в две фазы — для привязок фреймворков, у которых компонент собирается в
   * рендере, а монтируется позже (`useAppLevel` в React).
   *
   * - `prepare` выполняет чистый `setup`: уровень собран, но приложение о нём не знает — его нет в
   *   обзоре, снимке и событиях, он не стартует. Неподключённый экземпляр, который выбросил
   *   фреймворк (двойной рендер `StrictMode`), ничего не держит и уходит сборщику мусора.
   * - `attach()` после монтирования подключает его, как `create`: в обзор, снимок (с `key`) и
   *   события; запущенное приложение сразу стартует его. Повторный вызов ничего не делает.
   * - `face.dispose()` снимает уровень — и подключённый, и нет.
   *
   * На сервере эффектов нет, поэтому там уровень подключается сразу и начинает первую загрузку;
   * уровень того же определения с занятым ключом не собирается заново — возвращается подключённый,
   * как у `create`. Состояние с `key` берётся из `initialState`, как у `create`: до старта и
   * после — пока ключ снимка не взял подключённый уровень.
   *
   * @param spec - Спецификация уровня.
   * @param options - `key` — ключ в снимке.
   * @returns Лицо уровня и подключение к приложению.
   *
   * @example
   * ```typescript
   * const prepared = app.prepare(filtersLevel(), { key: 'filters' }); // в рендере: только setup
   * prepared.attach(); // после монтирования: в приложении, onStart — если оно запущено
   * prepared.face.dispose(); // при размонтировании
   * ```
   */
  prepare<F extends object>(
    spec: LevelSpec<F>,
    options?: { readonly key?: string }
  ): PreparedLevel<F>;
  /**
   * Лицо уровня приложения по токену: определению или абстрактному токену (`provides`). Нет у
   * приложения — ищется у родителя (`parent`).
   *
   * @returns Лицо; `undefined` — такого уровня нет. Несколько уровней с токеном — `AMBIGUOUS_DEP`.
   */
  get<F extends object>(token: Token<F>): F | undefined;
  /** Обзор: жизненный цикл, уровни, ключи и зависимости. */
  inspect(): AppInspection;
  /**
   * Снять приложение: дочерние приложения и локальные уровни, плагины, правила и уровни — в
   * обратном порядке. Уровни родителя не трогает. На сервере — после снимка: снятие отменяет идущие
   * загрузки (сигнал отмены `onLoad`).
   */
  dispose(): void;
}

/**
 * Состояние приложения: модель, лица уровней по ключам и управление ({@link AppApi}).
 *
 * @typeParam M - Значения модели.
 * @typeParam L - Уровни приложения.
 * @group App
 */
export type AppState<M = object, L = Record<never, never>> = AppFaces<M, L> & AppApi;

/**
 * Настройки {@link createApp}.
 *
 * @typeParam M - Готовая модель или начальный объект.
 * @typeParam L - Уровни приложения.
 * @group App
 */
export interface AppOptions<M extends object, L extends AppLevels> {
  /** Модель: начальный объект или готовая модель (`createModel`). По умолчанию — пустая. */
  readonly model?: M;
  /** Уровни: ключ → спецификация. Ключ — поле приложения с лицом уровня. */
  readonly levels?: (model: Model<ModelValueOf<M>>) => L;
  /**
   * Правила между уровнями: вызываются после уровней, в области приложения. Контекст — как у
   * `setup` уровня с ключом `app`: `ctx.onStart`, `ctx.command`, `persistSignal(ctx, …)`;
   * `persist(model.$.settings, { key })` из `@reformer/core/persist` здесь берёт хранилище
   * окружения и восстанавливает значение при старте на клиенте.
   */
  readonly rules?: (app: AppFaces<ModelValueOf<M>, L>, ctx: LevelContext) => void;
  /**
   * Окружение уровней: сервер, хранилище, часы, сеть, документ. У дочернего приложения
   * незаданные поля берутся из окружения родителя: сервер, хранилище с его префиксом, сеть
   * запроса.
   */
  readonly env?: Partial<AppEnv>;
  /**
   * Префикс ключей хранилища окружения: `${storageKey}:${ключ}`. Два живых сохранения в одном
   * ключе одного физического хранилища (два приложения без своих префиксов, два `webStorage()`
   * над одним `localStorage`) перезаписывают друг друга — в режиме разработки об этом
   * предупреждение.
   */
  readonly storageKey?: string;
  /** Снимок с сервера: гидратация при сборке, без автоматического старта. */
  readonly initialState?: AppSnapshot;
  /**
   * `auto` (по умолчанию) — запустить сразу, если это клиент без снимка; иначе запускает
   * провайдер после монтирования. `manual` — только `app.start()`.
   */
  readonly start?: 'auto' | 'manual';
  /** Плагины: devtools, отмена, журнал команд. */
  readonly plugins?: readonly AppPlugin[];
  /**
   * Родитель — приложение хоста (микрофронтенд со своим приложением). Зависимость уровня ищется
   * сначала в своих уровнях, затем у родителя; уровни родителя ребёнок не снимает, а снятие
   * родителя снимает и ребёнка. Родитель видит ребёнка в `inspect().children`, его плагины —
   * события ребёнка (`child`). Свой уровень-одиночка страницы (тема, язык) с `id` уровня
   * родителя затеняет его — в режиме разработки с предупреждением. Приложение другой копии ядра —
   * `FOREIGN_RUNTIME`.
   */
  readonly parent?: AppApi;
}

/**
 * Регистрация типа приложения для привязок фреймворков (`useApp()`).
 *
 * @example
 * ```typescript
 * declare module '@reformer/core/app' {
 *   interface Register {
 *     app: typeof app;
 *   }
 * }
 * ```
 *
 * @group App
 */
// eslint-disable-next-line @typescript-eslint/no-empty-object-type -- дополняется через declare module
export interface Register {}

/**
 * Тип приложения из регистрации: `app` из {@link Register}, без регистрации — {@link AppState}.
 *
 * @typeParam R - Регистрация.
 * @group App
 */
export type RegisteredApp<R = Register> = R extends { readonly app: infer A } ? A : AppState;
