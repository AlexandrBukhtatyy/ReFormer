/**
 * Плагин приложения для расширения Redux DevTools: журнал команд уровней и записей модели,
 * перемотка по снимкам приложения.
 *
 * Плагин говорит с расширением через `window.__REDUX_DEVTOOLS_EXTENSION__.connect` — тот же
 * протокол, что у сторов без Redux. Журнал строится из событий приложения (`AppPlugin`) и подписок
 * на верхние ключи модели, а перемотка — живая гидратация `app.hydrate(снимок)`.
 *
 * @module devtools/redux-devtools
 */

import type { ReadonlySignal } from '@preact/signals-core';
import type { AppEvent, AppPlugin, AppSnapshot, AppState } from '../app/types';
import { canReadNodeEnvironment } from '../runtime-environment';
import { MASKED, maskPath, matchesPattern } from './mask';

/**
 * Настройки {@link reduxDevtools}.
 *
 * @group Devtools
 */
export interface ReduxDevtoolsOptions {
  /** Имя приложения в списке экземпляров расширения. По умолчанию его выбирает расширение. */
  readonly name?: string;
  /**
   * Сколько состояний держит журнал, считая начальное. Старшие записи сливаются в начальное
   * состояние — так же, как в самом расширении. По умолчанию 50.
   */
  readonly maxAge?: number;
  /**
   * Что не отправлять в расширение — на месте значения будет `'[masked]'`:
   *
   * - путь в состоянии через точку: `model.card.number`, `levels.profile.phone`,
   *   `children.#1.model.token`; `*` — любой ключ или индекс: `model.users.*.password`;
   * - аргументы команды — `уровень/команда`: `billing/pay`; `*` на месте уровня — команда с этим
   *   именем у любого уровня.
   *
   * И без маски не отправляются секреты уровней (`ctx.state(…, { ssr: false })`: сессия входа) и
   * аргументы команд `login` любого уровня — в них пароль.
   */
  readonly mask?: readonly string[];
}

/** Действие журнала расширения. */
interface DevtoolsAction {
  readonly type: string;
  readonly [field: string]: unknown;
}

/** Сообщение расширения подключению: `DISPATCH` — кнопки монитора (перемотка, фиксация). */
interface DevtoolsMessage {
  readonly type: string;
  readonly payload?:
    | string
    | { readonly type?: string; readonly actionId?: number; readonly index?: number };
}

/** Подключение к расширению — `connect(...)`. */
interface DevtoolsConnection {
  init(state: unknown): void;
  send(action: DevtoolsAction, state: unknown): void;
  subscribe(listener: (message: DevtoolsMessage) => void): (() => void) | void;
}

/** Расширение на странице: `window.__REDUX_DEVTOOLS_EXTENSION__`. */
interface DevtoolsExtension {
  connect(options: {
    readonly name?: string;
    readonly maxAge: number;
    readonly features: Readonly<Record<string, boolean>>;
  }): DevtoolsConnection;
}

/**
 * Кнопки монитора, которые плагин поддерживает: перемотка и выгрузка журнала. Пропуск и
 * перестановка действий, импорт и отправка действия из расширения скрыты — у приложения нет
 * редьюсера, чтобы переиграть журнал.
 */
const FEATURES = { jump: true, export: true };

/** Аргументы этих команд не отправляются никогда: в `login` — пароль. */
const SECRET_COMMANDS = ['*/login'];

/**
 * Состояние журнала: снимки приложений по меткам. Корень — пустая метка, дочерние приложения —
 * `#1`, `#2` в порядке создания (у внуков нумерация та же, общая).
 */
type Entry = Record<string, AppSnapshot>;

/** Префикс типа записи журнала для приложения с меткой. */
const prefix = (label: string): string => (label === '' ? '' : `${label}/`);

/**
 * Плагин приложения для расширения Redux DevTools: журнал команд и записей модели и перемотка.
 *
 * - **Команды уровней** — запись `уровень/команда` с аргументами (`{ type: 'users/setPage', args:
 *   [2] }`) и снимком приложения после команды. Асинхронная — когда её промис выполнился; упавшая —
 *   с полем `error`. Вложенная команда отдельной записи не даёт: её итог — в записи внешней.
 * - **Записи модели вне команд** (поле формы, `model.x = …`) — запись `model/<ключ>` на каждый
 *   изменённый верхний ключ модели (`model.$.<ключ>`), одна за микрозадачу, сколько бы полей под
 *   ключом ни менялось. Записи до команды попадают в журнал до неё.
 * - **Дочерние приложения** (`createApp({ parent })`) — в том же подключении: их записи с меткой
 *   (`#1/users/setPage`), их снимки — в `children` состояния.
 * - **Перемотка** (`JUMP_TO_STATE`, `JUMP_TO_ACTION`) — `app.hydrate(снимок)` по снимку,
 *   который плагин сохранил вместе с записью: типы листьев (`Date`, `Map`) не теряются, а
 *   операторы модели и правила уровней на перемотку не отвечают. `COMMIT` фиксирует текущее
 *   состояние начальным, `ROLLBACK` возвращает к нему, `RESET` — к состоянию при подключении.
 * - **Секреты** не уходят в расширение: снимок — серверный (`ssr: false` — сессия входа — в нём
 *   нет, и перемотка его не трогает), а поля и аргументы команд по маске заменяются на
 *   `'[masked]'`.
 *
 * Без расширения на странице и на сервере (`env.ssr`) плагин ничего не делает. Журнал держит до
 * `maxAge` снимков в памяти страницы: подключайте плагин в разработке.
 *
 * @param options - Имя в расширении, длина журнала, маска.
 * @returns Плагин для `createApp({ plugins })`.
 *
 * @example
 * ```typescript
 * import { createApp } from '@reformer/core/app';
 * import { reduxDevtools } from '@reformer/core/devtools';
 *
 * const app = createApp({
 *   model: { card: { number: '', holder: '' }, users: [] as User[] },
 *   levels,
 *   plugins: import.meta.env.DEV
 *     ? [reduxDevtools({ name: 'shop', maxAge: 100, mask: ['model.card.number'] })]
 *     : [],
 * });
 * ```
 *
 * @group Devtools
 */
export function reduxDevtools(options: ReduxDevtoolsOptions = {}): AppPlugin {
  const { name, maxAge = 50 } = options;
  const statePatterns: string[][] = [];
  const commandPatterns: string[][] = [];
  for (const pattern of [...SECRET_COMMANDS, ...(options.mask ?? [])]) {
    if (pattern.includes('/')) commandPatterns.push(pattern.split('/'));
    else statePatterns.push(pattern.split('.'));
  }

  return {
    name: 'redux-devtools',
    setup(app, on) {
      const extension = (globalThis as { __REDUX_DEVTOOLS_EXTENSION__?: DevtoolsExtension })
        .__REDUX_DEVTOOLS_EXTENSION__;
      if (extension === undefined || app.inspect().ssr) return;
      const connection = extension.connect({ name, maxAge, features: FEATURES });

      /** Живые приложения по меткам. */
      const apps = new Map<string, AppState>();
      const labels = new WeakMap<AppState, string>();
      /** Отписки от модели живых приложений. */
      const stops = new Map<AppState, () => void>();
      /** Типы записей `model/<ключ>`, ещё не отправленных. */
      const dirty = new Set<string>();
      /** Журнал: номер записи в расширении → снимки; `0` — начальное (зафиксированное). */
      let history = new Map<number, Entry>();
      let lastId = 0;
      let children = 0;
      let rewinding = false;
      let queued = false;

      const capture = (): Entry => {
        const entry: Entry = {};
        for (const [label, target] of apps) entry[label] = target.snapshot();
        return entry;
      };
      /** Состояние для расширения: снимок корня, дочерние — в `children`, скрытое — заглушкой. */
      const view = (entry: Entry): unknown => {
        const { '': root, ...rest } = entry;
        let state: unknown = Object.keys(rest).length > 0 ? { ...root, children: rest } : root;
        for (const pattern of statePatterns) state = maskPath(state, pattern);
        return state;
      };
      const record = (action: DevtoolsAction, entry: Entry = capture()): void => {
        history.set(++lastId, entry);
        if (history.size > maxAge) {
          // Как в расширении: старшая запись после начальной сливается в начальное состояние.
          const ids = history.keys();
          ids.next();
          const oldest = ids.next().value!;
          history.set(0, history.get(oldest)!);
          history.delete(oldest);
        }
        connection.send(action, view(entry));
      };
      const reset = (entry: Entry): void => {
        history = new Map([[0, entry]]);
        lastId = 0;
        connection.init(view(entry));
      };
      /** Отправить записи модели вне команд: по одной на изменённый верхний ключ. */
      const flush = (): void => {
        queued = false;
        if (dirty.size === 0) return;
        const entry = capture();
        for (const type of dirty) record({ type }, entry);
        dirty.clear();
      };
      /** Следить за верхними ключами модели приложения. */
      const watch = (target: AppState, label: string): void => {
        apps.set(label, target);
        labels.set(target, label);
        const signals = target.model.$ as unknown as Readonly<
          Record<string, ReadonlySignal<unknown>>
        >;
        const unsubscribes = Object.keys(signals).map((key) => {
          let subscribed = false;
          return signals[key]!.subscribe(() => {
            // Первый вызов — сама подписка, а не запись.
            if (!subscribed || rewinding) return void (subscribed = true);
            dirty.add(`${prefix(label)}model/${key}`);
            if (!queued) {
              queued = true;
              queueMicrotask(flush);
            }
          });
        });
        stops.set(target, () => {
          for (const unsubscribe of unsubscribes) unsubscribe();
          apps.delete(label);
          stops.delete(target);
        });
      };
      const handle = (event: AppEvent, label: string): void => {
        // Метку ребёнок получает событием `app` — раньше любых своих событий.
        if (event.type === 'child') return handle(event.event, labels.get(event.app)!);
        if (event.type === 'app') {
          if (event.phase === 'created') watch(event.app, `#${++children}`);
          else stops.get(event.app)?.();
          return;
        }
        if (rewinding || event.type === 'level') return;
        if (event.type === 'hydrate') {
          dirty.clear();
          return record({ type: `${prefix(label)}@hydrate` });
        }
        if (event.parent !== undefined) return;
        if (event.phase === 'start') return flush();
        // Записи модели внутри команды — часть её записи.
        dirty.clear();
        const secret = commandPatterns.some((pattern) =>
          matchesPattern(pattern, [event.level, event.name])
        );
        record({
          type: `${prefix(label)}${event.level}/${event.name}`,
          args: secret ? MASKED : event.args,
          ...(event.phase === 'error' && { error: String(event.error) }),
        });
      };
      /** Перемотка: живая гидратация живых приложений снимками записи. */
      const rewind = (entry: Entry | undefined): void => {
        if (entry === undefined) {
          if (/* @__PURE__ */ canReadNodeEnvironment() && process.env.NODE_ENV !== 'production') {
            console.warn(
              '[@reformer/core] devtools: этого состояния нет в журнале плагина — оно старше ' +
                'maxAge или импортировано в расширение. Перемотка пропущена: плагин перематывает ' +
                'только по снимкам, которые отправил сам.'
            );
          }
          return;
        }
        flush();
        rewinding = true;
        try {
          for (const label in entry) apps.get(label)?.hydrate(entry[label]!);
        } finally {
          rewinding = false;
        }
      };

      watch(app, '');
      const initial = capture();
      reset(initial);
      const unsubscribe = connection.subscribe((message) => {
        const payload = message.payload;
        if (message.type !== 'DISPATCH' || typeof payload !== 'object') return;
        const { type, actionId, index } = payload;
        if (type === 'JUMP_TO_STATE' || type === 'JUMP_TO_ACTION') {
          // Номер записи; у старых версий расширения — только место в журнале.
          const id = actionId ?? (index === undefined ? undefined : [...history.keys()][index]);
          rewind(id === undefined ? undefined : history.get(id));
        } else if (type === 'COMMIT') {
          reset(capture());
        } else if (type === 'ROLLBACK' || type === 'RESET') {
          const entry = type === 'RESET' ? initial : history.get(0)!;
          rewind(entry);
          reset(entry);
        }
      });
      const off = on((event) => handle(event, ''));
      return () => {
        off();
        if (typeof unsubscribe === 'function') unsubscribe();
        for (const stop of [...stops.values()]) stop();
      };
    },
  };
}
