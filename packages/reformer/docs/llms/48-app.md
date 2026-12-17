# Приложение — createApp

## Purpose

`createApp` из `@reformer/core/app` собирает состояние всего приложения: модель, уровни над ней
(тема, язык, таблицы, загрузки, свои уровни) и правила между уровнями. Контейнер разрешает
зависимости уровней по токенам, ведёт общий жизненный цикл (сборка → первая загрузка → старт на
клиенте → снятие), снимает и восстанавливает снимок для SSR и devtools, держит локальные уровни
страниц и подключает плагины. Модуль приложения один для React, Vue и Angular.

Сами уровни контейнер не знает: их передаёт приложение. Как написать свой уровень —
`47-custom-level.md`.

## Key Concepts

- **Модель** — начальный объект или готовая модель (`createModel`). Уровни привязываются к её
  полям (`model.$.settings.theme`): форма настроек и уровень пишут один сигнал.
- **Уровни** — `levels(model)`: ключ → спецификация (`themeLevel(options)`,
  `tableLevel.with(deps, fn)`). Лицо уровня — поле приложения с тем же ключом: `app.theme`.
- **Зависимости** уровня (`deps` определения и `with`) находятся по ключу токена среди уровней
  приложения: `id` определения или абстрактный токен из `provides`. Порядок сборки — по
  зависимостям, при равенстве — порядок объявления. Снятие — в обратном порядке.
- **Правила** — `rules(app, ctx)`: после уровней, в области приложения. `app` — модель и лица
  уровней, `ctx` — контекст `setup` с ключом `app` (`ctx.onStart`, `ctx.command`, `ctx.state`,
  `persistSignal(ctx, …)`).
- **Жизненный цикл.**
  - Клиент без снимка стартует сразу (`start: 'auto'`): `onStart` уровней, затем первая загрузка.
  - Со снимком (`initialState`) или с `start: 'manual'` — после монтирования: провайдер вызывает
    `app.start()`. До старта сигналы равны серверным, и гидратация не расходится с HTML.
  - На сервере (`env: { ssr: true }`) первая загрузка (`ctx.onLoad`) идёт сразу после сборки,
    `onStart` — никогда.
  - `app.start()` — со счётчиком: первый запуск стартует уровни, последняя остановка их
    останавливает. Так переживаются `StrictMode` и несколько провайдеров одного приложения.
- **Готовность и ожидание.** `app.ready` — все загрузки уровней (`onLoad`, `track`), не
  отклоняется: ошибки уровни держат в своём состоянии. `app.settled()` — до 10 раундов: загрузки,
  отложенные записи правил модели и хуки `ctx.settle`. `app.settled({ timeout })` отпускает и
  тогда, когда работа не затихла за `timeout` мс (часы окружения `env.clock`): висящая загрузка
  не вешает ответ сервера.
- **Снимок** — `app.snapshot()`: `{ v: 1, model, levels, local }`. Состояние уровня — то, что
  объявлено в `ctx.state`; привязанное к полю модели в снимок уровня не попадает, его источник —
  модель. `{ for: 'ssr' }` (по умолчанию) — без `ssr: false` (секреты), `{ for: 'devtools' }` — всё.
- **Гидратация при сборке** (`initialState`): значения модели записываются копией до сборки
  уровней, затем модель фиксирует точку отсчёта (`form.reset()` не стирает загруженное), затем
  уровни читают своё состояние из снимка до своих эффектов. `onLoad` получает `hydrated: true`, и
  загрузка, ответ на которую уже в снимке, не повторяется.
- **Живая гидратация** (`app.hydrate(snapshot)`, перемотка в devtools) пишет снимок под флагом
  `ctx.replaying` в одном `batch`; отложенные записи выполняются до возврата. Правила уровней и
  хранилище на неё не отвечают. Точка отсчёта `reset()` не меняется.
- **Локальный уровень** — `app.create(spec, { key })`: уровень страницы, компонента или
  микрофронтенда в области приложения. Зависимости — только из уровней приложения. Запущенное
  приложение сразу стартует его. В снимок (раздел `local`) попадает только с `key`. Состояние
  из `initialState` уровень с `key` берёт до старта приложения, а после старта — пока ключ снимка
  не взял подключённый уровень. На сервере ключ — одно место в снимке: уровень того же определения
  с занятым ключом не собирается заново, возвращается подключённый. Снимается своим `dispose()` и
  вместе с приложением.
- **Локальный уровень в две фазы** — `app.prepare(spec, { key })` для привязок фреймворков, у
  которых компонент собирается в рендере, а монтируется позже. `prepare` выполняет только чистый
  `setup`: уровня нет в обзоре, снимке и событиях, он не стартует и никем не удерживается —
  экземпляр, выброшенный двойным рендером `StrictMode`, уходит сборщику мусора. `attach()` после
  монтирования подключает его, как `create`. На сервере уровень подключается сразу.
- **Плагины** — `{ name, setup(app, on) }`: подключаются до первой загрузки и старта и получают
  события — команды уровней, локальные уровни, гидратацию, дочерние приложения и их события.
- **Дочернее приложение** — `createApp({ parent })`: микрофронтенд со своим приложением.
  Зависимость уровня ищется в своих уровнях, затем у родителя; окружение — родителя. Подробно — в
  разделе «Микрофронтенды».

## API Reference

```typescript
createApp({
  model?: M | Model<M>,                       // начальный объект или готовая модель; по умолчанию {}
  levels?: (model: Model<M>) => L,            // ключ → спецификация уровня
  rules?: (app: AppFaces<M, L>, ctx: LevelContext) => void,
  env?: Partial<AppEnv>,                      // ssr, storage, clock, fetch, document
  storageKey?: string,                        // префикс ключей хранилища: `${storageKey}:${ключ}`
  initialState?: AppSnapshot,                 // снимок с сервера
  start?: 'auto' | 'manual',                  // 'auto' — сразу, если клиент и нет снимка
  plugins?: AppPlugin[],
  parent?: AppState,                          // родитель: зависимости и окружение — от него
}): AppState<M, L>;

// AppState<M, L> = { model: Model<M> } & лица уровней по ключам & управление:
app.ready: Promise<void>;                     // каждое чтение — новое ожидание
app.settled({ timeout? }): Promise<void>;    // timeout — мс по env.clock; не отклоняется
app.snapshot({ for?: 'ssr' | 'devtools' }): AppSnapshot;
app.hydrate(snapshot: AppSnapshot): void;
app.start(): () => void;                      // остановка; повторный вызов ничего не делает
app.create(spec, { key? }): F & { dispose(): void };
app.prepare(spec, { key? }): { face: F & { dispose(): void }; attach(): void }; // в две фазы
app.get(token): F | undefined;                // лицо уровня по токену: своё, затем родителя
app.inspect(): AppInspection;                 // status, starts, ssr, hydrated, levels[], children[]
app.dispose(): void;

interface AppSnapshot { v: 1; model?: unknown; levels?: Record<string, Record<string, unknown>>; local?: … }
interface AppPlugin { name: string; setup(app: AppState, on: AppEventSubscribe): void | (() => void) }
type AppEvent =
  | { type: 'command'; id; parent; level; name; args; phase: 'start' | 'end' | 'error'; error? }
  | { type: 'level'; key; phase: 'created' | 'disposed' }   // локальные уровни
  | { type: 'hydrate' }
  | { type: 'app'; app; phase: 'created' | 'disposed' }      // дочернее приложение
  | { type: 'child'; app; event: AppEvent };                 // событие дочернего приложения

// Кодек снимка SSR
serializeSnapshot(snapshot, { id?, nonce? }): string;  // <script type="application/json"> для HTML
readSnapshot(id?): AppSnapshot | undefined;            // клиент: прочитать и удалить <script>
encodeSnapshot(snapshot): unknown;                     // свой транспорт: для JSON.stringify
decodeSnapshot(encoded): AppSnapshot | undefined;      // undefined — другая версия формата
interface Register {}                         // тип приложения для useApp(): declare module
assertOwnRuntime(value, where): void;         // граница рантайма: объект другой копии — FOREIGN_RUNTIME
```

Ошибки сборки — `Error` с кодом (`error.code`). Собранное до ошибки снимается в обратном порядке.

| Код                  | Когда                                                                               |
| -------------------- | ----------------------------------------------------------------------------------- |
| `MISSING_DEP`        | обязательной зависимости нет: сообщение называет токен и подсказывает, что добавить |
| `AMBIGUOUS_DEP`      | токен зависимости (или `app.get`) дают несколько уровней приложения                 |
| `DUPLICATE_ID`       | два разных определения с одним `id` в одном приложении                              |
| `FOREIGN_RUNTIME`    | модель, родитель или объект в опциях уровня — из другой копии ядра на странице      |
| `CYCLE`              | уровни зависят друг от друга по кругу: сообщение показывает путь `a → b → a`        |
| `RESERVED_KEY`       | ключ уровня занят полем приложения (`model`, `start`, `get`, `app`, …) или Object   |
| `ASYNC_SETUP`        | `setup` вернул промис (проверка разработки)                                         |
| `LEVEL_SETUP_FAILED` | `setup` уровня или `rules` бросил; исходная ошибка — в `cause`                      |

В production сообщения короткие: код и ключи (`MISSING_DEP: greeting ← locale`).

## SSR

Цикл одинаков для React, Vue и Angular; на каждый запрос — новое приложение.

1. **Сервер собирает приложение** с `env: { ssr: true }` и окружением запроса: `fetch` с
   cookie запроса, хранилище на cookie. Первые загрузки уровней (`ctx.onLoad`) начинаются сразу
   после сборки, `onStart` не вызывается никогда.
2. **Ожидание** — `await app.settled({ timeout })`: загрузки, отложенные записи и идущая работа.
   `settled` ждёт и `ready`, поэтому отдельный `await app.ready` не нужен. Без `timeout`
   висящая загрузка (как и `await app.ready`) задержала бы ответ навсегда.
3. **Снимок** — `serializeSnapshot(app.snapshot({ for: 'ssr' }), { nonce })`: элемент
   `<script type="application/json">` после разметки приложения. Кодек сохраняет `Date`, `Map`,
   `Set`, `BigInt` и `undefined` и экранирует `<`, U+2028 и U+2029, поэтому `</script>` в
   данных HTML не ломает. Состояние с `ctx.state(name, s, { ssr: false })` (секреты) в снимок не
   попадает. Функция, символ или экземпляр класса в снимке — `TypeError` с кодом
   `SNAPSHOT_UNSERIALIZABLE` и путём значения: приведите значение к данным через
   `ctx.state(name, s, { serialize, parse })`.
4. **Снятие** — `app.dispose()`: отменяет идущие загрузки (сигнал отмены `onLoad` и запросы
   `resourceLevel`) и снимает уровни.
5. **Клиент** читает снимок один раз, при загрузке модуля: `readSnapshot()` удаляет элемент, без
   SSR и на сервере возвращает `undefined`. Приложение со снимком (`initialState`) не стартует
   само: до `app.start()` провайдера значения равны серверным, и гидратация не расходится с HTML.
6. **После старта** уровни видят `load.hydrated`: данные, ответ на которые уже в снимке, не
   запрашиваются снова (`resourceLevel`, серверная таблица). Загрузка, которую сервер не дождался
   (`settled({ timeout })` отпустил раньше), лежит в снимке как идущая — `status: 'loading'` — и
   догружается на клиенте при старте.

Изоляция запросов: синглтон приложения в модуле сервера — ошибка (один экземпляр на все запросы).
Приложения разных запросов не делят ни модель (снимок копируется при гидратации), ни загрузки:
висящий запрос одного не держит `settled()` другого. Потоковый рендер: снимок — одна точка
времени, поэтому пишется в конце потока, после `onAllReady`.

Свой транспорт снимка (ответ API): `encodeSnapshot(snapshot)` даёт значение для
`JSON.stringify`, `decodeSnapshot(JSON.parse(text))` — снимок или `undefined`, если версия формата
не 1. Angular переносит снимок через `TransferState` сам: `provideReformerApp` из
`@reformer/core/angular` (`57-vue-angular-bindings.md`).

## Микрофронтенды: родитель и одна копия ядра

**Одна копия рантайма на страницу.** `@reformer/core` и `@preact/signals-core` подключаются общим
модулем: Module Federation (`shared: { singleton: true }`), import map или `externals`. Две копии
ядра не видят реестров друг друга, и всё ломается молча, поэтому граница ловит чужие объекты явно:
`createApp` (модель, родитель, объекты модели и лица уровней в опциях), `app.create` (опции
уровня) и привязки фреймворков бросают `FOREIGN_RUNTIME`. Своя точка монтирования ремоута
проверяет приложение хоста тем же способом — `assertOwnRuntime(app, 'billing: mount')`. Копии на
странице показывает `checkRuntime()` из `@reformer/form-registry/guard`.

**Мост свой, рантайм общий.** Мост к фреймворку (`@reformer/core/react`, `/vue`, `/angular`) ремоут
может вшить в свою сборку: реестров и областей ядра в нём нет, рантайм он берёт голыми
спецификаторами входов. Общим модулем тогда выносятся эти входы — у моста React это `@reformer/core/app`,
`/signals`, `/model`, `/i18n`, `/render`, `/validation` — и `@preact/signals-core`. Корень
`@reformer/core` (форма целиком) мост не импортирует: его выносят, только если ремоут сам строит
формы.

**Модель хоста не растёт.** Ремоут не встраивает поддерево в модель хоста: у каждого микрофронтенда
своя модель, модель хоста держит только общее.

Два способа подключить ремоут:

| Способ                          | Когда                                                  | Как                                                                                                                        |
| ------------------------------- | ------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------- |
| **Общее приложение хоста**      | ремоут на любом фреймворке берёт общее состояние хоста | `mount(element, { app })`; своё состояние — `app.create(remoteLevel(), { key: 'billing' })`, снимается при размонтировании |
| **Своё приложение с родителем** | ремоут разворачивается и тестируется отдельно          | `createApp({ parent: hostApp, levels, storageKey })` — зависимость ищется в своих уровнях, затем у родителя                |

Дочернее приложение (`parent`):

- **Окружение** — родителя: незаданные поля `env` (сервер, хранилище с префиксом родителя, сеть
  запроса) берутся у него. С `storageKey` ключи ребёнка — `host:billing:ключ`.
- **Зависимости** — свои, затем родителя (и выше). Токены сравниваются по ключу: определение,
  попавшее в бандлы хоста и ремоута копиями, находится у родителя. `app.get` и локальные уровни
  ребёнка ищут так же.
- **Снятие.** Уровни родителя ребёнок не снимает. Снятие родителя снимает и ребёнка: его
  зависимости — уровни родителя.
- **Обзор и события.** `parent.inspect().children` — обзоры детей; зависимость от уровня родителя в
  `deps` — с префиксом `../`. Плагины родителя (devtools) получают `{ type: 'app', app, phase }` и
  события ребёнка в `{ type: 'child', app, event }`.
- **Одиночки страницы** — тема, язык (`defineLevel({ singleton: true })`): свой уровень ребёнка с
  `id` уровня родителя затеняет его — в разработке с предупреждением. Встроенный ремоут берёт их
  у хоста.
- **Ключи хранилища.** Два приложения с одним ключом одного хранилища перезаписывают друг друга —
  в разработке предупреждение. Лечится своим `storageKey`.

**Владение экземпляром.** Снимает приложение тот, кто его создал: провайдер фреймворка, получивший
готовое приложение, только вызывает `app.start()` после монтирования и останавливает запуск при
размонтировании. `start()` со счётчиком, поэтому размонтирование одного ремоута не останавливает
`onStart` уровней хоста и других ремоутов.

## React

Привязка — во входе `@reformer/core/react`, рядом с хуками формы:

| API                           | Что делает                                                                                                                    |
| ----------------------------- | ----------------------------------------------------------------------------------------------------------------------------- |
| `<AppProvider app={app}>`     | контекст приложения; `app.start()` после монтирования, остановка — при размонтировании; готовое приложение не снимает         |
| `useApp<A = RegisteredApp>()` | приложение провайдера; тип — из `Register`; вне провайдера — ошибка                                                           |
| `useLevel(face)`              | вид лица уровня: сигнал — значением, команда — как есть; перерисовка только при смене прочитанного сигнала                    |
| `useAppLevel(spec, { key? })` | локальный уровень, которым владеет компонент: `setup` в рендере, подключение и `onStart` — после монтирования, снятие — после |

- **Старт и гидратация.** Приложение со снимком (`initialState`) стартует только в провайдере, после
  монтирования: первый рендер гидратации видит значения сервера, а восстановление из хранилища и
  подписки на систему (`onStart`) приходят следующим рендером. Перед стартом провайдер запоминает
  значения лиц уровней: граница `Suspense`, которую React гидратирует уже после старта, рисует
  первый кадр по ним (серверный снимок `useSyncExternalStore`), и разметка сервера не выбрасывается.
  Локальный уровень с `key` в такой границе собирается по снимку сервера: ключ снимка отдаёт
  состояние, пока его не взял подключённый уровень.
- **Владение.** Провайдер не создаёт и не снимает приложение — снимает тот, кто создал. `start()` со
  счётчиком, поэтому `StrictMode`, несколько провайдеров одного приложения и ремоуты микрофронтенда
  не останавливают друг другу `onStart`. Приложение другой копии ядра — `FOREIGN_RUNTIME`.
- **`useLevel`** работает с любым лицом: уровня приложения (`app.theme`), локального
  (`useAppLevel`) и уровня вне приложения (`createLevel`). Команды (`ctx.command` и `dispose` лица) —
  те же функции, что у лица, они не подписывают компонент. Функция лица без `ctx.command` (`inlineScript`, `row`,
  свои `t`, `can`) при чтении подписывает компонент на все сигналы лица: что она читает внутри, не
  видно. Вложенное лицо (`table.selection`, строка таблицы) — своим вызовом `useLevel`.
- **`useAppLevel`** строится на двух фазах уровня (`app.prepare`): экземпляр, выброшенный двойным
  рендером `StrictMode`, не подключён и не запущен — утечки нет. Зависимости — из уровней
  приложения; с `key` — в снимке. Спецификация и ключ берутся с первого рендера. Потоковый рендер
  сервера повторяет приостановленный (`Suspense`) компонент с нуля: уровень с `key` при повторе
  отдаётся подключённый, без `key` — собирается и загружается ещё раз, поэтому уровню с загрузкой
  внутри границы `Suspense` нужен `key`.
- **Next.js App Router и RSC.** Вход `/react` начинается с `'use client'`. Приложение создаётся в
  клиентском компоненте, серверный компонент передаёт снимок пропом `initialState`. Двойной вызов
  фабрики в `StrictMode` безопасен: `setup` чистый.

```tsx
// client.tsx — снимок читается при загрузке модуля, старт — в провайдере после монтирования
import { hydrateRoot } from 'react-dom/client';
import { readSnapshot } from '@reformer/core/app';
import { AppProvider, useApp, useAppLevel, useLevel } from '@reformer/core/react';

const app = createDemoApp(undefined, readSnapshot());
hydrateRoot(
  document.getElementById('root')!,
  <AppProvider app={app}>
    <Root />
  </AppProvider>
);

function ThemeToggle() {
  const theme = useLevel(useApp().theme); // тип приложения — из Register
  return <button onClick={theme.toggle}>{theme.resolved}</button>; // toggle — команда, как есть
}

function UsersPage() {
  // Локальный уровень страницы: подключается после монтирования, снимается после ухода.
  const filters = useAppLevel(filtersLevel({ pageSize: 20 }), { key: 'users-filters' });
  const { query, setQuery } = useLevel(filters);
  return <input value={query} onChange={(event) => setQuery(event.target.value)} />;
}
```

Ремоут микрофронтенда на React получает приложение хоста и не снимает его:

```tsx
export function mount(element: HTMLElement, { app }: { app: AppState }) {
  const root = createRoot(element);
  root.render(
    <AppProvider app={app}>
      <BillingPage />
    </AppProvider>
  );
  return () => root.unmount(); // свой запуск остановлен, приложение хоста живо
}
```

## Examples

### Модуль приложения

```typescript
// app/state.ts — один модуль для React, Vue и Angular
import { createApp, webStorage, type AppEnv, type AppSnapshot } from '@reformer/core/app';
import { themeLevel, type ThemePreference } from '@reformer/core/theme';
import { languageLevel } from '@reformer/core/language';
import { tableLevel } from '@reformer/core/table';

export const createDemoApp = (env?: Partial<AppEnv>, initialState?: AppSnapshot) =>
  createApp({
    model: {
      settings: { theme: 'system' as ThemePreference, lang: 'ru' },
      filters: { page: 0 },
      users: [] as User[],
    },
    levels: (model) => ({
      theme: themeLevel({ preference: model.$.settings.theme }),
      language: languageLevel({ lang: model.$.settings.lang, load, supported: ['ru', 'en'] }),
      // Опции по лицам других уровней: язык коллации — язык приложения.
      users: tableLevel.with({ language: languageLevel }, ({ language }) => ({
        data: model.$.users,
        columns,
        state: { pageIndex: model.$.filters.page },
        locale: () => language.code.value,
      })),
    }),
    rules: (app, ctx) => {
      // Связь уровней — здесь: лица доступны по ключам.
      ctx.onStart(() => console.info('язык', app.language.code.value));
    },
    env: { storage: webStorage(), ...env },
    initialState,
  });

export type DemoApp = ReturnType<typeof createDemoApp>;

// Привязки фреймворков (useApp) берут тип приложения из регистрации.
declare module '@reformer/core/app' {
  interface Register {
    app: DemoApp;
  }
}
```

### Сервер и клиент

```typescript
import { readSnapshot, serializeSnapshot } from '@reformer/core/app';

// сервер: на каждый запрос — новое приложение
const app = createDemoApp({ ssr: true, storage: cookieStorage(request), fetch: requestFetch });
await app.settled({ timeout: 2000 }); // загрузки и идущая работа; висящая не вешает ответ
const html = render(app);
const state = serializeSnapshot(app.snapshot({ for: 'ssr' }), { nonce });
app.dispose(); // отменяет идущие загрузки, снимает уровни
response.end(
  `<div id="root">${html}</div>${state}<script type="module" src="/client.js"></script>`
);

// клиент: снимок — при загрузке модуля, до рендера; старт — после монтирования
const app = createDemoApp(undefined, readSnapshot());
hydrate(app); // первый рендер — по значениям сервера
const stop = app.start(); // в провайдере после монтирования: onStart, хранилище, DOM
```

### Микрофронтенд со своим приложением

```typescript
// Ремоут: своё приложение — отдельно; встроенный — тема и язык хоста.
export function mount(element: HTMLElement, { host }: { host?: AppState } = {}) {
  const app = createApp({
    parent: host, // без хоста — ремоут объявляет тему и язык сам
    model: { invoices: [] as Invoice[] },
    levels: (model) => ({
      invoices: tableLevel.with({ language: languageLevel }, ({ language }) => ({
        data: model.$.invoices,
        columns,
        locale: () => language.code.value, // язык — уровень хоста
      })),
    }),
    storageKey: 'billing', // ключи хранилища: host:billing:…
  });
  const unmount = render(element, app);
  return () => {
    unmount();
    app.dispose(); // уровни хоста не тронуты
  };
}
```

### Зависимость по абстрактному токену и app.get

```typescript
import { createApp, defineLevel, defineToken } from '@reformer/core/app';

interface Session {
  readonly user: ReadonlySignal<string | null>;
}
const SessionToken = defineToken<Session>('acme/session@1');

const sessionLevel = defineLevel({
  id: 'acme/memory-session@1',
  provides: SessionToken, // уровень реализует контракт
  setup: (ctx) => ({ user: ctx.owned<string | null>(null).view }),
});
const greetingLevel = defineLevel({
  id: 'acme/greeting@1',
  deps: { session: SessionToken }, // зависит от контракта, а не от реализации
  setup: (ctx) => ({ text: computed(() => `Привет, ${ctx.deps.session.user.value ?? 'гость'}`) }),
});

const app = createApp({ levels: () => ({ greeting: greetingLevel(), session: sessionLevel() }) });
app.inspect().levels.map((level) => level.key); // ['session', 'greeting'] — порядок зависимостей
app.get(SessionToken) === app.session; // true
```

### Локальный уровень страницы

```typescript
// Страница микрофронтенда: своё состояние, язык — из приложения хоста.
const billing = app.create(billingLevel({ pageSize: 20 }), { key: 'billing' });
billing.reload();
billing.dispose(); // при размонтировании страницы; иначе — вместе с приложением
```

### Плагин: журнал команд

```typescript
import type { AppPlugin } from '@reformer/core/app';

export const commandLog: AppPlugin = {
  name: 'command-log',
  setup: (app, on) =>
    on((event) => {
      if (event.type === 'command' && event.phase !== 'start') {
        console.debug(`${event.level}.${event.name}`, event.phase, event.args);
      }
    }), // отписка — очистка плагина при снятии приложения
};

createApp({ levels, plugins: [commandLog] });
```

## Anti-patterns

### Приложение — синглтон модуля на сервере

```typescript
// ❌ export const app = createApp({ ... }) — на сервере один экземпляр на все запросы
// ✅ export const createDemoApp = (env, initialState) => createApp({ ... }) — новый на запрос
```

### Старт до монтирования при гидратации

```typescript
// ❌ createApp({ initialState, start: 'auto' }) и ожидание, что onStart уже прошёл до рендера
// ✅ со снимком приложение ждёт app.start() провайдера: хранилище и DOM — после гидратации
```

### Связь уровней через импорт лица

```typescript
// ❌ import { app } from './state'; внутри setup уровня — app.language.code.value
// ✅ deps: { language: languageLevel } или tableLevel.with({ language: languageLevel }, …)
// ✅ rules(app, ctx) — связь двух уровней, которые друг о друге не знают
```

### Ожидание без таймаута на сервере

```typescript
// ❌ await app.ready; — висящая загрузка задерживает ответ навсегда
// ✅ await app.settled({ timeout: 2000 }); — недогруженное уйдёт в снимок как loading
```

### Вторая копия ядра в ремоуте

```typescript
// ❌ ремоут вшивает @reformer/core в свой бандл — createApp({ parent: host }): FOREIGN_RUNTIME
// ✅ ядро и @preact/signals-core — общим модулем (shared singleton, import map, externals)
```

### Ключ уровня из полей приложения

```typescript
// ❌ levels: () => ({ start: wizardLevel() }) — RESERVED_KEY: start — метод приложения
// ✅ levels: () => ({ wizard: wizardLevel() })
```

## See also

- `57-vue-angular-bindings.md` — привязки Vue и Angular: провайдеры, лица уровней, SSR.
- `58-ssr.md` — SSR целиком: сервер на запрос, 302 и 404, хранилище на cookie, тема без мигания,
  потоковый рендер, RSC и Next.js App Router.
- `47-custom-level.md` — свой уровень: `defineLevel`, контекст `setup`, токены, хранилище.
- `43-ui-theme.md`, `44-ui-language.md`, `45-data-table.md`, `41-resource.md`,
  `49-notifications.md` — готовые уровни.
- `46-cross-level-rules.md` — правила между уровнями; `40-app-state-store.md` — модель и стор.
- `54-undo.md` — отмена правок поддерева модели: шаг на команду уровня, гидратация не пишет в стек.
