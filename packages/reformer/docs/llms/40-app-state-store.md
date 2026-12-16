# Модель как стор приложения — createModel, createStore, useComputed

## Purpose

Модель (`createModel`) — дерево сигналов, которое читается и пишется как обычный объект. Она не
привязана к форме: в ней держат и состояние приложения — пользователя, корзину, настройки
интерфейса, вкладки. Форма потом собирается над частью этой модели (`createForm({ model: app.user })`),
и данные не копируются туда и обратно.

- **Модель** — значения и сигналы полей (`model.$.<поле>`). Тип — `Model<T>` (то же, что
  `FormModel<T>`).
- **Производные значения** — `computed` из `@reformer/core/signals`.
- **Реакции** — операторы модели (`watchField`, `computeFrom`, `copyFrom`, …) и `scope.effect`.
  Их снимает область: `createScope()` или `createStore(setup)`.
- **React** — `useComputed(селектор, deps?, isEqual?)` перерисовывает компонент только при смене
  результата; `useStore(фабрика)` держит стор компонента и снимает его при размонтировании.

Всё это — `@reformer/core/model`, `@reformer/core/signals` и `@reformer/core/react`. Отдельного
пакета нет.

## API

| Символ                                 | Вход                     | Назначение                                                        |
| -------------------------------------- | ------------------------ | ----------------------------------------------------------------- |
| `createModel(initial)`                 | `@reformer/core/model`   | модель: `model.x` — значение, `model.$.x` — сигнал                |
| `Model<T>`                             | `@reformer/core/model`   | тип модели; синоним `FormModel<T>`                                |
| `arrayOf(blank, items?, { key? })`     | `@reformer/core/model`   | массив: шаблон новой строки и ключ, сохраняющий строки            |
| `createStore(setup)`                   | `@reformer/core/model`   | стор: API из `setup` + `dispose()`, снимающий всё созданное в нём |
| `createScope()`                        | `@reformer/core/model`   | область жизни: `run(fn)`, `add(cleanup)`, `effect(fn)`, `dispose` |
| `onScopeDispose(cleanup)`              | `@reformer/core/model`   | очистка в текущей области (таймер, подписка на внешний источник)  |
| `getCurrentScope()`                    | `@reformer/core/model`   | текущая область или `undefined`                                   |
| `shallowEqual(a, b)`                   | `@reformer/core/model`   | равенство для селекторов, собирающих новый объект или массив      |
| `computed`, `signal`, `effect`         | `@reformer/core/signals` | рантайм сигналов — единственная копия на приложение               |
| `useComputed(fn, deps?, isEqual?)`     | `@reformer/core/react`   | селектор над моделями и сигналами для компонента                  |
| `useStore(factory)`                    | `@reformer/core/react`   | стор, которым владеет компонент; переживает StrictMode            |
| `useSignalSnapshot(signal)`            | `@reformer/core/react`   | значение одного сигнала или `computed`                            |

Что захватывает область: операторы модели, `scope.effect` и сборки `createForm`, созданные
синхронно внутри `scope.run(...)` или `setup` у `createStore`. Форма, собранная внутри стора,
снимается вместе с ним целиком: поведение, подписки нод, живая проверка. Поведение формы самой
области не принадлежит — его снимает форма, поэтому форма, снятая раньше стора (`bundle.dispose()`),
в его области ничего не оставляет. Не захватывает: созданное в колбэке эффекта и после `await`.

Map, Set, RegExp, типизированные массивы — листья модели: значение хранится целиком,
`isDirty`/`reset` сравнивают Map и Set по содержимому. Меняйте их заменой
(`model.tags = new Set([...model.tags, 'x'])`), а не правкой на месте — правка на месте не
уведомляет подписчиков.

Агрегат `model.$.value` (и `model.$.<группа>.value`, `model.$.<массив>.value`) — значение
поддерева одним объектом со структурным шарингом: запись листа пересобирает только уровни на пути
к нему, а нетронутые ветки и строки остаются теми же объектами (`===`). Снимок, однажды отданный,
модель не меняет; в разработке он заморожен. `model.get()` — своя изменяемая копия на каждый вызов.

## Examples

### Модель приложения и селектор в компоненте

```tsx
import { arrayOf, createModel, shallowEqual } from '@reformer/core/model';
import { computed } from '@reformer/core/signals';
import { useComputed } from '@reformer/core/react';

interface CartItem {
  id: string;
  title: string;
  price: number;
  qty: number;
}
interface App {
  user: { name: string; email: string };
  cart: { items: CartItem[] };
  ui: { theme: 'light' | 'dark' };
}

export const app = createModel<App>({
  user: { name: '', email: '' },
  cart: { items: arrayOf((): CartItem => ({ id: '', title: '', price: 0, qty: 1 })) },
  ui: { theme: 'light' },
});

export const cartTotal = computed(() =>
  app.$.cart.items.value.reduce((sum, item) => sum + item.price * item.qty, 0)
);

app.ui.theme = 'dark';
app.cart.items.push({ id: 'p1', title: 'Книга', price: 500, qty: 1 });

function CartLine({ id }: { id: string }) {
  // Перерисовка — только когда меняется ЭТА строка: строка, которую правка не тронула, в агрегате
  // — тот же объект, и равенство не нужно.
  const line = useComputed(() => app.$.cart.items.value.find((item) => item.id === id), [id]);
  return line ? (
    <div>
      {line.title} × {line.qty}
    </div>
  ) : null;
}

function CartTotal() {
  return <span>{useComputed(() => cartTotal.value)} ₽</span>;
}

function CartTitles() {
  // map собирает новый массив на каждый пересчёт — равный результат гасит shallowEqual.
  const titles = useComputed(
    () => app.$.cart.items.value.map((item) => item.title),
    [],
    shallowEqual
  );
  return <span>{titles.join(', ')}</span>;
}
```

### Список с сервера — ключ строки

Массив, который перезаписывают целиком (опрос API, гидратация, шаг отмены), объявляйте с ключом
строки. Тогда строка с тем же ключом остаётся прежним узлом: её сигналы, форма строки и ключ строки
в списке не меняются, а в ней пишутся только отличающиеся значения. Ответ с тем же составом и
значениями подписчиков не будит.

```typescript
import { arrayOf, createModel, createStore } from '@reformer/core/model';

interface Order {
  id: string;
  status: 'new' | 'paid';
  total: number;
}
const blankOrder = (): Order => ({ id: '', status: 'new', total: 0 });

export const createOrdersStore = () =>
  createStore((scope) => {
    const model = createModel({ orders: arrayOf(blankOrder, [], { key: 'id' }) });
    const poll = async () => {
      model.$.orders.value = await api.loadOrders(); // строки сверяются по id
    };
    const timer = setInterval(() => void poll(), 10_000);
    scope.add(() => clearInterval(timer));
    return { model, poll };
  });
```

Ключ — имя поля строки либо функция значения строки (`{ key: (order) => order.id }`); массив без
шаблона — `arrayOf(null, items, { key })`. Подробно — `21-array-operations.md`.

### Агрегат и идентичность

Агрегат `model.$` — для подписчиков, которым нужно значение поддерева целиком: сохранение, отмена,
devtools, селекторы.

```typescript
const before = app.$.value;
app.cart.items.at(0).qty = 2;
const after = app.$.value;

after.cart.items[0] !== before.cart.items[0]; // строка, которую правили, — новый объект
after.cart.items[1] === before.cart.items[1]; // соседняя строка — прежний объект
after.ui === before.ui; // нетронутая ветка — прежний объект
before.cart.items[0].qty; // 1 — прежний снимок модель не меняет
```

- Запись листа стоит одного нового объекта на уровень пути (у массива — копия списка строк), а не
  пересборки всего значения. Агрегат заводится по первому чтению; пока его никто не читает, запись
  листа ничего сверх записи сигнала не стоит.
- Строки массива с ключом, сохранённые записью массива целиком, — прежние объекты; `push`,
  `removeAt`, `move` и `swap` не пересобирают сами строки.
- В разработке снимок заморожен; в production — нет, и он общий для всех читателей и делит ветки с
  прошлыми снимками. Правка снимка на месте модель не меняет, но портит снимок другим читателям.
  Изменяемая копия — `model.get()`.

### Стор с реакциями и снятием

```typescript
import { createModel, createStore, onScopeDispose, watchField } from '@reformer/core/model';
import { computed } from '@reformer/core/signals';

export function createCartStore() {
  return createStore((scope) => {
    const model = createModel({ items: [] as CartItem[], coupon: '', discount: 0 });
    const total = computed(() =>
      model.$.items.value.reduce((sum, item) => sum + item.price * item.qty, 0)
    );

    // Реакции принадлежат стору — их снимет cart.dispose().
    watchField(model.$.coupon, (code) => {
      model.discount = code === 'SALE' ? 10 : 0;
    });
    scope.effect(() => {
      document.title = `Корзина: ${model.$.items.value.length}`;
    });
    const timer = setInterval(() => void syncCart(model.get()), 30_000);
    onScopeDispose(() => clearInterval(timer));

    return {
      model,
      total,
      add: (item: CartItem) => model.items.push(item),
    };
  });
}

const cart = createCartStore();
cart.add({ id: 'p1', title: 'Книга', price: 500, qty: 1 });
cart.dispose(); // watchField, эффект и таймер сняты
```

### Стор компонента

```tsx
import { createModel, createStore } from '@reformer/core/model';
import { useComputed, useStore } from '@reformer/core/react';

const createFilters = () =>
  createStore(() => {
    const model = createModel({ query: '', onlyActive: false });
    return { model };
  });

function Filters() {
  const filters = useStore(createFilters); // один стор на компонент, снимается при размонтировании
  const query = useComputed(() => filters.model.$.query.value, [filters]);
  return <input value={query} onChange={(e) => (filters.model.query = e.target.value)} />;
}
```

### Стор на запрос при SSR

Стор уровня модуля на сервере общий для всех запросов. На сервере создавайте стор на запрос и
передавайте его обычным React-контекстом.

```tsx
import { createContext, useContext, useState, type ReactNode } from 'react';

const CartContext = createContext<ReturnType<typeof createCartStore> | null>(null);

export function CartProvider({ children }: { children: ReactNode }) {
  const [cart] = useState(createCartStore); // один стор на дерево (= на запрос при SSR)
  return <CartContext.Provider value={cart}>{children}</CartContext.Provider>;
}

export function useCart() {
  const cart = useContext(CartContext);
  if (!cart) throw new Error('useCart: нет CartProvider выше по дереву');
  return cart;
}
```

### Форма над частью модели приложения

```typescript
import { createForm } from '@reformer/core';

// Ввод в поля формы сразу виден всем, кто читает app.user.
const profile = createForm<App['user']>({ model: app.user });

await profile.submission.submit(async (values) => {
  await saveUser(values);
});
```

### Форма в сторе

```typescript
import { createForm } from '@reformer/core';
import { createModel, createStore } from '@reformer/core/model';

export function createSettingsStore() {
  return createStore(() => {
    const model = createModel<Settings>({ theme: 'light', lang: 'ru' });
    // Сборка принадлежит стору — её снимет settings.dispose().
    const form = createForm<Settings>({ model, behavior: settingsBehavior });
    return { model, form };
  });
}

const settings = createSettingsStore();
settings.dispose(); // форма снята: поведение, подписки нод, живая проверка; значения модели остаются
```

## Anti-patterns

### `useSignalSnapshot(model.$)` для части данных

```tsx
// ❌ Снимок всей модели пересобирается при любой правке — компонент перерисовывается на всё
const theme = useSignalSnapshot(app.$).ui.theme;

// ✅ Подписка только на нужное
const theme = useComputed(() => app.$.ui.theme.value);
```

### Селектор с новым объектом без `isEqual`

```tsx
// ❌ map и {...} каждый раз собирают новый объект — перерисовка на любую правку корзины
const ids = useComputed(() => app.$.cart.items.value.map((i) => i.id));

// ✅ Равный результат — прежняя ссылка
const ids = useComputed(() => app.$.cart.items.value.map((i) => i.id), [], shallowEqual);

// ✅ find отдаёт объект из агрегата: строка, которую не правили, — тот же объект, равенство не нужно
const line = useComputed(() => app.$.cart.items.value.find((i) => i.id === id), [id]);
```

### Правка снимка агрегата на месте

```typescript
// ❌ Снимок общий для читателей и прошлых снимков: в разработке — TypeError, в production модель
// правку не видит, а другие читатели видят
app.$.value.ui.theme = 'dark';

// ✅ Запись в модель
app.ui.theme = 'dark';
```

### Модель как результат `setup`

```typescript
// ❌ TypeError: модель не принимает новых полей, `dispose` к ней не добавить
const store = createStore(() => createModel({ count: 0 }));

// ✅ setup возвращает API стора
const store = createStore(() => ({ model: createModel({ count: 0 }) }));
```

### Правка Map или Set на месте

```typescript
// ❌ Ссылка та же — подписчики не узнают об изменении
app.tree.expanded.add('node-1');

// ✅ Новая коллекция
app.tree.expanded = new Set([...app.tree.expanded, 'node-1']);
```

### Стор компонента через `useMemo` или `useState` + `useEffect`-очистку

```tsx
// ❌ useMemo может пересоздать стор; синхронный dispose в очистке убивает стор в StrictMode
const store = useMemo(createFilters, []);
useEffect(() => () => store.dispose(), [store]);

// ✅ useStore: один стор, снятие после настоящего размонтирования
const store = useStore(createFilters);
```

### Экземпляр класса в модели

Модель разбирает объект с прототипом класса в группу полей — методы теряются (в разработке
выводится предупреждение). Храните в модели данные (plain-объекты), а экземпляры — вне модели.

### Асинхронный `setup`

```typescript
// ❌ В разработке — TypeError: созданное после await области не принадлежит, dispose его не снимет
const store = createStore(async () => {
  const user = await api.loadUser();
  return { model: createModel(user) };
});

// ✅ setup синхронный, загрузка идёт внутри без await
const store = createStore(() => {
  const model = createModel({ name: '', loaded: false });
  void api.loadUser().then((user) => model.patch({ ...user, loaded: true }));
  return { model };
});
```

То же для `scope.run(fn)`: промис из `fn` в разработке — ошибка.

### Имя поля из API модели и данные с циклом

Поле с именем `get`, `set`, `patch`, `reset`, `$`, `value`, `peek`, `subscribe`, `brand` и другими
членами API затеняет одноимённый член: `model.get` — значение поля, а не метод, и код приложения,
который зовёт `model.get()`, получит значение поля. В разработке об этом предупреждает консоль.
Форме такое поле не мешает: сборка, проверка, отправка и сброс идут к модели через её узел, а не
через фасад.

Объект с циклом (ссылается сам на себя; DOM-элемент, ref компонента) модель не хранит: создание
модели, снимок и `deepEqual` бросают ошибку — в разработке с путём цикла, в production это
переполнение стека. Держите такие объекты вне модели.

## Ограничения текущей версии

- Набор ключей группы задаёт начальное значение: присваивание полю, которого не было в `initial`,
  бросает ошибку. Словари с динамическими ключами (`Record<id, T>`) держите листом
  (`Map` или объект внутри `signal`).
- Запись массива целиком (`model.$.list.value = [...]`, `set`, `patch`, `reset`) без ключа строки
  пересоздаёт строки: сигналы строк новые, а запись в сохранённую прежнюю строку в разработке
  предупреждает — модель её не видит. Массив, который перезаписывают целиком, объявляйте с ключом:
  `arrayOf(blank, items, { key: 'id' })`.
- Агрегат держит по `computed` на каждую группу и строку поддерева, которое читали: первое чтение
  `model.$` большой модели стоит одного обхода и этой памяти.
- `deferredWritesSettled()` ждёт отложенных записей всех моделей приложения, а не одной: счётчик
  общий на рантайм. Зациклившиеся правила одной модели ожидание не подвешивают: цепочку отложенных
  записей длиннее 1000 раундов, ширящуюся сверх 10 000 записей или продолжающую записи сверх
  общего потолка в 200 000 записей после последней записи приложения ядро обрывает с ошибкой
  (`22-cycle-detection.md`).
- Обработчики `onDeferredWriteError` тоже общие на рантайм: они получают сбои отложенных записей
  всех моделей страницы.

## See also

- `19-reading-values.md` — чтение значений модели и сигналов.
- `20-compute-vs-watch.md` — `computeFrom`/`watchField` против DSL поведения формы.
- `28-submit-and-reset.md` — отправка и сброс формы над моделью.
- `39-overview.md` — карта входов пакета.
