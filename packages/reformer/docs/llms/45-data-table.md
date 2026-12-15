# Уровень таблицы — createTable

## Purpose

`createTable` из `@reformer/core/table` — уровень UI над моделью: сортировка (в том числе по
нескольким колонкам), фильтры, страницы, видимость колонок и выбор строк — сигналами. Строками
владеет модель (клиентский режим) или провайдер (серверный); таблица владеет только состоянием
вида.

- **Клиентский режим** — `data: model.$.users`: фильтр → сортировка → страница на `computed`.
  Правка строки модели (формой, кодом) сразу видна таблице. `row.model` — под-модель строки.
- **Серверный режим** — `dataProvider(query, { signal })` поверх `resource()`: одно действие
  пользователя — один вызов провайдера, устаревший запрос отменяется.
- Новый фильтр и новый размер страницы возвращают на первую страницу; строк стало меньше —
  номер страницы не дальше последней; пропавшие строки уходят из выбора.
- Номер страницы ограничивается, только когда число строк известно: в серверном режиме — после
  ответа, в клиентском — на непустом массиве. Страница из адреса переживает загрузку данных; до
  того `setPage` и `nextPage` верхней границы не знают, и `pageIndex` может быть дальше
  `pageCount - 1` — свой вид сверяет их сам (`DataGrid` при одной странице пейджер не показывает).
- Вид — `<DataGrid table={…} columns={…}>` из `@reformer/ui-kit/table` или своя разметка.

## API

```typescript
createTable({
  columns: [{ id, value?, sortable?, filterable?, compare?, match?, filter?, initialFilter?, visible?, meta? }],
  // filter — привязка фильтра колонки к сигналу (полю модели), как поля state
  data: model.$.rows | signal | array, // или dataProvider: (query, { signal }) => Promise<{ rows, total }>
  getRowKey?: (row) => string | number, // без него — ключ под-модели строки или индекс
  pageSize?: number, // 10
  selection?: 'none' | 'single' | 'multiple',
  multiSort?: boolean, // true
  locale?: () => string | undefined, // коллация клиентской сортировки
  state?: { sorting?, filters?, pageIndex?, pageSize?, selected?, hidden? }, // привязка к модели
  enabled?: () => boolean, // серверный режим
});

table.columns.name; // sort, sortIndex, filter, visible, toggleSort({ multi }), setSort, setFilter, setVisible
table.rows; // строки страницы: key, value, model, selected, select, toggle
table.selection; // keys, rows, allOnPage, someOnPage, toggleAllOnPage, clear
table.query; // { filters, pagination, sorting } — ключ загрузки и источник для адреса
```

## Examples

### Клиентская таблица над моделью

```typescript
const app = createStore(() => {
  const model = createModel({ users: arrayOf(blankUser, users) });
  const table = createTable({
    data: model.$.users,
    columns: [
      { id: 'name', sortable: true, filterable: true },
      { id: 'role', sortable: true },
    ],
    getRowKey: (u) => u.id,
    selection: 'multiple',
  });
  return { model, table };
});

app.table.columns.name.toggleSort(); // по имени
app.table.columns.name.setFilter('ив'); // и на первую страницу
```

### DataGrid над таблицей

```tsx
<DataGrid
  table={app.table}
  columns={[
    { id: 'name', header: 'Имя', accessor: (u) => u.name },
    { id: 'role', header: 'Роль', accessor: (u) => u.role },
  ]}
/>
```

### Страница таблицы в адресе

```typescript
const pageIndex = signal(Number(new URLSearchParams(location.search).get('page') ?? 0));
const table = createTable({ dataProvider, columns, state: { pageIndex } });
// Страница из адреса не обрезается до первого ответа: число строк ещё неизвестно.
// Клиентский режим — так же: пока массив модели пуст (данные грузятся), страница на месте;
// пришли строки — номер страницы не дальше последней.
```

### Фильтр колонки в поле модели

```typescript
const app = createStore(() => {
  const model = createModel({
    search: { name: '', roles: [] as string[] },
    users: arrayOf(blankUser, users),
  });
  const table = createTable({
    data: model.$.users,
    columns: [
      { id: 'name', filterable: true, filter: model.$.search.name },
      { id: 'role', filterable: true, filter: model.$.search.roles }, // список: значение из него
    ],
    getRowKey: (u) => u.id,
  });
  return { model, table };
});

app.model.search.name = 'ив'; // поле поиска формы или адрес: фильтр и первая страница
app.table.columns.name.setFilter('ан'); // пишет в model.search.name
app.table.columns.name.clearFilter(); // '' — строковое поле остаётся строкой
app.table.columns.role.setFilter(['admin']); // пишет в model.search.roles
app.table.clearFilters(); // roles — [], список остаётся списком; прочим значениям — null
```

Фильтр привязанной колонки — значение сигнала: `initialFilter` и ключ колонки в `state.filters`
не читаются, `table.filters` и `table.query.filters` объединяют карту и привязанные колонки.
Пустое значение привязки (`''`, `null`, `[]`) — фильтра нет: пустой список строк не прячет.

## Anti-patterns

### Сброс страницы эффектом после смены фильтра

```typescript
// ❌ watchField(filters, () => table.setPage(0)) — два запроса: с фильтром и со сбросом
// ✅ column.setFilter(value) — фильтр и первая страница в одной записи, один запрос
```

### Выбор строк без ключа

```typescript
// ❌ createTable({ data: rows, columns, selection: 'multiple' }) — ключ строки — индекс: после
//    вставки или удаления выбор переходит на другие строки, на сервере — сбрасывается на каждой
//    загрузке. В разработке — предупреждение в консоли.
// ✅ createTable({ data: rows, columns, selection: 'multiple', getRowKey: (row) => row.id })
// ✅ createTable({ data: model.$.rows, … }) — у строк-объектов массива модели свой ключ
```

### Копия строк в состоянии таблицы

```typescript
// ❌ createTable({ data: model.users.toArray() }) — снимок, правки модели не видны
// ✅ createTable({ data: model.$.users }) — сигнал массива
```

## Ограничения текущей версии

- Состав колонок фиксируется при создании, как ключи модели.
- Редактирование в таблице — позже, отдельным сабпатом `@reformer/core/table/edit`. Шов для него
  уже есть: `row.model` (под-модель строки), `meta` колонки и внутренний реестр расширений
  таблицы — состояние слоя живёт рядом с таблицей и снимается вместе с ней.
- Клиентский режим пересчитывает снимок массива при правке ячейки — для больших наборов серверный.

## See also

- `41-resource.md`, `46-cross-level-rules.md`.
