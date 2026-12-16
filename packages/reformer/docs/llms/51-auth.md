# Уровень входа — authLevel, createAuth, httpAuth

## Purpose

`authLevel` из `@reformer/core/auth` — вход пользователя как уровень приложения: статус входа,
пользователь, сессия, команды `login`/`logout`/`refresh` и `fetch` от имени пользователя. Протокол
сервера — в транспорте (`AuthTransport`), уровень держит порядок: восстановление сессии при старте и
на сервере, одно общее обновление на все запросы, повтор запроса после 401, обновление сессии
заранее, выход во всех вкладках.

- `authLevel(options)` — определение для приложения (`48-app.md`) с ключом токена
  `reformer/auth@1`: права и маршрутизатор берут вход зависимостью `optional(AuthToken)`, не вшивая
  код уровня. `createAuth(options)` — то же вне приложения: `createLevel(authLevel(options))`.
- `httpAuth(base)` — готовый транспорт по HTTP: четыре адреса под общей базой.
- **Токены живут только в памяти.** В снимок SSR уходят пользователь и признак входа, сессии там
  нет. Модель угроз — в конце рецепта.

## Key Concepts

- **Статус** (`status`): `restoring` — сессия восстанавливается, вошёл ли пользователь, ещё не
  известно; `anonymous`; `authenticating` — идёт вход; `authenticated`; `refreshing` — сессия
  обновляется, пользователь по-прежнему вошёл. `isAuthenticated` — `authenticated` или
  `refreshing`. `pending` — идёт любая операция: восстановление, вход, обновление, выход на сервере.
  `error` — отказ транспорта последнего входа, обновления или восстановления; без ошибки — `null`.
- **Восстановление** (`transport.restore`) — первая загрузка уровня (`ctx.onLoad`): на сервере сразу
  после сборки, с сетью запроса (`env.fetch` с cookie), на клиенте — при первом старте. Без
  `transport.restore` статус сразу `anonymous`. `ready` выполняется, когда восстановление кончилось
  — успехом или нет — или его отменили вход, выход или снятие уровня; не отклоняется. Его ждут
  `fetch` и навигация к защищённым маршрутам.
- **Сессия** — то, что транспорт отдал при входе: `accessToken` (его `fetch` ставит в заголовок
  `Authorization: Bearer …`), `refreshToken`, `expiresAt`. Свои поля — расширением интерфейса
  `AuthSession`. Пользователь — из ответа транспорта, а если его там нет — от `transport.user`.
- **Одно обновление на всех.** Одновременные `refresh()` и ответы 401 параллельных запросов делят
  один вызов `transport.refresh`. Не удалось — вход завершается (`anonymous`, ошибка в `error`).
  Без `transport.refresh` 401 и истёкший срок завершают вход. Одно обновление — в пределах
  вкладки: вкладки обновляют сессию независимо (см. модель угроз).
- **Сетевой сбой обновления — тоже отказ**: нет сети при обновлении заранее — и вход завершается.
  Отклонять ли `refresh` при сетевой ошибке, решает транспорт: офлайн-приложение может дождаться
  сети и повторить запрос внутри `refresh` (статус пока `refreshing`, запросы с ответом 401 ждут
  общего обновления), а отклонять только отказ сервера. `httpAuth` отклоняет и то и другое.
- **Обновление заранее** — по `expiresAt` на часах окружения (`env.clock`), только на клиенте: за
  `refreshBefore` мс до конца срока (по умолчанию 30 000), короткую сессию — не раньше половины
  оставшегося срока. Сессию, истёкшую по часам клиента уже при получении (часы расходятся с
  сервером), уровень заранее не обновляет и не завершает: её срок проверяет сервер ответом 401.
  Долгую сессию («запомнить меня» на месяц) системные часы выдерживают: таймер среды держит не
  больше 24.8 дня, и они ставят его частями.
- **`fetch`** — сеть окружения с заголовком `Authorization` из сессии. Токен уходит только своему
  источнику страницы (на сервере — относительному адресу) и источникам из `origins`. Ответ 401 —
  одно общее обновление и один повтор; не обновилась — возвращается ответ 401. Запрос во время
  восстановления ждёт его конца. Без сессии — запрос как есть: сессия может жить в cookie.
- **Выход** сбрасывает сессию и пользователя сразу, сервер оповещается без ожидания, отказ сервера
  `logout` не отклоняет. Другие вкладки выходят тоже (`BroadcastChannel`, только клиент); по каналу
  идёт только событие выхода, без токенов. Вход в другой вкладке выход не прерывает.
- **Отмена.** Новый вход и выход отменяют идущие вход, восстановление и обновление: транспорт
  получает `AbortSignal`, ответ отменённого вызова ничего не меняет, и `transport.user` после отмены
  не спрашивается. Отменённую операцию не ждут `pending` и `ready` — даже если транспорт не слушает
  сигнал и ещё не ответил. Прерванный вход не отклоняется: состояние уже задала прервавшая
  операция. Снятие уровня отменяет всё, кроме выхода на сервере.
- **Снимок и гидратация.** В снимок SSR — признак входа (`status`) и пользователь; привязанный к
  полю модели пользователь — в снимке модели. Признак отдельно от пользователя: транспорт может не
  отдавать пользователя. После гидратации статус — как на сервере, сессия — `null`; при старте
  уровень восстанавливает сессию, не переводя статус в `restoring`: разметка совпадает с серверной.
  Снимок, снятый посреди восстановления (`settled({ timeout })`), оставляет `restoring` до конца
  восстановления на клиенте. Сессия — только в снимке devtools (`ssr: false`).
- **Пользователь в модели** — опция `user`: только поле `nullable()` модели или поле, начатое с
  `null` (`null as User | null`). Выход пишет туда `null`: в группу и массив его не записать, а в
  поле `opaque()`, начатое с объекта, он попал бы мимо типа поля. Типы отклоняют группу, массив и
  поле `opaque()` (и объявленное `Opaque<User> | null` — в поле с `null` пометка не нужна).
  Обычный сигнал без `null` в типе (`signal<User>(…)`) типы пропускают — TypeScript сравнивает
  сигналы ковариантно. В режиме разработки сборка уровня отвергает группу, массив, поле `opaque()`
  и обычный сигнал, значение которого при сборке не `null`; поле модели, начатое с `null`, проходит
  и с пользователем из снимка сервера. Без привязки — свой сигнал уровня.
- **Одиночка страницы.** Встроенный микрофронтенд берёт вход хоста зависимостью, а не объявляет
  свой: дочернее приложение со своим `authLevel` даёт предупреждение в режиме разработки.
- **Команды** `login`, `logout`, `refresh`, `restore` и `end` (сессия кончилась сама: выход в другой
  вкладке, 401 или срок без `transport.refresh`) видны трассировке приложения.

## API

```typescript
authLevel<User, Credentials, Session extends AuthSession = AuthSession, E = unknown>({
  transport: AuthTransport<User, Credentials, Session>,
  user?: Signal<User | null>, // поле nullable() модели или начатое с null; не opaque()
  refreshBefore?: number, // 30 000 мс до expiresAt
  channel?: string | null, // 'reformer.auth'; null — без синхронизации вкладок
  origins?: readonly string[], // чужие источники, которым fetch ставит токен
}): LevelSpec<AuthState<User, Credentials, Session, E>>; // ключ 'reformer/auth@1'

createAuth(options): AuthState & { dispose(): void }; // то же вне приложения

interface AuthState<User, Credentials, Session, E> {
  // restoring | anonymous | authenticating | authenticated | refreshing
  status: ReadonlySignal<AuthStatus>;
  user: ReadonlySignal<User | null>;
  session: ReadonlySignal<Session | null>;
  isAuthenticated: ReadonlySignal<boolean>;
  error: ReadonlySignal<E | null>;
  pending: ReadonlySignal<boolean>;
  ready: Promise<void>; // восстановление кончилось или отменено; не отклоняется
  login(credentials: Credentials): Promise<void>; // отказ — отклонение и error
  logout(): Promise<void>; // не отклоняется
  refresh(): Promise<boolean>; // одно на всех
  fetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response>;
}

interface AuthTransport<User, Credentials, Session> {
  login(credentials, call: AuthCall): PromiseLike<AuthResult<User, Session>>;
  refresh?(session, call): PromiseLike<AuthResult<User, Session>>;
  logout?(session: Session | null, call): PromiseLike<void>; // null — сессия только в cookie
  restore?(call): PromiseLike<AuthResult<User, Session> | null>; // null — никто не вошёл
  user?(session, call): PromiseLike<User>;
}
// AuthCall { signal: AbortSignal; fetch: typeof fetch } — fetch окружения (на сервере — с cookie)
// AuthResult { session; user? }

httpAuth<User, Credentials>(base: string, {
  headers?: HeadersInit, // заголовки каждого запроса: защита от CSRF, версия API
  credentials?: RequestCredentials, // 'include'
}): AuthTransport<User, Credentials>;
```

### Протокол httpAuth

| Метод     | Запрос                                     | Ответ                                                    |
| --------- | ------------------------------------------ | -------------------------------------------------------- |
| `login`   | `POST {base}/login`, тело — данные входа   | `200` и `{ session, user? }`                             |
| `refresh` | `POST {base}/refresh`, `{ refreshToken? }` | `200` и `{ session, user? }`                             |
| `logout`  | `POST {base}/logout`, `{ refreshToken? }`  | любой `2xx`                                              |
| `restore` | `GET {base}/session`                       | `200` и `{ session, user? }`; `204` или `401` — не вошёл |

- Все запросы — через `call.fetch` с сигналом отмены и `credentials: 'include'`.
- Тело `POST` — JSON с `Content-Type: application/json`. `refreshToken` уходит, только если он есть
  в сессии; при обновлении по cookie с `HttpOnly` тело — `{}`.
- Ответ не `2xx` (у `restore` — кроме `401`) — отказ `AuthHttpError` с кодом ответа в `status`.
- Рекомендуемый сервер: токен обновления — в cookie `HttpOnly; Secure; SameSite=Strict` с путём
  `{base}`, токен доступа — короткий, в ответе. `GET {base}/session` состояние не меняет и по
  cookie отдаёт новую сессию.

## Examples

### Приложение: пользователь в модели, запросы с токеном

```typescript
import { createApp } from '@reformer/core/app';
import { authLevel, httpAuth } from '@reformer/core/auth';
import { nullable } from '@reformer/core/model';

interface User {
  id: number;
  name: string;
}
interface Credentials {
  login: string;
  password: string;
}

export const createAppForClient = (initialState?: AppSnapshot) =>
  createApp({
    model: { user: nullable<User>(null) },
    levels: (model) => ({
      auth: authLevel<User, Credentials>({ transport: httpAuth('/api/auth'), user: model.$.user }),
    }),
    initialState,
  });

// Форма входа
try {
  await app.auth.login({ login, password });
} catch {
  // текст ошибки — из app.auth.error
}

// Запрос от имени пользователя: Bearer, 401 → одно обновление → повтор
const orders = await app.auth.fetch('/api/orders').then((response) => response.json());
```

### В компоненте

```tsx
import { useSignalSnapshot } from '@reformer/core/react';

function Account() {
  const status = useSignalSnapshot(app.auth.status);
  const user = useSignalSnapshot(app.auth.user);
  if (status === 'restoring') return <Spinner />;
  if (!user) return <LoginForm />;
  return <Button onClick={app.auth.logout}>Выйти ({user.name})</Button>;
}
```

### Сервер и клиент

```typescript
// Сервер: приложение на запрос; восстановление — первая загрузка с cookie запроса.
const app = createAppForRequest({
  env: { ssr: true, fetch: (input, init) => fetchWithCookies(request, input, init) },
});
await app.ready; // app.auth.ready — тоже: вход известен
await app.settled({ timeout: 2000 });
const html = render(app);
// В снимке — user и status, без токенов.
const state = serializeSnapshot(app.snapshot({ for: 'ssr' }), { nonce });
app.dispose();

// Клиент: пользователь и статус — из снимка, сессия восстанавливается при старте.
const app = createAppForClient(readSnapshot());
hydrateRoot(root, <AppProvider app={app}><Root /></AppProvider>); // start() — после монтирования
```

### Свой транспорт: токены в ответе, без cookie

```typescript
import type { AuthTransport } from '@reformer/core/auth';

const transport: AuthTransport<User, Credentials> = {
  async login(credentials, { fetch, signal }) {
    const response = await fetch('/oauth/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ grant_type: 'password', ...credentials }),
      signal,
    });
    if (!response.ok) throw new Error(`login: ${response.status}`);
    const token = await response.json();
    return {
      session: {
        accessToken: token.access_token,
        refreshToken: token.refresh_token,
        expiresAt: Date.now() + token.expires_in * 1000,
      },
    };
  },
  async refresh(session, { fetch, signal }) {
    /* grant_type: 'refresh_token' — тот же разбор ответа */
  },
  user: (session, { fetch, signal }) =>
    fetch('/api/me', { headers: { Authorization: `Bearer ${session.accessToken}` }, signal }).then(
      (response) => response.json()
    ),
};
// Без restore: после перезагрузки страницы пользователь входит заново — токены в памяти.
```

### Тесты

```typescript
import { createLevel } from '@reformer/core/app';
import { authLevel } from '@reformer/core/auth';

// Часы теста (env.clock): now() и setTimeout(callback, ms) → отмена; двигает их сам тест.
const auth = createLevel(authLevel({ transport: fakeTransport, channel: null }), {
  env: { fetch: fakeFetch, clock: testClock },
});
await auth.login({ login: 'ann', password: 'secret' });
testClock.advance(90_000); // обновление заранее — по часам окружения, без реального ожидания
auth.dispose();
```

## Модель угроз

Что уровень защищает и от чего — нет.

| Угроза                                       | Что делает уровень                                                                                                                                                                                          | Что остаётся приложению и серверу                                                                                                              |
| -------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------- |
| Кража токенов из хранилища (XSS, расширения) | Токены только в памяти: ни `localStorage`, ни `sessionStorage`, ни cookie, доступные скрипту. Закрыл вкладку — токена нет                                                                                   | XSS на живой странице всё равно действует от имени пользователя (`auth.fetch`, `session`). Защита — CSP, экранирование, короткий токен доступа |
| Токены в HTML (снимок SSR, кэш CDN)          | Сессия в снимок SSR не попадает (`ssr: false`); туда идут пользователь и признак входа                                                                                                                      | Не класть секреты в объект пользователя. Страница с пользователем — `Cache-Control: private`, приложение — на запрос, не синглтон модуля       |
| Утечка токена чужому сайту                   | `fetch` ставит токен только своему источнику и `origins`; абсолютный адрес чужого хоста уходит без `Authorization`                                                                                          | Не расширять `origins` до источников, которые вы не контролируете                                                                              |
| CSRF на адреса входа                         | `httpAuth` шлёт `POST` с `Content-Type: application/json`: такой запрос с чужого сайта браузер не отправит без CORS-проверки                                                                                | Сервер проверяет `Origin`, cookie обновления — `SameSite=Strict`, CORS не разрешает чужие источники; при желании — заголовок в `headers`       |
| Кража токена обновления                      | При обновлении по cookie с `HttpOnly` токен обновления скрипту не виден, тело запроса — `{}`                                                                                                                | Ротация токена обновления и отзыв всей цепочки при повторном использовании. Одно обновление на всех не даёт параллельным 401 сжечь ротацию     |
| Обновление в нескольких вкладках             | Одно обновление на всех — в пределах вкладки: вкладки обновляют сессию независимо; отказ обновления завершает вход только в своей вкладке                                                                   | При ротации две вкладки разом предъявят один токен, и отзыв цепочки разлогинит одну или обе: серверу — короткое окно приёма прежнего токена    |
| Выход, который не выходит                    | `logout` оповещает сервер и без сессии в памяти (`session: null`): cookie отзывает сервер. Другие вкладки выходят тоже                                                                                      | Сервер отзывает сессию и стирает cookie; отказ сервера уровень не показывает — проверяйте ответ в своём транспорте, если это важно             |
| Канал вкладок                                | `BroadcastChannel` — только свой источник; по нему идёт только событие `logout`, без токенов. Вход в другую вкладку не передаётся: она восстанавливает сессию сама                                          | Чужой скрипт своего источника может послать `logout` — это отказ в обслуживании, не кража                                                      |
| Снимок devtools                              | Сессия есть только в снимке `{ for: 'devtools' }`                                                                                                                                                           | Не отправлять снимки devtools во внешние сервисы и маскировать в них токены                                                                    |
| Расхождение часов                            | Обновление заранее — с запасом `refreshBefore`; сессия, истёкшая по часам клиента уже при получении, заранее не обновляется (иначе — запрос за запросом); сервер остаётся главным: 401 запускает обновление | Срок токена — по часам сервера                                                                                                                 |
| Изоляция запросов на сервере                 | Восстановление идёт через `env.fetch` приложения запроса                                                                                                                                                    | Приложение — на каждый запрос (`createAppForRequest`), иначе пользователь одного запроса виден другому                                         |

## Anti-patterns

### Токен в localStorage

```typescript
// ❌ localStorage.setItem('token', session.accessToken) — любой XSS уносит токен и после закрытия
//    вкладки
// ✅ сессия только в памяти уровня; вход переживает перезагрузку через transport.restore и cookie с
//    HttpOnly
```

### Своя обёртка fetch с обновлением на каждый 401

```typescript
// ❌ if (response.status === 401) { await refresh(); return fetch(...) } в каждом запросе — десять
//    параллельных 401 дают десять обновлений, ротация токена сжигает сессию
// ✅ app.auth.fetch — одно общее обновление и один повтор
```

### Сессия в состоянии своего уровня

```typescript
// ❌ ctx.state('token', token) — токен уезжает в HTML снимка SSR
// ✅ ctx.state('token', token, { ssr: false }) или app.auth.session
```

### Пользователь в группе модели

```typescript
// ❌ createApp({ model: { user: { id: 0, name: '' } }, … user: model.$.user }) — группе не записать
//    null при выходе: ошибка в режиме разработки
// ✅ model: { user: nullable<User>(null) } — группа собирается при входе и снимается при выходе
```

### Пользователь в поле opaque()

```typescript
// ❌ model: { me: opaque<User>(guest) }, … user: model.$.me — выход запишет null в поле типа User:
//    ошибка типов и ошибка в режиме разработки
// ✅ model: { me: null as User | null } — лист, начатый с null; или nullable<User>(null)
```

### Старт до монтирования ради быстрого восстановления

```typescript
// ❌ app.start() до hydrateRoot, чтобы раньше узнать сессию — разметка клиента расходится с HTML
// ✅ статус и пользователь уже из снимка; fetch и ready ждут восстановления после старта
```

## See also

- `47-custom-level.md` — набор уровня: `defineLevel`, `onLoad`, `onStart`, снимок.
- `48-app.md` — приложение, SSR, микрофронтенды.
- `40-app-state-store.md` — модель приложения, `nullable()`.
