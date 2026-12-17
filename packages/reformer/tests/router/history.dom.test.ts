// @vitest-environment happy-dom
/**
 * Адаптеры истории браузера в окне happy-dom — без подделок и подстановок глобалов.
 *
 * - `browserHistory` и `hashHistory` без опции работают в окне страницы (`globalThis.window`):
 *   адрес, записи с состоянием, «назад» браузера с известным сдвигом.
 * - Маршрутизатор без своей истории берёт окно документа окружения уровня — по умолчанию
 *   документа страницы.
 *
 * Те же адаптеры на подделке окна, с окном из опции и без окна — history.test.ts; окно документа
 * окружения, отличного от страницы, — router-level.test.ts.
 */

import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createRouter } from '../../src/router/create-router';
import { browserHistory, hashHistory } from '../../src/router/history';

const ROUTES = [
  { name: 'home', path: '/' },
  { name: 'orders', path: '/orders' },
  { name: 'order', path: '/orders/:id' },
] as const;

/** Адрес окна страницы без происхождения. */
const pageHref = (): string => location.pathname + location.search + location.hash;

beforeEach(() => {
  history.replaceState(null, '', '/start');
});

describe('окно страницы', () => {
  it('browserHistory: адрес без базы, записи с состоянием и базой', () => {
    history.replaceState(null, '', '/app/users?page=2#top');
    const adapter = browserHistory({ base: '/app' });
    expect(adapter.location()).toEqual({
      pathname: '/users',
      search: '?page=2',
      hash: '#top',
      state: undefined,
    });
    adapter.push('/users/7', { tab: 1 });
    expect(pageHref()).toBe('/app/users/7');
    expect(adapter.location()).toMatchObject({ pathname: '/users/7', state: { tab: 1 } });
    adapter.replace('/');
    expect(pageHref()).toBe('/app/');
    expect(adapter.createHref('/users')).toBe('/app/users');
  });

  it('browserHistory: «назад» браузера сообщает сдвиг; отписка снимает слушатель', async () => {
    const adapter = browserHistory();
    const events: [string, number][] = [];
    const stop = adapter.listen((at, delta) => events.push([at.pathname, delta]));
    adapter.push('/a');
    adapter.push('/b');
    history.go(-2);
    await vi.waitFor(() => expect(events).toEqual([['/start', -2]]));
    stop();
    history.go(1);
    await vi.waitFor(() => expect(location.pathname).toBe('/a'));
    expect(events).toHaveLength(1);
  });

  it('hashHistory: адрес в якоре', () => {
    const adapter = hashHistory();
    expect(adapter.location().pathname).toBe('/');
    adapter.push('/orders?page=2');
    expect(pageHref()).toBe('/start#/orders?page=2');
    expect(adapter.location()).toMatchObject({ pathname: '/orders', search: '?page=2' });
  });

  it('маршрутизатор без истории — окно документа окружения, по умолчанию страницы', async () => {
    history.replaceState(null, '', '/orders/7');
    const router = createRouter({ routes: ROUTES });
    expect(router.match.value?.params).toEqual({ id: '7' });
    await router.navigate('/orders');
    expect(pageHref()).toBe('/orders');
    router.dispose();
  });
});
