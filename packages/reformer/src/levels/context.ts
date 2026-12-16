/**
 * Контекст `setup` уровня и строитель экземпляра уровня.
 *
 * Уровень живёт в три этапа:
 *
 * 1. **`setup`** — синхронный и чистый: объявляет сигналы, `computed`, команды, состояние для
 *    снимка, первую загрузку и то, что сделать на клиенте. Он безопасен на сервере и при двойном
 *    вызове фабрики: не пишет в привязанные поля модели, не трогает DOM, хранилище, `matchMedia`
 *    и `navigator`, не запускает загрузку.
 * 2. **`onStart`** — только на клиенте, после монтирования: восстановление из хранилища,
 *    определение языка, подписки на систему, применение к документу.
 * 3. **`onLoad`** — первая загрузка, один раз за жизнь уровня, и на сервере, и на клиенте. На
 *    сервере её запускает хозяин сразу после сборки — загруженное уходит в снимок; на клиенте —
 *    первый старт, после `onStart`, — так восстановленный из хранилища выбор (язык) успевает
 *    повлиять на загрузку. Платформу `onLoad` не трогает: только загрузчики и `env.fetch`.
 *
 * {@link buildLevel} собирает экземпляр: выполняет `setup` в своей области и отдаёт лицо,
 * `load()`, `start()`/`dispose()` и сырьё для контейнера — объявления `state`, промисы
 * загрузок и хуки `settle`. Снимок, гидратацию, готовность и ожидание контейнер собирает из них
 * функциями модуля `levels/host`: этот код не нужен уровню вне приложения.
 * Вызовы команд он отдаёт трассировке хозяина (`trace`) — так к ним подключаются плагины
 * приложения (модуль `levels/trace`). Вне приложения им пользуется `createLevel`, в приложении —
 * контейнер.
 *
 * Сохранение в хранилище — не хелпер контекста, а функция `persistSignal(ctx, …)` из своего
 * модуля (`levels/persist-signal`): общий код всех уровней не тянет за собой хранилище. Хелперам,
 * которые зовут без контекста (`persist`), строитель отдаёт контекст уровня, код которого
 * выполняется сейчас (`setup`, `onStart`, `onLoad`, команда), — {@link activeLevel}.
 *
 * @module levels/context
 */

import {
  batch,
  computed,
  signal,
  untracked,
  type ReadonlySignal,
  type Signal,
} from '@preact/signals-core';
import { OwnedSignal } from '../model/owned-signal';
import { isReplaying } from '../model/replay';
import { createScope, type Scope } from '../model/scope';
import { canReadNodeEnvironment } from '../runtime-environment';
import type { LevelSpec } from './define-level';
import type { AppEnv } from './env';
import { isThenable } from './thenable';

/**
 * Контекст `setup` уровня: зависимости, окружение и хелперы объявления.
 *
 * Всё, что трогает платформу (DOM, хранилище, таймеры, `matchMedia`, `navigator`), объявляется в
 * `setup`, а выполняется в {@link LevelContext.onStart}: только на клиенте и после монтирования.
 * Первая загрузка — в {@link LevelContext.onLoad}: она идёт и на сервере. Сохранение
 * в хранилище — `persistSignal(ctx, …)` из `@reformer/core/app`: отдельная функция, а не метод
 * контекста, чтобы её код грузили только уровни, которые что-то помнят.
 *
 * @typeParam Deps - Разрешённые зависимости уровня.
 * @group Levels
 */
export interface LevelContext<Deps = Record<string, never>> {
  /** Ключ уровня: имя в приложении, вне приложения — `id` определения. */
  readonly key: string;
  /** Область уровня: всё созданное в `setup` снимается с уровнем. */
  readonly scope: Scope;
  /** Лица зависимостей по именам из `deps` определения и `with`. */
  readonly deps: Deps;
  /** Окружение: сервер или клиент, хранилище, часы, сеть, документ. */
  readonly env: AppEnv;
  /**
   * Идёт гидратация (перемотка в devtools): правила уровня пропускают реакцию на неё. Это флаг
   * воспроизведения модели — и в приложении, и у уровня вне приложения (`createLevel`).
   */
  readonly replaying: boolean;
  /**
   * Состояние уровня, которое можно привязать к полю модели.
   *
   * С привязкой `write` — само поле, без неё — свой сигнал с `initial`. Наружу отдаётся `view`:
   * значение `write`, а непонятное для `parse` — `initial`. В привязанное поле `setup` не пишет:
   * значение из хранилища или определения записывается в `onStart`. В снимок
   * ({@link LevelContext.state}) объявляется `write`, а не `view`.
   *
   * @param binding - Поле модели (`model.$.settings.theme`) или `undefined`.
   * @param initial - Начальное значение своего сигнала и значение `view` вместо непонятного.
   * @param options - `parse` — проверка значения поля; `undefined` — значение не годится.
   */
  bind<T>(
    binding: Signal<T> | undefined,
    initial: T,
    options?: { parse?(value: unknown): T | undefined }
  ): { readonly write: Signal<T>; readonly view: ReadonlySignal<T>; readonly bound: boolean };
  /**
   * Сигнал уровня, который снаружи только читается: статус, ошибка, системная тема.
   *
   * @param initial - Начальное значение.
   * @returns `view` — для лица и для {@link LevelContext.state}, `set` — для кода уровня.
   */
  owned<T>(initial: T): { readonly view: ReadonlySignal<T>; set(value: T): void };
  /**
   * Адаптер платформы из опции уровня: заданный — он сам, `null` — выключен, не задан — `fallback()`.
   * Вызывается в `onStart`: фабрика по умолчанию трогает платформу (`matchMedia`, `document`). На
   * сервере без заданного адаптера — `null`.
   *
   * @param value - Опция уровня.
   * @param fallback - Адаптер по умолчанию.
   */
  adapter<A>(value: A | null | undefined, fallback: () => A | null): A | null;
  /**
   * Состояние для снимка SSR и devtools. Значение из снимка записывается в сигнал сразу, до
   * эффектов уровня. Сигнал, привязанный через {@link LevelContext.bind}, в снимок уровня не
   * попадает: его источник — модель.
   *
   * Источник — сигнал, в который можно записать значение из снимка: свой `signal`, `write` из
   * {@link LevelContext.bind} или `view` из {@link LevelContext.owned}. `computed` (и `view` из
   * `bind`) не годится: в режиме разработки это `TypeError` при объявлении. Типы такой источник
   * не отсекут — `computed` по форме совпадает с сигналом.
   *
   * @param name - Имя в снимке уровня.
   * @param source - Записываемый сигнал состояния.
   * @param options - `ssr: false` — не отдавать в снимок SSR (секреты); `serialize`/`parse` —
   *   значение в снимке и проверка значения из снимка.
   */
  state<T>(
    name: string,
    source: Signal<T>,
    options?: {
      ssr?: boolean;
      serialize?(value: T): unknown;
      parse?(raw: unknown): T | undefined;
    }
  ): void;
  /**
   * Команда уровня. В `batch` — только по `{ batch: true }`.
   *
   * В приложении вызов идёт через трассировку: плагины (devtools, отмена) получают события
   * `start`, `end` и `error` с номером вызова и родителем. У команды, вернувшей промис, `end` и
   * `error` приходят по его итогу. Родитель — внешняя команда, в синхронной части которой вызвана
   * эта: команда, вызванная после `await` внутри другой, родителя не получает — без `AsyncContext`
   * контекст вызова через `await` не переносится. Вне приложения команда — просто вызов.
   *
   * Команда помечена: привязки фреймворков (`useLevel`) отдают её как есть и не подписывают на неё
   * компонент, а функцию лица, объявленную без `ctx.command` (`t`, `can`), считают чтением всего
   * лица.
   *
   * @param name - Имя команды в трассе.
   * @param fn - Тело команды.
   * @param options - `batch: true` — выполнить в `batch`.
   */
  command<A extends unknown[], R>(
    name: string,
    fn: (...args: A) => R,
    options?: { batch?: boolean }
  ): (...args: A) => R;
  /**
   * Применять значение к цели (документ, контейнер): в `onStart` и на каждое изменение `read`.
   *
   * @param target - Цель; `undefined` — `fallback()` в `onStart`, `null` — не применять.
   * @param read - Значение для цели; читается реактивно.
   * @param fallback - Цель по умолчанию; фабрика вызывается в `onStart`.
   */
  target<V>(
    target: { apply(value: V): void } | null | undefined,
    read: () => V,
    fallback?: () => { apply(value: V): void } | null
  ): void;
  /**
   * Клиентская часть уровня: вызывается при старте (после монтирования; вне приложения — сразу),
   * на сервере — никогда. Возвращённая функция вызывается при остановке и снятии. Реакции,
   * созданные внутри, снимаются при остановке.
   *
   * Объявленный в `setup`, в `onLoad` или после старта (в команде) вызывается при каждом
   * старте; если уровень уже запущен — ещё и сразу. Объявленный внутри другого `onStart` (в том
   * числе хелпером: {@link LevelContext.target}, `persistSignal`) принадлежит текущему запуску:
   * вызывается сразу и снимается при остановке, а следующий старт объявит его заново — так
   * перезапуск (остановка и старт, как в `StrictMode`) не повторяет его дважды.
   */
  onStart(fn: () => void | (() => void)): void;
  /**
   * Первая загрузка уровня — один раз за его жизнь, и на сервере, и на клиенте.
   *
   * - На сервере её запускает хозяин сразу после сборки: контейнер — до `app.ready`,
   *   `createLevel` с `env: { ssr: true }` — сразу. Загруженное уходит в снимок.
   * - На клиенте — первый старт (вне приложения — сразу), после `onStart`: выбор, восстановленный
   *   из хранилища или определённый на клиенте, загружается без лишнего запроса.
   * - После гидратации `load.hydrated` — `true`: состояние уровня уже из снимка, и уровень сам
   *   решает, нужна ли загрузка (ресурс с данными из снимка тот же ключ не грузит).
   *
   * Только загрузки — через загрузчики из опций уровня или `env.fetch`. DOM, хранилище,
   * `matchMedia` и `navigator` здесь недоступны (на сервере их нет) — это работа `onStart`.
   * Возвращённый промис — вклад в готовность, как {@link LevelContext.track}. Реакции, созданные
   * внутри, живут до снятия уровня: остановка клиентской части загрузку не прерывает.
   *
   * Синхронная ошибка `onLoad` откатывает загрузку: реакции уже выполненных `onLoad` снимаются,
   * сигнал отмены срабатывает, и следующий старт (на сервере — следующий вызов хозяина) выполняет
   * их все заново. Отказ промиса загрузку не откатывает: его уровень держит в своём состоянии.
   *
   * @param fn - Загрузка: получает сигнал отмены (снятие уровня) и признак гидратации.
   */
  onLoad(fn: (load: LevelLoad) => PromiseLike<unknown> | void): void;
  /**
   * Промис загрузки, начатой вне `onLoad`: вклад в готовность приложения (`app.ready`). Ошибки
   * не всплывают. Промис из `onLoad` учитывается сам.
   */
  track(promise: PromiseLike<unknown>): void;
  /** Хук ожидания: промис идущей работы или `undefined` — вклад в `app.settled()`. */
  settle(fn: () => PromiseLike<unknown> | undefined): void;
  /** Очистка при снятии уровня. */
  onDispose(fn: () => void): void;
  /**
   * Первые загрузки хозяина завершились: в приложении — `app.ready` (загрузки всех его
   * уровней, в том числе данные, которые свой уровень грузит в `onLoad`), вне приложения —
   * загрузки самого уровня. Каждое чтение — новый промис, как у `app.ready`; он не отклоняется.
   *
   * Так уровень узнаёт, что данные других уровней пришли: маршрутизатор решает о праве на
   * маршрут, когда пришли права. На клиенте загрузки начинаются со стартом: читайте после него —
   * в `onLoad`, в `onStart` или в команде. Из `onLoad` его не возвращайте и в `track` не
   * передавайте (`void ctx.ready.then(…)`): готовность хозяина ждёт и загрузку этого уровня, и
   * ожидание замкнулось бы на себя.
   */
  readonly ready: Promise<void>;
}

/**
 * Что получает первая загрузка уровня ({@link LevelContext.onLoad}).
 *
 * @group Levels
 */
export interface LevelLoad {
  /** Отменяется при снятии уровня: передайте его загрузчику или `env.fetch`. */
  readonly signal: AbortSignal;
  /**
   * Уровень собран со снимком (гидратация после SSR): его `ctx.state` уже записаны из снимка.
   * Загружать ли ещё раз, решает уровень — по своему состоянию из снимка.
   */
  readonly hydrated: boolean;
}

/**
 * Вызов команды уровня — то, что строитель отдаёт трассировке хозяина.
 *
 * @internal
 */
export interface CommandCall {
  /** Ключ уровня. */
  readonly level: string;
  readonly name: string;
  readonly args: readonly unknown[];
}

/**
 * Трассировка команд хозяина: выполняет `run` и сообщает о вызове плагинам.
 *
 * @internal
 */
export type CommandTrace = <R>(call: CommandCall, run: () => R) => R;

/**
 * Хозяин экземпляра уровня: контейнер приложения или `createLevel`.
 *
 * @internal
 */
export interface LevelHost {
  /** Ключ уровня. По умолчанию — `id` определения. */
  readonly key?: string;
  /** Лица зависимостей по именам: и из `deps` определения, и из `with`. */
  readonly deps?: Readonly<Record<string, unknown>>;
  /** Окружение (полное, после `resolveEnv`). */
  readonly env: AppEnv;
  /** Значения `ctx.state` из снимка: записываются при объявлении, до эффектов уровня. */
  readonly snapshot?: Readonly<Record<string, unknown>>;
  /** Идёт ли гидратация. По умолчанию — флаг воспроизведения модели (`runReplaying`). */
  readonly replaying?: () => boolean;
  /**
   * Трассировка команд (`commandTracer` из `levels/trace`). Читается при каждом вызове команды:
   * подключать можно после сборки.
   */
  readonly trace?: CommandTrace;
  /** Первые загрузки хозяина (`ctx.ready`): `app.ready`. Без него — загрузки самого уровня. */
  readonly ready?: () => Promise<void>;
}

/**
 * Собранный уровень.
 *
 * @internal
 */
export interface LevelInstance<F> {
  readonly key: string;
  /** Лицо уровня — то, что вернул `setup`. */
  readonly face: F;
  /** Область уровня. */
  readonly scope: Scope;
  /**
   * Первая загрузка: `onLoad` один раз за жизнь уровня. На сервере её зовёт хозяин сразу после
   * сборки, на клиенте — первый {@link LevelInstance.start}. Повторный вызов и вызов после снятия
   * ничего не делают. Синхронная ошибка `onLoad` всплывает отсюда и откатывает загрузку: её
   * реакции снимаются, сигнал отменяется, и следующий вызов пробует заново.
   */
  load(): void;
  /**
   * Запустить клиентскую часть. Счётчик: `onStart` вызываются при первом запуске, их очистки —
   * при последней остановке; первый запуск затем вызывает {@link LevelInstance.load}. На сервере
   * (`env.ssr`) ничего не делает.
   *
   * @returns Остановка; повторный вызов ничего не делает.
   */
  start(): () => void;
  /** Объявления `ctx.state` по именам: снимок и гидратация (`levels/host`). */
  readonly states: ReadonlyMap<string, StateEntry>;
  /**
   * Промисы загрузок (`onLoad`, `track`): растёт, пока уровень грузит. Готовность —
   * `levelReady` из `levels/host`.
   */
  readonly tracked: readonly PromiseLike<unknown>[];
  /** Хуки `ctx.settle`: ожидание идущей работы (`settleLevel`). */
  readonly settlers: readonly (() => PromiseLike<unknown> | undefined)[];
  /** Снять уровень: остановить и снять область. Повторный вызов ничего не делает. */
  dispose(): void;
}

/** Контекст уровня, код которого выполняется сейчас; вложенный вызов восстанавливает внешний. */
let current: LevelContext<unknown> | undefined;

/**
 * Контекст уровня, код которого выполняется сейчас: `setup`, `onStart`, `onLoad` или команда (и
 * правил приложения: они собираются как уровень с ключом `app`), — для хелперов, которые зовут без
 * контекста. `persist` берёт из него окружение (хранилище, сервер) и жизненный цикл:
 * восстановление — при старте (уровень уже запущен — сразу), снятие — с уровнем. В колбэках
 * реакций (`watchField`, `effect`) и после `await` — `undefined`.
 *
 * @returns Контекст или `undefined`.
 *
 * @internal
 */
export const activeLevel = (): LevelContext<unknown> | undefined => current;

/**
 * Ошибка набора уровня и приложения.
 *
 * - `MISSING_DEP` — обязательной зависимости нет; сообщение подсказывает, что добавить.
 * - `AMBIGUOUS_DEP` — токен зависимости дают несколько уровней приложения.
 * - `DUPLICATE_ID` — два разных определения с одним `id` в одном приложении.
 * - `FOREIGN_RUNTIME` — приложение, модель или лицо уровня созданы другой копией ядра на странице.
 * - `CYCLE` — уровни зависят друг от друга по кругу; сообщение показывает путь.
 * - `RESERVED_KEY` — ключ уровня занят полем приложения (`model`, `start`, `dispose`…) или
 *   унаследованным от Object (`constructor`, `toString`).
 * - `ASYNC_SETUP` — `setup` вернул промис.
 * - `LEVEL_SETUP_FAILED` — `setup` уровня (или `rules`) бросил; исходная ошибка — в `cause`.
 *
 * @group Levels
 */
export type LevelErrorCode =
  | 'MISSING_DEP'
  | 'AMBIGUOUS_DEP'
  | 'DUPLICATE_ID'
  | 'FOREIGN_RUNTIME'
  | 'CYCLE'
  | 'RESERVED_KEY'
  | 'ASYNC_SETUP'
  | 'LEVEL_SETUP_FAILED';

/**
 * Ошибка уровня с кодом: `error.code === 'MISSING_DEP'`. У `LEVEL_SETUP_FAILED` исходная
 * ошибка — в `cause`.
 *
 * @group Levels
 */
export type LevelError = Error & { readonly code: LevelErrorCode };

/**
 * Ошибка набора уровня с кодом.
 *
 * @param code - Код ошибки.
 * @param message - Текст после кода.
 * @param options - `cause` — исходная ошибка.
 *
 * @internal
 */
export function levelError(
  code: LevelErrorCode,
  message: string,
  options?: ErrorOptions
): LevelError {
  return Object.assign(new Error(`[@reformer/core] ${code}: ${message}`, options), { code });
}

/**
 * Объявление состояния уровня: источник и настройки снимка.
 *
 * @internal
 */
export interface StateEntry {
  readonly source: Signal<unknown>;
  readonly ssr?: boolean;
  readonly serialize?: (value: unknown) => unknown;
  readonly parse?: (raw: unknown) => unknown;
}

/**
 * Метка команды уровня ({@link LevelContext.command}) — общая для копий ядра (`Symbol.for`):
 * привязки фреймворков узнают по ней команды лица и не подписывают на них компонент. Ею же помечен
 * `dispose`, который хозяин уровня добавляет лицу (`attachDispose`).
 *
 * @internal
 */
export const COMMAND_MARK = Symbol.for('reformer.command');

/**
 * Записать значение из снимка: `undefined` после `parse` — значение не годится.
 *
 * @internal
 */
export function writeState(entry: StateEntry, raw: unknown): void {
  const value = entry.parse ? entry.parse(raw) : raw;
  if (value === undefined) return;
  if (entry.source instanceof OwnedSignal) entry.source.set(value);
  else entry.source.value = value;
}

/**
 * Дождаться промисов загрузок, включая добавленные, пока ждём. Не отклоняется: ошибки загрузок
 * уровень держит в своём состоянии.
 *
 * @internal
 */
export async function settleTracked(tracked: readonly PromiseLike<unknown>[]): Promise<void> {
  let count;
  do {
    count = tracked.length;
    await Promise.allSettled(tracked);
  } while (count !== tracked.length);
}

/**
 * Можно ли записать `.value`: у `computed` в цепочке прототипов есть только геттер. Проверка
 * разработки для `ctx.state` и `persist`.
 *
 * @internal
 */
export function hasValueSetter(source: object): boolean {
  for (let proto: object | null = source; proto; proto = Object.getPrototypeOf(proto) as object) {
    const descriptor = Object.getOwnPropertyDescriptor(proto, 'value');
    if (descriptor) return descriptor.set !== undefined || descriptor.writable === true;
  }
  return false;
}

/**
 * Собрать уровень: `setup` в своей области, без загрузки и клиентской части.
 *
 * - Зависимости проверяются до `setup`: обязательной нет в `host.deps` — `MISSING_DEP`.
 * - Опции из `with` вычисляются по зависимостям в области уровня.
 * - `setup` бросил — область снимается в обратном порядке, ошибка всплывает как есть.
 * - `setup` вернул промис — в режиме разработки `ASYNC_SETUP`; замороженное лицо — `TypeError`
 *   (хозяин добавляет лицу `dispose`).
 * - В режиме разработки запись в привязанное поле во время `setup` даёт предупреждение.
 *
 * @param spec - Спецификация уровня.
 * @param host - Окружение, зависимости, снимок и трассировка команд.
 * @returns Экземпляр: лицо и управление жизнью.
 *
 * @internal
 */
export function buildLevel<F>(spec: LevelSpec<F>, host: LevelHost): LevelInstance<F> {
  const { def } = spec;
  const key = host.key ?? def.id;
  const deps = host.deps ?? {};
  const { env } = host;
  for (const name in spec.deps) {
    const entry = spec.deps[name];
    if (deps[name] === undefined && !('optional' in entry)) {
      let message = `${key} ← ${name}`;
      if (/* @__PURE__ */ canReadNodeEnvironment() && process.env.NODE_ENV !== 'production') {
        message =
          `уровню «${key}» нужна зависимость «${name}» (${entry.id}). Добавьте уровень ` +
          `${entry.id} в приложение или передайте лицо в createLevel(spec, { deps: { ${name} } }).`;
      }
      throw levelError('MISSING_DEP', message);
    }
  }

  const scope = createScope();
  const states = new Map<string, StateEntry>();
  /** Привязанные поля и их значения на момент привязки: проверка записи во время `setup`. */
  const bound = new Map<Signal<unknown>, unknown>();
  const starts: Array<() => void | (() => void)> = [];
  const loads: Array<(load: LevelLoad) => PromiseLike<unknown> | void> = [];
  const tracked: PromiseLike<unknown>[] = [];
  const settlers: Array<() => PromiseLike<unknown> | undefined> = [];
  let inSetup = true;
  let running = 0;
  let startScope: Scope | undefined;
  /** Сколько `onStart` выполняется сейчас: объявленный внутри другого принадлежит запуску. */
  let startDepth = 0;
  /** Первая загрузка уже запущена: её область (реакции и отмена) и то, что получает `onLoad`. */
  let loading: { readonly scope: Scope; readonly load: LevelLoad } | undefined;

  /** Выполнить `fn` с контекстом уровня как текущим ({@link activeLevel}). */
  const within = <R>(fn: () => R): R => {
    const outer = current;
    current = context as LevelContext<unknown>;
    try {
      return fn();
    } finally {
      current = outer;
    }
  };
  /** Выполнить `onStart` в области запуска; очистку — в неё же. */
  const runStart = (fn: () => void | (() => void)): void => {
    const active = startScope as Scope;
    startDepth++;
    try {
      const cleanup = active.run(() => within(fn));
      if (typeof cleanup === 'function') active.add(cleanup);
    } finally {
      startDepth--;
    }
  };
  /** Выполнить `onLoad` в области загрузки; промис — в готовность. */
  const runLoad = (fn: (load: LevelLoad) => PromiseLike<unknown> | void): void => {
    const active = loading as NonNullable<typeof loading>;
    let result: PromiseLike<unknown> | void = undefined;
    // Промис выносится из области: scope.run в режиме разработки отвергает асинхронный колбэк.
    active.scope.run(() => void (result = within(() => fn(active.load))));
    if (isThenable(result)) tracked.push(result);
  };
  const load = (): void => {
    if (loading || scope.disposed) return;
    const controller = new AbortController();
    const active = scope.run(createScope);
    active.add(() => controller.abort());
    loading = {
      scope: active,
      load: { signal: controller.signal, hydrated: host.snapshot !== undefined },
    };
    try {
      // onLoad, объявленный внутри другого, выполняется сразу (loading уже задан), а не в цикле.
      for (const fn of loads) runLoad(fn);
    } catch (error) {
      // Синхронная ошибка откатывает загрузку: её реакции снимаются, начатые запросы получают
      // отмену, а следующий старт (или load хозяина) пробует заново — как при ошибке onStart.
      loading = undefined;
      active.dispose();
      throw error;
    }
  };

  const context: LevelContext<Readonly<Record<string, unknown>>> = {
    key,
    scope,
    deps,
    env,
    get replaying() {
      return (host.replaying ?? isReplaying)();
    },
    bind(binding, initial, options) {
      if (binding) bound.set(binding, binding.peek());
      const write = binding ?? signal(initial);
      const parse = options?.parse;
      const view = computed(() => {
        const value = write.value;
        return parse ? (parse(value) ?? initial) : value;
      });
      return { write, view, bound: binding !== undefined };
    },
    owned(initial) {
      const view = new OwnedSignal(initial);
      return { view, set: (value) => view.set(value) };
    },
    adapter(value, fallback) {
      if (value !== undefined) return value;
      if (
        inSetup &&
        /* @__PURE__ */ canReadNodeEnvironment() &&
        process.env.NODE_ENV !== 'production'
      ) {
        console.warn(
          `[@reformer/core] уровень «${key}»: ctx.adapter без заданного адаптера вызван в setup. ` +
            'Адаптер по умолчанию трогает платформу (DOM, matchMedia) — берите его в onStart.'
        );
      }
      return env.ssr ? null : fallback();
    },
    state(name, source, options = {}) {
      if (bound.has(source)) return;
      if (
        /* @__PURE__ */ canReadNodeEnvironment() &&
        process.env.NODE_ENV !== 'production' &&
        !(source instanceof OwnedSignal) &&
        !hasValueSetter(source)
      ) {
        throw new TypeError(
          `[@reformer/core] уровень «${key}»: ctx.state('${name}') получил сигнал только для ` +
            'чтения (computed, view из ctx.bind) — в него не записать значение из снимка. ' +
            'Передайте свой signal, write из ctx.bind или view из ctx.owned.'
        );
      }
      const entry = { source, ...options } as StateEntry;
      if (host.snapshot && name in host.snapshot) writeState(entry, host.snapshot[name]);
      states.set(name, entry);
    },
    command(name, fn, options) {
      const invoke = (args: Parameters<typeof fn>) => within(() => fn(...args));
      const run = options?.batch
        ? (args: Parameters<typeof fn>) => batch(() => invoke(args))
        : invoke;
      const call = (...args: Parameters<typeof fn>): ReturnType<typeof fn> => {
        const trace = host.trace;
        return trace ? trace({ level: key, name, args }, () => run(args)) : run(args);
      };
      // Метка команды: привязки фреймворков отдают команды как есть, а чтение другой функции
      // лица (`t`, `can`) подписывает компонент на лицо целиком.
      return Object.defineProperty(call, COMMAND_MARK, { value: true });
    },
    target(target, read, fallback) {
      context.onStart(() => {
        const resolved = fallback ? context.adapter(target, fallback) : target;
        if (!resolved) return;
        // Только чтение `read` — зависимость эффекта: то, что читает сама цель, его не будит.
        (startScope as Scope).effect(() => {
          const value = read();
          untracked(() => resolved.apply(value));
        });
      });
    },
    onStart(fn) {
      // Объявленный внутри другого onStart (и хелпером в нём: target, persistSignal) живёт до
      // остановки: следующий запуск объявит его заново, поэтому в список запусков он не идёт.
      if (startDepth === 0) starts.push(fn);
      if (startScope) runStart(fn);
    },
    onLoad(fn) {
      if (!loading) loads.push(fn);
      else if (!scope.disposed) runLoad(fn);
    },
    track(promise) {
      tracked.push(promise);
    },
    settle(fn) {
      settlers.push(fn);
    },
    onDispose(fn) {
      scope.add(fn);
    },
    get ready() {
      return host.ready ? host.ready() : settleTracked(tracked);
    },
  };

  let face!: F;
  try {
    // Лицо присваивается внутри: о промисе из setup сообщает своя ошибка (ASYNC_SETUP), а не
    // общая ошибка scope.run.
    scope.run(() => {
      face = within(() => def.setup(context as never, spec.options(deps) as never) as F);
    });
  } catch (error) {
    scope.dispose();
    throw error;
  }
  inSetup = false;
  if (/* @__PURE__ */ canReadNodeEnvironment() && process.env.NODE_ENV !== 'production') {
    if (isThenable(face)) {
      scope.dispose();
      throw levelError(
        'ASYNC_SETUP',
        `setup уровня «${key}» вернул промис. setup синхронный: верните лицо сразу, а загрузку ` +
          'объявите в ctx.onLoad.'
      );
    }
    if (!Object.isExtensible(face)) {
      scope.dispose();
      throw new TypeError(
        `[@reformer/core] уровень «${key}»: setup вернул замороженное лицо (Object.freeze). ` +
          'Хозяин добавляет лицу dispose — верните обычный объект: наружу и так отдаются только ' +
          'view, computed и команды.'
      );
    }
    for (const [field, before] of bound) {
      if (!Object.is(field.peek(), before)) {
        console.warn(
          `[@reformer/core] уровень «${key}»: setup записал в привязанное поле модели. Запись ` +
            'в поле — в ctx.onStart или в командах: иначе сервер и гидратация увидят разные значения.'
        );
      }
    }
  }

  const stopStart = (): void => {
    const active = startScope;
    startScope = undefined;
    active?.dispose();
  };

  return {
    key,
    face,
    scope,
    states,
    tracked,
    settlers,
    load,
    start() {
      if (running++ === 0 && !env.ssr && !scope.disposed) {
        startScope = scope.run(createScope);
        try {
          // Список во время цикла не растёт: onStart, объявленный внутри другого, в него не идёт.
          for (const fn of starts) runStart(fn);
          load();
        } catch (error) {
          running = 0;
          stopStart();
          throw error;
        }
      }
      let stopped = false;
      return () => {
        if (stopped) return;
        stopped = true;
        if (--running === 0) stopStart();
      };
    },
    dispose() {
      running = 0;
      startScope = undefined;
      scope.dispose();
    },
  };
}
