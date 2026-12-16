/**
 * Маршрутизатор в приложении с настоящими уровнями входа, прав и таблицы.
 *
 * - Защита маршрута и возврат на `next` после входа: стартовый адрес закрыт, восстановление сессии
 *   ничего не нашло → страница входа; вход → `navigate(next)`; выход → снова вход.
 * - `meta.can` с правами, зависящими от пользователя.
 * - `?page=2` переживает «назад»: адрес пишет фильтр и страницу таблицы под флагом
 *   воспроизведения, и правило таблицы «сменился фильтр — первая страница» эту запись пропускает.
 */

import { describe, expect, it } from 'vitest';
import { createApp } from '../../src/app/create-app';
import { authLevel } from '../../src/auth/create-auth';
import type { AuthResult, AuthTransport } from '../../src/auth/token';
import { arrayOf } from '../../src/model/model-nodes';
import { permissionsLevel } from '../../src/permissions/create-permissions';
import { codecs } from '../../src/router/codecs';
import { routerLevel } from '../../src/router/create-router';
import { memoryHistory } from '../../src/router/history';
import { tableLevel } from '../../src/table/create-table';
import { deferred, flushMicrotasks } from '../test-utils/async';

interface User {
  readonly id: number;
  readonly role: 'admin' | 'viewer';
}

const ROUTES = [
  { name: 'home', path: '/' },
  { name: 'login', path: '/login' },
  { name: 'admin', path: '/admin', meta: { auth: true } },
  { name: 'settings', path: '/settings', meta: { auth: true, can: ['manage', 'Settings'] } },
  { name: 'users', path: '/users' },
] as const;

function authApp(url: string) {
  const restored = deferred<AuthResult<User> | null>();
  const transport: AuthTransport<User, User> = {
    restore: () => restored.promise,
    login: async (user) => ({ session: { accessToken: `token-${user.id}` }, user }),
  };
  const app = createApp({
    levels: () => ({
      auth: authLevel<User, User>({ transport, channel: null }),
      permissions: permissionsLevel({
        rules: (user: User | null) =>
          user?.role === 'admin'
            ? [{ action: 'manage', subject: 'all' }]
            : [{ action: 'read', subject: 'Report' }],
      }),
      router: routerLevel({ routes: ROUTES, history: memoryHistory(url) }),
    }),
  });
  return { app, restored };
}

describe('защита маршрута с уровнями входа и прав', () => {
  it('закрытый стартовый адрес → вход с next → после входа обратно; выход → снова вход', async () => {
    const { app, restored } = authApp('/admin?tab=1');
    await flushMicrotasks();
    expect(app.router.pathname.value).toBe('/admin');
    restored.resolve(null);
    await app.settled();
    expect(app.router.pathname.value).toBe('/login');
    const next = app.router.query.value.next!;
    expect(next).toBe('/admin?tab=1');

    await app.auth.login({ id: 1, role: 'viewer' });
    expect(await app.router.navigate(next, { replace: true })).toBe('ok');
    expect(app.router.location.value.search).toBe('?tab=1');

    await app.auth.logout();
    await app.settled();
    expect(app.router.pathname.value).toBe('/login');
    expect(app.router.redirect.value).toBe('/login?next=%2Fadmin%3Ftab%3D1');
    app.dispose();
  });

  it('meta.can: права по роли пользователя; навигация ждёт восстановления сессии', async () => {
    const { app, restored } = authApp('/');
    const pending = app.router.navigate('/settings');
    expect(app.router.pending.value).toBe(true);
    restored.resolve({ session: { accessToken: 'a' }, user: { id: 1, role: 'viewer' } });
    expect(await pending).toBe('redirected');
    expect(app.router.pathname.value).toBe('/');

    await app.auth.login({ id: 2, role: 'admin' });
    expect(await app.router.navigate('/settings')).toBe('ok');
    // Роль сменилась на странице: защита следит за правами.
    await app.auth.login({ id: 3, role: 'viewer' });
    await app.settled();
    expect(app.router.pathname.value).toBe('/');
    app.dispose();
  });
});

describe('страница таблицы в адресе', () => {
  const ROWS = Array.from({ length: 30 }, (_, index) => ({ id: index + 1, name: `ab-${index}` }));

  function tableApp(url: string) {
    const history = memoryHistory(url);
    const app = createApp({
      model: {
        filters: { q: '', page: 0 },
        users: arrayOf(() => ({ id: 0, name: '' }), ROWS),
      },
      levels: (model) => ({
        router: routerLevel({ routes: ROUTES, history }),
        users: tableLevel({
          data: model.$.users,
          columns: [{ id: 'name', filterable: true, filter: model.$.filters.q }],
          getRowKey: (row: { id: number }) => row.id,
          pageSize: 10,
          state: { pageIndex: model.$.filters.page },
        }),
      }),
      rules: (state) => {
        state.router.bindQuery('q', state.model.$.filters.q, codecs.string, { default: '' });
        state.router.bindQuery('page', state.model.$.filters.page, codecs.int, { default: 0 });
      },
    });
    return { app, history };
  }

  it('адрес со страницей и фильтром на старте — страница не сбрасывается', () => {
    const { app } = tableApp('/users?q=a&page=2');
    expect(app.users.pageIndex.value).toBe(2);
    expect(app.users.filters.value).toEqual({ name: 'a' });
    expect(app.users.rows.value[0]?.value.name).toBe('ab-20');
    app.dispose();
  });

  it('фильтр из адреса при той же странице («назад», ссылка) не сбрасывает страницу', async () => {
    const { app } = tableApp('/users?q=a&page=2');
    await app.router.navigate('/users?q=b&page=2');
    expect(app.users.filters.value).toEqual({ name: 'b' });
    expect(app.users.pageIndex.value).toBe(2);
    app.router.back();
    expect(app.users.filters.value).toEqual({ name: 'a' });
    expect(app.users.pageIndex.value).toBe(2);
    app.dispose();
  });

  it('фильтр пользователя — первая страница и адрес без page; «назад» возвращает page=2', async () => {
    const { app, history } = tableApp('/users?q=a&page=2');
    app.model.filters.q = 'ab';
    expect(app.users.pageIndex.value).toBe(0);
    await app.settled();
    expect(app.router.query.value).toEqual({ q: 'ab' });
    expect(history.location().search).toBe('?q=ab');
    app.router.back();
    expect(app.router.query.value).toEqual({ q: 'a', page: '2' });
    expect(app.users.pageIndex.value).toBe(2);
    expect(app.model.filters).toEqual({ q: 'a', page: 2 });
    app.dispose();
  });
});
