/**
 * Адреса и маршруты: разбор адреса, сопоставление пути с маршрутами по рангу и сборка адреса по
 * имени маршрута.
 *
 * Маршруты плоские. Ранг шаблона — по сегментам слева направо: статический сегмент выше параметра
 * (`:id`), параметр выше конца шаблона, конец выше остатка пути (`*`). Поэтому `/users/new`
 * побеждает `/users/:id`, а `/files` — `/files/*`; при равном ранге побеждает объявленный первым.
 *
 * @module router/routes
 */

import { canReadNodeEnvironment } from '../runtime-environment';
import type { RouteDef, RouteMatch, RouteQuery, RouterLocation, RouteTarget } from './token';

/**
 * Маршрут, готовый к сопоставлению: сегменты шаблона от корня сайта и ранг.
 *
 * @internal
 */
export interface CompiledRoute {
  readonly def: RouteDef;
  readonly segments: readonly string[];
  readonly rank: readonly number[];
}

/**
 * Путь из частей: `join('/billing', '/7')` → `/billing/7`. Лишние и конечные `/` убираются.
 *
 * Путь читается так же, как его прочтёт разбор адреса в браузере: обратная косая черта — тоже
 * разделитель, а табуляция и перевод строки выбрасываются. Иначе путь `/\t/evil.test` или
 * `/\evil.test` браузер прочёл бы как адрес другого сайта (`//evil.test`).
 *
 * @internal
 */
export const join = (...parts: string[]): string =>
  '/' +
  parts
    .join('/')
    .replace(/[\t\n\r]/g, '')
    .split(/[/\\]/)
    .filter(Boolean)
    .join('/');

/**
 * Адрес из строки: путь, строка запроса (`?…` или пусто) и якорь (`#…` или пусто).
 *
 * @internal
 */
export function parsePath(path: string): RouterLocation {
  const hashAt = path.indexOf('#');
  const rest = hashAt < 0 ? path : path.slice(0, hashAt);
  const searchAt = rest.indexOf('?');
  return {
    pathname: (searchAt < 0 ? rest : rest.slice(0, searchAt)) || '/',
    search: searchAt < 0 || searchAt === rest.length - 1 ? '' : rest.slice(searchAt),
    hash: hashAt < 0 || hashAt === path.length - 1 ? '' : path.slice(hashAt),
  };
}

/**
 * Адрес строкой: путь, строка запроса и якорь.
 *
 * @internal
 */
export const fullPath = (location: RouterLocation): string =>
  location.pathname + location.search + location.hash;

/**
 * Параметры строки запроса; повторённый параметр — его последнее значение.
 *
 * @internal
 */
export const parseQuery = (search: string): RouteQuery =>
  Object.fromEntries(new URLSearchParams(search));

/** Сегмент адреса без процентного кодирования; испорченное кодирование — как есть. */
const decode = (part: string): string => {
  try {
    return decodeURIComponent(part);
  } catch {
    return part;
  }
};

/**
 * Сравнить ранги: больше нуля — первый выше. Ранги различаются не позже конца более короткого:
 * конец шаблона (2) не равен рангу сегмента.
 */
const compareRank = (a: readonly number[], b: readonly number[]): number => {
  let index = 0;
  while (index < a.length - 1 && a[index] === b[index]) index++;
  return a[index]! - b[index]!;
};

/**
 * Подготовить маршруты: шаблоны от корня сайта (`base` + путь маршрута) по убыванию ранга. Сортировка
 * устойчива: при равном ранге порядок объявления сохраняется.
 *
 * @internal
 */
export const compileRoutes = (routes: readonly RouteDef[], base: string): CompiledRoute[] =>
  routes
    .map((def) => {
      const segments = join(base, def.path).split('/').filter(Boolean);
      // Статический сегмент — 4, параметр — 3, конец шаблона — 2, остаток пути — 1.
      const rank = segments.map((segment) => (segment === '*' ? 1 : segment[0] === ':' ? 3 : 4));
      return { def, segments, rank: [...rank, 2] };
    })
    .sort((a, b) => compareRank(b.rank, a.rank));

/**
 * Маршрут для пути: первый по рангу совпавший; `null` — ни один.
 *
 * @internal
 */
export function findRoute(routes: readonly CompiledRoute[], pathname: string): RouteMatch | null {
  const parts = pathname.split('/').filter(Boolean).map(decode);
  next: for (const { def, segments } of routes) {
    const params: Record<string, string> = {};
    for (let index = 0; index < segments.length; index++) {
      const segment = segments[index]!;
      if (segment === '*') {
        params['*'] = parts.slice(index).join('/');
        return { name: def.name, params, route: def };
      }
      const part = parts[index];
      if (part === undefined) continue next;
      if (segment[0] === ':') params[segment.slice(1)] = part;
      else if (segment !== part) continue next;
    }
    if (parts.length === segments.length) return { name: def.name, params, route: def };
  }
  return null;
}

/**
 * Ошибка цели навигации: в production — код и имя, в разработке — с подсказкой.
 *
 * Подсказку дописывает место вызова в своей ветке разработки, а не передаёт аргументом: строка
 * аргумента осталась бы в production-бандле, даже если функция её не читает.
 */
function targetError(message: string): Error {
  return new Error(`[@reformer/core/router] ${message}`);
}

/**
 * Адрес маршрута по имени: шаблон с параметрами, строка запроса и якорь.
 *
 * @throws Маршрута с таким именем нет или не передан параметр шаблона.
 *
 * @internal
 */
export function routeLocation(
  routes: readonly CompiledRoute[],
  target: Exclude<RouteTarget, string>
): RouterLocation {
  const found = routes.find((route) => route.def.name === target.name);
  if (!found) {
    let message = `UNKNOWN_ROUTE ${target.name}`;
    if (/* @__PURE__ */ canReadNodeEnvironment() && process.env.NODE_ENV !== 'production') {
      message +=
        ': маршрута с таким именем нет среди маршрутов маршрутизатора (у вида scope — среди его маршрутов).';
    }
    throw targetError(message);
  }
  const pathname = join(
    ...found.segments.map((segment) => {
      if (segment !== '*' && segment[0] !== ':') return segment;
      const value = target.params?.[segment === '*' ? '*' : segment.slice(1)];
      if (value === undefined) {
        let message = `MISSING_PARAM ${target.name} ${segment}`;
        if (/* @__PURE__ */ canReadNodeEnvironment() && process.env.NODE_ENV !== 'production') {
          message += `: маршрут «${target.name}» ждёт параметр «${segment}» в params.`;
        }
        throw targetError(message);
      }
      // Остаток пути — несколько сегментов: косые черты в нём остаются.
      return segment === '*' ? String(value) : encodeURIComponent(value);
    })
  );
  const query = new URLSearchParams();
  for (const [name, value] of Object.entries(target.query ?? {})) {
    if (value !== null && value !== undefined) query.set(name, String(value));
  }
  const search = query.toString();
  return { pathname, search: search && `?${search}`, hash: target.hash ? `#${target.hash}` : '' };
}
