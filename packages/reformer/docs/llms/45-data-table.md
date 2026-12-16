# Уровень таблицы — createTable, tableLevel

## Purpose

`createTable` из `@reformer/core/table` — уровень UI над моделью: сортировка (в том числе по
нескольким колонкам), фильтры, страницы, видимость колонок и выбор строк — сигналами. Строками
владеет модель (клиентский режим) или провайдер (серверный); таблица владеет только состоянием
вида. `tableLevel(options)` — то же определение на наборе уровня (`47-custom-level.md`): его
собирает приложение или `createLevel` из `@reformer/core/app`, а `createTable(options)` —
это `createLevel(tableLevel(options))`.

- **Клиентский режим** — `data: model.$.users`: фильтр → сортировка → страница на `computed`.
  Правка строки модели (формой, кодом) сразу видна таблице. `row.model` — под-модель строки.
- **Серверный режим** — `dataProvider(query, { signal })`: загрузка страницы — часть уровня
  таблицы (`resourceLevel.setup`, имя `page`). Одно действие пользователя — один вызов
  провайдера, устаревший запрос отменяется, перезагрузку видит трассировка (`page.reload`).
- Новый фильтр и новый размер страницы возвращают на первую страницу; строк стало меньше —
  номер страницы не дальше последней; пропавшие строки уходят из выбора.
- Номер страницы ограничивается, только когда число строк известно: в серверном режиме — после
  ответа на те же фильтры, в клиентском — на непустом массиве. Страница из адреса переживает
  загрузку данных; до того `setPage` и `nextPage` верхней границы не знают, и `pageIndex` может
  быть дальше `pageCount - 1` — свой вид сверяет их сам (`DataGrid` при одной странице пейджер не
  показывает).
- Серверный режим: страница за пределами данных стоит не больше одного лишнего запроса. На первой
  загрузке числа строк нет — запрос страницы из адреса, затем последней (`[7]` → `[2]`). Когда
  число строк для тех же фильтров известно, страница за последней в запрос не идёт: запрос сразу
  за последней (`[2]`), а если она уже показана — запроса нет. Цена: набор на сервере вырос после
  ответа — переход на страницу, которая теперь есть, ограничится по прежнему числу строк, пока
  следующий ответ (`table.reload()`, новый запрос) не принесёт новое.
- Вид — `<DataGrid table={…} columns={…}>` из `@reformer/ui-kit/table` или своя разметка.
- Наружу — только чтение: `pageIndex`, `sorting`, `filters`, `selection.keys` и статусы меняют
  команды таблицы или запись в привязанные поля `state`. Команды — команды уровня: в приложении
  их видит трассировка (`columns.name.setFilter`, `setPage`, `select` …).
- `setup` уровня чистый: в привязанные поля не пишет и запросов не шлёт. Первая страница
  серверного режима запрашивается в `onLoad` (на сервере — до снимка), привязанная страница за
  последней становится последней в `onStart`. Вне приложения `createTable` стартует сразу —
  поведение то же, что раньше.
- Состояние вида — в снимке SSR: сортировка, фильтры, страница, размер страницы, выбор и скрытые
  колонки; в серверном режиме — и загруженная страница с её запросом (`page.state`,
  `page.request`): после гидратации тот же запрос не повторяется, новый — запрашивается.
  Привязанное к полю модели в снимок уровня не идёт: его источник — модель. Правила
  таблицы гидратацию пропускают, а фильтр и страница, записанные в одном `batch` (восстановление
  из адреса), страницу не сбрасывают.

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
table.row(key); // строка страницы по ключу — реактивно внутри computed
await table.settled(); // страница пришла (серверный режим); клиентский — сразу

tableLevel(options); // спецификация для приложения и createLevel
tableLevel.with({ language: LanguageToken }, ({ language }) => options); // опции по зависимостям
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

DataGrid читает лицо таблицы через `useLevel`, а выбор, сортировку колонки и фильтр — их
компоненты: смена выбора перерисовывает только строку. Строки в памяти без своего стора —
`<DataGrid settings={{ data: rows, columns }}>`, значение колонки для сортировки — `value`.

### Своя разметка на useLevel

```tsx
import { memo } from 'react';
import { useLevel } from '@reformer/core/react';
import type { Table, TableColumnFace, TableRow } from '@reformer/core/table';

function UsersTable({ table }: { table: Table<User, 'name' | 'role'> }) {
  // Лицо таблицы — одним вызовом: перерисовка при смене строк и страницы, не выбора.
  const { rows, pageIndex, pageCount } = useLevel(table);
  return (
    <table>
      <thead>
        <tr>
          <SortHeader column={table.columns.name}>Имя</SortHeader>
          <th>Роль</th>
        </tr>
      </thead>
      <tbody>
        {rows.map((row) => (
          <UserRow key={row.key} row={row} />
        ))}
      </tbody>
      <caption>
        {pageIndex + 1} / {pageCount}
      </caption>
    </table>
  );
}

// Вложенное лицо — своим вызовом: смена выбора перерисовывает только эту строку.
const UserRow = memo(function UserRow({ row }: { row: TableRow<User> }) {
  const { selected } = useLevel(row);
  return (
    <tr>
      <td>
        <input type="checkbox" checked={selected} onChange={() => row.toggle()} />
        {row.value.name}
      </td>
      <td>{row.value.role}</td>
    </tr>
  );
});

function SortHeader({ column, children }: { column: TableColumnFace; children: ReactNode }) {
  const { sort } = useLevel(column); // 'asc' | 'desc' | null — своей копии сортировки нет
  return (
    <th aria-sort={sort === null ? undefined : sort === 'asc' ? 'ascending' : 'descending'}>
      <button onClick={(e) => column.toggleSort({ multi: e.shiftKey })}>{children}</button>
    </th>
  );
}
```

### Страница таблицы в адресе

```typescript
const pageIndex = signal(Number(new URLSearchParams(location.search).get('page') ?? 0));
const table = createTable({ dataProvider, columns, state: { pageIndex } });
// Страница из адреса не обрезается до первого ответа: число строк ещё неизвестно. Позже запись
// страницы за последней (переход по адресу) ограничивается сразу — запрос идёт за последней.
// Клиентский режим — так же: пока массив модели пуст (данные грузятся), страница на месте;
// пришли строки — номер страницы не дальше последней.
```

### Таблица на наборе уровня и SSR

```typescript
import { createLevel } from '@reformer/core/app';
import { tableLevel } from '@reformer/core/table';

// Сервер: первая страница запрашивается сразу, settled() ждёт ответа.
const orders = createLevel(tableLevel({ dataProvider, columns, getRowKey: (o) => o.id }), {
  env: { ssr: true },
});
await orders.settled();

// Клиентская сортировка на сервере — с языком: коллация рантайма на сервере и в браузере
// разная, без locale порядок строк после гидратации может разойтись (в разработке —
// предупреждение).
const users = createLevel(
  tableLevel({ data: model.$.users, columns, getRowKey: (u) => u.id, locale: () => 'ru' })
);
```

Приложение собирает `tableLevel(…)` само: `setup` на сервере и на клиенте одинаковый, снимок
переносит состояние вида, а `onStart` уровня работает только в браузере после монтирования.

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

### Выбор строк в компоненте всей таблицы

```tsx
// ❌ const keys = useLevel(table.selection).keys в компоненте таблицы — смена выбора
//    перерисовывает все строки
// ✅ const { selected } = useLevel(row) в компоненте строки — перерисуется только она
```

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
// ✅ createTable({ data: model.$.rows, … }) — у строк-объектов массива модели свой ключ; чтобы он
//    пережил перезапись массива с сервера, объявите массив с ключом: arrayOf(blank, rows, { key: 'id' })
```

### Запись в сигналы лица

```typescript
// ❌ table.pageIndex.value = 2 — только чтение: TypeError, мимо правил и трассировки
// ✅ table.setPage(2) — команда; или state: { pageIndex: model.$.page } и запись в поле модели
```

### Одинаковые ключи строк

```typescript
// ❌ getRowKey: (row) => row.group — у разных строк один ключ: выбор и лицо строки общие
//    (в разработке — предупреждение в консоли)
// ✅ getRowKey: (row) => row.id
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
- Строки серверной страницы в снимке SSR — данные провайдера как есть: они должны переживать
  сериализацию снимка.

## See also

- `41-resource.md`, `46-cross-level-rules.md`, `47-custom-level.md`.
