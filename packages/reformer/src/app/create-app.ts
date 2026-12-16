/**
 * Контейнер приложения: `createApp`.
 *
 * Приложение — модель и уровни над ней. Контейнер собирает уровни из спецификаций строителем
 * уровня (`levels/context`), разрешает их зависимости по токенам, ведёт общий жизненный цикл
 * (сборка → первая загрузка → старт на клиенте → снятие), снимок и гидратацию, локальные уровни
 * и события для плагинов. Сами уровни (тема, язык, таблица) контейнер не знает: их передаёт
 * приложение.
 *
 * Приложение может быть дочерним (`parent`) — микрофронтенд со своим приложением: зависимость,
 * которой нет в своих уровнях, ищется у родителя, родитель видит ребёнка в обзоре и событиях и
 * снимает его вместе с собой.
 *
 * @module app/create-app
 */

import { createModel } from '../model/create-model';
import { cloneForHydration } from '../model/clone-for-hydration';
import { rootByFacade } from '../model/model-value-proxy';
import { isReplaying, runReplaying } from '../model/replay';
import { deferredWritesSettled } from '../model/safe-effect';
import { createScope, type Scope, type Store } from '../model/scope';
import type { Model } from '../model/types';
import { canReadNodeEnvironment } from '../runtime-environment';
import {
  buildLevel,
  levelError,
  type LevelError,
  type LevelHost,
  type LevelInstance,
} from '../levels/context';
import { attachDispose, type LevelSpec } from '../levels/define-level';
import { resolveEnv, type AppEnv } from '../levels/env';
import { hydrateLevel, levelReady, settleLevel, snapshotLevel } from '../levels/host';
import { reportListenerError } from '../levels/report-error';
import type { StorageAdapter } from '../levels/storage';
import { tokenOf, type DepsMap } from '../levels/token';
import { commandTracer } from '../levels/trace';
import { assertOwnRuntime, checkOptionsRuntime, markOwn } from './runtime-check';
import type {
  AppApi,
  AppEvent,
  AppInspection,
  AppLevels,
  AppOptions,
  AppSnapshot,
  AppState,
  ModelValueOf,
} from './types';

/** Ключ правил приложения: в трассе команд, в снимке и в `ctx.key` правил. */
const RULES_KEY = 'app';

/** Ключи, которые уровень занять не может: поля приложения и ключ правил. */
const RESERVED = new Set([
  'model',
  'ready',
  'settled',
  'snapshot',
  'hydrate',
  'start',
  'create',
  'get',
  'inspect',
  'dispose',
  RULES_KEY,
]);

/** Предел раундов `settled()`: работа раунда может начать новую, но не бесконечно. */
const SETTLE_ROUNDS = 10;

/** Пустой раздел снимка. */
const NONE: Readonly<Record<string, unknown>> = Object.freeze({});

/** Приложение изнутри — то, что видят его дочерние приложения. */
interface AppRecord {
  readonly app: AppState;
  readonly parent: AppRecord | undefined;
  /** Ключ токена → ключи уровней приложения, которые его дают. */
  readonly providers: ReadonlyMap<string, readonly string[]>;
  /** Спецификации уровней приложения по ключам. */
  readonly specs: AppLevels;
  readonly env: AppEnv;
  readonly scope: Scope;
  /** Разослать событие плагинам приложения (и дальше — его родителю). */
  readonly emit: (event: AppEvent) => void;
  /** Живые дочерние приложения в порядке создания. */
  readonly children: Set<AppRecord>;
}

/** Приложения этой копии ядра: родитель дочернего приложения находится здесь. */
const records = new WeakMap<object, AppRecord>();

/** Уровень, который дал зависимость. */
interface Link {
  readonly key: string;
  /** Приложение-предок с этим уровнем; `undefined` — своё приложение. */
  readonly owner: AppRecord | undefined;
  /** Сколько шагов вверх по родителям: `0` — своё приложение. */
  readonly depth: number;
}

/** Собранный уровень приложения или локальный уровень. */
interface Entry {
  /** Ключ уровня: имя в `levels`; у локального — ключ из `app.create` или `id` определения. */
  readonly key: string;
  /** Ключ локального уровня в снимке; без него локальный уровень в снимок не попадает. */
  readonly snapshotKey?: string;
  readonly spec: LevelSpec;
  readonly level: LevelInstance<object>;
  /** Зависимости: имя → уровень, который её дал. */
  readonly deps: Readonly<Record<string, Link | undefined>>;
  readonly local: boolean;
}

/**
 * Хранилище приложения → исходное хранилище окружения и полный префикс ключей в нём. По нему
 * дочернее приложение, взявшее хранилище родителя, знает, какие ключи исходного хранилища пишет.
 */
const storageRoots = new WeakMap<
  StorageAdapter,
  { readonly root: StorageAdapter; readonly prefix: string }
>();

/** Ключи исходных хранилищ, занятые живыми приложениями (режим разработки): ключ → приложение. */
const claims = new WeakMap<StorageAdapter, Map<string, object>>();

/**
 * Хранилище приложения: ключи с префиксом `storageKey`, а в режиме разработки — ещё и учёт ключей
 * исходного хранилища (`claim`): два приложения с одним ключом перезаписывали бы друг друга.
 */
function appStorage(
  storage: StorageAdapter | null | undefined,
  storageKey: string | undefined,
  claim: ((root: StorageAdapter, key: string) => void) | undefined
): StorageAdapter | null | undefined {
  if (!storage || (!storageKey && !claim)) return storage;
  const base = storageRoots.get(storage);
  const root = base?.root ?? storage;
  const prefix = (base?.prefix ?? '') + (storageKey ? `${storageKey}:` : '');
  // Ключ — сразу в исходном хранилище: обёртка родителя не учитывает ключи ребёнка как свои.
  const at = (key: string): string => {
    claim?.(root, prefix + key);
    return prefix + key;
  };
  const wrapped: StorageAdapter = {
    get: (key) => root.get(at(key)),
    set: (key, value) => root.set(at(key), value),
    subscribe: root.subscribe && ((key, onChange) => root.subscribe!(at(key), onChange)),
  };
  storageRoots.set(wrapped, { root, prefix });
  return wrapped;
}

/**
 * Учёт ключей исходных хранилищ одного приложения (режим разработки): `claim` занимает ключ и
 * предупреждает, если его уже занимает другое живое приложение; `release` освобождает занятые.
 */
function storageClaims(): {
  claim(root: StorageAdapter, key: string): void;
  release(): void;
} {
  const holder = {};
  const claimed: Array<readonly [Map<string, object>, string]> = [];
  const warned = new Set<string>();
  return {
    claim(root, key) {
      let taken = claims.get(root);
      if (!taken) claims.set(root, (taken = new Map()));
      const owner = taken.get(key);
      if (owner === undefined) {
        taken.set(key, holder);
        claimed.push([taken, key]);
      } else if (owner !== holder && !warned.has(key)) {
        warned.add(key);
        console.warn(
          `[@reformer/core] ключ хранилища «${key}» уже занят другим приложением на странице: ` +
            'приложения помнят разное в одном ключе и перезаписывают друг друга. Дайте им ' +
            'разные storageKey — ключи станут storageKey:ключ.'
        );
      }
    },
    release() {
      for (const [taken, key] of claimed) taken.delete(key);
    },
  };
}

/** Снимок другой версии формата — в режиме разработки ошибка до записи. */
function checkSnapshot(snapshot: AppSnapshot): void {
  if (
    /* @__PURE__ */ canReadNodeEnvironment() &&
    process.env.NODE_ENV !== 'production' &&
    snapshot.v !== 1
  ) {
    throw new TypeError(
      `[@reformer/core] снимок приложения версии ${String(snapshot.v)}: поддерживается версия 1. ` +
        'Снимок снят другой версией ядра — пересоберите сервер и клиент одной версией.'
    );
  }
}

/** Родитель дочернего приложения: живое приложение этой копии ядра. */
function parentOf(parent: AppApi): AppRecord {
  const record = records.get(parent);
  if (!record) {
    assertOwnRuntime(parent, 'createApp: parent');
    let message = 'createApp: parent';
    if (/* @__PURE__ */ canReadNodeEnvironment() && process.env.NODE_ENV !== 'production')
      message += ' — не приложение createApp';
    throw new TypeError(`[@reformer/core] ${message}`);
  }
  if (record.scope.disposed) {
    let message = 'createApp: parent';
    if (/* @__PURE__ */ canReadNodeEnvironment() && process.env.NODE_ENV !== 'production')
      message += ' снят: дочернее приложение собирается у живого родителя';
    throw new Error(`[@reformer/core] ${message}`);
  }
  return record;
}

/**
 * Собрать приложение: модель, уровни над ней и правила между уровнями.
 *
 * - **Модель** — начальный объект или готовая модель (`createModel`); `model.$.<поле>` — привязка
 *   уровня к полю.
 * - **Уровни** — `levels(model)`: ключ → спецификация. Лицо уровня — поле приложения с тем же
 *   ключом (`app.theme`). Зависимости уровней (`deps` определения и `with`) находятся по ключу
 *   токена среди уровней приложения, затем у родителя (`parent`); порядок сборки — по
 *   зависимостям, при равенстве — порядок объявления.
 * - **Правила** — `rules(app, ctx)`: после уровней, в области приложения, с контекстом уровня
 *   `app` (`ctx.onStart`, `ctx.command`, `persistSignal(ctx, …)`).
 * - **Снимок с сервера** (`initialState`): значения модели записываются до сборки уровней (с
 *   копированием — на сервере нет общих ссылок), затем модель фиксирует точку отсчёта
 *   (`form.reset()` не стирает загруженное), затем уровни читают своё состояние из снимка.
 * - **Жизненный цикл.** На сервере (`env.ssr`) уровни сразу начинают первую загрузку
 *   (`await app.settled({ timeout })`). На клиенте без снимка приложение стартует само
 *   (`start: 'auto'`), со снимком — после монтирования, когда провайдер вызовет `app.start()`: до
 *   старта значения сигналов совпадают с серверными, и первый рендер гидратации не расходится с
 *   HTML.
 * - **Дочернее приложение** (`parent`) — микрофронтенд со своим приложением: окружение — родителя
 *   (незаданные поля), зависимости — свои, затем родителя; уровни родителя ребёнок не снимает.
 *
 * Ошибки сборки — с кодом (`error.code`): `MISSING_DEP`, `AMBIGUOUS_DEP`, `DUPLICATE_ID`, `CYCLE`,
 * `RESERVED_KEY`, `ASYNC_SETUP`, `LEVEL_SETUP_FAILED` (исходная ошибка — в `cause`),
 * `FOREIGN_RUNTIME` (модель, родитель или объект в опциях уровня — из другой копии ядра). Собранное
 * до ошибки снимается в обратном порядке.
 *
 * @typeParam M - Начальный объект модели или готовая модель.
 * @typeParam L - Уровни приложения.
 * @param options - Модель, уровни, правила, окружение, снимок, запуск, плагины и родитель.
 * @returns Приложение: модель, лица уровней и управление.
 *
 * @example
 * ```typescript
 * import { createApp, webStorage, type AppSnapshot } from '@reformer/core/app';
 * import { themeLevel, type ThemePreference } from '@reformer/core/theme';
 * import { languageLevel } from '@reformer/core/language';
 * import { tableLevel } from '@reformer/core/table';
 *
 * export const createDemoApp = (initialState?: AppSnapshot) =>
 *   createApp({
 *     model: {
 *       settings: { theme: 'system' as ThemePreference, lang: 'ru' },
 *       users: [] as User[],
 *     },
 *     levels: (model) => ({
 *       theme: themeLevel({ preference: model.$.settings.theme }),
 *       language: languageLevel({ lang: model.$.settings.lang, load, supported: ['ru', 'en'] }),
 *       users: tableLevel.with({ language: languageLevel }, ({ language }) => ({
 *         data: model.$.users,
 *         columns,
 *         locale: () => language.code.value,
 *       })),
 *     }),
 *     env: { storage: webStorage() },
 *     initialState,
 *   });
 *
 * const app = createDemoApp(); // клиент без снимка стартует сразу
 * app.theme.set('dark'); // команда уровня: в поле модели settings.theme
 * app.model.settings.theme; // 'dark'
 *
 * // Микрофронтенд со своим приложением: тема и язык — у хоста.
 * const billing = createApp({
 *   parent: app,
 *   model: { invoices: [] as Invoice[] },
 *   levels: (model) => ({
 *     invoices: tableLevel.with({ language: languageLevel }, ({ language }) => ({
 *       data: model.$.invoices,
 *       columns: invoiceColumns,
 *       locale: () => language.code.value,
 *     })),
 *   }),
 *   storageKey: 'billing',
 * });
 * billing.dispose(); // уровни хоста не тронуты
 * app.dispose();
 * ```
 *
 * @group App
 */
export function createApp<
  M extends object = Record<never, never>,
  L extends AppLevels = Record<never, never>,
>(options: AppOptions<M, L> = {}): AppState<ModelValueOf<M>, L> {
  const initial = options.initialState;
  if (initial) checkSnapshot(initial);
  const parent = options.parent === undefined ? undefined : parentOf(options.parent);
  const given = options.model as object | undefined;
  if (given && !rootByFacade.has(given)) assertOwnRuntime(given, 'createApp: model');

  // Учёт ключей хранилища — ветка разработки выражением на месте: production её вырезает.
  const storageKeys =
    /* @__PURE__ */ canReadNodeEnvironment() && process.env.NODE_ENV !== 'production'
      ? storageClaims()
      : undefined;
  const merged: Partial<AppEnv> = { ...parent?.env, ...options.env };
  const env = resolveEnv({
    ...merged,
    storage: appStorage(merged.storage, options.storageKey, storageKeys?.claim),
  });

  const listeners = new Set<(event: AppEvent) => void>();
  /** Событие для родителя: пока приложение — живой ребёнок. */
  let forward: ((event: AppEvent) => void) | undefined;
  /** Разослать событие плагинам: исключение одного не мешает остальным и вызывающему. */
  const emit = (event: AppEvent): void => {
    for (const listener of [...listeners]) {
      try {
        listener(event);
      } catch (error) {
        reportListenerError(error);
      }
    }
    forward?.(event);
  };
  const trace = commandTracer(emit);
  /** Пока приложение не запускалось, локальные уровни с ключом берут состояние из снимка. */
  let hydrating = initial !== undefined;
  let starts = 0;
  /** Остановки запущенных уровней. */
  const stops = new Map<LevelInstance<object>, () => void>();
  /** Уровни приложения в порядке сборки. */
  const entries: Entry[] = [];
  /** Локальные уровни в порядке создания. */
  const locals = new Set<Entry>();
  /** Живые дочерние приложения. */
  const children = new Set<AppRecord>();
  let rules: LevelInstance<object> | undefined;

  const model = (
    given && rootByFacade.has(given) ? given : createModel(given ?? {})
  ) as Model<object>;
  // Узел модели, а не фасад: поле с именем из API (`patch`, `get`) затеняет метод фасада.
  const root = rootByFacade.get(model)!;

  if (initial) {
    // Копия: один снимок гидрирует много приложений (запросы сервера, тесты).
    if (initial.model !== undefined) {
      runReplaying(() => root.patch(cloneForHydration(initial.model)));
    }
    root.captureInitial();
  }

  const host = (
    key: string,
    deps: Readonly<Record<string, unknown>>,
    snapshot: Readonly<Record<string, unknown>> | undefined
  ): LevelHost => ({ key, deps, env, snapshot, replaying: isReplaying, trace });

  /**
   * Собрать уровень в области приложения: опции уровня проверяются на объекты другой копии ядра;
   * бросивший `setup` — `LEVEL_SETUP_FAILED`.
   */
  const build = (
    key: string,
    where: string,
    spec: LevelSpec,
    levelHost: LevelHost
  ): LevelInstance<object> => {
    const checked: LevelSpec = {
      ...spec,
      options: (deps) => checkOptionsRuntime(spec.options(deps), where),
    };
    try {
      return scope.run(() => buildLevel(checked, levelHost));
    } catch (error) {
      const code = (error as Partial<LevelError> | null)?.code;
      if (code === 'ASYNC_SETUP' || code === 'FOREIGN_RUNTIME') throw error;
      let message = key;
      if (/* @__PURE__ */ canReadNodeEnvironment() && process.env.NODE_ENV !== 'production') {
        const what =
          key === RULES_KEY ? 'правила приложения (rules) бросили' : `setup уровня «${key}» бросил`;
        message =
          `${what}: «${error instanceof Error ? error.message : String(error)}». Исходная ` +
          'ошибка — в cause; уровни, собранные раньше, сняты в обратном порядке.';
      }
      throw levelError('LEVEL_SETUP_FAILED', message, { cause: error });
    }
  };

  const specs: AppLevels = options.levels ? options.levels(model as never) : {};
  const keys = Object.keys(specs);
  /** Ключ токена → ключи уровней, которые его дают. */
  const providers = new Map<string, string[]>();
  const provide = (id: string, key: string): void => {
    const found = providers.get(id);
    if (found) found.push(key);
    else providers.set(id, [key]);
  };
  const owners = new Map<string, { readonly key: string; readonly def: object }>();
  for (const key of keys) {
    if (RESERVED.has(key)) {
      let message = key;
      if (/* @__PURE__ */ canReadNodeEnvironment() && process.env.NODE_ENV !== 'production') {
        message =
          `ключ уровня «${key}» занят приложением (${[...RESERVED].join(', ')}): лицо уровня ` +
          'стало бы полем приложения с тем же именем. Переименуйте уровень в levels.';
      }
      throw levelError('RESERVED_KEY', message);
    }
    const { def } = specs[key]!;
    const owner = owners.get(def.id);
    if (owner && owner.def !== def) {
      let message = `${owner.key}, ${key}: ${def.id}`;
      if (/* @__PURE__ */ canReadNodeEnvironment() && process.env.NODE_ENV !== 'production') {
        message =
          `уровни «${owner.key}» и «${key}» — разные определения с одним id «${def.id}». ` +
          'Зависимости находятся по id, и такие уровни не различить: дайте определениям ' +
          'разные id по соглашению scope/name@major.';
      }
      throw levelError('DUPLICATE_ID', message);
    }
    owners.set(def.id, { key, def });
    provide(def.id, key);
    if (def.provides && def.provides.id !== def.id) provide(def.provides.id, key);
    if (
      /* @__PURE__ */ canReadNodeEnvironment() &&
      process.env.NODE_ENV !== 'production' &&
      def.singleton
    ) {
      // Одиночка страницы у предка с тем же id: два экземпляра делят документ и хранилище.
      for (let at = parent; at; at = at.parent) {
        const shadowed = at.providers
          .get(def.id)
          ?.find((name) => at.specs[name]!.def.id === def.id);
        if (shadowed !== undefined) {
          console.warn(
            `[@reformer/core] уровень «${key}» (${def.id}) затеняет уровень родительского ` +
              `приложения «${shadowed}». Это одиночка страницы: два экземпляра делят документ, ` +
              'историю и хранилище. Встроенному в хост микрофронтенду уберите уровень из ' +
              'levels — зависимость найдётся у родителя.'
          );
          break;
        }
      }
    }
  }

  /**
   * Уровень, который даёт зависимость: ровно один по ключу токена — в своём приложении, а если
   * там нет, у ближайшего предка, где он есть.
   *
   * @returns Уровень; `undefined` — необязательной зависимости нет.
   */
  const providerOf = (
    owner: string,
    name: string,
    entry: DepsMap[string],
    local: boolean
  ): Link | undefined => {
    const { id } = tokenOf(entry);
    let found: readonly string[] | undefined = providers.get(id);
    let record: AppRecord | undefined;
    let depth = 0;
    for (let at = parent; found === undefined && at; at = at.parent) {
      found = at.providers.get(id);
      record = at;
      depth++;
    }
    if (found === undefined) {
      if ('optional' in entry) return undefined;
      let message = `${owner} ← ${name}`;
      if (/* @__PURE__ */ canReadNodeEnvironment() && process.env.NODE_ENV !== 'production') {
        message =
          `уровню «${owner}» нужна зависимость «${name}» (${id}). Добавьте в levels уровень ` +
          `${id} — определение с этим id или уровень, который его реализует (provides), — ` +
          'или объявите зависимость необязательной: optional(…).' +
          (local ? ' Локальный уровень берёт зависимости только из уровней приложения.' : '') +
          (parent ? ' У родительских приложений такого уровня тоже нет.' : '');
      }
      throw levelError('MISSING_DEP', message);
    }
    if (found.length > 1) {
      let message = `${owner} ← ${name}: ${found.join(', ')}`;
      if (/* @__PURE__ */ canReadNodeEnvironment() && process.env.NODE_ENV !== 'production') {
        message =
          `уровню «${owner}» нужна зависимость «${name}» (${id}), а её дают несколько уровней ` +
          `${record ? 'родительского ' : ''}приложения: ${found.join(', ')}. Зависимость по ` +
          'токену — ровно один уровень: оставьте один или свяжите уровни в rules(app) — там их ' +
          'лица доступны по ключам.';
      }
      throw levelError('AMBIGUOUS_DEP', message);
    }
    return { key: found[0]!, owner: record, depth };
  };

  /** Зависимости уровня: имя → уровень, который её дал. */
  const linksOf = (
    owner: string,
    spec: LevelSpec,
    local: boolean
  ): Record<string, Link | undefined> => {
    const links: Record<string, Link | undefined> = {};
    for (const name in spec.deps) links[name] = providerOf(owner, name, spec.deps[name]!, local);
    return links;
  };
  /** Лицо уровня, который дал зависимость. */
  const faceOf = (link: Link): unknown =>
    ((link.owner?.app ?? app) as unknown as Record<string, unknown>)[link.key];
  /** Лица зависимостей по именам. */
  const facesOf = (links: Readonly<Record<string, Link | undefined>>): Record<string, unknown> => {
    const faces: Record<string, unknown> = {};
    for (const name in links) {
      const link = links[name];
      faces[name] = link === undefined ? undefined : faceOf(link);
    }
    return faces;
  };
  /** Несобранная зависимость своего приложения: ключ её уровня. */
  const pendingOf = (link: Link | undefined): string | undefined =>
    link !== undefined && link.owner === undefined && !placed.has(link.key) ? link.key : undefined;

  const edges: Record<string, Record<string, Link | undefined>> = {};
  for (const key of keys) edges[key] = linksOf(key, specs[key]!, false);
  // Порядок сборки: первый по объявлению уровень, все зависимости которого уже собраны.
  const order: string[] = [];
  const placed = new Set<string>();
  const buildable = (key: string): boolean =>
    !placed.has(key) && Object.values(edges[key]!).every((link) => pendingOf(link) === undefined);
  while (order.length < keys.length) {
    const next = keys.find(buildable);
    if (next === undefined) {
      // У каждого несобранного уровня есть несобранная зависимость: идём по ним до повтора.
      const path: string[] = [];
      let key = keys.find((candidate) => !placed.has(candidate))!;
      while (!path.includes(key)) {
        path.push(key);
        key = Object.values(edges[key]!)
          .map(pendingOf)
          .find((dep) => dep !== undefined)!;
      }
      const cycle = [...path.slice(path.indexOf(key)), key].join(' → ');
      let message = cycle;
      if (/* @__PURE__ */ canReadNodeEnvironment() && process.env.NODE_ENV !== 'production') {
        message =
          `уровни зависят друг от друга по кругу: ${cycle}. Уровень собирается после своих ` +
          'зависимостей — разорвите круг: вынесите общее в отдельный уровень или свяжите уровни ' +
          'в rules(app).';
      }
      throw levelError('CYCLE', message);
    }
    order.push(next);
    placed.add(next);
  }

  const scope = createScope();
  // Ключи хранилища освобождаются со снятием приложения: их может занять следующее.
  if (storageKeys) scope.add(storageKeys.release);
  const all = (): LevelInstance<object>[] => [
    ...entries.map((entry) => entry.level),
    ...(rules ? [rules] : []),
    ...[...locals].map((entry) => entry.level),
  ];
  const whenReady = (): Promise<void> => Promise.all(all().map(levelReady)).then(() => undefined);
  /** Остановить запущенные уровни в обратном порядке; ошибки очисток — после всех остановок. */
  const stopAll = (): void => {
    const running = createScope();
    for (const stop of stops.values()) running.add(stop);
    stops.clear();
    running.dispose();
  };
  /** Ключ уровня в обзоре: уровень предка — с префиксом `../` на каждый шаг вверх. */
  const shown = (link: Link | undefined): string | undefined =>
    link === undefined ? undefined : '../'.repeat(link.depth) + link.key;
  /** Затихнуть: загрузки, отложенные записи модели и хуки `settle` — до предела раундов. */
  const quiet = async (): Promise<void> => {
    for (let round = 0; round < SETTLE_ROUNDS; round++) {
      await whenReady();
      const pending: PromiseLike<unknown>[] = [];
      const writes = deferredWritesSettled();
      if (writes) pending.push(writes);
      for (const level of all()) pending.push(...settleLevel(level));
      if (pending.length === 0) return;
      await Promise.allSettled(pending);
    }
  };

  const app = {
    model,
    get ready(): Promise<void> {
      return whenReady();
    },
    settled(settleOptions: { readonly timeout?: number } = {}): Promise<void> {
      const { timeout } = settleOptions;
      if (timeout === undefined) return quiet();
      return new Promise<void>((resolve) => {
        // Висящая загрузка не вешает ответ: по таймауту ожидание отпускает, загрузка идёт дальше.
        const cancel = env.clock.setTimeout(resolve, timeout);
        void quiet().then(() => {
          cancel();
          resolve();
        });
      });
    },
    snapshot(snapshotOptions: { readonly for?: 'ssr' | 'devtools' } = {}): AppSnapshot {
      const purpose = snapshotOptions.for ?? 'ssr';
      const levels: Record<string, Record<string, unknown>> = {};
      const local: Record<string, Record<string, unknown>> = {};
      const put = (
        into: Record<string, Record<string, unknown>>,
        key: string,
        level: LevelInstance<object>
      ): void => {
        const values = snapshotLevel(level, purpose);
        if (Object.keys(values).length > 0) into[key] = values;
      };
      for (const entry of entries) put(levels, entry.key, entry.level);
      if (rules) put(levels, RULES_KEY, rules);
      for (const entry of locals) {
        if (entry.snapshotKey !== undefined) put(local, entry.snapshotKey, entry.level);
      }
      return { v: 1, model: cloneForHydration(root.peek()), levels, local };
    },
    hydrate(snapshot: AppSnapshot): void {
      checkSnapshot(snapshot);
      runReplaying(() => {
        if (snapshot.model !== undefined) root.patch(cloneForHydration(snapshot.model));
        for (const entry of entries) {
          hydrateLevel(entry.level, snapshot.levels?.[entry.key] ?? NONE);
        }
        if (rules) hydrateLevel(rules, snapshot.levels?.[RULES_KEY] ?? NONE);
        for (const entry of locals) {
          if (entry.snapshotKey !== undefined) {
            hydrateLevel(entry.level, snapshot.local?.[entry.snapshotKey] ?? NONE);
          }
        }
      });
      emit({ type: 'hydrate' });
    },
    start(): () => void {
      if (scope.disposed) return () => {};
      if (starts++ === 0) {
        hydrating = false;
        try {
          for (const level of all()) stops.set(level, level.start());
        } catch (error) {
          starts = 0;
          stopAll();
          throw error;
        }
      }
      let stopped = false;
      return () => {
        if (stopped || scope.disposed) return;
        stopped = true;
        if (--starts === 0) stopAll();
      };
    },
    create<F extends object>(
      spec: LevelSpec<F>,
      createOptions: { readonly key?: string } = {}
    ): Store<F> {
      if (scope.disposed) throw new Error('[@reformer/core] app.create: приложение снято');
      const snapshotKey = createOptions.key;
      const key = snapshotKey ?? spec.def.id;
      const links = linksOf(key, spec, true);
      const level = build(
        key,
        `app.create(${key})`,
        spec,
        host(
          key,
          facesOf(links),
          snapshotKey !== undefined && hydrating
            ? (initial!.local?.[snapshotKey] ?? NONE)
            : undefined
        )
      );
      const entry: Entry = { key, snapshotKey, spec, level, deps: links, local: true };
      locals.add(entry);
      const teardown = (): void => {
        if (!locals.delete(entry)) return;
        detach();
        stops.delete(level);
        try {
          level.dispose();
        } finally {
          emit({ type: 'level', key, phase: 'disposed' });
        }
      };
      const detach = scope.add(teardown);
      emit({ type: 'level', key, phase: 'created' });
      try {
        const face = attachDispose(level.face as F, teardown);
        markOwn(face, 'level');
        if (env.ssr) level.load();
        else if (starts > 0) stops.set(level, level.start());
        return face;
      } catch (error) {
        teardown();
        throw error;
      }
    },
    get<F extends object>(token: { readonly id: string }): F | undefined {
      const link = providerOf('app.get', token.id, { optional: token }, false);
      return link === undefined ? undefined : (faceOf(link) as F);
    },
    inspect(): AppInspection {
      return {
        status: scope.disposed ? 'disposed' : starts > 0 ? 'running' : 'idle',
        starts,
        ssr: env.ssr,
        hydrated: initial !== undefined,
        levels: [...entries, ...locals].map((entry) => {
          const deps: Record<string, string | undefined> = {};
          for (const name in entry.deps) deps[name] = shown(entry.deps[name]);
          return {
            key: entry.key,
            id: entry.spec.def.id,
            provides: entry.spec.def.provides?.id,
            local: entry.local,
            deps,
            state: [...entry.level.states.keys()],
          };
        }),
        children: [...children].map((child) => child.app.inspect()),
      };
    },
    dispose(): void {
      if (scope.disposed) return;
      starts = 0;
      stops.clear();
      scope.dispose();
    },
  };

  try {
    for (const key of order) {
      const spec = specs[key]!;
      const level = build(
        key,
        `levels.${key}`,
        spec,
        host(key, facesOf(edges[key]!), initial ? (initial.levels?.[key] ?? NONE) : undefined)
      );
      markOwn(level.face, 'level');
      (app as Record<string, unknown>)[key] = level.face;
      entries.push({ key, spec, level, deps: edges[key]!, local: false });
    }
    markOwn(app, 'app');
    Object.freeze(app);
    const setupRules = options.rules;
    if (setupRules) {
      const spec = {
        def: {
          id: RULES_KEY,
          setup: (ctx: never) => (setupRules(app as never, ctx), {}),
        },
        deps: {},
        options: () => undefined,
      } as unknown as LevelSpec;
      rules = build(
        RULES_KEY,
        RULES_KEY,
        spec,
        host(RULES_KEY, {}, initial ? (initial.levels?.[RULES_KEY] ?? NONE) : undefined)
      );
    }
    // Подписки плагинов снимаются после очисток самих плагинов (область снимает в обратном порядке).
    scope.add(() => listeners.clear());
    const on = (listener: (event: AppEvent) => void): (() => void) => {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    };
    for (const plugin of options.plugins ?? []) {
      const cleanup = scope.run(() => plugin.setup(app as never, on));
      if (typeof cleanup === 'function') scope.add(cleanup);
    }
    const record: AppRecord = {
      app: app as unknown as AppState,
      parent,
      providers,
      specs,
      env,
      scope,
      emit,
      children,
    };
    records.set(app, record);
    if (parent) {
      // Ребёнок — до первой загрузки и старта: плагины родителя видят и их команды.
      parent.children.add(record);
      forward = (event) => parent.emit({ type: 'child', app: record.app, event });
      // Снятие родителя снимает ребёнка: его зависимости — уровни родителя.
      const detach = parent.scope.add(app.dispose);
      scope.add(() => {
        detach();
        parent.children.delete(record);
        forward = undefined;
        parent.emit({ type: 'app', app: record.app, phase: 'disposed' });
      });
      parent.emit({ type: 'app', app: record.app, phase: 'created' });
    }
    if (env.ssr) for (const level of all()) level.load();
    else if ((options.start ?? 'auto') === 'auto' && !initial) app.start();
  } catch (error) {
    try {
      app.dispose();
    } catch (disposeError) {
      // Ошибка сборки главнее: ошибка очистки уходит в обработчик ошибок страницы.
      reportListenerError(disposeError);
    }
    throw error;
  }
  return app as unknown as AppState<ModelValueOf<M>, L>;
}
