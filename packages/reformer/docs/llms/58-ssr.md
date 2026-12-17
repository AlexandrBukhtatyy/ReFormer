# SSR приложения — полный цикл для React, Vue и Angular

## Purpose

Как отрисовать приложение `createApp` на сервере и гидратировать его в браузере без расхождений:
приложение на запрос, ожидание загрузок с пределом, ответ защиты маршрута (302) и «не найдено»
(404), снимок состояния с CSP-`nonce`, снятие после ответа; на клиенте — снимок до рендера, словарь
до гидратации, старт после монтирования. Цикл один для React, Vue и Angular; различаются только
рендерер и провайдер. Отдельно — потоковый рендер, RSC и Next.js App Router.

Контракт снимка (`snapshot`, `serializeSnapshot`, `readSnapshot`, `settled({ timeout })`) —
`48-app.md`; провайдеры Vue и Angular — `57-vue-angular-bindings.md`; защита маршрута на сервере —
`52-router.md`; тема — `43-ui-theme.md`; язык — `44-ui-language.md`.

## Key Concepts

- **Приложение на запрос.** На каждый запрос — новое приложение с `env: { ssr: true }`, историей
  `memoryHistory(request.url)` и окружением запроса: хранилище на cookie, `fetch` с cookie.
  Синглтон модуля на сервере делил бы вход и данные одного пользователя со всеми.
- **Два этапа.** `setup` уровней чистый и на сервере безопасен; первые загрузки (`ctx.onLoad`) идут
  сразу после сборки, `onStart` на сервере не вызывается никогда.
- **Ожидание** — `await app.settled({ timeout })`: загрузки, отложенные записи, хуки `settle`.
  `settled` ждёт и `ready` и не отклоняется. Без `timeout` висящая загрузка держит ответ; с ним
  недогруженное уходит в снимок как `loading` и догружается на клиенте при старте.
- **Ответ сервера.** Защита маршрута на сервере не переходит, а выставляет `router.redirect`: ответ
  — 302 на него (адрес от корня сайта). `router.notFound` — 404. Читайте их после `settled`: до
  этого вход и права ещё грузятся.
- **Снимок** — `serializeSnapshot(app.snapshot({ for: 'ssr' }), { nonce })`: элемент
  `<script type="application/json">` после разметки. Кодек хранит `Date`, `Map`, `Set`, `BigInt`,
  `undefined` и экранирует `<`, поэтому `</script>` в данных HTML не ломает. Секретов в снимке нет
  (`ctx.state(..., { ssr: false })`, токены входа).
- **Снятие** — `app.dispose()` после снимка: отмена идущих загрузок, снятие уровней. При 302 —
  сразу. Vue на сервере области компонентов не останавливает: снимает приложение, а не рендерер.
- **Клиент.**
  - `readSnapshot()` — при загрузке модуля, до рендера: читает и удаляет `<script>`.
  - Приложение со снимком (`initialState`) само не стартует: провайдер (`AppProvider`,
    `provideApp`/`reformerPlugin`, `provideReformerApp`) зовёт `app.start()` после монтирования. До
    старта значения равны серверным — гидратация совпадает с HTML.
  - **Словарь — до сборки приложения.** Уровень языка грузит словарь в `onLoad`, а на клиенте со
    снимком это происходит при старте — уже после первого рендера. Без словаря первый рендер
    показал бы ключи вместо текстов (и коллацию другого языка у таблицы): загрузите словарь
    заранее — `await load.preload(lang)` загрузчиком, который получит уровень. Язык — тот, с
    которым страницу отдал сервер: `document.documentElement.lang`.
- **Хранилище на cookie.** Выбор пользователя (тема, язык, настройки `persist`) должен быть виден
  серверу: с `localStorage` разметка уходила бы в выборе по умолчанию и перекрашивалась после
  старта. Адаптер `StorageAdapter` над cookie: на сервере — заголовок `Cookie` и `Set-Cookie`, в
  браузере — `document.cookie`. Восстановление из хранилища — только в `onStart`, поэтому оно
  гидратацию не ломает; а сервер, чтобы разметка была в выборе пользователя, читает настройки из
  cookie до сборки приложения и передаёт их в модель.
- **Тема без мигания.** Скрипт `theme.inlineScript()` в `<head>` до первой отрисовки ставит маркер
  темы (класс `dark`, `color-scheme`). Тема, привязанная к полю модели, которое сервер заполнил из
  cookie, даёт скрипт с выбором пользователя; «как в системе» скрипт спрашивает у
  `prefers-color-scheme`. Тема со своим хранилищем на cookie — `inlineScript({ storage: 'cookie' })`.
  Стили — файлом (`<link rel="stylesheet">`): стили из JS приходят после первого кадра.
- **CSP.** На каждый ответ — свой `nonce`: заголовок `Content-Security-Policy` с
  `script-src 'nonce-…'`, `nonce` — на скрипте темы, снимке и клиентском входе.
- **Потоковый рендер.** У снимка одна точка во времени: HTML идёт потоком, а снимок пишется в
  конце потока — после всей разметки и всех границ `Suspense`. Гидратация идёт по полному снимку.
- **Изоляция.** Приложения разных запросов не делят ни модель (снимок копируется), ни загрузки:
  висящий запрос одного не держит `settled()` другого. Кэши модуля допустимы, только если не зависят
  от запроса (загрузчик словарей — да, вход — нет).

## API Reference

```typescript
// @reformer/core/app
createApp({ model, levels, rules, env: { ssr, storage, fetch, clock, document }, initialState });
app.settled({ timeout?: number }): Promise<void>;          // не отклоняется
app.snapshot({ for?: 'ssr' | 'devtools' }): AppSnapshot;
serializeSnapshot(snapshot, { id?, nonce? }): string;       // <script type="application/json">
readSnapshot(id?): AppSnapshot | undefined;                 // клиент: прочитать и удалить
encodeSnapshot(snapshot): unknown;                          // свой транспорт (проп RSC, ответ API)
decodeSnapshot(encoded): AppSnapshot | undefined;

// @reformer/core/router
memoryHistory(url, { base? }): HistoryAdapter;              // сервер; base — как у browserHistory
app.router.redirect: ReadonlySignal<string | null>;         // 302
app.router.notFound: ReadonlySignal<boolean>;               // 404

// @reformer/core/theme — код скрипта для <head>, без тега
app.theme.inlineScript({ storage?: 'localStorage' | 'sessionStorage' | 'cookie' | null }): string;
```

## Examples

Примеры — на демо-приложении `createDemoApp` (`createApp` с темой, языком, входом, правами,
маршрутизатором и таблицей); `cookieStorage`, `requestCookies`, `documentCookies` — адаптер
хранилища на cookie из примера ниже.

### Хранилище на cookie

```typescript
import type { StorageAdapter } from '@reformer/core/app';

/** Cookie строкой и запись одной cookie строкой Set-Cookie. */
interface CookieJar {
  read(): string;
  write(cookie: string): void;
}

export function cookieStorage(jar: CookieJar): StorageAdapter {
  const attributes = '; Path=/; SameSite=Lax';
  const value = (name: string) =>
    jar
      .read()
      .split(';')
      .map((pair) => pair.trim().split('='))
      .find(([key]) => key === name)?.[1];
  const remove = (key: string) => jar.write(`${encodeURIComponent(key)}=${attributes}; Max-Age=0`);
  return {
    get(key) {
      const raw = value(encodeURIComponent(key)); // ':' в имени cookie недопустимо
      try {
        return raw === undefined ? undefined : JSON.parse(decodeURIComponent(raw));
      } catch {
        return undefined; // битое значение — «ничего не сохранено»
      }
    },
    set(key, data) {
      if (data === undefined) return remove(key);
      const encoded = encodeURIComponent(JSON.stringify(data));
      jar.write(`${encodeURIComponent(key)}=${encoded}${attributes}; Max-Age=31536000`);
    },
    remove,
  };
}

// сервер: запись — в Set-Cookie, пока заголовки не ушли
const requestCookies = (request: IncomingMessage, response: ServerResponse): CookieJar => ({
  read: () => request.headers.cookie ?? '',
  write: (cookie) => void (response.headersSent || response.appendHeader('Set-Cookie', cookie)),
});
// браузер
const documentCookies = (document: Document): CookieJar => ({
  read: () => document.cookie,
  write: (cookie) => void (document.cookie = cookie),
});
```

### Сервер: общая часть

```typescript
import { serializeSnapshot } from '@reformer/core/app';
import { memoryHistory } from '@reformer/core/router';

async function prepare(request: IncomingMessage, response: ServerResponse) {
  const storage = cookieStorage(requestCookies(request, response));
  const app = createDemoApp({
    history: memoryHistory(request.url ?? '/'),
    storage,
    env: { ssr: true },
    settings: readStoredSettings(storage), // persist на сервере хранилище не читает
  });
  await app.settled({ timeout: 2000 }); // вход по cookie, словарь; висящая загрузка не держит
  const location = app.router.redirect.value;
  if (location !== null) {
    const href = app.router.href(location); // с базой истории
    app.dispose();
    response.writeHead(302, { Location: href }).end();
    return null;
  }
  return { app, status: app.router.notFound.value ? 404 : 200 };
}

function head(app: DemoApp, nonce: string): string {
  return (
    `<!doctype html><html lang="${app.language.code.value}"><head>` +
    '<link rel="stylesheet" href="/styles.css">' + // стили файлом: первый кадр уже в теме
    `<script nonce="${nonce}">${app.theme.inlineScript()}</script>` +
    `<script type="module" nonce="${nonce}" src="/client.js"></script>` +
    '</head><body><div id="root">'
  );
}
const tail = (app: DemoApp, nonce: string) =>
  `</div>${serializeSnapshot(app.snapshot({ for: 'ssr' }), { nonce })}</body></html>`;

const csp = (nonce: string) =>
  `default-src 'self'; script-src 'self' 'nonce-${nonce}'; object-src 'none'; base-uri 'none'`;
```

### React: потоковый рендер и hydrateRoot

```tsx
// server.tsx — HTML потоком с готовности оболочки, снимок — в конце потока
import { Writable } from 'node:stream';
import { renderToPipeableStream } from 'react-dom/server';
import { AppProvider } from '@reformer/core/react';

const prepared = await prepare(request, response);
if (!prepared) return;
const { app, status } = prepared;
const sink = new Writable({
  write: (chunk, _encoding, done) => void response.write(chunk, () => done()),
  final(done) {
    const end = tail(app, nonce); // вся разметка и все границы Suspense готовы
    app.dispose();
    response.end(end, () => done());
  },
});
const stream = renderToPipeableStream(
  <AppProvider app={app}>
    <Root />
  </AppProvider>,
  {
    nonce,
    onShellReady() {
      response.writeHead(status, {
        'Content-Type': 'text/html; charset=utf-8',
        'Content-Security-Policy': csp(nonce),
      });
      response.write(head(app, nonce));
      stream.pipe(sink);
    },
    onShellError() {
      app.dispose();
      response.writeHead(500).end();
    },
  }
);
setTimeout(() => stream.abort(), 5000); // недописанное клиент дорисует сам

// client.tsx — снимок и словарь до рендера, старт — в AppProvider после монтирования
import { hydrateRoot } from 'react-dom/client';
import { readSnapshot } from '@reformer/core/app';
import { browserHistory } from '@reformer/core/router';

const initialState = readSnapshot();
const load = demoLocaleLoader(); // загрузчик, который получит уровень языка
await load.preload(document.documentElement.lang);
const app = createDemoApp({
  history: browserHistory(),
  storage: cookieStorage(documentCookies(document)),
  initialState,
  load,
});
hydrateRoot(
  document.getElementById('root')!,
  <AppProvider app={app}>
    <Root />
  </AppProvider>
);
```

### Vue: renderToString и гидратация

```typescript
// server.ts
import { createSSRApp } from 'vue';
import { renderToString } from 'vue/server-renderer';
import { reformerPlugin } from '@reformer/core/vue';

const prepared = await prepare(request, response);
if (!prepared) return;
const { app, status } = prepared;
try {
  const html = await renderToString(createSSRApp(Root).use(reformerPlugin(app)));
  const document = head(app, nonce) + html + tail(app, nonce); // снимок — до dispose
  response.writeHead(status, { 'Content-Security-Policy': csp(nonce) }).end(document);
} finally {
  app.dispose(); // области компонентов сервер не останавливает — снимает приложение
}

// client.ts — reformerPlugin стартует приложение сразу после mount()
const initialState = readSnapshot();
const load = demoLocaleLoader();
await load.preload(document.documentElement.lang);
const app = createDemoApp({
  history: browserHistory(),
  storage: cookieStorage(documentCookies(document)),
  initialState,
  load,
});
createSSRApp(Root).use(reformerPlugin(app)).mount('#root');
```

### Angular: фабрика на запрос и TransferState

```typescript
// app.config.ts — общий для сервера и клиента
export const appConfig: ApplicationConfig = {
  providers: [
    provideZonelessChangeDetection(),
    provideClientHydration(),
    // Сервер: фабрика на каждый запрос (свой инжектор), ожидание загрузок — через PendingTasks
    // с пределом timeout, снимок — в TransferState. Клиент: снимок из TransferState, старт после
    // первой отрисовки.
    provideReformerApp(({ ssr, request, initialState }) => {
      // REQUEST движка Angular — веб-Request: cookie из заголовка, записать их серверу некуда.
      const storage = cookieStorage(
        request
          ? { read: () => request.headers.get('cookie') ?? '', write: () => {} }
          : documentCookies(document)
      );
      return createDemoApp({
        env: { ssr },
        history: request ? memoryHistory(request.url) : browserHistory(),
        storage,
        settings: ssr ? readStoredSettings(storage) : undefined,
        initialState,
        load, // клиент: main.ts до bootstrapApplication — await load.preload(<html lang>)
      });
    }, { timeout: 2000 }),
  ],
};
```

Статус ответа Angular-движок берёт из `RESPONSE_INIT` (`@angular/core`): страница «не найдено»
ставит `status = 404`, а переход защиты — `status = 302` и заголовок `Location` по
`app.router.redirect`, когда загрузки закончились (`ApplicationRef.whenStable()` на сервере).

### RSC и Next.js App Router

Приложение живёт в клиентском компоненте (`'use client'`): сигналы, лица уровней и провайдер — это
клиентский код. Серверный компонент собирает приложение запроса, ждёт загрузок, отвечает переходом
или «не найдено» и передаёт снимок пропом — `encodeSnapshot` (данные для сериализации RSC), на
клиенте `decodeSnapshot`. Отдельный `<script>` снимка не нужен: проп приезжает в данных RSC.

```tsx
// app/[[...path]]/page.tsx — серверный компонент
import { cookies } from 'next/headers';
import { notFound, redirect } from 'next/navigation';
import { encodeSnapshot } from '@reformer/core/app';
import { memoryHistory } from '@reformer/core/router';
import { ClientApp } from './client-app';

export default async function Page({ params, searchParams }: PageProps) {
  const url = toUrl(await params, await searchParams); // путь и строка запроса страницы
  const jar = await cookies();
  // Next отдаёт значения cookie раскодированными — обратно в строку заголовка. Серверный компонент
  // cookie не пишет: запись хранилища на сервере некуда, и она не нужна.
  const header = jar
    .getAll()
    .map(({ name, value }) => `${name}=${encodeURIComponent(value)}`)
    .join('; ');
  const storage = cookieStorage({ read: () => header, write: () => {} });
  const app = createDemoApp({
    history: memoryHistory(url),
    storage,
    env: { ssr: true },
    settings: readStoredSettings(storage),
  });
  let location: string | null = null;
  let missing = false;
  let lang = '';
  let state: unknown;
  try {
    await app.settled({ timeout: 2000 });
    location = app.router.redirect.value;
    missing = app.router.notFound.value;
    lang = app.language.code.value;
    state = encodeSnapshot(app.snapshot({ for: 'ssr' }));
  } finally {
    app.dispose();
  }
  if (location) redirect(location); // бросает: вызывайте после dispose
  if (missing) notFound();
  return <ClientApp url={url} lang={lang} initialState={state} />;
}
```

```tsx
// app/[[...path]]/client-app.tsx
'use client';
import { use, useState } from 'react';
import { decodeSnapshot } from '@reformer/core/app';
import { AppProvider } from '@reformer/core/react';
import { browserHistory, memoryHistory } from '@reformer/core/router';

const load = demoLocaleLoader(); // кэш словарей — не зависит от запроса
const dictionaries = new Map<string, Promise<unknown>>();
/** Один промис на язык: `use` нужен стабильный промис. */
const dictionary = (lang: string) => {
  let ready = dictionaries.get(lang);
  if (!ready) dictionaries.set(lang, (ready = load.preload(lang)));
  return ready;
};

export function ClientApp(props: { url: string; lang: string; initialState: unknown }) {
  // Словарь — до сборки приложения: первый рендер на языке сервера.
  use(dictionary(props.lang));
  // Клиентский компонент рисуется и на сервере Next: там нет window и cookie документа. Без
  // env.ssr приложение со снимком там ничего не грузит и не стартует — чистый setup над снимком.
  const [app] = useState(() => {
    const server = typeof window === 'undefined';
    return createDemoApp({
      history: server ? memoryHistory(props.url) : browserHistory(),
      storage: server ? null : cookieStorage(documentCookies(document)),
      initialState: decodeSnapshot(props.initialState),
      load,
    });
  });
  // Не снимайте приложение в cleanup эффекта: StrictMode снял бы его между двумя монтированиями.
  // Второй экземпляр фабрики в StrictMode безопасен: setup чистый, без старта он уходит в GC.
  return (
    <AppProvider app={app}>
      <Root />
    </AppProvider>
  );
}
```

- Тема без мигания в Next: корневой `layout.tsx` (серверный) читает выбор из cookie и кладёт
  скрипт в `<head>`: `<script nonce={nonce} dangerouslySetInnerHTML={{ __html: script }} />`, где
  `script` — `inlineScript()` уровня темы с этим выбором; у `<html>` —
  `suppressHydrationWarning`: скрипт меняет его класс до гидратации.
- `nonce` в Next: middleware создаёт его на запрос и ставит заголовок `Content-Security-Policy`
  (Next помечает им свои скрипты); layout читает его из заголовков запроса.
- `redirect()` Next отвечает 307, `notFound()` — 404 со страницей `not-found.tsx`.

## Anti-patterns

### Одно приложение на все запросы

```typescript
// ❌ const app = createDemoApp({ env: { ssr: true } }); — в модуле сервера: вход одного виден всем
// ✅ приложение — в обработчике запроса, dispose() — после ответа
```

### navigate вместо redirect на сервере

```typescript
// ❌ if (!user) await app.router.navigate('/login') — адрес сервера разойдётся с браузером
// ✅ защита маршрута (meta.auth) выставит router.redirect: ответ 302
```

### redirect и снимок до ожидания

```typescript
// ❌ сразу после сборки: app.router.redirect.value — вход ещё восстанавливается
// ✅ await app.settled({ timeout: 2000 }); затем redirect, notFound, рендер, снимок
```

### Снимок до конца потока или после dispose

```typescript
// ❌ serializeSnapshot(...) в onShellReady — границы Suspense ещё грузятся
// ❌ app.dispose(); serializeSnapshot(app.snapshot()) — уровни уже сняты
// ✅ снимок в конце потока (final приёмника), затем dispose
```

### Старт до гидратации

```typescript
// ❌ app.start(); hydrateRoot(...) — восстановление из хранилища поменяло значения до рендера
// ✅ приложение со снимком стартует провайдер после монтирования
```

### Гидратация без словаря

```typescript
// ❌ createDemoApp({ initialState }) — словарь загрузится при старте, первый рендер — ключи
// ✅ await load.preload(document.documentElement.lang); createDemoApp({ initialState, load })
```

### Выбор пользователя в localStorage при SSR

```typescript
// ❌ storage: webStorage() — сервер темы не знает: светлая разметка, перекраска после старта
// ✅ хранилище на cookie и theme.inlineScript() в <head>
```

### Снятие приложения в cleanup эффекта клиента

```tsx
// ❌ useEffect(() => () => app.dispose(), [app]) — StrictMode снимет приложение и смонтирует снятое
// ✅ корневое приложение живёт со страницей; снимает его тот, кто создал
```

## See also

- `48-app.md` — приложение `createApp`: снимок, `settled`, кодек снимка, провайдер React.
- `57-vue-angular-bindings.md` — провайдеры Vue и Angular, SSR и гидратация.
- `52-router.md` — `memoryHistory`, `redirect` и `notFound` на сервере.
- `43-ui-theme.md` — `inlineScript` и хранилище темы; `44-ui-language.md` — словарь до гидратации.
- `51-auth.md` — вход на сервере: сессия по cookie, токены не уходят в снимок.
- `53-persist.md` — `persist` на сервере хранилище не трогает, восстановление — при старте.
