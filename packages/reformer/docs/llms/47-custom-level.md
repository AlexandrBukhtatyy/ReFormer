# Свой уровень — defineLevel, createLevel

## Purpose

Уровень — состояние приложения над моделью со своими командами: тема, язык, таблица, вход,
уведомления. `defineLevel` из `@reformer/core/app` описывает уровень так, что его можно собрать на
сервере, гидратировать и подключить к другим уровням по зависимостям.

Уровень живёт в три этапа:

1. **`setup(ctx, options)`** — синхронный и чистый. Объявляет сигналы, `computed`, команды,
   состояние для снимка, первую загрузку и то, что сделать на клиенте. Безопасен на сервере и при
   двойном вызове.
2. **`ctx.onStart(fn)`** — клиентская часть: хранилище, DOM, `matchMedia`, `navigator`, таймеры.
   Вызывается после монтирования (вне приложения — сразу), на сервере никогда.
3. **`ctx.onLoad(fn)`** — первая загрузка, один раз за жизнь уровня, и на сервере, и на клиенте.
   На сервере — сразу после сборки: загруженное уходит в снимок SSR. На клиенте — при первом
   старте, после `onStart`: выбор, восстановленный из хранилища (язык), успевает повлиять на
   загрузку. После гидратации уровень сам решает, грузить ли ещё раз.

`createLevel(spec)` собирает уровень вне приложения и сразу стартует его. Фабрика уровня — одна
строка: `createXxx = (options) => createLevel(xxxLevel(options))`.

## Key Concepts

- **Определение — токен.** `xxxLevel.id` (`scope/name@major`) — ключ зависимости: другой уровень
  пишет `deps: { xxx: xxxLevel }` и получает лицо в `ctx.deps.xxx`. Токены сравниваются по ключу,
  поэтому определение из второго бандла (микрофронтенд) — тот же токен.
- **Абстрактный токен** — `defineToken<Face>('acme/auth@1')`: контракт лица без реализации.
  Уровень реализует его через `provides`. `optional(token)` — зависимость, которой может не быть
  (`undefined`).
- **Спецификация** — `xxxLevel(options)` или `xxxLevel.with(deps, (faces) => options)`: опции,
  которые зависят от лиц других уровней. Имя из `with`, занятое в `deps` определения другим
  токеном, перекрывает его — в режиме разработки с предупреждением.
- **Лицо** — то, что вернул `setup`: сигналы только для чтения (`view`, `owned().view`),
  `computed` и команды. Лицо — обычный объект: не замораживайте его, хозяин добавляет ему
  `dispose` (замороженное лицо — `TypeError` в режиме разработки).
- **Правила `setup`:** не пишет в привязанные поля модели, не трогает DOM, хранилище, `matchMedia`,
  `navigator`, не запускает загрузку — она в `ctx.onLoad`. Промис из `setup` — ошибка `ASYNC_SETUP`
  в режиме разработки, запись в привязанное поле во время `setup` — предупреждение.
- **Правила `onLoad`:** только загрузки — через загрузчики из опций уровня или `ctx.env.fetch`, с
  сигналом отмены `load.signal`. DOM, хранилище, `matchMedia` и `navigator` — работа `onStart`: на
  сервере их нет.
- **Хранилище** — `persistSignal(ctx, …)`, отдельная функция, а не метод контекста: её код грузят
  только уровни, которые что-то помнят.
- **Часы** — `ctx.env.clock`: время и таймеры уровня берутся только из них, тесты подменяют часы.
  Задержку дольше 2^31 − 1 мс (около 24.8 дня) таймер среды не держит и срабатывает сразу;
  системные часы ставят его частями, свои часы над `setTimeout` должны делать так же.
- **Снимок SSR** — то, что объявлено в `ctx.state`. С сервера на клиент он идёт кодеком
  `@reformer/core/app`: `serializeSnapshot` пишет `<script>` в HTML ответа, `readSnapshot` читает
  его на клиенте. `Date`, `Map`, `Set`, `BigInt`, `undefined`, `NaN` и `±Infinity` доезжают своими
  типами, `Error` — именем и сообщением (без стека). Функция, символ, экземпляр класса и цикл —
  ошибка с кодом и путём значения: приведите значение к данным в `serialize` или уберите из снимка
  (`{ ssr: false }`).

## API Reference

```typescript
defineLevel<F, O, D>({
  id: string,                       // 'scope/name@major'
  deps?: D,                         // { имя: токен | optional(токен) }
  provides?: Token<F>,              // абстрактный токен, который реализует уровень
  singleton?: boolean,              // одиночка страницы (тема, язык): затенение — предупреждение
  setup(ctx: LevelContext<ResolvedDeps<D>>, options: O): F,
}): LevelDef<F, O, D>;              // def(options) → LevelSpec; def.with(deps, fn) → LevelSpec

createLevel(spec, { deps?: Record<string, face>, env?: Partial<AppEnv> }): F & { dispose(): void };
defineToken<F>(id: string): Token<F>;
optional(token): Optional<typeof token>;
persistSignal(ctx, signal, key, parse, { storage?, source? }): void;
webStorage(storage?): StorageAdapter;

// Снимок SSR: { v: 1, model?, levels?: { [ключ уровня]: { [имя ctx.state]: значение } }, local? }
serializeSnapshot(snapshot: AppSnapshot, { id?, nonce? }): string; // сервер: <script> для HTML
readSnapshot(id?): AppSnapshot | undefined;     // клиент: читает и удаляет <script>
encodeSnapshot(snapshot): unknown;              // свой транспорт: значение для JSON.stringify
decodeSnapshot(encoded): AppSnapshot | undefined; // обратно; другая версия формата — undefined
```

Контекст `setup`:

| Хелпер                                                        | Что делает                                                                                               |
| ------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------- |
| `ctx.key`, `ctx.deps`, `ctx.env`, `ctx.scope`                 | ключ уровня, лица зависимостей, окружение (`ssr`, `storage`, `clock`, `fetch`, `document`), область      |
| `ctx.replaying`                                               | идёт гидратация: правила уровня пропускают реакцию, как и операторы модели (`watchField`, `copyFrom`, …) |
| `ctx.bind(field, initial, { parse })`                         | поле модели или свой сигнал → `{ write, view, bound }`; наружу — `view`                                  |
| `ctx.owned(initial)`                                          | `{ view, set }`: снаружи только чтение (статус, ошибка, системная тема)                                  |
| `ctx.adapter(option, fallback)`                               | адаптер платформы: заданный, `null` — выключен, не задан — `fallback()`; вызывать в `onStart`            |
| `ctx.state(name, signal, { ssr, serialize, parse })`          | состояние для снимка SSR и devtools; значение из снимка пишется до эффектов. Источник — записываемый     |
| `ctx.command(name, fn, { batch })`                            | команда, трассируемая для плагинов; `batch` — только по `{ batch: true }`                                |
| `ctx.target(target, read, fallback)`                          | применять `read()` к цели (документ) в `onStart` и на каждое изменение                                   |
| `ctx.onStart(fn)`                                             | клиентская часть; возвращённая функция — очистка при остановке                                           |
| `ctx.onLoad(({ signal, hydrated }) => promise)`               | первая загрузка на сервере и на клиенте; промис — вклад в готовность, `signal` отменяется при снятии     |
| `ctx.track(promise)`                                          | загрузка, начатая вне `onLoad` — вклад в готовность приложения                                           |
| `ctx.settle(() => promise \| undefined)`                      | идущая работа — вклад в ожидание `settled()`                                                             |
| `ctx.onDispose(fn)`                                           | очистка при снятии уровня                                                                                |
| `ctx.ready`                                                   | промис `app.ready`: данные других уровней пришли; ждать после старта, из `onLoad` не возвращать          |
| `persistSignal(ctx, signal, key, parse, { storage, source })` | хранилище: восстановление в `onStart` командой `restore`, запись изменений, правка из другой вкладки     |

Подробности хелперов:

- **`ctx.state`** принимает сигнал, в который можно записать значение из снимка: свой `signal`,
  `write` из `ctx.bind` или `view` из `ctx.owned`. `computed` и `view` из `ctx.bind` — `TypeError`
  при объявлении в режиме разработки (типы его не отсекут: `computed` по форме совпадает с
  сигналом). Сигнал, привязанный к полю модели, в снимок уровня не попадает — его источник модель.
- **`ctx.command`** в приложении идёт через трассировку: события `start`, `end`, `error` с номером
  вызова и родителем. У асинхронной команды `end` и `error` приходят по итогу её промиса. Родитель —
  внешняя команда, в синхронной части которой вызвана эта: команда после `await` родителя не
  получает (без `AsyncContext` контекст вызова через `await` не переносится). Команда помечена:
  привязки фреймворков (`useLevel`) отдают её как есть, а функцию лица без `ctx.command` (`t`,
  `can`) считают чтением всего лица — компонент перерисуется при любой смене его сигналов.
- **`ctx.onLoad`** получает `{ signal, hydrated }`. `hydrated` — уровень собран со снимком: его
  состояние уже из снимка, и загружать ли ещё раз, решает уровень (ресурс с данными из снимка тот
  же ключ не грузит). С `createLevel(spec, { env: { ssr: true } })` выполняется только `onLoad`.
  Синхронная ошибка `onLoad` откатывает загрузку (реакции сняты, `signal` отменён), и следующий
  старт грузит заново; отказ промиса загрузку не откатывает — его уровень держит в своём состоянии.
- **`persistSignal`** берёт хранилище из опции `storage` (`null` — не помнить), иначе
  `ctx.env.storage`; вне приложения `env.storage` — `null`, поэтому уровень помнит выбор, только
  если хранилище передано. На сервере ничего не делает.

## Examples

### Уровень плотности интерфейса

```typescript
import { computed, type Signal } from '@reformer/core/signals';
import { createLevel, defineLevel, persistSignal, type StorageAdapter } from '@reformer/core/app';

export type Density = 'compact' | 'comfortable';
const parseDensity = (raw: unknown): Density | undefined =>
  raw === 'compact' || raw === 'comfortable' ? raw : undefined;

export interface DensityOptions {
  /** Поле модели настроек: форма настроек меняет плотность без клея. */
  density?: Signal<Density>;
  storage?: StorageAdapter | null;
  /** Куда ставить атрибут; по умолчанию — корень документа. */
  root?: { apply(density: Density): void } | null;
}

export const densityLevel = defineLevel({
  id: 'acme/density@1',
  setup(ctx, options: DensityOptions) {
    // Свой сигнал или поле модели; непонятное значение в поле читается как 'comfortable'.
    const density = ctx.bind<Density>(options.density, 'comfortable', { parse: parseDensity });
    // Восстановление из хранилища — в onStart: setup в привязанное поле не пишет.
    persistSignal(ctx, density.write, 'acme.density', parseDensity, { storage: options.storage });
    // DOM — только в onStart; адаптер по умолчанию тоже создаётся там.
    ctx.target(
      options.root,
      () => density.view.value,
      () =>
        ctx.env.document
          ? {
              apply: (value) =>
                ctx.env.document!.documentElement.setAttribute('data-density', value),
            }
          : null
    );
    return {
      density: density.view,
      compact: computed(() => density.view.value === 'compact'),
      set: ctx.command('set', (next: Density) => {
        density.write.value = next;
      }),
    };
  },
});

// Фабрика вне приложения: собирается и сразу стартует.
export const createDensity = (options: DensityOptions = {}) => createLevel(densityLevel(options));
```

### Зависимость от другого уровня и опции из `with`

```typescript
import { computed, type ReadonlySignal } from '@reformer/core/signals';
import { createLevel, defineLevel, defineToken, optional } from '@reformer/core/app';

interface LocaleFace {
  readonly code: ReadonlySignal<string>;
}
export const LocaleToken = defineToken<LocaleFace>('acme/locale@1');

export const clockLevel = defineLevel({
  id: 'acme/clock@1',
  deps: { locale: optional(LocaleToken) },
  setup(ctx, options: { tickMs?: number }) {
    // Время читается в onStart: прочитанное в setup на сервере и на клиенте разошлось бы.
    const now = ctx.owned<number | null>(null);
    const label = computed(() =>
      now.view.value === null
        ? ''
        : new Date(now.view.value).toLocaleTimeString(ctx.deps.locale?.code.value)
    );
    ctx.onStart(() => {
      let cancel = () => {};
      const tick = () => {
        now.set(ctx.env.clock.now());
        cancel = ctx.env.clock.setTimeout(tick, options.tickMs ?? 1000);
      };
      tick();
      return () => cancel(); // остановка снимает таймер
    });
    return { now: now.view, label };
  },
});

// Опции по лицам других уровней:
const spec = clockLevel.with({ locale: LocaleToken }, ({ locale }) => ({
  tickMs: locale.code.value === 'ru' ? 1000 : 500,
}));
// Вне приложения лицо зависимости передаётся по имени (здесь — уровень языка).
const clock = createLevel(spec, { deps: { locale: language } });
```

### Загрузка: onLoad и состояние для снимка

```typescript
import { defineLevel } from '@reformer/core/app';

interface User {
  id: string;
  name: string;
}

export const profileLevel = defineLevel({
  id: 'acme/profile@1',
  setup(ctx, options: { userId: string }) {
    const status = ctx.owned<'idle' | 'loading' | 'ready' | 'error'>('idle');
    const user = ctx.owned<User | null>(null);
    // Объявлены до загрузки: после SSR значения из снимка уже записаны.
    ctx.state('status', status.view);
    ctx.state('user', user.view);
    // Сервер: загрузка сразу после сборки, приложение ждёт её до снимка.
    // Клиент после SSR: данные из снимка — без повторного запроса.
    ctx.onLoad(({ signal, hydrated }) => {
      if (hydrated && status.view.peek() === 'ready') return;
      status.set('loading');
      return ctx.env
        .fetch(`/api/users/${options.userId}`, { signal })
        .then((response) => response.json())
        .then((data: User) => (user.set(data), status.set('ready')))
        .catch(() => status.set('error'));
    });
    return { status: status.view, user: user.view };
  },
});
```

### Снимок SSR: serializeSnapshot и readSnapshot

Снимок приложения (`AppSnapshot`) — модель и `ctx.state` уровней в одной точке времени. Формат
один для React, Vue и Angular.

```typescript
import { readSnapshot, serializeSnapshot } from '@reformer/core/app';

// Сервер: после первых загрузок и рендера — снимок в HTML ответа, после разметки приложения.
// < > & и U+2028/U+2029 в данных экранируются: строка </script> в данных элемент не закроет.
const state = serializeSnapshot(app.snapshot({ for: 'ssr' }), { nonce: cspNonce });
response.end(
  `<div id="root">${html}</div>${state}<script type="module" src="/client.js"></script>`
);

// Клиент: один раз при загрузке модуля, до рендера. Элемент удаляется, второе чтение — undefined.
// Без SSR (нет элемента) и на сервере (нет document) — тоже undefined.
const initialState = readSnapshot();
```

Что переживает перенос и что нет:

```typescript
ctx.state('since', since); // Date — снова Date, а не строка
ctx.state('selected', selected); // Set — снова Set; Map, BigInt, undefined — так же
ctx.state('error', error); // Error — имя и сообщение; стек (пути сервера) не переносится

// ❌ функция, символ, экземпляр класса (URL, свой класс) — SNAPSHOT_UNSERIALIZABLE с путём:
//    levels.billing.total — экземпляр класса Money не переносится в снимок
// ✅ ctx.state('total', total, { serialize: (money) => money.amount, parse: toMoney })
// ✅ ctx.state('token', token, { ssr: false }) — секреты и то, что клиент получит сам, вне снимка
```

Свой транспорт (Angular `TransferState`, ответ API) — `encodeSnapshot` и `decodeSnapshot`: тот же
формат без `<script>`. Снимок другой версии формата `decodeSnapshot` и `readSnapshot` не читают —
`undefined` и предупреждение в режиме разработки; приложение тогда стартует без снимка.

### Тесты уровня

```typescript
import { createModel } from '@reformer/core/model';
import { createLevel, webStorage } from '@reformer/core/app';

const model = createModel({ settings: { density: 'compact' as Density } });
const density = createLevel(
  densityLevel({ density: model.$.settings.density, root: null, storage: null })
);
model.settings.density = 'comfortable';
expect(density.compact.value).toBe(false);
density.set('compact');
expect(model.settings.density).toBe('compact');
density.dispose();

// Сервер: setup без onStart — хранилище и DOM не тронуты.
const onServer = createLevel(densityLevel({}), { env: { ssr: true, storage: webStorage() } });
expect(onServer.density.value).toBe('comfortable');

// Сервер: onLoad идёт и с ssr: true — загрузка через env.fetch, без сети.
const fetch = async () => new Response(JSON.stringify({ id: '7', name: 'Анна' }));
const profile = createLevel(profileLevel({ userId: '7' }), { env: { ssr: true, fetch } });
await vi.waitFor(() => expect(profile.status.value).toBe('ready'));
profile.dispose(); // отменяет загрузку, если она ещё идёт
```

## Anti-patterns

### Хранилище и платформа в setup

```typescript
// ❌ setup: options.density.value = storage.get('density') — запись в привязанное поле до гидратации
// ❌ setup: const system = matchMedia('(prefers-color-scheme: dark)') — на сервере его нет
// ✅ persistSignal(ctx, ...) в setup — восстанавливает в onStart; ctx.adapter(option, fallback) — в onStart
```

### Асинхронный setup и загрузка в onStart

```typescript
// ❌ async setup(ctx) { const data = await load(); return { data } } — ошибка ASYNC_SETUP
// ❌ ctx.onStart(() => ctx.track(load())) — на сервере onStart нет, снимок SSR останется пустым
// ✅ setup возвращает лицо сразу, загрузка — в ctx.onLoad(({ signal }) => load(signal))
```

### Готовность приложения внутри своей загрузки

```typescript
// ❌ ctx.onLoad(() => ctx.ready.then(decide)) — готовность ждёт и эту загрузку: ожидание замкнулось
// ✅ ctx.onLoad(() => void ctx.ready.then(decide)) — промис не возвращается и не идёт в track
```

### Платформа в onLoad

```typescript
// ❌ ctx.onLoad(() => load(localStorage.getItem('lang'))) — на сервере хранилища нет
// ✅ persistSignal(ctx, lang, ...) восстанавливает выбор в onStart, а onLoad (после onStart) его читает
```

### Сигнал на запись в лице и замороженное лицо

```typescript
// ❌ return { status } — где status = signal('idle'): потребитель запишет его мимо команд
// ❌ return Object.freeze({ status: status.view }) — хозяин добавляет лицу dispose
// ✅ return { status: status.view } — ctx.owned(...) или ctx.bind(...).view
```

### computed в снимке

```typescript
// ❌ ctx.state('label', computed(...)) — в computed не записать значение из снимка
// ✅ ctx.state('status', status.view) — owned; производное считается заново из состояния
```

### Порядок onStart и onLoad

`onStart` выполняются в порядке объявления, `onLoad` — после всех `onStart` первого старта.
`persistSignal` объявляют до `ctx.target`: тогда к документу сразу применяется восстановленное
значение, а не начальное.

Уровень можно остановить и запустить снова (`StrictMode`, повторное монтирование). `onStart`,
объявленный в `setup`, в `onLoad` или в команде, выполняется при каждом старте. Объявленный внутри
другого `onStart` — в том числе `ctx.target` и `persistSignal` там — принадлежит текущему запуску:
снимается при остановке, а следующий старт объявляет его заново, поэтому эффекты не удваиваются.

## See also

- `48-app.md` — приложение: `createApp` собирает уровни по зависимостям, ведёт старт, снимок и
  гидратацию.
- `40-app-state-store.md` — модель и `createStore`; `43-ui-theme.md`, `44-ui-language.md`,
  `45-data-table.md`, `49-notifications.md` — готовые уровни; `46-cross-level-rules.md` — правила
  между уровнями.
