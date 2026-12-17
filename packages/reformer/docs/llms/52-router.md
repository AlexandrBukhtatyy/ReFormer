# Маршрутизатор — routerLevel, createRouter, bindQuery

## Purpose

`routerLevel` из `@reformer/core/router` — маршрутизатор как уровень приложения: адрес страницы
сигналами, навигация с итогом, защита маршрутов через уровни входа и прав, связь параметров адреса
с полями модели и вид с базовым путём для микрофронтенда. Вид маршрутов ядро не рисует: страницу
выбирает приложение по `match`.

- `routerLevel(options)` — определение для приложения (`48-app.md`) с ключом токена
  `reformer/router@1`. Одиночка страницы: у истории браузера один владелец. Другие уровни и
  микрофронтенды берут маршрутизатор зависимостью `RouterToken`, не вшивая код уровня.
  `createRouter(options)` — то же вне приложения: `createLevel(routerLevel(options))`.
- Адаптеры истории: `browserHistory()`, `hashHistory()` (окно — опцией `window` или окно страницы),
  `memoryHistory(url)` — сервер и тесты.
- `codecs` — кодеки параметров адреса для `bindQuery`: `int`, `string`, `bool`, `list`, `json`.

## Key Concepts

- **Адрес** — сигналы `location` (`{ pathname, search, hash, state? }`), `pathname`, `query`
  (параметры строки запроса; повторённый — последнее значение), `match` (`{ name, params, route }`
  или `null`) и `notFound` (адрес не совпал ни с одним маршрутом). Адрес читается из истории при
  сборке, и на сервере тоже: разметка сервера и первый рендер клиента видят один адрес.
- **Маршруты плоские, с рангом.** Шаблон: `/users/:id` — параметр сегмента, `/files/*` — остаток
  пути (параметр `*`, ноль и больше сегментов). Статический сегмент выше параметра, параметр выше
  конца шаблона, конец выше остатка: `/users/new` побеждает `/users/:id`, `/files` — `/files/*`.
  При равном ранге — объявленный первым. Параметры декодируются.
- **Навигация** — команда `navigate(to, { replace?, state? })`. Цель — путь приложения
  (`'/users/42?tab=1'`) или маршрут по имени: `{ name, params?, query?, hash? }` (`null` и
  `undefined` в `query` не пишутся). Итог:
  - `ok` — адрес сменился;
  - `blocked` — переход остановила блокировка;
  - `redirected` — защита увела на страницу входа или `forbidden`;
  - `superseded` — пока переход ждал (блокировку, состояние входа), началась новая навигация:
    побеждает последняя.

  Переход на тот же адрес заменяет запись, а не добавляет. Строка — всегда путь приложения: адрес
  другого сайта становится путём (`'https://evil.test'` → `/https:/evil.test`). Путь читается, как
  его прочтёт браузер: обратная черта — разделитель, табуляция и перевод строки выбрасываются
  (`next=%2F%09%2Fevil.test`, `/\evil.test` и `//evil.test` → `/evil.test`). Поэтому `next` из
  адреса можно передать `navigate` и `href` как есть. Неизвестное имя маршрута и пропущенный
  параметр шаблона — ошибка сразу (`UNKNOWN_ROUTE`, `MISSING_PARAM`).
- **Защита маршрутов** — `meta` маршрута:
  - `auth: true` — только для вошедших: без входа переход уходит на страницу входа с возвратом —
    `/login?next=%2Fadmin%3Ftab%3D1`;
  - `can: [action, subject]` — право уровня прав (`permissions.can`): без права — на `forbidden`
    (по умолчанию `/`), а без входа — на вход.

  Уровни входа и прав маршрутизатор берёт по токенам (`optional(AuthToken)`,
  `optional(PermissionsToken)`): без уровня его вид защиты не действует. Навигация к защищённому
  маршруту ждёт `auth.ready` (восстановление сессии), `pending` в это время — `true`. После старта
  защита следит за текущим адресом: выход или потеря права на защищённой странице уводит на вход
  (или `forbidden`) с заменой записи. Пока идут восстановление или вход, защита ждёт их исхода.

  Права с сервера грузит свой уровень в `onLoad` (рецепт уровня прав, «Правила с сервера»), и до
  их прихода права пусты. Поэтому `forbidden` защита выбирает, только когда кончились первые
  загрузки приложения (`app.ready`): до этого страница с `meta.can` не закрывается, а навигация к
  ней ждёт загрузок (`pending` — `true`). Права, которые приходят позже (повторная загрузка после
  входа), дождитесь сами до `navigate(next)`: маршрутизатор о них не знает.
  Страницу входа и `forbidden` не защищайте: переход на них защита не проверяет. Права на клиенте
  — интерфейс, а не защита данных: сервер проверяет каждый запрос сам.
- **`redirect`** — адрес, куда защита отправила текущий переход (`null` — не отправляла). На
  сервере защита не переходит, а выставляет `redirect`: ответ — 302 на него. Адрес — от корня сайта.
  На сервере `redirect` выводится из адреса, входа и прав, когда вход известен: читайте его после
  `app.ready` и `settled()` — тогда пришли и права, которые грузит свой уровень. На клиенте защита
  переходит сама, и `redirect` — куда она увела переход, создавший текущий адрес; любой другой
  переход (`navigate`, «назад», запись поля `bindQuery` в адрес) сбрасывает его. Ответ по нему
  решает только сервер.
- **Блокировка** — `block((to, from) => boolean | Promise<boolean>)`: `true` останавливает переход
  (несохранённая форма). Действует и на «назад» браузера: запись истории возвращается, пока
  блокировка решает, и переход повторяется, если она разрешила. Снимается возвращённой функцией
  или с областью, в которой поставлена (правила приложения, локальный уровень, `createStore`).
  Запись, о которой адаптер не знает сдвига (открыта не через историю приложения), блокировка не
  останавливает.
- **`bindQuery(name, поле, кодек, { default, replace? })`** связывает поле модели с параметром
  адреса в обе стороны:
  - адрес → поле сразу при вызове, и на сервере: разметка `/users?page=3` рисуется со страницей 3,
    снимок уносит её на клиент. Затем — при каждой смене адреса: навигация, «назад», «вперёд».
    Адрес главнее поля: значение, записанное в поле до привязки, заменяется значением из адреса
    или `default`. Нет параметра или кодек его не разобрал — `default`. Значение, которое кодек
    записывает так же, как текущее, не пишется: после гидратации записи нет;
  - запись из адреса идёт под флагом воспроизведения (как гидратация): правила уровней, которые
    реагируют на поле, её пропускают. Смена фильтра «назад» не сбрасывает страницу таблицы на
    первую, а ещё не загруженные строки не обрезают страницу из адреса. Операторы `watchField`,
    `copyFrom` на эту запись тоже не отвечают;
  - поле → адрес — при записи поля: все поля, сменившиеся за такт, — одной записью истории
    (сброс страницы правилом таблицы вместе со сменой фильтра — одна запись). Значение `default`
    (строки `format` совпадают) убирает параметр. С `replace` — замена записи, если все сменившиеся
    поля такие. Сервер адрес не пишет, перемотка devtools (`app.hydrate`) — тоже;
  - поле, записанное в такте перехода (обработчик клика сменил фильтр и сразу вызвал `navigate`,
    `back`; переход защиты), уходит в адрес своей записью до перехода: история и маршрутизатор
    не расходятся, «назад» вернёт фильтр. Адрес, который сменила сама история («назад»
    браузера), главнее поля, ещё не записанного в адрес.

  `default` обязателен: значение поля в момент привязки зависит от снимка и прежних записей.
  Привязка снимается с областью, в которой создана, возвращённой функцией или со снятием
  маршрутизатора: снятый маршрутизатор поле в адрес не пишет.
- **Вид `scope(base, { routes?, queryPrefix? })`** — маршрутизатор для микрофронтенда. История
  одна: вид переходит через маршрутизатор хоста. База сравнивается по сегментам: `/billing/7` под
  базой `/billing`, `/billing-old` — нет.
  - Относительно базы: `pathname` и `location.pathname` (`/billing/7` → `/7`), `match` по
    маршрутам вида, цели `navigate`, `href` и `isActive`. Уйти за базу — `navigate` хоста.
  - Общее с хостом: строка запроса и якорь (`query` — все параметры), `pending`, `back`, `redirect`.
  - `bindQuery` вида — с префиксом: по умолчанию сегменты базы через точку (`billing.page`,
    `billing.admin.page`), свой — `queryPrefix`.
  - `block` вида останавливает любой переход страницы и получает адреса от корня сайта.
  - `notFound` вида — адрес под базой без маршрута вида. Адрес вне базы: `match` — `null`,
    `notFound` и `isActive` — `false`, `pathname` — путь хоста как есть.
  - Без `routes` — маршруты хоста. Вид вида складывает базы.
  - Защита и ответ сервера — по маршрутам хоста: `meta.auth` и `meta.can` в маршрутах вида не
    действуют (в разработке — предупреждение). Хост закрывает микрофронтенд маршрутом с остатком
    пути: `{ name: 'billing', path: '/billing/*', meta: { auth: true } }`.
- **Жизнь уровня.** Сборка читает адрес из истории. Старт (только клиент): сверка адреса с
  историей (под флагом воспроизведения), подписка на «назад» и «вперёд», защита текущего адреса.
  Остановка снимает подписку. Первая загрузка (на клиенте — при старте, на сервере — при сборке)
  ждёт готовности приложения: после неё защита решает о праве (`meta.can`). На сервере
  (`env.ssr`) `redirect` выводится из адреса, когда известен вход. В снимок SSR маршрутизатор
  ничего не пишет: адрес есть у обоих.
- **История.** `browserHistory({ base?, window? })` — `history.pushState`, номер записи — в её
  состоянии (для «назад» с блокировкой); `base` — путь приложения на сайте (`/app`).
  `hashHistory({ window? })` — адрес в якоре (`/#/users`). `memoryHistory(url, { base? })` — записи
  в памяти; `url` — путь или полный адрес запроса, `base` — как у `browserHistory`: из адреса
  запроса снимается, ссылки (`href`) — с ней. Создание адаптера платформу не трогает.
- **Окно истории браузера.** Голых глобалов `history`, `location` и `addEventListener` адаптеры
  не читают: окно — из опции `window` (окно `iframe`, тестовой среды), иначе
  `globalThis.window` на момент вызова. Без окна вызов адаптера — ошибка с кодом `NO_WINDOW`.
  Без опции `history` маршрутизатор берёт историю браузера в окне документа окружения уровня
  (`env.document`), без него — в окне страницы; на сервере и без окна — память с адресом `/` (на
  сервере — предупреждение в разработке).

## API

```typescript
routerLevel<const Name extends string>({
  routes: readonly RouteDef<Name>[], // { name, path, meta?: { auth?, can?: [action, subject], ... } }
  history?: HistoryAdapter, // browserHistory(); сервер — memoryHistory(request.url)
  login?: string, // '/login' — путь без строки запроса
  forbidden?: string, // '/' — куда meta.can уводит вошедшего без права
}): LevelSpec<RouterState<Name>>; // ключ 'reformer/router@1', одиночка страницы

createRouter(options): RouterState<Name> & { dispose(): void }; // то же вне приложения

interface RouterState<Name> {
  location: ReadonlySignal<RouterLocation>; // { pathname, search, hash, state? }
  pathname: ReadonlySignal<string>;
  query: ReadonlySignal<Readonly<Record<string, string>>>;
  match: ReadonlySignal<{ name: Name; params; route } | null>;
  pending: ReadonlySignal<boolean>; // ждёт блокировку или состояние входа
  redirect: ReadonlySignal<string | null>; // сервер: ответ 302
  notFound: ReadonlySignal<boolean>; // сервер: ответ 404
  navigate(to: RouteTarget<Name>, options?: { replace?; state? }): Promise<NavigateResult>;
  back(): void;
  href(to: RouteTarget<Name>): string; // для <a href>: с базой сайта, у хеша — '#/…'
  isActive(to: RouteTarget<Name>, options?: { exact? }): boolean; // реактивно в computed
  block(blocker: (to, from) => boolean | PromiseLike<boolean>): () => void;
  bindQuery<T>(name: string, field: Signal<T>, codec: Codec<T>, options: { default: T; replace? }): () => void;
  scope<N>(base: string, options?: { routes?: RouteDef<N>[]; queryPrefix?: string }): RouterState<N>;
}
// NavigateResult = 'ok' | 'blocked' | 'redirected' | 'superseded'
// RouteTarget = string | { name; params?; query?; hash? }

interface HistoryAdapter {
  location(): RouterLocation;
  push(path: string, state?: unknown): void;
  replace(path: string, state?: unknown): void;
  go(delta: number): void;
  listen(listener: (location: RouterLocation, delta: number) => void): () => void; // delta 0 — неизвестен
  createHref(path: string): string;
}

codecs.int; codecs.string; codecs.bool; // Codec<number | string | boolean>
codecs.list(item?: Codec<T>, separator = ','); // Codec<T[]>
codecs.json(check?: (value: unknown) => T | undefined); // Codec<T>
// Codec<T> { parse(raw: string): T | undefined; format(value: T): string | undefined }
```

## Examples

### Приложение: маршруты, защита и страница в адресе

```typescript
import { createApp } from '@reformer/core/app';
import { authLevel, httpAuth } from '@reformer/core/auth';
import { permissionsLevel } from '@reformer/core/permissions';
import { browserHistory, codecs, routerLevel } from '@reformer/core/router';
import { tableLevel } from '@reformer/core/table';

export const routes = [
  { name: 'home', path: '/' },
  { name: 'login', path: '/login' },
  { name: 'users', path: '/users', meta: { auth: true } },
  { name: 'user', path: '/users/:id', meta: { auth: true } },
  { name: 'settings', path: '/settings', meta: { auth: true, can: ['manage', 'Settings'] } },
  { name: 'billing', path: '/billing/*', meta: { auth: true } }, // микрофронтенд
] as const;

export const createDemoApp = (env?: Partial<AppEnv>, initialState?: AppSnapshot, url?: string) =>
  createApp({
    model: { filters: { q: '', page: 0 }, users: arrayOf(null, [] as User[], { key: 'id' }) },
    levels: (m) => ({
      auth: authLevel({ transport: httpAuth('/api/auth') }),
      permissions: permissionsLevel({ rules }),
      router: routerLevel({ routes, history: url ? memoryHistory(url) : browserHistory() }),
      users: tableLevel({
        data: m.$.users,
        columns: [{ id: 'name', filterable: true, filter: m.$.filters.q }],
        state: { pageIndex: m.$.filters.page },
      }),
    }),
    rules: (app) => {
      // Адрес ↔ поле модели ↔ таблица: ?q=ann&page=2 переживает перезагрузку и «назад».
      app.router.bindQuery('q', app.model.$.filters.q, codecs.string, { default: '' });
      app.router.bindQuery('page', app.model.$.filters.page, codecs.int, { default: 0 });
    },
    env,
    initialState,
  });
```

### Страницы и ссылки в React

```tsx
import { useComputed, useSignalSnapshot } from '@reformer/core/react';

// app — экземпляр приложения страницы (модуль состояния или контекст привязки).
function Root() {
  const match = useSignalSnapshot(app.router.match);
  if (!match) return <NotFound />;
  switch (match.name) {
    case 'users':
      return <UsersPage />;
    case 'user':
      return <UserPage id={match.params.id} />;
    // …
  }
}

function Link({ to, children }: { to: RouteTarget<(typeof routes)[number]['name']>; children: ReactNode }) {
  const active = useComputed(() => app.router.isActive(to), [to]);
  return (
    <a
      href={app.router.href(to)}
      aria-current={active ? 'page' : undefined}
      onClick={(event) => {
        if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey) return;
        event.preventDefault();
        void app.router.navigate(to);
      }}
    >
      {children}
    </a>
  );
}
```

### Вход и возврат на next

```typescript
async function signIn(credentials: Credentials) {
  await app.auth.login(credentials);
  // next — путь приложения: адрес другого сайта navigate превращает в путь.
  await app.router.navigate(app.router.query.value.next ?? '/', { replace: true });
}
```

### Сервер: 302 и 404

```typescript
const app = createDemoApp({ ssr: true, fetch: requestFetch(request) }, undefined, request.url);
await app.ready; // вход восстановлен, права пришли — защита решила
await app.settled({ timeout: 2000 });
const location = app.router.redirect.value;
if (location) {
  // href — ссылка с базой истории: под memoryHistory(url, { base }) адрес идёт с базой сайта.
  const href = app.router.href(location);
  app.dispose();
  return Response.redirect(new URL(href, request.url), 302);
}
const status = app.router.notFound.value ? 404 : 200;
const html = render(app);
const state = serializeSnapshot(app.snapshot({ for: 'ssr' }), { nonce });
app.dispose();

// Клиент: адрес — из браузера, страница таблицы — из снимка; гидратация ничего не пишет в адрес.
const app = createDemoApp({}, readSnapshot());
```

### Микрофронтенд: вид с базовым путём

```typescript
import { RouterToken } from '@reformer/core/router';

const billingLevel = defineLevel({
  id: 'acme/billing@1',
  deps: { router: RouterToken },
  setup(ctx) {
    const view = ctx.deps.router.scope('/billing', {
      routes: [
        { name: 'invoices', path: '/' },
        { name: 'invoice', path: '/:id' },
      ],
    });
    const page = signal(0);
    view.bindQuery('page', page, codecs.int, { default: 0 }); // ?billing.page=2
    return {
      match: view.match, // invoices | invoice | null; notFound — страница 404 ремоута
      open: (id: string) => view.navigate({ name: 'invoice', params: { id } }), // /billing/:id
      page,
    };
  },
});
// Хост: app.create(billingLevel(), { key: 'billing' }) при монтировании ремоута — привязки и
// блокировки вида снимаются вместе с локальным уровнем.
```

### Несохранённая форма

```typescript
const stop = app.router.block(() => form.isDirty.value && !confirm('Уйти без сохранения?'));
// «назад» браузера тоже спрашивает; снимается stop() или с областью, где поставлено
```

### Тесты

```typescript
import { createLevel } from '@reformer/core/app';
import { memoryHistory, routerLevel } from '@reformer/core/router';

const history = memoryHistory('/admin');
const router = createLevel(routerLevel({ routes, history }), { deps: { auth: fakeAuth } });
expect(await router.navigate('/users')).toBe('redirected');
history.go(-1); // «назад» — как в браузере
router.dispose();
```

## Anti-patterns

### Свой эффект «адрес ↔ поле»

```typescript
// ❌ effect(() => { model.filters.page = Number(router.query.value.page ?? 0) })
//    запись из эффекта будит правила таблицы: смена фильтра «назад» сбрасывает страницу
// ✅ router.bindQuery('page', model.$.filters.page, codecs.int, { default: 0 })
```

### navigate внутри эффекта или computed

```typescript
// ❌ effect(() => { if (!auth.isAuthenticated.value) router.navigate('/login') })
// ✅ meta: { auth: true } — защита сама уведёт на вход с next, и на сервере выставит redirect
```

### redirect до готовности на сервере

```typescript
// ❌ сразу после сборки: if (app.router.redirect.value) return 302 — вход и права ещё грузятся
// ✅ await app.ready; await app.settled({ timeout: 2000 }); — затем redirect и notFound
```

### navigate на сервере вместо redirect

```typescript
// ❌ if (!user) await app.router.navigate('/login') // адрес сервера разойдётся с браузером
// ✅ защита маршрута выставляет redirect: if (app.router.redirect.value) return 302
```

### Свой маршрутизатор в микрофронтенде

```typescript
// ❌ ремоут объявляет routerLevel({ history: browserHistory() }) — у истории два владельца
// ✅ ctx.deps.router.scope('/billing') — вид маршрутизатора хоста
```

### Защита в маршрутах вида

```typescript
// ❌ router.scope('/billing', { routes: [{ name: 'x', path: '/x', meta: { auth: true } }] })
// ✅ хост: { name: 'billing', path: '/billing/*', meta: { auth: true } }
```

### Сервер без memoryHistory

```typescript
// ❌ routerLevel({ routes }) на сервере — адрес «/» на любой запрос
// ✅ routerLevel({ routes, history: memoryHistory(request.url) })
```

## See also

- `47-custom-level.md` — набор уровня: `defineLevel`, `onLoad`, `onStart`, токены.
- `48-app.md` — приложение, SSR, микрофронтенды.
- `58-ssr.md` — SSR целиком: `memoryHistory` запроса, 302 по `redirect`, 404 по `notFound`.
- `51-auth.md` — вход: `ready`, статус, `httpAuth`.
- `50-permissions.md` — права: `can`, правила по роли.
- `45-data-table.md` — таблица: сброс страницы при смене фильтра, привязка страницы к полю модели.
