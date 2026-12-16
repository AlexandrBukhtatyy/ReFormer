## 18. ARRAY OPERATIONS

Массивы объектов — model-owned. Мутации делаются через `ModelArray` (`model.arrayField`) либо через
ноду формы `FormArray` (`form.items`) — она данными не владеет и передаёт мутацию в массив модели;
рендер — через ноду формы (`form.items.map` / `.at` / `.keyAt`).

### Array Access

```typescript
// Через ModelArray (данные)
model.items.at(0);              // FormModel<Item> | undefined (под-модель элемента)
model.items.map((item, i) => item.name);  // item — FormModel<Item>
model.items.length;             // реактивная длина
model.items.toArray();          // снимок значений

// Через ноду формы (рендер / доступ к нодам полей)
form.items.at(0);               // FormGroup<Item> | undefined
form.items.map((item, i) => …); // item — FormGroup<Item>
form.items.length;              // число строк (число, не сигнал; в эффекте подписывает)
form.items.keyAt(0);            // стабильный ключ строки — не меняется при move/swap
```

### Array Methods

```typescript
// на модели
model.items.push({ name: '', price: 0 });        // добавить в конец (ПЛОСКИЕ значения!)
model.items.push();                              // по шаблону arrayOf(blank)
model.items.insertAt(0, { name: '', price: 0 }); // вставить по индексу 0…length; за концом — RangeError
model.items.removeAt(index);                     // удалить по индексу; нет такого — ничего
model.items.move(fromIndex, toIndex);            // переместить; индекс за концом — RangeError
model.items.swap(a, b);                          // поменять местами
model.items.clear();                             // очистить

// на ноде формы — те же мутации (вставка называется insert)
form.items.push();
form.items.insert(0, { name: '', price: 0 });
form.items.removeAt(index);
form.items.move(fromIndex, toIndex);
form.items.swap(a, b);
form.items.clear();
```

Формы строк держатся за под-модели элементов: после `move` / `swap` строка остаётся той же нодой
со своими `touched` и замечаниями.

Разница между путями — в `dirty`. Мутация через ноду, которая поменяла состав строк (в том числе
перестановка), делает массив и форму изменёнными (`form.items.dirty`), снимает это `reset`. Запись в
модель — нет, как и у поля: загрузка данных форму не «пачкает». Кнопки добавления и удаления в
интерфейсе — через ноду.

> **push принимает ПЛОСКИЕ значения** (`{ name, price }`), а НЕ FieldConfig-шаблон
> (`{ value, component }`). У массива с шаблоном `arrayOf` переданный объект накладывается на
> шаблон: недостающие ключи берутся из него (так `add({ type })` из cdk даёт полный элемент). Component/componentProps берутся из `item`-фабрики схемы.
> Передача FieldConfig-объектов сломает рендер (`[object Object]` в инпутах).

Стоимость: `push` дописывает строку без копии массива, а `insertAt`, `removeAt`, `move` и `swap`
пересчитывают пути только у сдвинутых строк — вставка у конца длинного списка не обходит весь
список.

### Запись массива целиком — ключ строки

Массив, который перезаписывают целиком — загрузка с сервера, опрос API, гидратация, шаг отмены, —
объявляйте с ключом строки: `arrayOf(blank, items, { key: 'id' })` или
`{ key: (row) => row.id }`.

```typescript
const blankUser = (): User => ({ id: 0, name: '', role: 'viewer' });
const model = createModel<{ users: User[] }>({ users: arrayOf(blankUser, [], { key: 'id' }) });

model.$.users.value = await api.loadUsers(); // set, patch и reset — так же
const anna = model.users.at(0);
form.users.at(0)?.name.markAsTouched();

model.$.users.value = await api.loadUsers(); // строка с тем же id — тот же узел
model.users.at(0) === anna; // true, если Анна осталась первой
```

- Строка, ключ которой уже есть в массиве, остаётся прежним узлом: те же сигналы
  (`model.$.users[i].name`), под-модель, форма строки (`touched`, замечания), `form.users.keyAt(i)`
  и ключ строки таблицы. В ней пишутся только отличающиеся значения, производные поля (цели
  `compute`) не затираются.
- Строки с новым ключом собираются заново, строки, ключа которых нет в новом значении, снимаются.
  Строки с одинаковым ключом сопоставляются по порядку. Строка, у которой сменился набор полей или
  вид поля (было `null`, стал объект), тоже собирается заново.
- Загрузка как новая точка отсчёта — запись и `model.captureInitial()`. Снимок переснимается и у
  строк, которые сверка оставила прежними: сброс поля строки (`form.users.at(0)?.name.reset()`),
  под-модели строки (`model.users.at(0).reset()`) и `model.reset()` возвращают загруженное.
- Ключ берётся из значения строки и сравнивается как ключ `Map`: строка или число. Составной ключ —
  строкой: `` (rate) => `${rate.from}:${rate.to}` ``. Ключ-объект сравнивается по ссылке: строка из
  новой загрузки прежнюю не найдёт и соберётся заново — в разработке об этом предупреждает консоль.
- Без ключа запись массива собирает все строки заново: сигналы строк новые, формы строк и ключи
  `keyAt` — тоже.
- С ключом и без запись того же состава и значений подписчиков не уведомляет: опрос API, вернувший
  те же данные, не перерисовывает список.
- Массив без шаблона, но с ключом, — `arrayOf(null, items, { key })`. Вложенный массив, объявленный
  с ключом в шаблоне строки, сверяет свои строки так же.
- `form.users.setValue(rows)` и сброс формы строят строки заново — состояние строк сбрасывается.
  Загрузка данных, которая должна сохранить строки, — запись в модель.

### Запись в снятую строку

Строка, которую удалили (`removeAt`, `clear`) или заменила запись массива целиком, от модели
отсоединена: её сигналы живы, но `get()`, `model.$`, `isDirty` и сохранение их больше не видят. В
разработке запись в такую строку даёт предупреждение в консоли. Держите не саму строку, а её индекс
или ключ, и берите строку из массива заново.

```typescript
// ❌ сохранённая строка после перезаписи массива без ключа
const first = model.users.at(0);
model.$.users.value = await api.loadUsers();
first.name = 'Анна'; // в разработке — предупреждение: модель эту запись не видит

// ✅ строка берётся заново — или массив объявлен с ключом
model.users.at(0).name = 'Анна';
```

### Rendering Arrays

```tsx
import { useArrayLength } from '@reformer/core/react';

function ItemsList({ form }: { form: FormGroup<MyForm> }) {
  const length = useArrayLength(form.items);

  return (
    <div>
      {form.items.map((item, index) => (
        <div key={form.items.keyAt(index)}>
          <FormField control={item.name} />
          <FormField control={item.price} />
          <button onClick={() => form.items.removeAt(index)}>Remove</button>
        </div>
      ))}
      {length === 0 && <p>No items yet</p>}
      <button onClick={() => form.items.push({ name: '', price: 0 })}>Add Item</button>
    </div>
  );
}
```

> В монорепо используется `FieldArraySection` из `@reformer/ui-kit`: `control={form.items}`,
> `itemComponent`, add/remove/reorder из коробки; шаблон новой строки — `arrayOf(blank)` в модели.
> См. `find_recipe(topic="field-array")`.

### Per-item behavior — applyEach

Чтобы применить поведение к КАЖДОМУ элементу (реагируя на add/remove), используй `applyEach`:

```typescript
import { defineFormBehavior, applyEach, compute } from '@reformer/core/behaviors';

const behavior = defineFormBehavior<MyForm>(({ model }) => {
  applyEach(
    model.$.items,
    defineFormBehavior<Item>(({ model: row }) => {
      compute(row.$.lineTotal, () => row.qty * row.price); // per-row value-op
    })
  );
});
```

### Вложенные области — массив в группе и в строке массива

Узел `{ model: model.$.<массив>, item }` и операторы `applyEach` / `apply` / `enableWhen` работают на любой глубине:
цель оператора — **ручка** `model.$.…`, под-модель и нода находятся по её идентичности, а не по
пути.

```typescript
const phoneBehavior = defineFormBehavior<Phone>(({ model: phone }) => {
  enableWhen(phone.$.number, () => phone.primary);
});

const contactBehavior = defineFormBehavior<Contact>(({ model: contact }) => {
  applyEach(contact.$.phones, phoneBehavior); // массив внутри строки
  enableWhen(contact.$.address, () => contact.quantity > 0); // группа внутри строки
  apply(contact.$.address, addressBehavior); // под-схема получает настоящую под-модель
});

const behavior = defineFormBehavior<MyForm>(({ model }) => {
  applyEach(model.$.contacts, contactBehavior);
});
```

Ручка → value-фасад: `modelOf(model.$.address)` — под-модель (`get` / `set` / `patch`),
`modelOf(model.$.phones)` — фасад массива (`push` / `removeAt` / `at`). Нода формы по ручке —
`getNodeForSignal(model.$.address)`.

### Aggregate write — aggregateInto

Агрегатная запись в строки (например, «последняя строка = 100 − Σ остальных»):

```typescript
import { aggregateInto } from '@reformer/core/behaviors';

aggregateInto(model.$.rows, (rows) => {
  const n = rows.length;
  if (n === 0) return [];
  const others = rows.slice(0, n - 1).reduce((s, r) => s + r.percent, 0);
  return [{ index: n - 1, patch: { percent: 100 - others } }]; // derive должна сходиться
});
```

### Array Cross-Validation

Правило над всем массивом — оператор `cross(sig, check)` из аргумента схемы валидации: `check`
получает снимок модели, ошибка вешается на скалярное поле-носитель `sig`. Правила строк —
`applyEach(model.$.<массив>, схема строки)`.

```typescript
import { defineValidation } from '@reformer/core/validation';
import type { ValidationIssue } from '@reformer/core';

const percentagesSumTo100 = (form: MyForm): ValidationIssue | null => {
  const total = form.items.reduce((sum, item) => sum + (item.percentage || 0), 0);
  return Math.abs(total - 100) > 0.01
    ? { code: 'items.percentTotal', params: { total } } // текст кода — в словаре формы
    : null;
};

const itemsRules = defineValidation<MyForm>(({ model, cross }) => {
  cross(model.$.totalPercent, percentagesSumTo100); // носитель — скалярное поле формы
});
```
