/**
 * `@reformer/core/router` — маршрутизатор как уровень приложения: адрес страницы сигналами,
 * навигация с итогом, защита маршрутов, связь параметров адреса с полями модели.
 *
 * - `routerLevel({ routes, history?, login?, forbidden? })` — определение для приложения
 *   (`@reformer/core/app`): одиночка страницы с ключом `reformer/router@1`; защита `meta.auth` и
 *   `meta.can` — через уровни входа и прав по токенам. `createRouter(options)` — то же вне
 *   приложения.
 * - Лицо `RouterState`: `location`, `pathname`, `query`, `match`, `pending`, `redirect`,
 *   `notFound`; `navigate` → `ok` | `blocked` | `redirected` | `superseded`, `back`, `href`,
 *   `isActive`, `block`, `bindQuery`, `scope(base)` — вид для микрофронтенда.
 * - Адаптеры истории: `browserHistory`, `hashHistory`, `memoryHistory(url)` (сервер и тесты).
 * - `codecs` — кодеки параметров адреса для `bindQuery`: `int`, `string`, `bool`, `list`, `json`.
 * - `RouterToken` — токен маршрутизатора: зависимость других уровней и микрофронтендов без кода
 *   уровня.
 *
 * Вид маршрутов ядро не рисует: страницу выбирает приложение по `match`.
 *
 * @group Router
 * @module router
 */

export { createRouter, routerLevel } from './create-router';
export type { RouterLevel, RouterOptions } from './create-router';
export { browserHistory, hashHistory, memoryHistory } from './history';
export { codecs } from './codecs';
export type { Codecs } from './codecs';
export { RouterToken } from './token';
export type {
  BindQueryOptions,
  Codec,
  HistoryAdapter,
  NavigateOptions,
  NavigateResult,
  NavigationBlocker,
  RouteDef,
  RouteMatch,
  RouteMeta,
  RouteParams,
  RouteQuery,
  RouterLocation,
  RouterScopeOptions,
  RouterState,
  RouteTarget,
} from './token';
