/**
 * Compile-time тест маршрутизатора (`@reformer/core/router`). Проверяется `tsc`; vitest его не
 * запускает.
 *
 * - Имена маршрутов выводятся из опций: `match.name` и цели `navigate` по имени — только они.
 * - Лицо в приложении и вне его — лицо токена {@link RouterState} (вне приложения — с `dispose`).
 * - Кодеки сверяются с типом поля модели в `bindQuery`.
 * - Адаптеры истории — `HistoryAdapter`.
 */

import { expectTypeOf } from 'vitest';
import { signal } from '@preact/signals-core';
import { createApp } from '../../src/app/create-app';
import { defineLevel } from '../../src/levels/define-level';
import type { Store } from '../../src/model/scope';
import {
  browserHistory,
  codecs,
  createRouter,
  hashHistory,
  memoryHistory,
  routerLevel,
  RouterToken,
  type Codec,
  type HistoryAdapter,
  type RouteMatch,
  type RouterOptions,
  type RouterState,
} from '../../src/router/index';

const routes = [
  { name: 'home', path: '/' },
  { name: 'user', path: '/users/:id', meta: { auth: true } },
] as const;

export function routerLevelTypes(): void {
  // Имена маршрутов — из опций.
  const router = createRouter({ routes, history: memoryHistory('/') });
  expectTypeOf(router).toEqualTypeOf<Store<RouterState<'home' | 'user'>>>();
  expectTypeOf(router.match.value).toEqualTypeOf<RouteMatch<'home' | 'user'> | null>();
  void router.navigate({ name: 'user', params: { id: 1 } });
  // @ts-expect-error — маршрута с таким именем нет
  void router.navigate({ name: 'settings' });
  void router.navigate('/anything');

  // Приложение: лицо уровня — лицо токена с именами маршрутов.
  const app = createApp({
    model: { filters: { page: 0, tags: [] as string[], q: '' } },
    levels: () => ({ router: routerLevel({ routes, history: browserHistory() }) }),
    rules: (state) => {
      state.router.bindQuery('page', state.model.$.filters.page, codecs.int, { default: 0 });
      state.router.bindQuery('q', state.model.$.filters.q, codecs.string, { default: '' });
      // @ts-expect-error — кодек числа к строковому полю не подходит
      state.router.bindQuery('q', state.model.$.filters.q, codecs.int, { default: 0 });
    },
  });
  expectTypeOf(app.router).toMatchTypeOf<RouterState<'home' | 'user'>>();
  expectTypeOf(app.get(RouterToken)).toEqualTypeOf<RouterState | undefined>();

  // Кодеки.
  expectTypeOf(codecs.list()).toEqualTypeOf<Codec<string[]>>();
  expectTypeOf(codecs.list(codecs.int)).toEqualTypeOf<Codec<number[]>>();
  expectTypeOf(codecs.json<{ a: number }>()).toEqualTypeOf<Codec<{ a: number }>>();
  router.bindQuery('tags', signal<string[]>([]), codecs.list(), { default: [] });

  // Определение — токен зависимости; with — опции от других уровней.
  void defineLevel({
    id: 'test/menu@1',
    deps: { router: routerLevel },
    setup: (ctx) => {
      expectTypeOf(ctx.deps.router).toEqualTypeOf<RouterState>();
      return {};
    },
  });
  const spec = routerLevel.with({ menu: RouterToken }, () => ({ routes }));
  void spec;

  // Адаптеры истории.
  expectTypeOf(hashHistory()).toEqualTypeOf<HistoryAdapter>();
  expectTypeOf(browserHistory({ base: '/app' })).toEqualTypeOf<HistoryAdapter>();
  const options: RouterOptions<'home'> = { routes: [{ name: 'home', path: '/' }], login: '/in' };
  void options;
}
