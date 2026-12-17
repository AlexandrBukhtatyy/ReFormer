/**
 * Уровень маршрутизатора: адрес сигналами, навигация с итогом, блокировки, защита маршрутов,
 * связь параметров адреса с полями модели и виды с базовым путём.
 *
 * Что проверяется:
 *
 * - `match`, `notFound`, `query`, `href`, `isActive` по адресу; ранг маршрутов — в routes.test.ts;
 * - `navigate`: `ok`, `blocked`, `redirected`, `superseded`; замена записи, состояние, `pending`;
 * - блокировка «назад»: запись возвращается, пока блокировка решает;
 * - защита `meta.auth` и `meta.can` — с поддельными уровнями входа и прав по токенам: ожидание
 *   `auth.ready`, вход с `next`, `forbidden`, слежение за выходом после старта;
 * - `bindQuery`: адрес → поле сразу, при навигации и «назад» — под флагом воспроизведения; поле →
 *   адрес одной записью на такт; `default` убирает параметр; снятие привязки;
 * - `scope(base)`: адреса относительно базы, адрес вне базы, вложенный вид, префикс параметров;
 * - старт: сверка адреса с историей, подписка на неё и отписка при остановке.
 */

import { afterEach, describe, expect, it, vi } from 'vitest';
import { batch, computed, effect, signal } from '@preact/signals-core';
import { createApp } from '../../src/app/create-app';
import type { AppSnapshot } from '../../src/app/types';
import { AuthToken, type AuthState, type AuthStatus } from '../../src/auth/token';
import { createLevel, defineLevel } from '../../src/levels/define-level';
import { watchField } from '../../src/model/behaviors-value';
import { createScope } from '../../src/model/scope';
import { PermissionsToken, type PermissionSet } from '../../src/permissions/token';
import { createRouter, routerLevel, type RouterOptions } from '../../src/router/create-router';
import { codecs } from '../../src/router/codecs';
import { memoryHistory } from '../../src/router/history';
import type { HistoryAdapter, RouteDef, RouterLocation } from '../../src/router/token';
import { deferred, flushMicrotasks } from '../test-utils/async';

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});

const ROUTES = [
  { name: 'home', path: '/' },
  { name: 'users', path: '/users' },
  { name: 'user', path: '/users/:id' },
  { name: 'login', path: '/login' },
  { name: 'admin', path: '/admin', meta: { auth: true } },
  { name: 'reports', path: '/reports', meta: { can: ['read', 'Report'] } },
  { name: 'billing', path: '/billing/*' },
] as const satisfies readonly RouteDef[];

type Name = (typeof ROUTES)[number]['name'];

/** Маршрутизатор вне приложения на истории в памяти; `deps` — поддельные вход и права. */
function setup(url = '/', options: Partial<RouterOptions<Name>> = {}, deps = {}) {
  const history = memoryHistory(url);
  const router = createLevel(routerLevel({ routes: ROUTES, history, ...options }), { deps });
  return { router, history };
}

/** Поддельный уровень входа: статус под управлением теста, `ready` — когда статус известен. */
function fakeAuth(initial: AuthStatus) {
  const status = signal<AuthStatus>(initial);
  let done!: () => void;
  const ready = new Promise<void>((resolve) => (done = resolve));
  if (initial !== 'restoring') done();
  const face = {
    status,
    isAuthenticated: computed(() => status.value === 'authenticated'),
    ready,
  } as unknown as AuthState;
  return {
    face,
    status,
    finish(next: AuthStatus) {
      status.value = next;
      done();
    },
  };
}

/** Поддельный уровень прав: разрешено то, что лежит в `allowed` (`'read:Report'`). */
function fakePermissions(...allowed: string[]) {
  const rules = signal(new Set(allowed));
  const face = {
    can: (action: string, subject: string) => rules.value.has(`${action}:${subject}`),
  } as unknown as PermissionSet;
  return { face, rules };
}

const path = (location: RouterLocation): string =>
  location.pathname + location.search + location.hash;

describe('адрес и совпадение', () => {
  it('адрес из истории при сборке: match, query, notFound', () => {
    const { router } = setup('/users/7?tab=info#top');
    expect(router.location.value).toEqual({
      pathname: '/users/7',
      search: '?tab=info',
      hash: '#top',
    });
    expect(router.pathname.value).toBe('/users/7');
    expect(router.query.value).toEqual({ tab: 'info' });
    expect(router.match.value).toEqual({ name: 'user', params: { id: '7' }, route: ROUTES[2] });
    expect(router.notFound.value).toBe(false);
    expect(router.redirect.value).toBeNull();
    expect(router.pending.value).toBe(false);
    router.dispose();
  });

  it('адрес без маршрута — notFound', async () => {
    const { router } = setup('/nope');
    expect(router.match.value).toBeNull();
    expect(router.notFound.value).toBe(true);
    await router.navigate('/users');
    expect(router.notFound.value).toBe(false);
    router.dispose();
  });

  it('href: путь и маршрут по имени через адаптер истории; isActive — с вложением и точно', async () => {
    const history: HistoryAdapter = { ...memoryHistory('/users/7'), createHref: (to) => `#${to}` };
    const router = createRouter({ routes: ROUTES, history });
    expect(router.href({ name: 'user', params: { id: 'a b' }, query: { tab: 1 } })).toBe(
      '#/users/a%20b?tab=1'
    );
    expect(router.href('/users?page=2')).toBe('#/users?page=2');
    expect(router.isActive('/users')).toBe(true);
    expect(router.isActive('/users', { exact: true })).toBe(false);
    expect(router.isActive({ name: 'user', params: { id: 7 } }, { exact: true })).toBe(true);
    expect(router.isActive('/')).toBe(true);
    expect(router.isActive('/use')).toBe(false);
    const active = computed(() => router.isActive('/admin'));
    expect(active.value).toBe(false);
    await router.navigate('/admin');
    expect(active.value).toBe(true);
    router.dispose();
  });
});

describe('navigate', () => {
  it('ok: путь или маршрут по имени; запись истории; «назад» возвращает', async () => {
    const { router, history } = setup('/');
    expect(await router.navigate('/users?page=2#list')).toBe('ok');
    expect(path(router.location.value)).toBe('/users?page=2#list');
    expect(router.query.value).toEqual({ page: '2' });
    expect(
      await router.navigate({ name: 'user', params: { id: 7 }, query: { tab: 'x' }, hash: 'a' })
    ).toBe('ok');
    expect(path(history.location())).toBe('/users/7?tab=x#a');
    router.back();
    expect(path(router.location.value)).toBe('/users?page=2#list');
    router.dispose();
  });

  it('replace заменяет запись; тот же адрес новой записи не даёт; state — в location', async () => {
    const { router } = setup('/');
    await router.navigate('/users');
    await router.navigate('/admin', { replace: true, state: { from: 'menu' } });
    expect(router.location.value.state).toEqual({ from: 'menu' });
    await router.navigate('/admin');
    expect(router.location.value.state).toBeUndefined();
    router.back();
    expect(router.pathname.value).toBe('/');
    router.dispose();
  });

  it('путь без ведущей черты и адрес другого сайта — пути приложения', async () => {
    const { router } = setup('/');
    await router.navigate('users');
    expect(router.pathname.value).toBe('/users');
    await router.navigate('https://evil.test/x');
    expect(router.pathname.value).toBe('/https:/evil.test/x');
    // next из адреса: ни переход, ни ссылка не уводят на другой сайт.
    const next = new URLSearchParams('next=%2F%09%2Fevil.test%3Fa%3D1').get('next')!;
    expect(router.href(next)).toBe('/evil.test?a=1');
    expect(router.href('/\\evil.test')).toBe('/evil.test');
    expect(router.href('//evil.test')).toBe('/evil.test');
    await router.navigate(next);
    expect(path(router.location.value)).toBe('/evil.test?a=1');
    router.dispose();
  });

  it('неизвестный маршрут — ошибка сразу', () => {
    const { router } = setup('/');
    expect(() => router.navigate({ name: 'nope' as Name })).toThrow(/UNKNOWN_ROUTE nope/);
    router.dispose();
  });

  it('blocked: блокировка остановила переход; снятая блокировка не мешает', async () => {
    const { router } = setup('/users');
    const seen: [string, string][] = [];
    const unblock = router.block((to, from) => {
      seen.push([path(to), path(from)]);
      return true;
    });
    expect(await router.navigate('/admin?x=1')).toBe('blocked');
    expect(router.pathname.value).toBe('/users');
    expect(seen).toEqual([['/admin?x=1', '/users']]);
    unblock();
    unblock();
    expect(await router.navigate('/admin')).toBe('ok');
    router.dispose();
  });

  it('блокировка с промисом: pending, пока решает; false — переход идёт', async () => {
    const { router } = setup('/users');
    const answer = deferred<boolean>();
    router.block(() => answer.promise);
    const result = router.navigate('/admin');
    expect(router.pending.value).toBe(true);
    expect(router.pathname.value).toBe('/users');
    answer.resolve(false);
    expect(await result).toBe('ok');
    expect(router.pending.value).toBe(false);
    expect(router.pathname.value).toBe('/admin');
    router.dispose();
  });

  it('блокировка снимается с областью, в которой поставлена', async () => {
    const { router } = setup('/users');
    const scope = createScope();
    scope.run(() => router.block(() => true));
    expect(await router.navigate('/admin')).toBe('blocked');
    scope.dispose();
    expect(await router.navigate('/admin')).toBe('ok');
    router.dispose();
  });

  it('superseded: побеждает последняя навигация', async () => {
    const { router } = setup('/');
    const answer = deferred<boolean>();
    router.block((to) => (to.pathname === '/users' ? answer.promise : false));
    const first = router.navigate('/users');
    expect(await router.navigate('/admin')).toBe('ok');
    answer.resolve(false);
    expect(await first).toBe('superseded');
    expect(router.pathname.value).toBe('/admin');
    router.dispose();
  });
});

describe('«назад» с блокировкой', () => {
  it('без блокировки «назад» меняет адрес', async () => {
    const { router, history } = setup('/');
    await router.navigate('/users');
    history.go(-1);
    expect(router.pathname.value).toBe('/');
    router.dispose();
  });

  it('блокировка возвращает запись и держит адрес', async () => {
    const { router, history } = setup('/');
    await router.navigate('/users');
    router.block(() => true);
    router.back();
    await flushMicrotasks();
    expect(router.pathname.value).toBe('/users');
    expect(history.location().pathname).toBe('/users');
    router.dispose();
  });

  it('пока блокировка решает — pending; разрешила — переход «назад» повторяется', async () => {
    const { router, history } = setup('/');
    await router.navigate('/users');
    await router.navigate('/admin');
    const answer = deferred<boolean>();
    const seen: string[] = [];
    router.block((to, from) => {
      seen.push(`${to.pathname} ← ${from.pathname}`);
      return answer.promise;
    });
    history.go(-2);
    expect(history.location().pathname).toBe('/admin');
    expect(router.pending.value).toBe(true);
    answer.resolve(false);
    await flushMicrotasks();
    expect(seen).toEqual(['/ ← /admin']);
    expect(router.pathname.value).toBe('/');
    expect(history.location().pathname).toBe('/');
    expect(router.pending.value).toBe(false);
    router.dispose();
  });

  it('новая навигация, пока блокировка решает «назад», вытесняет его', async () => {
    const { router, history } = setup('/');
    await router.navigate('/users');
    const answer = deferred<boolean>();
    router.block((to) => (to.pathname === '/' ? answer.promise : false));
    history.go(-1);
    await router.navigate('/admin');
    answer.resolve(false);
    await flushMicrotasks();
    expect(router.pathname.value).toBe('/admin');
    router.dispose();
  });

  it('сдвиг неизвестен — переход не останавливается', () => {
    const base = memoryHistory('/a');
    let listener: ((location: RouterLocation, delta: number) => void) | undefined;
    const history: HistoryAdapter = { ...base, listen: (fn) => ((listener = fn), () => {}) };
    const router = createRouter({ routes: ROUTES, history });
    router.block(() => true);
    listener!({ pathname: '/users', search: '', hash: '' }, 0);
    expect(router.pathname.value).toBe('/users');
    router.dispose();
  });
});

describe('защита маршрутов', () => {
  it('meta.auth без входа — на страницу входа с next; вошёл — ok', async () => {
    const auth = fakeAuth('anonymous');
    const { router } = setup('/', {}, { auth: auth.face });
    expect(await router.navigate('/admin?tab=1')).toBe('redirected');
    expect(path(router.location.value)).toBe('/login?next=%2Fadmin%3Ftab%3D1');
    expect(router.redirect.value).toBe('/login?next=%2Fadmin%3Ftab%3D1');
    expect(router.query.value.next).toBe('/admin?tab=1');
    auth.status.value = 'authenticated';
    expect(await router.navigate(router.query.value.next!, { replace: true })).toBe('ok');
    expect(router.redirect.value).toBeNull();
    expect(path(router.location.value)).toBe('/admin?tab=1');
    router.dispose();
  });

  it('навигация ждёт auth.ready; новая навигация вытесняет ждущую', async () => {
    const auth = fakeAuth('restoring');
    const { router } = setup('/', {}, { auth: auth.face });
    const first = router.navigate('/admin');
    expect(router.pending.value).toBe(true);
    const second = router.navigate('/admin');
    auth.finish('authenticated');
    expect(await first).toBe('superseded');
    expect(await second).toBe('ok');
    expect(router.pending.value).toBe(false);
    // Состояние входа известно — навигация к защищённому маршруту не ждёт.
    await router.navigate('/');
    void router.navigate('/admin');
    expect(router.pathname.value).toBe('/admin');
    router.dispose();
  });

  it('meta.can: нет права — forbidden, без входа — вход; право есть — ok', async () => {
    const auth = fakeAuth('authenticated');
    const permissions = fakePermissions();
    const { router } = setup('/users', {}, { auth: auth.face, permissions: permissions.face });
    expect(await router.navigate('/reports')).toBe('redirected');
    expect(router.pathname.value).toBe('/');
    permissions.rules.value = new Set(['read:Report']);
    expect(await router.navigate('/reports')).toBe('ok');
    auth.status.value = 'anonymous';
    permissions.rules.value = new Set();
    await router.navigate('/');
    expect(await router.navigate('/reports')).toBe('redirected');
    expect(path(router.location.value)).toBe('/login?next=%2Freports');
    router.dispose();
  });

  it('свои login и forbidden; forbidden, закрытый правом, переход не уводит', async () => {
    const auth = fakeAuth('authenticated');
    const permissions = fakePermissions();
    const routes = [
      ...ROUTES,
      { name: 'denied', path: '/denied', meta: { can: ['x', 'y'] as const } },
    ];
    const history = memoryHistory('/');
    const router = createLevel(
      routerLevel({ routes, history, login: '/sign-in', forbidden: '/denied' }),
      { deps: { auth: auth.face, permissions: permissions.face } }
    );
    expect(await router.navigate('/reports')).toBe('redirected');
    expect(router.pathname.value).toBe('/denied');
    expect(await router.navigate('/denied')).toBe('ok');
    auth.status.value = 'anonymous';
    expect(await router.navigate('/admin')).toBe('redirected');
    expect(path(router.location.value)).toBe('/sign-in?next=%2Fadmin');
    router.dispose();
  });

  it('без уровня входа и прав защита не действует', async () => {
    const { router } = setup('/');
    expect(await router.navigate('/admin')).toBe('ok');
    expect(await router.navigate('/reports')).toBe('ok');
    router.dispose();
  });

  it('после старта защита следит за входом: выход на защищённой странице уводит на вход', async () => {
    const auth = fakeAuth('authenticated');
    const { router, history } = setup('/admin', {}, { auth: auth.face });
    auth.status.value = 'anonymous';
    await flushMicrotasks();
    expect(path(router.location.value)).toBe('/login?next=%2Fadmin');
    expect(router.redirect.value).toBe('/login?next=%2Fadmin');
    // Замена записи: «назад» не возвращает на закрытую страницу.
    history.go(-1);
    expect(router.pathname.value).toBe('/login');
    router.dispose();
  });

  it('redirect на клиенте сбрасывает любой другой переход — и запись поля в адрес', async () => {
    const auth = fakeAuth('anonymous');
    const { router } = setup('/', {}, { auth: auth.face });
    const mode = signal('password');
    router.bindQuery('mode', mode, codecs.string, { default: 'password' });
    expect(await router.navigate('/admin')).toBe('redirected');
    expect(router.redirect.value).toBe('/login?next=%2Fadmin');
    mode.value = 'code';
    await flushMicrotasks();
    expect(path(router.location.value)).toBe('/login?next=%2Fadmin&mode=code');
    expect(router.redirect.value).toBeNull();
    router.dispose();
  });

  it('вход вернулся до перехода — защита никуда не уводит', async () => {
    const auth = fakeAuth('authenticated');
    const { router } = setup('/admin', {}, { auth: auth.face });
    auth.status.value = 'anonymous';
    auth.status.value = 'authenticated';
    await flushMicrotasks();
    expect(router.pathname.value).toBe('/admin');
    expect(router.redirect.value).toBeNull();
    router.dispose();
  });

  it('стартовый адрес: защита ждёт, пока станет известно, вошёл ли пользователь', async () => {
    const auth = fakeAuth('restoring');
    const { router } = setup('/admin', {}, { auth: auth.face });
    await flushMicrotasks();
    expect(router.pathname.value).toBe('/admin');
    auth.finish('anonymous');
    await flushMicrotasks();
    expect(path(router.location.value)).toBe('/login?next=%2Fadmin');
    router.dispose();
  });

  it('страница входа с meta.auth не уводит саму на себя', async () => {
    const auth = fakeAuth('anonymous');
    const routes = [{ name: 'login', path: '/login', meta: { auth: true } }];
    const router = createLevel(routerLevel({ routes, history: memoryHistory('/login') }), {
      deps: { auth: auth.face },
    });
    await flushMicrotasks();
    expect(router.pathname.value).toBe('/login');
    expect(await router.navigate('/login')).toBe('ok');
    router.dispose();
  });

  it('зависимости по токенам в приложении: поддельные уровни входа и прав', async () => {
    const auth = fakeAuth('anonymous');
    const permissions = fakePermissions('read:Report');
    const app = createApp({
      levels: () => ({
        auth: defineLevel({ id: 'test/auth@1', provides: AuthToken, setup: () => auth.face })(),
        permissions: defineLevel({
          id: 'test/permissions@1',
          provides: PermissionsToken,
          setup: () => permissions.face,
        })(),
        router: routerLevel({ routes: ROUTES, history: memoryHistory('/') }),
      }),
    });
    expect(await app.router.navigate('/reports')).toBe('ok');
    expect(await app.router.navigate('/admin')).toBe('redirected');
    permissions.rules.value = new Set();
    expect(await app.router.navigate('/reports')).toBe('redirected');
    expect(app.router.query.value.next).toBe('/reports');
    auth.status.value = 'authenticated';
    expect(await app.router.navigate('/admin')).toBe('ok');
    app.dispose();
  });
});

describe('bindQuery', () => {
  it('адрес → поле сразу; нет параметра или не разобран — default; адрес главнее поля', () => {
    const { router } = setup('/users?page=3&size=x');
    const page = signal(7);
    const size = signal(9);
    const tab = signal('old');
    router.bindQuery('page', page, codecs.int, { default: 0 });
    router.bindQuery('size', size, codecs.int, { default: 10 });
    router.bindQuery('tab', tab, codecs.string, { default: 'main' });
    expect([page.value, size.value, tab.value]).toEqual([3, 10, 'main']);
    router.dispose();
  });

  it('то же значение по строке кодека не пишется', () => {
    const { router } = setup('/users?tags=a,b');
    const tags = signal(['a', 'b']);
    const before = tags.value;
    router.bindQuery('tags', tags, codecs.list(), { default: [] });
    expect(tags.value).toBe(before);
    router.dispose();
  });

  it('адрес → поле при навигации и «назад» — под флагом воспроизведения', async () => {
    const { router } = setup('/users');
    const page = signal(0);
    const reactions: number[] = [];
    const scope = createScope();
    scope.run(() => watchField(page, (value) => reactions.push(value)));
    router.bindQuery('page', page, codecs.int, { default: 0 });
    await router.navigate('/users?page=4');
    expect(page.value).toBe(4);
    router.back();
    expect(page.value).toBe(0);
    expect(reactions).toEqual([]);
    scope.dispose();
    router.dispose();
  });

  it('поле → адрес одной записью на такт; default убирает параметр; replace — без новой записи', async () => {
    const { router, history } = setup('/users?q=x');
    const page = signal(0);
    const sort = signal('name');
    router.bindQuery('page', page, codecs.int, { default: 0 });
    router.bindQuery('sort', sort, codecs.string, { default: 'name', replace: true });
    batch(() => {
      page.value = 2;
      sort.value = 'date';
    });
    expect(router.query.value).toEqual({ q: 'x' });
    await flushMicrotasks();
    expect(router.query.value).toEqual({ q: 'x', page: '2', sort: 'date' });
    expect(path(history.location())).toBe(path(router.location.value));
    expect(history.location().pathname).toBe('/users');
    sort.value = 'name';
    await flushMicrotasks();
    expect(path(router.location.value)).toBe('/users?q=x&page=2');
    router.back();
    expect(path(router.location.value)).toBe('/users?q=x');
    expect(page.value).toBe(0);
    expect(sort.value).toBe('name');
    router.dispose();
  });

  it('поле вернулось к прежнему значению за такт — адрес не меняется', async () => {
    const { router, history } = setup('/users?page=2');
    const page = signal(0);
    router.bindQuery('page', page, codecs.int, { default: 0 });
    const push = vi.spyOn(history, 'push');
    page.value = 5;
    page.value = 2;
    await flushMicrotasks();
    expect(push).not.toHaveBeenCalled();
    router.dispose();
  });

  it('поле и navigate в одном такте: поле уходит в адрес своей записью до перехода', async () => {
    const { router, history } = setup('/users?q=x');
    const q = signal('');
    const page = signal(0);
    router.bindQuery('q', q, codecs.string, { default: '' });
    router.bindQuery('page', page, codecs.int, { default: 0 });
    page.value = 5;
    expect(await router.navigate('/')).toBe('ok');
    expect(path(router.location.value)).toBe('/');
    expect(path(history.location())).toBe('/');
    expect([q.value, page.value]).toEqual(['', 0]);
    await flushMicrotasks();
    expect(path(history.location())).toBe('/');
    router.back();
    expect(path(router.location.value)).toBe('/users?q=x&page=5');
    expect(path(history.location())).toBe('/users?q=x&page=5');
    expect([q.value, page.value]).toEqual(['x', 5]);
    router.dispose();
  });

  it('поле и «назад» в одном такте: сначала запись поля, затем шаг назад — как в браузере', async () => {
    const { router, history } = setup('/users');
    const page = signal(0);
    router.bindQuery('page', page, codecs.int, { default: 0 });
    await router.navigate('/users?q=x');
    page.value = 5;
    router.back();
    expect(path(router.location.value)).toBe('/users?q=x');
    expect(path(history.location())).toBe('/users?q=x');
    expect(page.value).toBe(0);
    history.go(1);
    expect(path(router.location.value)).toBe('/users?q=x&page=5');
    expect(page.value).toBe(5);
    router.dispose();
  });

  it('адрес сменила история, пока поле не записано в адрес: адрес главнее, запись поля не идёт', async () => {
    const { router, history } = setup('/users');
    const page = signal(0);
    router.bindQuery('page', page, codecs.int, { default: 0 });
    await router.navigate('/users?q=x');
    page.value = 5;
    history.go(-1);
    await flushMicrotasks();
    expect(path(router.location.value)).toBe('/users');
    expect(path(history.location())).toBe('/users');
    expect(page.value).toBe(0);
    history.go(1);
    expect(path(history.location())).toBe('/users?q=x');
    router.dispose();
  });

  it('переход защиты и запись поля в одном такте: история совпадает с адресом', async () => {
    const auth = fakeAuth('authenticated');
    const { router, history } = setup('/admin', {}, { auth: auth.face });
    const page = signal(0);
    router.bindQuery('page', page, codecs.int, { default: 0 });
    auth.status.value = 'anonymous';
    page.value = 5;
    await flushMicrotasks();
    expect(router.pathname.value).toBe('/login');
    expect(path(history.location())).toBe(path(router.location.value));
    expect(page.value).toBe(0);
    router.dispose();
  });

  it('снятие: функцией и с областью — ни одна сторона больше не связана', async () => {
    const { router } = setup('/users');
    const page = signal(0);
    const size = signal(10);
    const unbind = router.bindQuery('page', page, codecs.int, { default: 0 });
    const scope = createScope();
    scope.run(() => router.bindQuery('size', size, codecs.int, { default: 10 }));
    page.value = 3;
    unbind();
    size.value = 20;
    scope.dispose();
    await flushMicrotasks();
    expect(router.query.value).toEqual({});
    await router.navigate('/users?page=9&size=9');
    expect([page.value, size.value]).toEqual([3, 20]);
    router.dispose();
  });

  it('снятый маршрутизатор снимает привязки: поле, записанное до и после снятия, в адрес не идёт', async () => {
    const { router, history } = setup('/users');
    const page = signal(0);
    const size = signal(10);
    router.bindQuery('page', page, codecs.int, { default: 0 });
    const scope = createScope();
    scope.run(() => router.bindQuery('size', size, codecs.int, { default: 10 }));
    page.value = 4;
    router.dispose();
    size.value = 20;
    await flushMicrotasks();
    expect(path(history.location())).toBe('/users');
    scope.dispose();
    page.value = 5;
    await flushMicrotasks();
    expect(path(history.location())).toBe('/users');
  });

  it('поле модели приложения: rules привязывают, гидратация адрес не пишет', async () => {
    const make = (url: string, initialState?: AppSnapshot) =>
      createApp({
        model: { filters: { page: 0 } },
        levels: () => ({ router: routerLevel({ routes: ROUTES, history: memoryHistory(url) }) }),
        rules: (app) => {
          app.router.bindQuery('page', app.model.$.filters.page, codecs.int, { default: 0 });
        },
        initialState,
      });
    const first = make('/users?page=3');
    expect(first.model.filters.page).toBe(3);
    first.model.filters.page = 1;
    await flushMicrotasks();
    expect(first.router.query.value).toEqual({ page: '1' });
    const snapshot = first.snapshot();
    first.dispose();

    const second = make('/users?page=1', snapshot);
    const writes: string[] = [];
    const stop = effect(() => void writes.push(path(second.router.location.value)));
    second.start();
    // Перемотка (devtools) пишет поле под флагом воспроизведения — в адрес это не уходит.
    second.hydrate({ ...snapshot, model: { filters: { page: 5 } } });
    await flushMicrotasks();
    expect(writes).toEqual(['/users?page=1']);
    expect(second.model.filters.page).toBe(5);
    stop();
    second.dispose();
  });
});

describe('scope — вид с базовым путём', () => {
  const invoices = [
    { name: 'list', path: '/' },
    { name: 'invoice', path: '/:id' },
  ] as const;

  it('адрес, match и цели — относительно базы; строка запроса — общая с хостом', async () => {
    const { router } = setup('/billing/7?page=2');
    const billing = router.scope('/billing', { routes: invoices });
    expect(billing.pathname.value).toBe('/7');
    expect(billing.location.value).toEqual({ pathname: '/7', search: '?page=2', hash: '' });
    expect(billing.match.value).toEqual({
      name: 'invoice',
      params: { id: '7' },
      route: invoices[1],
    });
    expect(billing.query.value).toEqual({ page: '2' });
    expect(billing.href('/8')).toBe('/billing/8');
    expect(billing.href({ name: 'invoice', params: { id: 9 } })).toBe('/billing/9');
    expect(billing.isActive('/')).toBe(true);
    expect(billing.isActive('/', { exact: true })).toBe(false);
    expect(await billing.navigate({ name: 'list' })).toBe('ok');
    expect(router.pathname.value).toBe('/billing');
    expect(billing.pathname.value).toBe('/');
    expect(billing.match.value?.name).toBe('list');
    expect(router.match.value?.name).toBe('billing');
    router.dispose();
  });

  it('адрес вне базы: match null, notFound false, isActive false, путь как есть', async () => {
    const { router } = setup('/billing-old');
    const billing = router.scope('/billing', { routes: invoices });
    expect(billing.match.value).toBeNull();
    expect(billing.notFound.value).toBe(false);
    expect(billing.isActive('/')).toBe(false);
    expect(billing.pathname.value).toBe('/billing-old');
    await billing.navigate('/7/edit');
    expect(router.pathname.value).toBe('/billing/7/edit');
    expect(billing.notFound.value).toBe(true);
    expect(router.notFound.value).toBe(false);
    router.dispose();
  });

  it('без routes — маршруты хоста под базой; вложенный вид складывает базы', () => {
    const { router } = setup('/billing/admin/users');
    const billing = router.scope('/billing');
    expect(billing.match.value?.name).toBe('billing');
    const admin = billing.scope('/admin', { routes: [{ name: 'users', path: '/users' }] });
    expect(admin.pathname.value).toBe('/users');
    expect(admin.match.value?.name).toBe('users');
    expect(admin.href('/x')).toBe('/billing/admin/x');
    router.dispose();
  });

  it('bindQuery вида — с префиксом базы или своим; block получает адреса от корня', async () => {
    const { router } = setup('/billing?billing.page=2&billing.admin.page=5&x.page=7');
    const billing = router.scope('/billing');
    const admin = billing.scope('/admin');
    const custom = router.scope('/billing', { queryPrefix: 'x.' });
    const pages = [signal(0), signal(0), signal(0)] as const;
    billing.bindQuery('page', pages[0], codecs.int, { default: 0 });
    admin.bindQuery('page', pages[1], codecs.int, { default: 0 });
    custom.bindQuery('page', pages[2], codecs.int, { default: 0 });
    expect(pages.map((page) => page.value)).toEqual([2, 5, 7]);
    const seen: string[] = [];
    billing.block((to) => (seen.push(path(to)), true));
    expect(await billing.navigate('/7')).toBe('blocked');
    expect(await router.navigate('/home')).toBe('blocked');
    expect(seen).toEqual(['/billing/7', '/home']);
    expect(billing.pending).toBe(router.pending);
    expect(billing.redirect).toBe(router.redirect);
    router.dispose();
  });

  it('back вида — общая история; meta маршрутов вида — предупреждение в разработке', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const { router } = setup('/');
    const billing = router.scope('/billing', {
      routes: [{ name: 'secret', path: '/secret', meta: { auth: true } }],
    });
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('/billing/*'));
    await billing.navigate('/secret');
    billing.back();
    expect(router.pathname.value).toBe('/');
    warn.mockClear();
    vi.stubEnv('NODE_ENV', 'production');
    router.scope('/billing', {
      routes: [{ name: 'secret', path: '/secret', meta: { auth: true } }],
    });
    expect(warn).not.toHaveBeenCalled();
    router.dispose();
  });
});

describe('сервер', () => {
  it('защита выставляет redirect с next, когда вход известен; адрес и история те же', async () => {
    const auth = fakeAuth('restoring');
    const history = memoryHistory('/admin?tab=1');
    const router = createLevel(routerLevel({ routes: ROUTES, history }), {
      deps: { auth: auth.face },
      env: { ssr: true },
    });
    await flushMicrotasks();
    expect(router.redirect.value).toBeNull();
    auth.finish('anonymous');
    await flushMicrotasks();
    expect(router.redirect.value).toBe('/login?next=%2Fadmin%3Ftab%3D1');
    expect(path(router.location.value)).toBe('/admin?tab=1');
    expect(path(history.location())).toBe('/admin?tab=1');
    router.dispose();
  });

  it('без защиты redirect — null, несовпадение — notFound; запись поля адрес не меняет', async () => {
    const history = memoryHistory('/nope?page=2');
    const router = createLevel(routerLevel({ routes: ROUTES, history }), { env: { ssr: true } });
    expect(router.redirect.value).toBeNull();
    expect(router.notFound.value).toBe(true);
    const page = signal(0);
    router.bindQuery('page', page, codecs.int, { default: 0 });
    expect(page.value).toBe(2);
    page.value = 3;
    await flushMicrotasks();
    expect(path(router.location.value)).toBe('/nope?page=2');
    router.dispose();
  });

  it('без опции history — предупреждение в разработке и адрес /', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const router = createLevel(routerLevel({ routes: ROUTES }), { env: { ssr: true } });
    expect(router.pathname.value).toBe('/');
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('memoryHistory(request.url)'));
    router.dispose();
    warn.mockClear();
    vi.stubEnv('NODE_ENV', 'production');
    createLevel(routerLevel({ routes: ROUTES }), { env: { ssr: true } }).dispose();
    expect(warn).not.toHaveBeenCalled();
  });
});

describe('старт и история', () => {
  it('старт сверяет адрес с историей; остановка снимает подписку на неё', async () => {
    const history = memoryHistory('/users');
    const app = createApp({
      model: { filters: { page: 0 } },
      levels: () => ({ router: routerLevel({ routes: ROUTES, history }) }),
      rules: (state) => {
        state.router.bindQuery('page', state.model.$.filters.page, codecs.int, { default: 0 });
      },
      start: 'manual',
    });
    history.push('/users?page=6');
    expect(app.router.query.value).toEqual({});
    const stop = app.start();
    expect(app.router.query.value).toEqual({ page: '6' });
    expect(app.model.filters.page).toBe(6);
    history.push('/admin');
    history.go(-1);
    expect(app.router.pathname.value).toBe('/users');
    stop();
    history.go(1);
    expect(app.router.pathname.value).toBe('/users');
    app.dispose();
  });

  it('адрес совпал с историей — старт ничего не пишет', () => {
    const history = memoryHistory('/users');
    const router = createLevel(routerLevel({ routes: ROUTES, history }));
    const seen: string[] = [];
    const stop = effect(() => void seen.push(router.pathname.value));
    expect(seen).toEqual(['/users']);
    stop();
    router.dispose();
  });

  it('без опции history на клиенте без window — история в памяти с адресом /', async () => {
    const router = createRouter({ routes: ROUTES });
    expect(router.pathname.value).toBe('/');
    await router.navigate('/users');
    expect(router.pathname.value).toBe('/users');
    router.dispose();
  });

  it('с окном страницы (globalThis.window) — история браузера в нём, голые глобалы не нужны', () => {
    const replaceState = vi.fn();
    vi.stubGlobal('window', {
      location: { pathname: '/admin', search: '', hash: '' },
      history: { state: null, replaceState },
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    });
    const router = createRouter({ routes: ROUTES });
    expect(router.match.value?.name).toBe('admin');
    expect(replaceState).toHaveBeenCalledTimes(1);
    router.dispose();
    vi.unstubAllGlobals();
  });

  it('окно документа окружения уровня главнее окна страницы; на сервере — память', async () => {
    /** Окно с адресом `path`: записи истории — в `pushState`. */
    const windowAt = (path: string) => ({
      location: { pathname: path, search: '', hash: '' },
      history: { state: null, replaceState: vi.fn(), pushState: vi.fn() },
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    });
    const page = windowAt('/users');
    const frame = windowAt('/users/7');
    vi.stubGlobal('window', page);
    const document = { defaultView: frame } as unknown as Document;
    const router = createLevel(routerLevel({ routes: ROUTES }), { env: { document } });
    expect(router.match.value).toMatchObject({ name: 'user', params: { id: '7' } });
    expect(frame.addEventListener).toHaveBeenCalledWith('popstate', expect.any(Function));
    expect(await router.navigate('/login')).toBe('ok');
    expect(frame.history.pushState).toHaveBeenCalledWith(expect.anything(), '', '/login');
    expect(page.history.pushState).not.toHaveBeenCalled();
    expect(page.addEventListener).not.toHaveBeenCalled();
    router.dispose();

    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const server = createLevel(routerLevel({ routes: ROUTES }), {
      env: { ssr: true, document },
    });
    expect(server.pathname.value).toBe('/');
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('memoryHistory(request.url)'));
    warn.mockRestore();
    expect(frame.history.replaceState).toHaveBeenCalledTimes(1);
    server.dispose();
    vi.unstubAllGlobals();
  });
});
