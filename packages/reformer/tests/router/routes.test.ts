/**
 * Маршруты и адреса маршрутизатора: разбор адреса, ранг маршрутов, сопоставление пути, сборка
 * адреса по имени — и кодеки параметров адреса.
 */

import { afterEach, describe, expect, it, vi } from 'vitest';
import { codecs } from '../../src/router/codecs';
import {
  compileRoutes,
  findRoute,
  fullPath,
  join,
  parsePath,
  parseQuery,
  routeLocation,
} from '../../src/router/routes';
import type { RouteDef } from '../../src/router/token';

afterEach(() => {
  vi.unstubAllEnvs();
});

const routes = (...paths: string[]): RouteDef[] =>
  paths.map((path, index) => ({ name: `r${index}`, path }));

/** Имя маршрута для пути: `null` — ни один не совпал. */
const nameOf = (defs: RouteDef[], pathname: string): string | null =>
  findRoute(compileRoutes(defs, ''), pathname)?.name ?? null;

describe('адрес', () => {
  it('parsePath: путь, строка запроса и якорь; пустые части — пустые строки', () => {
    expect(parsePath('/users?page=2#top')).toEqual({
      pathname: '/users',
      search: '?page=2',
      hash: '#top',
    });
    expect(parsePath('/a#x?y')).toEqual({ pathname: '/a', search: '', hash: '#x?y' });
    expect(parsePath('/a?#')).toEqual({ pathname: '/a', search: '', hash: '' });
    expect(parsePath('?q=1')).toEqual({ pathname: '/', search: '?q=1', hash: '' });
    expect(fullPath(parsePath('/a?b=1#c'))).toBe('/a?b=1#c');
  });

  it('join складывает части и убирает лишние косые черты', () => {
    expect(join('', '/')).toBe('/');
    expect(join('/billing', '/')).toBe('/billing');
    expect(join('/billing/', '//7/')).toBe('/billing/7');
  });

  it('join читает путь как браузер: обратная черта — разделитель, табуляция и перевод строки — прочь', () => {
    expect(join('', '/\t/evil.test')).toBe('/evil.test');
    expect(join('', '/\\evil.test')).toBe('/evil.test');
    expect(join('', '\\\\evil.test\\x')).toBe('/evil.test/x');
    expect(join('', '/a\nb\r/c')).toBe('/ab/c');
    expect(join('', '/%2F%2Fevil.test')).toBe('/%2F%2Fevil.test');
  });

  it('parseQuery: повторённый параметр — последнее значение', () => {
    expect(parseQuery('?a=1&b=x%20y&a=2')).toEqual({ a: '2', b: 'x y' });
    expect(parseQuery('')).toEqual({});
  });
});

describe('ранг и сопоставление', () => {
  it('статический сегмент выше параметра, параметр выше остатка, конец шаблона выше остатка', () => {
    const defs = routes('/users/:id', '/users/new', '/users', '/files/*', '/files/:name', '/*');
    expect(nameOf(defs, '/users/new')).toBe('r1');
    expect(nameOf(defs, '/users/7')).toBe('r0');
    expect(nameOf(defs, '/users')).toBe('r2');
    expect(nameOf(defs, '/files/a')).toBe('r4');
    expect(nameOf(defs, '/files/a/b')).toBe('r3');
    expect(nameOf(defs, '/files')).toBe('r3');
    expect(nameOf(defs, '/other/x')).toBe('r5');
  });

  it('при равном ранге побеждает объявленный первым', () => {
    expect(nameOf(routes('/a/:x', '/a/:y'), '/a/1')).toBe('r0');
    expect(nameOf(routes('/a/:y', '/a/:x'), '/a/1')).toBe('r0');
  });

  it('параметры декодируются; остаток пути — с косыми чертами; конечная черта не мешает', () => {
    const table = compileRoutes(routes('/users/:id', '/files/*', '/café'), '');
    expect(findRoute(table, '/users/caf%C3%A9')?.params).toEqual({ id: 'café' });
    expect(findRoute(table, '/users/%E0%A4%A')?.params).toEqual({ id: '%E0%A4%A' });
    expect(findRoute(table, '/files/a/b%20c')?.params).toEqual({ '*': 'a/b c' });
    expect(findRoute(table, '/caf%C3%A9')?.name).toBe('r2');
    expect(findRoute(table, '/users/7/')?.params).toEqual({ id: '7' });
    expect(findRoute(table, '/users')).toBeNull();
    expect(findRoute(table, '/users/7/edit')).toBeNull();
  });

  it('маршруты вида — от базы; совпадение отдаёт маршрут целиком', () => {
    const def: RouteDef = { name: 'invoice', path: '/:id', meta: { title: 'Счёт' } };
    const table = compileRoutes([def, { name: 'list', path: '/' }], '/billing');
    expect(findRoute(table, '/billing/7')).toEqual({
      name: 'invoice',
      params: { id: '7' },
      route: def,
    });
    expect(findRoute(table, '/billing')?.name).toBe('list');
    expect(findRoute(table, '/7')).toBeNull();
  });
});

describe('адрес маршрута по имени', () => {
  const table = compileRoutes(routes('/users/:id', '/files/*', '/'), '');

  it('параметры кодируются, остаток пути — как есть; запрос без null и undefined; якорь', () => {
    expect(
      routeLocation(table, {
        name: 'r0',
        params: { id: 'a b' },
        query: { page: 2, open: true, q: null, skip: undefined },
        hash: 'top',
      })
    ).toEqual({ pathname: '/users/a%20b', search: '?page=2&open=true', hash: '#top' });
    expect(routeLocation(table, { name: 'r1', params: { '*': 'a/b' } })).toEqual({
      pathname: '/files/a/b',
      search: '',
      hash: '',
    });
    expect(routeLocation(table, { name: 'r2' }).pathname).toBe('/');
  });

  it('неизвестное имя и пропущенный параметр — ошибка с подсказкой в разработке', () => {
    expect(() => routeLocation(table, { name: 'nope' })).toThrow(
      /UNKNOWN_ROUTE nope: маршрута с таким именем нет/
    );
    expect(() => routeLocation(table, { name: 'r0' })).toThrow(
      /MISSING_PARAM r0 :id: маршрут «r0» ждёт параметр/
    );
  });

  it('в production ошибка — код и имя', () => {
    vi.stubEnv('NODE_ENV', 'production');
    expect(() => routeLocation(table, { name: 'nope' })).toThrow(
      /^\[@reformer\/core\/router\] UNKNOWN_ROUTE nope$/
    );
  });
});

describe('кодеки', () => {
  it('int: целое, остальное — не годится', () => {
    expect(codecs.int.parse('-12')).toBe(-12);
    expect(codecs.int.parse('1.5')).toBeUndefined();
    expect(codecs.int.parse('abc')).toBeUndefined();
    expect(codecs.int.parse('99999999999999999999')).toBeUndefined();
    expect(codecs.int.format(3)).toBe('3');
  });

  it('string и bool', () => {
    expect(codecs.string.parse('a b')).toBe('a b');
    expect(codecs.string.format('x')).toBe('x');
    expect(codecs.bool.parse('true')).toBe(true);
    expect(codecs.bool.parse('false')).toBe(false);
    expect(codecs.bool.parse('1')).toBeUndefined();
    expect(codecs.bool.format(false)).toBe('false');
  });

  it('list: элементы через разделитель; один неразобранный — весь параметр', () => {
    const tags = codecs.list();
    expect(tags.parse('a,b')).toEqual(['a', 'b']);
    expect(tags.parse('')).toEqual([]);
    expect(tags.format(['a', 'b'])).toBe('a,b');
    const ids = codecs.list(codecs.int, '.');
    expect(ids.parse('1.2')).toEqual([1, 2]);
    expect(ids.parse('1.x')).toBeUndefined();
    expect(ids.format([1, 2])).toBe('1.2');
    const odd = codecs.list<number>({ parse: Number, format: () => undefined });
    expect(odd.format([1])).toBe('');
  });

  it('json: значение и проверка; испорченная строка не годится', () => {
    const any = codecs.json<{ a: number }>();
    expect(any.parse('{"a":1}')).toEqual({ a: 1 });
    expect(any.parse('{')).toBeUndefined();
    expect(any.format({ a: 1 })).toBe('{"a":1}');
    const numbers = codecs.json((value) => (typeof value === 'number' ? value : undefined));
    expect(numbers.parse('5')).toBe(5);
    expect(numbers.parse('"5"')).toBeUndefined();
  });
});
