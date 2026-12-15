# Свой уровень — defineLevel, createLevel

## Purpose

Уровень — состояние приложения над моделью со своими командами: тема, язык, таблица, вход,
уведомления. `defineLevel` из `@reformer/core/app` описывает уровень так, что его можно собрать на
сервере, гидратировать и подключить к другим уровням по зависимостям.

Уровень живёт в два этапа:

1. **`setup(ctx, options)`** — синхронный и чистый. Объявляет сигналы, `computed`, команды,
   состояние для снимка и то, что сделать на клиенте. Безопасен на сервере и при двойном вызове.
2. **`ctx.onStart(fn)`** — клиентская часть: хранилище, DOM, `matchMedia`, `navigator`, таймеры,
   первые загрузки. Вызывается после монтирования (вне приложения — сразу), на сервере никогда.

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
  которые зависят от лиц других уровней.
- **Лицо** — то, что вернул `setup`: сигналы только для чтения (`view`, `owned().view`) и команды.
- **Правила `setup`:** не пишет в привязанные поля модели, не трогает DOM, хранилище, `matchMedia`,
  `navigator`, не запускает загрузку. Промис из `setup` — ошибка `ASYNC_SETUP` в режиме
  разработки, запись в привязанное поле во время `setup` — предупреждение.

## API Reference

```typescript
defineLevel<F, O, D>({
  id: string,                       // 'scope/name@major'
  deps?: D,                         // { имя: токен | optional(токен) }
  provides?: Token<F>,              // абстрактный токен, который реализует уровень
  setup(ctx: LevelContext<ResolvedDeps<D>>, options: O): F,
}): LevelDef<F, O, D>;              // def(options) → LevelSpec; def.with(deps, fn) → LevelSpec

createLevel(spec, { deps?: Record<string, face>, env?: Partial<AppEnv> }): F & { dispose(): void };
defineToken<F>(id: string): Token<F>;
optional(token): Optional<typeof token>;
webStorage(storage?): StorageAdapter;
```

Контекст `setup`:

| Хелпер                                                 | Что делает                                                                                          |
| ------------------------------------------------------ | --------------------------------------------------------------------------------------------------- |
| `ctx.key`, `ctx.deps`, `ctx.env`, `ctx.scope`          | ключ уровня, лица зависимостей, окружение (`ssr`, `storage`, `clock`, `fetch`, `document`), область |
| `ctx.replaying`                                        | идёт гидратация: правила уровня пропускают реакцию                                                  |
| `ctx.bind(field, initial, { parse })`                  | поле модели или свой сигнал → `{ write, view, bound }`; наружу — `view`                             |
| `ctx.owned(initial)`                                   | `{ view, set }`: снаружи только чтение (статус, ошибка, системная тема)                             |
| `ctx.adapter(option, fallback)`                        | адаптер платформы: заданный, `null` — выключен, не задан — `fallback()`; вызывать в `onStart`       |
| `ctx.state(name, signal, { ssr, serialize, parse })`   | состояние для снимка SSR и devtools; значение из снимка пишется до эффектов                         |
| `ctx.persist(signal, key, parse, { storage, source })` | хранилище: восстановление в `onStart`, запись изменений, правка из другой вкладки                   |
| `ctx.command(name, fn, { batch })`                     | команда, трассируемая для плагинов; `batch` — только по `{ batch: true }`                           |
| `ctx.target(target, read, fallback)`                   | применять `read()` к цели (документ) в `onStart` и на каждое изменение                              |
| `ctx.onStart(fn)`                                      | клиентская часть; возвращённая функция — очистка при остановке                                      |
| `ctx.track(promise)`                                   | первая загрузка — вклад в готовность приложения                                                     |
| `ctx.settle(() => promise \| undefined)`               | идущая работа — вклад в ожидание `settled()`                                                        |
| `ctx.onDispose(fn)`                                    | очистка при снятии уровня                                                                           |

## Examples

### Уровень плотности интерфейса

```typescript
import { computed, type Signal } from '@reformer/core/signals';
import { createLevel, defineLevel, type StorageAdapter } from '@reformer/core/app';

export type Density = 'compact' | 'comfortable';
const isDensity = (raw: unknown): raw is Density => raw === 'compact' || raw === 'comfortable';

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
    const density = ctx.bind(options.density, 'comfortable', {
      parse: (raw) => (isDensity(raw) ? raw : undefined),
    });
    // Восстановление из хранилища — в onStart: setup в привязанное поле не пишет.
    ctx.persist(density.write, 'acme.density', (raw) => (isDensity(raw) ? raw : undefined), {
      storage: options.storage,
    });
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

### Загрузка: track и состояние для снимка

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
    ctx.state('status', status.view);
    ctx.state('user', user.view); // на клиенте после SSR — из снимка, без повторной загрузки
    ctx.onStart(() => {
      if (status.view.peek() === 'ready') return;
      const controller = new AbortController();
      status.set('loading');
      ctx.track(
        ctx.env
          .fetch(`/api/users/${options.userId}`, { signal: controller.signal })
          .then((response) => response.json())
          .then((data: User) => (user.set(data), status.set('ready')))
          .catch(() => status.set('error'))
      );
      return () => controller.abort();
    });
    return { status: status.view, user: user.view };
  },
});
```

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
```

## Anti-patterns

### Хранилище и платформа в setup

```typescript
// ❌ setup: options.density.value = storage.get('density') — запись в привязанное поле до гидратации
// ❌ setup: const system = matchMedia('(prefers-color-scheme: dark)') — на сервере его нет
// ✅ ctx.persist(...) и ctx.adapter(option, fallback) внутри ctx.onStart
```

### Асинхронный setup

```typescript
// ❌ async setup(ctx) { const data = await load(); return { data } } — ошибка ASYNC_SETUP
// ✅ setup возвращает лицо сразу, загрузка — в ctx.onStart и ctx.track(promise)
```

### Сигнал на запись в лице

```typescript
// ❌ return { status } — где status = signal('idle'): потребитель запишет его мимо команд
// ✅ return { status: status.view } — ctx.owned(...) или ctx.bind(...).view
```

### Порядок onStart

`onStart` выполняются в порядке объявления. `ctx.persist` объявляют до `ctx.target`: тогда к
документу сразу применяется восстановленное значение, а не начальное.

## See also

- `40-app-state-store.md` — модель и `createStore`; `43-ui-theme.md`, `44-ui-language.md`,
  `45-data-table.md` — готовые уровни; `46-cross-level-rules.md` — правила между уровнями.
