# Загрузка на сигналах — resource

## Purpose

`resource()` из `@reformer/core/resource` грузит данные по реактивному ключу: смена сигналов,
которые читает `key`, запускает новую загрузку, а прежний запрос отменяется через `AbortSignal`.
Ответ устаревшего запроса не применяется, даже если `load` сигнал отмены не слушает.

- Состояние — сигналы `state`, `data`, `status` (`idle | loading | ready | error`), `error`,
  `refreshing`, `isFetching` и `pending` (то же, что `isFetching`, — имя по соглашению уровней).
- Несколько смен ключа в одном тике дают один запрос — с последним ключом.
- `mutate(next)` — оптимистичная правка. Перезапрос загруженного ключа отменяется, и его поздний
  ответ правку не перезапишет. Загрузка ключа, на который ответа ещё не было (первая загрузка,
  новый ключ), не отменяется: правка видна до ответа (`ready` + `refreshing`), ответ её заменяет.
- `abort()` — отмена; ключ, ответа на который не было, загрузится снова — через `reload()` или
  следующий прогон `key`, даже если ключ остался прежним. Отмена ключ не «замораживает»: смена
  любого сигнала, который читают `key` или `enabled`, запустит загрузку снова.
- `enabled` → `false` отменяет идущий запрос, а показанные данные оставляет: ресурс с данными —
  `ready`, без них — `idle`. Включение загружает ключ заново поверх них (`refreshing`).
- `settled()` ждёт запланированные и идущие запросы — и тот, что запланирует смена ключа в том же
  `batch`, где вызван `settled()`.
- Ресурс принадлежит текущей области (`createStore`) и снимается вместе с ней.
- На нём стоит серверный режим таблицы (`@reformer/core/table`).

Загрузка — уровень набора (`47-custom-level.md`): `resourceLevel(options)` — та же загрузка для
приложения, а `resource(options)` — это `createLevel(resourceLevel(options))`, уровень вне
приложения, который собирается и сразу грузит.

## API

```typescript
resource<T, K = void, E = unknown>({
  key?: () => K | null | undefined, // null/undefined — idle
  load: (key: K, ctx: { signal: AbortSignal; previous: T | undefined }) => Promise<T>,
  enabled?: () => boolean, // false — запрос отменён, показанные данные остаются
  initialData?: T,
  keepPrevious?: boolean, // true: новый ключ — ready + refreshing
  equals?: (a: K, b: K) => boolean, // по умолчанию глубокое
  toError?: (error: unknown) => E,
  onSuccess?: (data: T) => void,
  onError?: (error: E) => void,
}): Resource<T, E>; // + reload, abort, mutate, settled, dispose

resourceLevel<T, K, E>(options): LevelSpec<Resource<T, E>>; // те же опции; id — 'reformer/resource@1'
resourceLevel.with(deps, (faces) => options): LevelSpec<Resource<T, E>>;
resourceLevel.setup(ctx, options): Omit<Resource<T, E>, 'dispose'>; // внутри setup другого уровня
```

Машина состояний (`asyncResourceReducer`, `initialAsyncResourceState`, `defaultToError`,
`rejectionMessage`) — та же, что у `AsyncBoundary` в `@reformer/cdk`.

## Уровень приложения — resourceLevel

- **`setup` чистый.** Он объявляет состояние и команды и ничего не грузит. Первая загрузка — в
  `ctx.onLoad`: на сервере — сразу после сборки (готовность приложения ждёт её до снимка), на
  клиенте — при старте. Готовность ждёт первую загрузку, ожидание (`settled`) — любую идущую.
- **Снимок.** В него попадают `state` (состояние загрузки) и `request` — ключ и признак «на него
  есть ответ». После гидратации тот же ключ повторно не загружается, данные из снимка видны сразу.
  Новый ключ грузится поверх них. Если сервер не дождался ответа или снял снимок посреди
  перезапроса (`loading` или `refreshing` в снимке), клиент догружает тот же ключ.
  Ключ и данные должны переживать сериализацию снимка; ошибку, которой это не под силу, приводит
  к данным `toError` (например, `defaultToError` — к строке).
- **Команды.** `reload`, `abort`, `mutate` трассируются приложением (devtools, отмена) и
  выполняются без `batch`.
- **Снятие.** `dispose` уровня отменяет идущую загрузку через `AbortSignal`.

## Examples

### Загрузка по полю модели

```typescript
import { createModel, createStore } from '@reformer/core/model';
import { resource } from '@reformer/core/resource';

const page = createStore(() => {
  const model = createModel({ userId: 0 });
  const user = resource({
    key: () => (model.userId > 0 ? model.userId : null),
    load: (id, { signal }) => fetch(`/api/users/${id}`, { signal }).then((r) => r.json()),
  });
  return { model, user };
});

page.model.userId = 7; // запрос /api/users/7
```

### В компоненте

```tsx
import { useSignalSnapshot, useStore } from '@reformer/core/react';

// Фабрика useStore вызывается один раз: смену `id` ресурс не увидит. Ключ из пропса —
// перемонтированием: <User key={id} id={id} />; ключ из модели — key: () => model.userId.
function User({ id }: { id: number }) {
  const user = useStore(() => resource({ load: () => api.user(id) }));
  const state = useSignalSnapshot(user.state);
  if (state.status === 'loading') return <Spinner />;
  return <p>{state.data?.name}</p>;
}
```

### На сервере

```typescript
import { createLevel } from '@reformer/core/app';
import { defaultToError, resourceLevel } from '@reformer/core/resource';

// С env.ssr — только первая загрузка, без клиентской части.
const user = createLevel(
  resourceLevel({
    key: () => 7,
    load: (id, { signal }) => fetch(`/api/users/${id}`, { signal }).then((r) => r.json()),
    toError: defaultToError, // ошибка — строка: переживёт снимок
  }),
  { env: { ssr: true } }
);
await user.settled();
user.state.value; // { status: 'ready', data: {...}, error: null, refreshing: false }
user.dispose(); // отменяет загрузку, если она ещё идёт
```

### Загрузка внутри своего уровня

```typescript
import { defineLevel } from '@reformer/core/app';
import { resourceLevel } from '@reformer/core/resource';

export const ordersLevel = defineLevel({
  id: 'acme/orders@1',
  setup(ctx, options: { customerId: () => string | null }) {
    // Состояние, первая загрузка и команды ресурса — часть этого уровня и его снимка.
    const orders = resourceLevel.setup(ctx, {
      key: options.customerId,
      load: (id, { signal }) => api.orders(id, { signal }),
    });
    return { orders: orders.data, status: orders.status, reload: orders.reload };
  },
});
```

## Anti-patterns

### Своя проверка «ответ устарел»

```typescript
// ❌ флаг cancelled и счётчик запросов вручную
// ✅ resource(): отмена и отсев устаревших ответов уже внутри
```

### resource() внутри setup своего уровня

```typescript
// ❌ setup(ctx) { const orders = resource({ ... }) } — уровень вне приложения: стартует и грузит
//    прямо в setup, на сервере тоже, а в снимок своего уровня не попадает
// ✅ setup(ctx) { const orders = resourceLevel.setup(ctx, { ... }) } — загрузка в ctx.onLoad
```

## See also

- `45-data-table.md` — серверная таблица поверх `resource()`.
- `47-custom-level.md` — набор уровня: `defineLevel`, `onLoad`, снимок.
- `40-app-state-store.md` — стор приложения.
