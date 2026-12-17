# Отладка приложения — reduxDevtools, inspectApp

## Purpose

`@reformer/core/devtools` — инструменты отладки приложения `createApp` (`48-app.md`):

- **`reduxDevtools(options)`** — плагин приложения для расширения браузера Redux DevTools. Журнал
  показывает команды уровней и записи модели со снимком приложения после каждой, а кнопки
  монитора перематывают приложение к любому снимку журнала.
- **`inspectApp(app)`** — обзор приложения для консоли и тестов: жизненный цикл, уровни с
  зависимостями и значениями состояния, значения модели, дочерние приложения.

Инструменты стоят над контейнером: им нужен только публичный контракт приложения — события
плагинов, снимок, гидратация и обзор. В бандл приложения без них они не попадают.

## Key Concepts

- **Подключение.** Плагин говорит с расширением через `window.__REDUX_DEVTOOLS_EXTENSION__.connect`
  — тот же протокол, что у сторов без Redux. Без расширения на странице и на сервере
  (`env: { ssr: true }`) плагин ничего не делает.
- **Команда уровня** — запись `уровень/команда` с аргументами: `{ type: 'users/setPage', args: [2]
}`. Асинхронная команда попадает в журнал, когда её промис выполнился; упавшая — с полем `error`.
  Вложенная команда отдельной записи не даёт: её итог — в записи внешней.
- **Запись модели вне команд** (поле формы, `app.model.x = …`) — запись `model/<ключ>` на каждый
  изменённый верхний ключ модели, одна за микрозадачу: десять нажатий клавиш в одном тике — одна
  запись `model/profile`. Записи модели внутри команды — часть записи команды. Запись, сделанная до
  команды, попадает в журнал раньше неё. Записи модели вне команд относятся к верхнему ключу, а не к
  точному полю.
- **Гидратация не из devtools** (`app.hydrate(снимок)` в коде) — запись `@hydrate`.
- **Дочерние приложения** (`createApp({ parent })`) — в одном подключении с корнем: их записи с
  меткой по порядку создания (`#1/users/setPage`, `#2/model/draft`), их снимки — в `children`
  состояния. Снятый ребёнок из журнала выходит.
- **Перемотка.** `Jump` в мониторе (`JUMP_TO_STATE`, `JUMP_TO_ACTION`) — живая гидратация
  `app.hydrate(снимок)` по снимку, который плагин сохранил вместе с записью. Поэтому типы листьев
  (`Date`, `Map`, `Set`) не теряются, а операторы модели (`watchField`, `copyFrom`,
  `transformValue`) и правила уровней на перемотку не отвечают (флаг `ctx.replaying`). Перемотка
  записей журнала не добавляет. `Commit` фиксирует текущее состояние начальным, `Revert`
  (`ROLLBACK`) возвращает к нему, `Reset` — к состоянию при подключении.
- **Длина журнала** — `maxAge` (по умолчанию 50) состояний, считая начальное. Старшие записи, как в
  самом расширении, сливаются в начальное состояние. Состояние старше журнала или импортированное в
  расширение плагин не перематывает — в режиме разработки предупреждение.
- **Секреты в расширение не уходят.**
  - Снимок журнала — серверный (`app.snapshot({ for: 'ssr' })`): состояние уровня с
    `ctx.state(name, s, { ssr: false })` — сессия входа, токены — в нём отсутствует, и перемотка
    его не трогает.
  - Аргументы команд `login` любого уровня — всегда `'[masked]'`: в них пароль.
  - `mask` — свои пути. Путь состояния через точку: `model.card.number`, `levels.profile.phone`,
    `children.#1.model.token`; `*` — любой ключ или индекс: `model.users.*.password`. Аргументы
    команды — `уровень/команда`: `billing/pay`, `*/charge`. Значение заменяется на `'[masked]'`
    только в отправленном: перемотка возвращает настоящее.
- **Память.** Журнал держит до `maxAge` снимков на странице. Подключайте плагин в разработке.

## API Reference

```typescript
import { inspectApp, reduxDevtools } from '@reformer/core/devtools';

reduxDevtools({
  name?: string,               // имя экземпляра в расширении
  maxAge?: number,             // состояний в журнале, считая начальное; по умолчанию 50
  mask?: readonly string[],    // 'model.card.number', 'model.users.*.password', 'billing/pay'
}): AppPlugin;                 // для createApp({ plugins })

inspectApp(app): InspectedApp;
interface InspectedApp {       // app.inspect() + значения
  status: 'idle' | 'running' | 'disposed';
  starts: number; ssr: boolean; hydrated: boolean;
  model: unknown;              // значения модели
  levels: InspectedLevel[];    // в порядке сборки, затем локальные
  children: AppInspection[];   // обзоры дочерних приложений; значения — inspectApp(child)
}
interface InspectedLevel extends AppLevelInspection {
  // key, id, provides, local, deps (имя → ключ уровня; у родителя — '../ключ'), state
  values: Record<string, unknown>;  // ctx.state по именам; секрет (ssr: false) — '[masked]'
}
```

Журнал расширения:

| Запись            | Когда                                                     |
| ----------------- | --------------------------------------------------------- |
| `уровень/команда` | команда уровня завершилась; `args`, у упавшей — `error`   |
| `model/<ключ>`    | запись модели вне команд под верхним ключом — одна за тик |
| `@hydrate`        | `app.hydrate(снимок)` вызван кодом, а не перемоткой       |
| `#1/…`, `#2/…`    | то же у дочерних приложений — метка по порядку создания   |

## Examples

### Плагин в разработке

```typescript
import { createApp } from '@reformer/core/app';
import { reduxDevtools } from '@reformer/core/devtools';

export const createShopApp = () =>
  createApp({
    model: {
      card: { number: '', holder: '' },
      users: [] as User[],
    },
    levels,
    plugins: import.meta.env.DEV
      ? [
          reduxDevtools({
            name: 'shop',
            maxAge: 100,
            mask: ['model.card.number', 'model.users.*.password', 'billing/pay'],
          }),
        ]
      : [],
  });

// Журнал: users/setPage { args: [2] } → model/card → billing/pay { args: '[masked]' }
```

### Обзор в консоли и в тесте

```typescript
import { inspectApp } from '@reformer/core/devtools';

const view = inspectApp(app);
view.status; // 'running'
view.levels.find((level) => level.key === 'users')?.deps; // { language: 'language' }
view.levels.find((level) => level.key === 'auth')?.values; // { user: {…}, session: '[masked]' }
console.dir(view, { depth: null });

// В тесте — устройство приложения без доступа к его внутренностям
expect(inspectApp(app).levels.map((level) => level.key)).toEqual(['language', 'users']);
```

### Микрофронтенд: одно подключение на хост

```typescript
// Плагин — только у корневого приложения: дочерние приходят в его журнал с меткой.
const host = createApp({ levels, plugins: [reduxDevtools({ name: 'host' })] });
const billing = createApp({ parent: host, levels: billingLevels, storageKey: 'billing' });
billing.invoices.reload(); // в журнале хоста: #1/invoices/reload, снимок — в children['#1']
```

## Anti-patterns

### Плагин у каждого дочернего приложения

```typescript
// ❌ createApp({ parent: host, plugins: [reduxDevtools()] }) — второй экземпляр в расширении,
//    и записи ребёнка придут дважды: и в свой журнал, и в журнал хоста
// ✅ reduxDevtools() — у корня; дочерние приложения — в его журнале с меткой #1, #2
```

### Секрет в модели или в обычном состоянии уровня

```typescript
// ❌ model: { session: { token: '' } } — модель уходит в журнал целиком
// ❌ ctx.state('token', token) — состояние для снимка SSR видно и devtools
// ✅ ctx.state('token', token, { ssr: false }) — ни в HTML, ни в расширение
// ✅ reduxDevtools({ mask: ['model.session.token'] }) — поле, которое должно жить в модели
```

### Плагин в production

```typescript
// ❌ plugins: [reduxDevtools()] — журнал снимков в памяти у каждого пользователя
// ✅ plugins: import.meta.env.DEV ? [reduxDevtools()] : []
```

## See also

- `48-app.md` — приложение: события плагинов, снимок, живая гидратация, обзор `app.inspect()`.
- `47-custom-level.md` — `ctx.command` (трассировка команд) и `ctx.state(…, { ssr: false })`.
