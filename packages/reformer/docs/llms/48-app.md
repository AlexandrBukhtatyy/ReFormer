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
  отложенные записи правил модели и хуки `ctx.settle`.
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
  приложение сразу стартует его. В снимок (раздел `local`) попадает только с `key`. Снимается
  своим `dispose()` и вместе с приложением.
- **Плагины** — `{ name, setup(app, on) }`: подключаются до первой загрузки и старта и получают
  события — команды уровней, локальные уровни, гидратацию.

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
}): AppState<M, L>;

// AppState<M, L> = { model: Model<M> } & лица уровней по ключам & управление:
app.ready: Promise<void>;                     // каждое чтение — новое ожидание
app.settled(): Promise<void>;
app.snapshot({ for?: 'ssr' | 'devtools' }): AppSnapshot;
app.hydrate(snapshot: AppSnapshot): void;
app.start(): () => void;                      // остановка; повторный вызов ничего не делает
app.create(spec, { key? }): F & { dispose(): void };
app.get(token): F | undefined;                // лицо уровня приложения по токену
app.inspect(): AppInspection;                 // status, starts, ssr, hydrated, levels[]
app.dispose(): void;

interface AppSnapshot { v: 1; model?: unknown; levels?: Record<string, Record<string, unknown>>; local?: … }
interface AppPlugin { name: string; setup(app: AppState, on: AppEventSubscribe): void | (() => void) }
type AppEvent =
  | { type: 'command'; id; parent; level; name; args; phase: 'start' | 'end' | 'error'; error? }
  | { type: 'level'; key; phase: 'created' | 'disposed' }   // локальные уровни
  | { type: 'hydrate' };
interface Register {}                         // тип приложения для useApp(): declare module
```

Ошибки сборки — `Error` с кодом (`error.code`). Собранное до ошибки снимается в обратном порядке.

| Код                  | Когда                                                                               |
| -------------------- | ----------------------------------------------------------------------------------- |
| `MISSING_DEP`        | обязательной зависимости нет: сообщение называет токен и подсказывает, что добавить |
| `AMBIGUOUS_DEP`      | токен зависимости (или `app.get`) дают несколько уровней приложения                 |
| `DUPLICATE_ID`       | два разных определения с одним `id` в одном приложении                              |
| `CYCLE`              | уровни зависят друг от друга по кругу: сообщение показывает путь `a → b → a`        |
| `RESERVED_KEY`       | ключ уровня занят полем приложения: `model`, `start`, `dispose`, `get`, `app`, …    |
| `ASYNC_SETUP`        | `setup` вернул промис (проверка разработки)                                         |
| `LEVEL_SETUP_FAILED` | `setup` уровня или `rules` бросил; исходная ошибка — в `cause`                      |

В production сообщения короткие: код и ключи (`MISSING_DEP: greeting ← locale`).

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
// сервер: на каждый запрос — новое приложение
const app = createDemoApp({ ssr: true, storage: null, fetch: requestFetch });
await app.ready; // первые загрузки уровней (ctx.onLoad)
await app.settled(); // отложенные записи и идущая работа
const html = render(app);
const snapshot = app.snapshot({ for: 'ssr' }); // перенести в HTML ответа
app.dispose(); // отменяет загрузки, снимает уровни

// клиент: гидратация при сборке, старт — после монтирования
const app = createDemoApp(undefined, initialStateFromHtml);
hydrate(app); // первый рендер — по значениям сервера
const stop = app.start(); // в провайдере после монтирования: onStart, хранилище, DOM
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

### Ключ уровня из полей приложения

```typescript
// ❌ levels: () => ({ start: wizardLevel() }) — RESERVED_KEY: start — метод приложения
// ✅ levels: () => ({ wizard: wizardLevel() })
```

## See also

- `47-custom-level.md` — свой уровень: `defineLevel`, контекст `setup`, токены, хранилище.
- `43-ui-theme.md`, `44-ui-language.md`, `45-data-table.md`, `41-resource.md` — готовые уровни.
- `46-cross-level-rules.md` — правила между уровнями; `40-app-state-store.md` — модель и стор.
