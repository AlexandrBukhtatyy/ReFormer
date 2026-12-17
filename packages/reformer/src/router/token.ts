/**
 * Токен и лицо маршрутизатора: адрес страницы сигналами, навигация, защита маршрутов и связь
 * параметров адреса с полями модели.
 *
 * Маршрутизатор — одиночка страницы: у истории браузера один владелец. Микрофронтенд получает не
 * свой маршрутизатор, а вид маршрутизатора хоста с базовым путём ({@link RouterState.scope}).
 * Историю браузера, хеш или память (сервер, тесты) подключает адаптер ({@link HistoryAdapter}).
 * Вид маршрутов ядро не рисует: страницу выбирает приложение по `match`.
 *
 * Здесь только контракт — лицо, типы и токен; другие уровни берут маршрутизатор зависимостью по
 * {@link RouterToken}, не вшивая код уровня.
 *
 * @module router/token
 */

import type { ReadonlySignal, Signal } from '@preact/signals-core';
import { defineToken, type Token } from '../levels/token';

/**
 * Адрес страницы.
 *
 * @group Router
 */
export interface RouterLocation {
  /** Путь: `/users/42`. */
  readonly pathname: string;
  /** Строка запроса с `?` или пустая: `?page=2`. */
  readonly search: string;
  /** Якорь с `#` или пустой. */
  readonly hash: string;
  /** Состояние записи истории (`navigate(to, { state })`). */
  readonly state?: unknown;
}

/**
 * Параметры пути маршрута: `/users/:id` → `{ id: '42' }`.
 *
 * @group Router
 */
export type RouteParams = Readonly<Record<string, string>>;

/**
 * Параметры строки запроса: `?page=2&q=x` → `{ page: '2', q: 'x' }`. Повторённый параметр — его
 * последнее значение; список — значение с разделителем и кодек списка.
 *
 * @group Router
 */
export type RouteQuery = Readonly<Record<string, string>>;

/**
 * Метаданные маршрута: защита и свои поля приложения.
 *
 * @group Router
 */
export interface RouteMeta {
  /**
   * Маршрут только для вошедших: без входа навигация уходит на страницу входа с возвратом
   * (`next`), на сервере — выставляет `redirect`. Навигация ждёт, пока состояние входа станет
   * известно (`auth.ready`).
   */
  readonly auth?: boolean;
  /**
   * Право на маршрут: `[action, subject]` проверяется уровнем прав (`permissions.can`). Без права
   * защита уводит на `forbidden`, когда кончились первые загрузки приложения (`app.ready`): права,
   * которые свой уровень грузит в `onLoad`, к этому времени пришли. До того страница не
   * закрывается, а навигация к маршруту ждёт загрузок.
   */
  readonly can?: readonly [action: string, subject: string];
  /** Свои поля приложения: заголовок, раскладка. */
  readonly [field: string]: unknown;
}

/**
 * Маршрут: имя, шаблон пути и метаданные. Маршруты плоские, без вложенности.
 *
 * Шаблон: `/users/:id` — параметр сегмента, `/files/*` — остаток пути (параметр `*`). Из
 * совпавших маршрутов побеждает старший по рангу: статический сегмент выше параметра, параметр
 * выше остатка; при равном ранге — объявленный первым.
 *
 * @typeParam Name - Имена маршрутов.
 * @group Router
 */
export interface RouteDef<Name extends string = string> {
  /** Имя: цель навигации `{ name }` и `match.name`. */
  readonly name: Name;
  /** Шаблон пути. */
  readonly path: string;
  /** Метаданные: защита (`auth`, `can`) и свои поля. */
  readonly meta?: RouteMeta;
}

/**
 * Совпавший маршрут.
 *
 * @typeParam Name - Имена маршрутов.
 * @group Router
 */
export interface RouteMatch<Name extends string = string> {
  /** Имя маршрута. */
  readonly name: Name;
  /** Параметры пути. */
  readonly params: RouteParams;
  /** Маршрут целиком — с метаданными. */
  readonly route: RouteDef<Name>;
}

/**
 * Цель навигации: адрес (`'/users/42?tab=1'`) или маршрут по имени с параметрами.
 *
 * @typeParam Name - Имена маршрутов.
 * @group Router
 */
export type RouteTarget<Name extends string = string> =
  | string
  | {
      /** Имя маршрута. */
      readonly name: Name;
      /** Параметры пути. */
      readonly params?: Readonly<Record<string, string | number>>;
      /** Строка запроса: `null` и `undefined` — параметр не пишется. */
      readonly query?: Readonly<Record<string, string | number | boolean | null | undefined>>;
      /** Якорь без `#`. */
      readonly hash?: string;
    };

/**
 * Настройки навигации.
 *
 * @group Router
 */
export interface NavigateOptions {
  /** Заменить текущую запись истории, а не добавить новую. */
  readonly replace?: boolean;
  /** Состояние записи истории. */
  readonly state?: unknown;
}

/**
 * Итог навигации:
 *
 * - `ok` — адрес сменился;
 * - `blocked` — переход остановила блокировка ({@link RouterState.block});
 * - `redirected` — защита маршрута отправила на другой адрес (вход, нет прав);
 * - `superseded` — пока переход ждал, началась новая навигация: побеждает последняя.
 *
 * @group Router
 */
export type NavigateResult = 'ok' | 'blocked' | 'redirected' | 'superseded';

/**
 * Блокировка навигации: несохранённая форма, идущая загрузка.
 *
 * @param to - Куда переходят.
 * @param from - Откуда.
 * @returns `true` — остановить переход; промис — решение после подтверждения пользователя.
 *
 * @group Router
 */
export type NavigationBlocker = (
  to: RouterLocation,
  from: RouterLocation
) => boolean | PromiseLike<boolean>;

/**
 * Кодек параметра адреса: строка параметра ↔ значение поля.
 *
 * @typeParam T - Значение поля.
 *
 * @example
 * ```typescript
 * const int: Codec<number> = {
 *   parse: (raw) => (/^-?\d+$/.test(raw) ? Number(raw) : undefined),
 *   format: (value) => String(value),
 * };
 * ```
 *
 * @group Router
 */
export interface Codec<T> {
  /**
   * Значение из параметра.
   *
   * @param raw - Строка параметра.
   * @returns Значение; `undefined` — строка не годится (поле получает значение по умолчанию).
   */
  parse(raw: string): T | undefined;
  /**
   * Параметр из значения.
   *
   * @param value - Значение поля.
   * @returns Строка параметра; `undefined` — параметр не пишется.
   */
  format(value: T): string | undefined;
}

/**
 * Настройки {@link RouterState.bindQuery}.
 *
 * @typeParam T - Значение поля.
 * @group Router
 */
export interface BindQueryOptions<T> {
  /**
   * Значение без параметра, обязательно. Адрес без параметра или с параметром, который кодек не
   * разобрал, даёт полю это значение. Поле, которое кодек записывает так же (строки `format`
   * совпадают), убирает параметр из адреса.
   *
   * Задаётся явно, а не берётся из поля: значение поля в момент привязки зависит от гидратации
   * (снимок сервера, отрисовавшего `?page=3`, даёт полю 3) и от записей до привязки (локальный
   * уровень, созданный после старта). С таким значением без параметра адрес `/users` дал бы
   * странице 3, а начальная страница 0 записалась бы в адрес как `?page=0`.
   */
  readonly default: T;
  /** Запись поля в адрес заменяет запись истории, а не добавляет («назад» её минует). */
  readonly replace?: boolean;
}

/**
 * Настройки вида с базовым путём ({@link RouterState.scope}).
 *
 * @typeParam Name - Имена маршрутов вида.
 * @group Router
 */
export interface RouterScopeOptions<Name extends string = string> {
  /**
   * Маршруты вида — пути относительно базы: выбирают страницу микрофронтенда (`match`,
   * `notFound` вида), но не защищают — `meta.auth` и `meta.can` здесь не действуют. Без них —
   * маршруты маршрутизатора под базой, со своей защитой.
   */
  readonly routes?: readonly RouteDef<Name>[];
  /**
   * Префикс параметров `bindQuery` вида: два микрофронтенда с параметром `page` не делят его.
   * По умолчанию — сегменты базы через точку и точка: `/billing` → `billing.page`,
   * `/billing/admin` → `billing.admin.page`.
   */
  readonly queryPrefix?: string;
}

/**
 * Адаптер истории: где живёт адрес. Браузер (`browserHistory`), хеш (`hashHistory`) или память
 * (`memoryHistory(url)` — сервер и тесты).
 *
 * Адаптер не трогает платформу при создании: адрес читается вызовом `location()`, подписка на
 * переходы — `listen`. Поэтому адаптер браузера можно создать при сборке приложения и на сервере.
 *
 * @group Router
 */
export interface HistoryAdapter {
  /** Текущий адрес. */
  location(): RouterLocation;
  /**
   * Добавить запись истории.
   *
   * @param path - Путь приложения со строкой запроса и якорем: `/users?page=2`.
   * @param state - Состояние записи.
   */
  push(path: string, state?: unknown): void;
  /**
   * Заменить текущую запись истории.
   *
   * @param path - Путь приложения со строкой запроса и якорем.
   * @param state - Состояние записи.
   */
  replace(path: string, state?: unknown): void;
  /**
   * Перейти по истории: `-1` — назад.
   *
   * @param delta - На сколько записей.
   */
  go(delta: number): void;
  /**
   * Подписка на переходы не через `push` и `replace`: «назад», «вперёд», `go`.
   *
   * Сдвиг нужен блокировке: остановленное «назад» маршрутизатор возвращает `go(-delta)`. Сдвиг 0 —
   * неизвестен (запись без отметки адаптера, например открытая по ссылке с другим якорем): такой
   * переход блокировка не останавливает.
   *
   * @param listener - Получает новый адрес и сдвиг по истории: `-1` — назад на одну запись.
   * @returns Отписка.
   */
  listen(listener: (location: RouterLocation, delta: number) => void): () => void;
  /**
   * Адрес ссылки для пути приложения: у истории браузера — с базой сайта, у хеша — `#/path`.
   *
   * @param path - Путь приложения.
   * @returns Значение `href` ссылки.
   */
  createHref(path: string): string;
}

/**
 * Лицо маршрутизатора.
 *
 * Адрес — сигналы: страницы, таблицы и формы читают их в `computed` и эффектах. Навигация —
 * команда уровня; побеждает последняя. Защита маршрутов (`meta.auth`, `meta.can`) берёт уровни
 * входа и прав зависимостями по токенам; без них защита соответствующего вида не действует.
 *
 * @typeParam Name - Имена маршрутов.
 * @group Router
 */
export interface RouterState<Name extends string = string> {
  /** Адрес целиком. */
  readonly location: ReadonlySignal<RouterLocation>;
  /** Путь адреса. */
  readonly pathname: ReadonlySignal<string>;
  /** Параметры строки запроса. */
  readonly query: ReadonlySignal<RouteQuery>;
  /** Совпавший маршрут; `null` — адрес не совпал ни с одним. */
  readonly match: ReadonlySignal<RouteMatch<Name> | null>;
  /** Идёт навигация: ждёт состояния входа, блокировок или защиты. */
  readonly pending: ReadonlySignal<boolean>;
  /**
   * Куда защита маршрута отправляет адрес (вход с `next`, `forbidden`); `null` — не отправляет.
   * Адрес — от корня сайта; у вида ({@link RouterState.scope}) сигнал общий с хостом.
   *
   * - Сервер: защита не переходит, а выставляет `redirect` — ответ 302 на него. Он выводится из
   *   адреса, входа и прав, когда вход известен: читайте его после `app.ready` и `settled()`.
   * - Клиент: защита переходит сама, и `redirect` — куда она увела переход, создавший текущий
   *   адрес. Любой другой переход — `navigate`, «назад», запись поля `bindQuery` в адрес —
   *   сбрасывает его в `null`. Ответ сервера по нему решает только сервер (`env.ssr`).
   */
  readonly redirect: ReadonlySignal<string | null>;
  /**
   * Адрес не совпал ни с одним маршрутом: ответ сервера — 404. У вида
   * ({@link RouterState.scope}) — адрес под базой без маршрута вида; адрес вне базы — `false`.
   */
  readonly notFound: ReadonlySignal<boolean>;
  /**
   * Перейти по адресу или к маршруту по имени.
   *
   * @param to - Адрес или маршрут с параметрами.
   * @param options - Замена записи истории, состояние записи.
   * @returns Итог: `ok`, `blocked`, `redirected` или `superseded`.
   */
  navigate(to: RouteTarget<Name>, options?: NavigateOptions): Promise<NavigateResult>;
  /** Назад по истории. */
  back(): void;
  /**
   * Адрес ссылки: значение `href` для `<a>` (с базой сайта, у хеша — `#/…`).
   *
   * @param to - Адрес или маршрут с параметрами.
   * @returns Адрес ссылки.
   */
  href(to: RouteTarget<Name>): string;
  /**
   * Активна ли цель: текущий адрес — она или, без `exact`, вложен в неё (`/users/42` в
   * `/users`). Внутри `computed` — реактивно.
   *
   * @param to - Адрес или маршрут с параметрами.
   * @param options - `exact` — только точное совпадение пути.
   * @returns `true` — активна.
   */
  isActive(to: RouteTarget<Name>, options?: { readonly exact?: boolean }): boolean;
  /**
   * Блокировать навигацию, пока функция возвращает `true` (несохранённая форма). Блокировка
   * действует и на «назад» браузера. Снимается с областью, в которой поставлена (локальный
   * уровень микрофронтенда — с ним), или возвращённой функцией.
   *
   * @param blocker - Решение о переходе.
   * @returns Снять блокировку.
   */
  block(blocker: NavigationBlocker): () => void;
  /**
   * Связать поле модели с параметром адреса в обе стороны. Привязка снимается с областью, в
   * которой создана (правила приложения — с приложением), возвращённой функцией или со снятием
   * маршрутизатора.
   *
   * - Адрес → поле — сразу при вызове, и на сервере тоже: разметка `/users?page=3` рисуется со
   *   страницей 3, и снимок уносит её на клиент. Затем — при каждой смене адреса: навигация,
   *   «назад», «вперёд» (подписка на историю браузера — со старта приложения). Адрес главнее
   *   поля: значение, записанное в поле до привязки, заменяется значением из адреса или
   *   `default`. Значение, которое кодек записывает так же, как текущее, не пишется: после
   *   гидратации снимок и адрес совпадают, и записи нет.
   * - Запись из адреса идёт под флагом гидратации (`replaying`). Правила уровней, которые
   *   реагируют на поле, её пропускают: смена фильтра «назад» не сбрасывает страницу таблицы,
   *   ещё не загруженные данные её не обрезают.
   * - Поле → адрес — при записи поля: параметр пишется (`format`), а при значении `default`
   *   убирается; с `replace` — заменой записи истории. Поле, записанное в такте перехода
   *   (`navigate`, `back`, переход защиты), уходит в адрес своей записью до перехода — «назад»
   *   вернёт его. Адрес, который сменила сама история («назад» браузера), главнее поля, ещё не
   *   записанного в адрес.
   *
   * @typeParam T - Значение поля.
   * @param name - Имя параметра: `page`.
   * @param field - Поле модели: `app.model.$.filters.page`.
   * @param codec - Кодек параметра: строка ↔ значение.
   * @param options - Значение без параметра (обязательно), замена записи истории.
   * @returns Снять привязку.
   *
   * @example
   * ```typescript
   * // rules приложения: страница таблицы — в адресе, `/users` — первая страница.
   * // Кодек int — из примера Codec.
   * app.router.bindQuery('page', app.model.$.filters.page, int, { default: 0 });
   * ```
   */
  bindQuery<T>(
    name: string,
    field: Signal<T>,
    codec: Codec<T>,
    options: BindQueryOptions<T>
  ): () => void;
  /**
   * Вид для микрофронтенда с базовым путём. История остаётся одна: вид переходит через
   * маршрутизатор хоста. База сравнивается по сегментам: `/billing/7` под базой `/billing`, а
   * `/billing-old` — нет.
   *
   * - Относительно базы: `pathname` и `location.pathname` (адрес `/billing/7` → `/7`), `match`
   *   по маршрутам вида, цели `navigate`, `href` и `isActive` (`navigate('/7')` ведёт на
   *   `/billing/7`). Уйти за базу — `navigate` самого маршрутизатора, а не вида.
   * - Общее с хостом: строка запроса и якорь (`query` — все параметры адреса, префикс получает
   *   только `bindQuery`), `pending`, `back` (назад по общей истории, в том числе за базу),
   *   `redirect` — адрес от корня сайта, куда защита отправила переход.
   * - `block` вида останавливает любой переход страницы, в том числе уход за базу: несохранённая
   *   форма микрофронтенда держит и его закрытие. Блокировка получает адреса от корня сайта:
   *   цель может лежать вне базы.
   * - Адрес под базой, не совпавший ни с одним маршрутом вида, — `notFound` вида: страницу 404
   *   рисует микрофронтенд. Адрес вне базы — не адрес вида: `match` — `null`, `notFound` —
   *   `false`, `isActive` — `false`, `pathname` — путь хоста как есть.
   * - Ответ сервера (302 и 404) и защита маршрутов — по маршрутизатору хоста: маршрутов вида он
   *   не знает. `meta.auth` и `meta.can` в маршрутах вида не действуют (в разработке —
   *   предупреждение). Хост закрывает микрофронтенд и не отвечает 404 на его адреса маршрутом с
   *   остатком пути: `/billing/*` с защитой.
   *
   * Вид вида складывает базы: `router.scope('/billing').scope('/admin')` — база
   * `/billing/admin`.
   *
   * @typeParam N - Имена маршрутов вида.
   * @param base - Базовый путь: `/billing`.
   * @param options - Маршруты вида и префикс параметров.
   * @returns Вид маршрутизатора.
   */
  scope<N extends string = string>(base: string, options?: RouterScopeOptions<N>): RouterState<N>;
}

/**
 * Токен маршрутизатора: ключ `reformer/router@1`, лицо — {@link RouterState}.
 *
 * Микрофронтенд берёт маршрутизатор хоста зависимостью по токену и работает с его видом
 * (`router.scope('/billing')`).
 *
 * @example
 * ```typescript
 * import { computed } from '@reformer/core/signals';
 * import { defineLevel } from '@reformer/core/app';
 * import { RouterToken } from '@reformer/core/router';
 *
 * const billingLevel = defineLevel({
 *   id: 'acme/billing@1',
 *   deps: { router: RouterToken },
 *   setup: (ctx) => {
 *     const view = ctx.deps.router.scope('/billing');
 *     return { page: computed(() => view.match.value?.name ?? null) };
 *   },
 * });
 * ```
 *
 * @group Router
 */
export const RouterToken: Token<RouterState> =
  /* @__PURE__ */ defineToken<RouterState>('reformer/router@1');
