/**
 * Уровень маршрутизатора: адрес страницы сигналами, навигация с итогом, защита маршрутов, связь
 * параметров адреса с полями модели и виды с базовым путём для микрофронтендов.
 *
 * - **Адрес** читается из истории при сборке — и на сервере (`memoryHistory(request.url)`): разметка
 *   сервера и первый рендер клиента видят один адрес. Подписка на «назад» и «вперёд» — при старте
 *   (`ctx.onStart`), там же адрес сверяется с историей заново.
 * - **Навигация** — команда `navigate`: блокировки, ожидание состояния входа, защита маршрута,
 *   запись в историю. Побеждает последняя: прежняя, которая ещё ждёт, завершается `superseded`.
 * - **Защита** — `meta.auth` и `meta.can` маршрута через уровни входа и прав по токенам
 *   (`optional(AuthToken)`, `optional(PermissionsToken)`): без уровня его вид защиты не действует.
 *   На сервере защита не переходит, а выставляет `redirect` (ответ — 302), на клиенте после старта
 *   следит за входом и правами: выход на защищённой странице уводит на страницу входа.
 * - **Параметры адреса ↔ поля модели** (`bindQuery`): адрес пишет поле под флагом воспроизведения
 *   (`runReplaying`) — правила уровней, реагирующие на поле, эту запись пропускают; запись поля
 *   уходит в адрес одной записью истории на такт.
 *
 * @module router/create-router
 */

import { computed, effect, signal, type Signal } from '@preact/signals-core';
import { watchField } from '../model/behaviors-value';
import { runReplaying } from '../model/replay';
import { flushDeferredWrites, runOutsideEffect } from '../model/safe-effect';
import { ownedByScope, type Store } from '../model/scope';
import { canReadNodeEnvironment } from '../runtime-environment';
import type { LevelContext } from '../levels/context';
import { createLevel, defineLevel, type LevelDef, type LevelSpec } from '../levels/define-level';
import { isThenable } from '../levels/thenable';
import {
  optional,
  type DepsMap,
  type Optional,
  type ResolvedDeps,
  type Token,
} from '../levels/token';
import { AuthToken, type AuthState } from '../auth/token';
import { PermissionsToken, type PermissionSet } from '../permissions/token';
import { browserHistory, memoryHistory, pageWindow } from './history';
import {
  compileRoutes,
  findRoute,
  fullPath,
  join,
  parsePath,
  parseQuery,
  routeLocation,
  type CompiledRoute,
} from './routes';
import {
  RouterToken,
  type BindQueryOptions,
  type Codec,
  type HistoryAdapter,
  type NavigateOptions,
  type NavigateResult,
  type NavigationBlocker,
  type RouteDef,
  type RouterLocation,
  type RouterScopeOptions,
  type RouterState,
  type RouteTarget,
} from './token';

/**
 * Настройки маршрутизатора.
 *
 * @typeParam Name - Имена маршрутов.
 * @group Router
 */
export interface RouterOptions<Name extends string = string> {
  /** Маршруты: плоский список, ранг — по сегментам (см. `RouteDef`). */
  routes: readonly RouteDef<Name>[];
  /**
   * Где живёт адрес. По умолчанию — история браузера в окне документа окружения (`env.document`),
   * без него — в окне страницы (`globalThis.window`); на сервере и без окна — память с адресом `/`:
   * серверу передайте `memoryHistory(request.url)`.
   */
  history?: HistoryAdapter;
  /**
   * Страница входа — путь без строки запроса. Сюда `meta.auth` (и `meta.can` без входа) отправляет
   * переход с возвратом: `/login?next=%2Fadmin`. По умолчанию `/login`. Саму её не защищайте.
   */
  login?: string;
  /**
   * Куда `meta.can` отправляет вошедшего пользователя без права. По умолчанию `/`. Саму её
   * правом не закрывайте: переход на неё защита не проверяет.
   */
  forbidden?: string;
}

/** Зависимости маршрутизатора: защита маршрутов. */
type RouterDeps = {
  readonly auth: Optional<Token<AuthState>>;
  readonly permissions: Optional<Token<PermissionSet>>;
};

/**
 * Определение маршрутизатора: имена маршрутов выводятся из опций.
 *
 * @group Router
 */
export interface RouterLevel extends Omit<
  LevelDef<RouterState, RouterOptions, RouterDeps>,
  'with'
> {
  /** Спецификация маршрутизатора с опциями — см. {@link RouterOptions}. */
  <const Name extends string = string>(options: RouterOptions<Name>): LevelSpec<RouterState<Name>>;
  /**
   * Спецификация, опции которой зависят от других уровней.
   *
   * @param deps - Зависимости опций: имя → токен.
   * @param options - Опции по лицам зависимостей.
   */
  with<E extends DepsMap, const Name extends string = string>(
    deps: E,
    options: (deps: ResolvedDeps<E>) => RouterOptions<Name>
  ): LevelSpec<RouterState<Name>>;
}

/** Привязка поля к параметру адреса: что писать в адрес. */
interface Binding {
  readonly key: string;
  readonly replace: boolean;
  /** Строка параметра; `undefined` — параметр убрать. */
  text(): string | undefined;
}

function setupRouter(
  ctx: LevelContext<ResolvedDeps<RouterDeps>>,
  options: RouterOptions
): RouterState {
  const { env } = ctx;
  const { auth, permissions } = ctx.deps;
  if (
    /* @__PURE__ */ canReadNodeEnvironment() &&
    process.env.NODE_ENV !== 'production' &&
    env.ssr &&
    !options.history
  ) {
    console.warn(
      '[@reformer/core/router] маршрутизатор на сервере без опции history видит адрес «/» на ' +
        'любой запрос. Передайте history: memoryHistory(request.url).'
    );
  }
  // Окно — документа окружения (Shadow DOM, iframe, тестовая среда), иначе окно страницы.
  const page = env.ssr ? undefined : (env.document?.defaultView ?? pageWindow());
  const adapter = options.history ?? (page ? browserHistory({ window: page }) : memoryHistory());
  const login = options.login ?? '/login';
  const forbidden = options.forbidden ?? '/';
  const table = compileRoutes(options.routes, '');
  const address = ctx.owned(adapter.location());
  const redirect = ctx.owned<string | null>(null);
  const busy = ctx.owned(0);
  const pathname = computed(() => address.view.value.pathname);
  const search = computed(() => address.view.value.search);
  const query = computed(() => parseQuery(search.value));
  const pending = computed(() => busy.view.value > 0);
  const blockers = new Set<NavigationBlocker>();
  /** Привязки `bindQuery`: перенести адрес в поле. */
  const appliers = new Set<() => void>();
  /** Привязки, чьё поле сменилось в этом такте: их значения уйдут в адрес одной записью. */
  const changed = new Set<Binding>();
  /**
   * Снятие привязок. Снятый маршрутизатор снимает и их: привязка вне области (у одиночного
   * маршрутизатора) иначе писала бы поле в адрес страницы и после снятия.
   */
  const unbinds = new Set<() => void>();
  ctx.onDispose(() => {
    for (const unbind of [...unbinds]) unbind();
  });
  /** Номер последней навигации: прежняя, дождавшись, узнаёт, что её вытеснили. */
  let seq = 0;
  /** Сколько следующих событий истории — свои откаты и повторы «назад»: их пропустить. */
  let silent = 0;
  /** Адрес уже сменила история: поля, ещё не записанные в адрес, ему уступают. */
  let moving = false;
  /** Состояние входа известно: восстановление сессии кончилось (или уровня входа нет). */
  const authKnown = signal(!auth);
  void auth?.ready.then(() => (authKnown.value = true));
  /**
   * Права известны: первые загрузки хозяина кончились (`ctx.ready`), и права, которые свой
   * уровень грузит в `onLoad` (ответ сервера → `permissions.set`), пришли. Без уровня прав — сразу.
   */
  const rightsKnown = signal(!permissions);
  let rightsLoaded!: () => void;
  const rights = new Promise<void>((resolve) => (rightsLoaded = resolve));

  /** Пока идёт ожидание — `pending`. */
  const wait = async <T>(promise: PromiseLike<T>): Promise<T> => {
    busy.set(busy.view.peek() + 1);
    try {
      return await promise;
    } finally {
      busy.set(busy.view.peek() - 1);
    }
  };

  /**
   * Сделать адрес текущим: записать в историю (`mode`), в сигналы и в привязанные поля — одной
   * записью под флагом воспроизведения.
   *
   * Сначала выполняются отложенные записи — прошлое приложения. Поля, записанные в этом такте,
   * при переходе уходят в адрес своей записью истории до него: иначе их запись прочла бы прежний
   * адрес уже после перехода, и история разошлась бы с маршрутизатором. Адрес, который уже
   * сменила история («назад», сверка при старте), главнее полей: их запись в адрес не идёт.
   */
  const commit = (
    target: RouterLocation,
    mode: 'push' | 'replace' | undefined,
    to: string | null
  ): void => {
    // Вложенный переход (переход защиты среди отложенных записей) флаг внешнего не снимает.
    const was = moving;
    moving = was || !mode;
    try {
      flushDeferredWrites();
    } finally {
      moving = was;
    }
    if (mode) {
      const path = fullPath(target);
      // Переход на тот же адрес не плодит записей истории.
      adapter[mode === 'push' && path !== fullPath(address.view.peek()) ? 'push' : 'replace'](
        path,
        target.state
      );
    }
    runReplaying(() => {
      address.set(target);
      redirect.set(to);
      for (const apply of appliers) apply();
    });
  };

  /**
   * Куда защита отправляет переход к адресу; `null` — пропускает. Без входа — на вход с `next`.
   * Без права — на `forbidden`, но только когда права известны (`known`): пустые до загрузки
   * права ещё ничего не запрещают.
   */
  const deny = (target: RouterLocation, known: boolean): string | null => {
    const meta = findRoute(table, target.pathname)?.route.meta;
    if (!meta || target.pathname === login) return null;
    const allowed = !meta.can || !permissions || permissions.can(meta.can[0], meta.can[1]);
    if ((meta.auth || !allowed) && auth && !auth.isAuthenticated.value) {
      return `${login}?next=${encodeURIComponent(fullPath(target))}`;
    }
    return allowed || !known || target.pathname === forbidden ? null : forbidden;
  };

  /** Спросить блокировки: `blocked` или `superseded` — переход остановлен. */
  const ask = async (target: RouterLocation, id: number): Promise<NavigateResult | undefined> => {
    const from = address.view.peek();
    for (const blocker of [...blockers]) {
      let stop = blocker(target, from);
      if (isThenable(stop)) stop = await wait(stop);
      if (id !== seq) return 'superseded';
      if (stop) return 'blocked';
    }
    return undefined;
  };

  const navigate = ctx.command(
    'navigate',
    async (
      target: RouterLocation,
      navigateOptions: NavigateOptions = {}
    ): Promise<NavigateResult> => {
      const id = ++seq;
      target = { ...target, state: navigateOptions.state };
      const stopped = blockers.size ? await ask(target, id) : undefined;
      if (stopped) return stopped;
      const meta = findRoute(table, target.pathname)?.route.meta;
      if (!authKnown.peek() && (meta?.auth || meta?.can)) await wait(auth!.ready);
      if (!rightsKnown.peek() && meta?.can) await wait(rights);
      if (id !== seq) return 'superseded';
      const to = deny(target, rightsKnown.peek());
      commit(to ? parsePath(to) : target, navigateOptions.replace ? 'replace' : 'push', to);
      return to ? 'redirected' : 'ok';
    }
  );
  // Поля, записанные в этом такте, — в адрес до шага назад, как в браузере: там «назад» приходит
  // отдельной задачей, уже после их записи.
  const back = ctx.command('back', () => {
    flushDeferredWrites();
    adapter.go(-1);
  });

  /** «Назад» и «вперёд»: адрес уже сменился. Блокировка возвращает запись и спрашивает. */
  const onPop = (next: RouterLocation, delta: number): void => {
    if (silent) {
      silent--;
      return;
    }
    const id = ++seq;
    if (!blockers.size || !delta) return commit(next, undefined, null);
    silent++;
    adapter.go(-delta);
    void ask(next, id).then((stopped) => {
      if (stopped) return;
      silent++;
      adapter.go(delta);
      commit(next, undefined, null);
    });
  };

  /** Записать в адрес поля, сменившиеся за такт. */
  const flush = (): void => {
    if (moving) return void changed.clear();
    const now = address.view.peek();
    const params = new URLSearchParams(now.search);
    const before = params.toString();
    let replace = true;
    for (const binding of changed) {
      const text = binding.text();
      if (text === undefined) params.delete(binding.key);
      else params.set(binding.key, text);
      replace &&= binding.replace;
    }
    changed.clear();
    const after = params.toString();
    if (after === before) return;
    commit(
      { pathname: now.pathname, search: after && `?${after}`, hash: now.hash },
      replace ? 'replace' : 'push',
      null
    );
  };

  const bindQuery = <T>(
    key: string,
    field: Signal<T>,
    codec: Codec<T>,
    bindOptions: BindQueryOptions<T>
  ): (() => void) => {
    const fallback = codec.format(bindOptions.default);
    const apply = (): void => {
      const raw = query.peek()[key];
      const parsed = raw === undefined ? undefined : codec.parse(raw);
      const value = parsed === undefined ? bindOptions.default : parsed;
      if (codec.format(value) !== codec.format(field.peek())) field.value = value;
    };
    const binding: Binding = {
      key,
      replace: bindOptions.replace === true,
      text() {
        const text = codec.format(field.peek());
        return text === fallback ? undefined : text;
      },
    };
    runReplaying(apply);
    appliers.add(apply);
    // Запись из адреса и гидратация (флаг воспроизведения) в адрес не возвращаются — watchField их
    // пропускает; сервер адрес не меняет — разметка и клиент видят адрес запроса.
    const stop = watchField(field, () => {
      if (!env.ssr && changed.add(binding).size === 1) runOutsideEffect(flush);
    });
    const unbind = (): void => {
      stop();
      appliers.delete(apply);
      changed.delete(binding);
      unbinds.delete(unbind);
    };
    unbinds.add(unbind);
    return ownedByScope(unbind);
  };

  const block = (blocker: NavigationBlocker): (() => void) => {
    blockers.add(blocker);
    return ownedByScope(() => void blockers.delete(blocker));
  };

  // Сервер: защита не переходит — redirect выводится из адреса, входа и прав. Сервер читает его
  // после app.ready и settled, когда пришли и права, которые грузит свой уровень.
  const redirected = env.ssr
    ? computed(() => (authKnown.value ? deny(address.view.value, true) : null))
    : redirect.view;

  /** Лицо с базовым путём: у самого маршрутизатора база пустая. */
  const view = (base: string, routes: readonly CompiledRoute[], prefix: string): RouterState => {
    const inside = (path: string): boolean => !base || path === base || path.startsWith(`${base}/`);
    const resolve = (to: RouteTarget): RouterLocation => {
      if (typeof to !== 'string') return routeLocation(routes, to);
      const target = parsePath(to);
      return { ...target, pathname: join(base, target.pathname) };
    };
    const relative = computed(() => {
      const path = pathname.value;
      return base && inside(path) ? path.slice(base.length) || '/' : path;
    });
    const match = computed(() =>
      inside(pathname.value) ? findRoute(routes, pathname.value) : null
    );
    return {
      location: base
        ? computed(() => ({ ...address.view.value, pathname: relative.value }))
        : address.view,
      pathname: relative,
      query,
      match,
      pending,
      redirect: redirected,
      notFound: computed(() => inside(pathname.value) && !match.value),
      navigate: (to, navigateOptions) => navigate(resolve(to), navigateOptions),
      back,
      href: (to) => adapter.createHref(fullPath(resolve(to))),
      isActive(to, activeOptions) {
        const target = resolve(to).pathname;
        const path = pathname.value;
        return (
          path === target ||
          (!activeOptions?.exact && path.startsWith(target === '/' ? target : `${target}/`))
        );
      },
      block,
      bindQuery: (name, field, codec, bindOptions) =>
        bindQuery(prefix + name, field, codec, bindOptions),
      scope<N extends string>(sub: string, scopeOptions: RouterScopeOptions<N> = {}) {
        const joined = join(base, sub);
        if (
          /* @__PURE__ */ canReadNodeEnvironment() &&
          process.env.NODE_ENV !== 'production' &&
          scopeOptions.routes?.some((route) => route.meta?.auth || route.meta?.can)
        ) {
          console.warn(
            `[@reformer/core/router] маршруты вида ${joined} с meta.auth или meta.can: защита ` +
              'и ответ сервера идут по маршрутам хоста, у вида они не действуют. Закройте ' +
              `микрофронтенд маршрутом хоста с остатком пути: ${joined}/*.`
          );
        }
        return view(
          joined,
          scopeOptions.routes ? compileRoutes(scopeOptions.routes, joined) : routes,
          scopeOptions.queryPrefix ??
            joined
              .split('/')
              .filter(Boolean)
              .map((segment) => `${segment}.`)
              .join('')
        ) as RouterState<N>;
      },
    };
  };

  // Права известны, когда кончились первые загрузки хозяина. Промис не возвращается: готовность
  // хозяина ждёт и эту загрузку.
  ctx.onLoad(
    () =>
      void ctx.ready.then(() => {
        rightsKnown.value = true;
        rightsLoaded();
      })
  );
  ctx.onStart(() => {
    // Адрес мог смениться между сборкой и стартом: сверить — под флагом, без сброса правил.
    const now = adapter.location();
    if (fullPath(now) !== fullPath(address.view.peek())) commit(now, undefined, null);
    const unlisten = adapter.listen(onPop);
    // Защита текущего адреса: при старте (как только станет известно, вошёл ли пользователь, и
    // придут права), при выходе и смене прав. Пока идут восстановление или вход, исход неизвестен
    // — ждать его. Переход — вне эффекта: запись адреса будит правила уровней.
    const unguard = effect(() => {
      const status = auth?.status.value;
      if (
        status !== 'restoring' &&
        status !== 'authenticating' &&
        deny(address.view.value, rightsKnown.value)
      ) {
        runOutsideEffect(() => {
          const to = deny(address.view.peek(), rightsKnown.peek());
          if (to) commit(parsePath(to), 'replace', to);
        });
      }
    });
    return () => {
      unlisten();
      unguard();
    };
  });

  return view('', table, '');
}

/**
 * Определение маршрутизатора для приложения: одиночка страницы (у истории один владелец), ключ —
 * ключ {@link RouterToken}. Вне приложения — {@link createRouter}.
 *
 * - **Адрес** — сигналы `location`, `pathname`, `query`, `match` (`{ name, params, route }`);
 *   несовпадение — `notFound` (ответ сервера — 404). Маршруты плоские с рангом: статический сегмент
 *   выше параметра, параметр выше остатка пути; при равном ранге — объявленный первым.
 * - **Навигация** — `navigate(to, { replace?, state? })` → `ok`, `blocked` (блокировка),
 *   `redirected` (защита увела на вход или `forbidden`), `superseded` (началась новая навигация).
 *   Цель — путь приложения (`'/users/42?tab=1'`) или маршрут по имени с `params`, `query`, `hash`.
 *   Строка — всегда путь: адрес другого сайта (`https://…`, `//…`, `/\…`, путь с табуляцией)
 *   становится путём этого сайта, поэтому `next` из адреса можно передать `navigate` и `href` как
 *   есть.
 * - **Защита** — `meta.auth` (без входа — на `login` с `next`) и `meta.can: [action, subject]` (без
 *   права — на `forbidden`, а без входа — на вход). Навигация к защищённому маршруту ждёт
 *   `auth.ready`, к маршруту с `meta.can` — ещё и первых загрузок приложения (`app.ready`): права
 *   с сервера грузит свой уровень в `onLoad`. На сервере защита выставляет `redirect` (читать после
 *   `app.ready` и `settled`), на клиенте после старта следит за входом и правами. Права на клиенте
 *   — интерфейс, а не защита: данные закрывает сервер.
 * - **`block`** останавливает переходы, «назад» браузера тоже: запись возвращается, пока
 *   блокировка решает. Снимается с областью, в которой поставлена, или возвращённой функцией.
 * - **`bindQuery(name, поле, кодек, { default })`** связывает поле модели с параметром адреса в
 *   обе стороны: адрес → поле сразу (и на сервере) и при каждой смене адреса, под флагом
 *   воспроизведения (правила таблицы R1/R2 запись пропускают); поле → адрес — одной записью
 *   истории на такт, значение `default` убирает параметр.
 * - **`scope(base)`** — вид для микрофронтенда: `pathname`, `match`, `navigate`, `href`, `isActive`
 *   относительно базы, `bindQuery` с префиксом (`billing.page`); история, строка запроса, `pending`,
 *   `redirect` и `back` — общие с хостом.
 *
 * В снимок SSR маршрутизатор ничего не пишет: адрес есть и у сервера, и у клиента.
 *
 * @example
 * ```typescript
 * import { createApp } from '@reformer/core/app';
 * import { browserHistory, codecs, routerLevel } from '@reformer/core/router';
 *
 * const app = createApp({
 *   model: { filters: { page: 0 } },
 *   levels: () => ({
 *     auth: authLevel({ transport: httpAuth('/api/auth') }),
 *     router: routerLevel({
 *       history: browserHistory(),
 *       routes: [
 *         { name: 'home', path: '/' },
 *         { name: 'users', path: '/users', meta: { auth: true } },
 *         { name: 'user', path: '/users/:id', meta: { auth: true } },
 *         { name: 'login', path: '/login' },
 *       ],
 *     }),
 *   }),
 *   rules: (app) => {
 *     app.router.bindQuery('page', app.model.$.filters.page, codecs.int, { default: 0 });
 *   },
 * });
 *
 * await app.router.navigate({ name: 'user', params: { id: 42 } }); // 'ok' или 'redirected'
 * app.router.match.value?.params.id; // '42'
 * ```
 *
 * @group Router
 */
export const routerLevel = defineLevel<RouterState, RouterOptions, RouterDeps>({
  id: RouterToken.id,
  deps: { auth: optional(AuthToken), permissions: optional(PermissionsToken) },
  singleton: true,
  setup: setupRouter,
}) as unknown as RouterLevel;

/**
 * Создать маршрутизатор вне приложения: собирается и сразу стартует — подписывается на историю.
 * Снимается `dispose()` (или вместе с областью `createStore`). Защите маршрутов нужны лица входа и
 * прав: `createLevel(routerLevel(options), { deps: { auth, permissions } })`.
 *
 * @param options - См. {@link RouterOptions}.
 * @returns Лицо маршрутизатора с `dispose()`.
 *
 * @example
 * ```typescript
 * import { createRouter, memoryHistory } from '@reformer/core/router';
 *
 * const router = createRouter({
 *   history: memoryHistory('/users/7'),
 *   routes: [
 *     { name: 'users', path: '/users' },
 *     { name: 'user', path: '/users/:id' },
 *   ],
 * });
 * router.match.value; // { name: 'user', params: { id: '7' }, route }
 * await router.navigate('/users?page=2');
 * router.query.value.page; // '2'
 * router.dispose();
 * ```
 *
 * @group Router
 */
export function createRouter<const Name extends string = string>(
  options: RouterOptions<Name>
): Store<RouterState<Name>> {
  return createLevel(routerLevel(options));
}
