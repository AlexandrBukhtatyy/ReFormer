---
title: Таблица
description: Уровень таблицы @reformer/core/table — сортировка, фильтры, страницы, видимость колонок и выбор строк сигналами; строки из массива модели или с сервера, привязка состояния к полям модели и адресу, состояние вида в снимке SSR.
# Приложение (createApp) не опубликовано до утверждения контракта: страница собирается, но
# в продакшене её нет в меню, sitemap и поиске. Публикация — убрать пометку.
unlisted: true
---

# Таблица: tableLevel

`tableLevel` из `@reformer/core/table` — состояние таблицы уровнем [приложения](../app.mdx):
сортировка, в том числе по нескольким колонкам, фильтры, страницы, видимость колонок и выбор строк —
сигналами. Строками владеет модель (клиентский режим) или провайдер (серверный), таблица владеет
только состоянием вида. Рисует таблицу `DataGrid` кита или своя разметка. Вне приложения тот же
уровень даёт `createTable(options)`.

## Когда нужно

- Список с сортировкой, фильтром по колонке, страницами и выбором строк.
- Строки — массив модели приложения, и правка строки формой сразу видна в таблице.
- Строки приходят с сервера страницами, а страница и фильтр живут в адресе.

## Пример

```typescript
import { createApp } from '@reformer/core/app';
import { languageLevel } from '@reformer/core/language';
import { arrayOf } from '@reformer/core/model';
import { browserHistory, codecs, routerLevel } from '@reformer/core/router';
import { tableLevel } from '@reformer/core/table';

createApp({
  model: {
    filters: { page: 0, name: '' },
    users: arrayOf(null, [] as User[], { key: 'id' }),
  },
  levels: (model) => ({
    language: languageLevel({ load, supported: ['ru', 'en'] }),
    router: routerLevel({ routes, history: browserHistory() }),
    // Клиентский режим: строки — массив модели.
    users: tableLevel.with({ language: languageLevel }, ({ language }) => ({
      data: model.$.users,
      columns: [
        { id: 'name', sortable: true, filterable: true, filter: model.$.filters.name },
        { id: 'role', sortable: true },
      ],
      getRowKey: (user) => user.id,
      selection: 'multiple',
      state: { pageIndex: model.$.filters.page },
      locale: () => language.code.value, // сортировка по правилам языка приложения
    })),
    // Серверный режим: сортирует, фильтрует и режет на страницы провайдер.
    orders: tableLevel({
      dataProvider: (query, { signal }) => api.orders(query, { signal }), // { rows, total }
      columns: [
        { id: 'number', sortable: true },
        { id: 'customer', filterable: true },
      ],
      getRowKey: (order) => order.id,
      pageSize: 20,
    }),
  }),
  rules: (app) => {
    // Страница и фильтр — в адресе: ?page=2&name=ан переживают перезагрузку и «назад».
    app.router.bindQuery('page', app.model.$.filters.page, codecs.int, { default: 0 });
    app.router.bindQuery('name', app.model.$.filters.name, codecs.string, { default: '' });
  },
});

app.users.columns.name.toggleSort(); // по возрастанию → по убыванию → без сортировки
app.users.columns.name.setFilter('ан'); // пишет в model.filters.name, страница — первая
app.users.setPage(2); // пишет в model.filters.page, в адресе — ?page=2
```

```tsx
import { useApp } from '@reformer/core/react';
import { DataGrid } from '@reformer/ui-kit/table';

function UsersPage() {
  const { users } = useApp();
  return (
    <DataGrid
      table={users}
      columns={[
        { id: 'name', header: 'Имя', accessor: (user) => user.name },
        { id: 'role', header: 'Роль', accessor: (user) => user.role },
      ]}
    />
  );
}
```

| Лицо                     | Что это                                                               |
| ------------------------ | --------------------------------------------------------------------- |
| `rows`, `row(key)`       | строки страницы: `key`, `value`, `model`, `selected`, `toggle`        |
| `columns.<id>`           | колонка: `sort`, `filter`, `toggleSort`, `setFilter`, `setVisible`    |
| `sorting`, `filters`     | сортировка и фильтры; меняют их команды или привязанные поля          |
| `pageIndex`, `pageCount` | страница с нуля и число страниц; ещё `pageSize`, `total`              |
| `setPage`, `setPageSize` | команды; ещё `nextPage`, `prevPage`, `setSorting`, `clearFilters`     |
| `selection`              | `keys`, `rows`, `allOnPage`, `someOnPage`, `toggleAllOnPage`, `clear` |
| `query`                  | запрос страницы: `{ filters, pagination, sorting }`                   |
| `status`, `error`        | загрузка страницы, ещё `refreshing`; в клиентском режиме — `ready`    |
| `reload`, `settled`      | перезапросить страницу; дождаться её                                  |

- **Клиентский режим** — `data: model.$.rows`: фильтр, сортировка и страница считаются в
  `computed`. Правка строки модели видна таблице сразу, `row.model` — под-модель строки.
- **Серверный режим** — `dataProvider(query, { signal })` отдаёт `{ rows, total }`. Одно действие
  пользователя — один вызов, устаревший запрос отменяется через `signal`. Загрузка страницы — это
  [`resourceLevel`](./resource.md) внутри уровня таблицы, `enabled` откладывает запросы.
- **Страница.** Новый фильтр и новый размер страницы возвращают на первую страницу; строк стало
  меньше — номер не дальше последней; пропавшие строки уходят из выбора. Пока число строк
  неизвестно, страница из адреса не обрезается.
- **Ключ строки** — `getRowKey`. Без него над массивом модели ключ берётся у под-модели строки,
  иначе ключ — индекс. Выбор держится за ключ и переживает сортировку и страницы.
- **Привязки** — `state: { sorting, filters, pageIndex, pageSize, selected, hidden }` и `filter`
  колонки. Команды пишут в поля модели, запись в поле меняет таблицу. Связь полей с адресом —
  `router.bindQuery` [маршрутизатора](./router.md): восстановление из адреса страницу не сбрасывает.
- **Язык** — `locale`, коллация клиентской сортировки. Реактивна: смена языка пересортирует строки.
- **SSR.** Сортировка, фильтры, страница, размер страницы, выбор и скрытые колонки — в снимке, а в
  серверном режиме — и загруженная страница с её запросом: после гидратации тот же запрос не
  повторяется. Привязанное к полям модели приходит с моделью.
- **Вид** — `DataGrid` из `@reformer/ui-kit/table` ([Table кита](../ui-kit/table.mdx)) или своя
  разметка на `useLevel`. Строку читайте своим `useLevel(row)`: смена выбора перерисует только её.

## Подводные камни

- **Выбор строк без ключа.** Ключ-индекс после вставки или удаления переносит выбор на другие
  строки, на сервере выбор сбрасывается на каждой загрузке. В разработке — предупреждение.
- **Сброс страницы эффектом после смены фильтра.** Два запроса — с фильтром и со сбросом. Берите
  `column.setFilter(value)`: фильтр и первая страница — одна запись.
- **Запись в сигналы лица.** `table.pageIndex.value = 2` бросает `TypeError`. Команда
  `table.setPage(2)` или запись в привязанное поле модели.
- **Копия строк.** `data: model.users.toArray()` — снимок, правки модели таблица не увидит. Берите
  сигнал массива `model.$.users`.
- **Клиентская сортировка на сервере без `locale`.** Коллация рантайма на сервере и в браузере
  разная, и порядок строк после гидратации расходится.
- **Ограничения версии.** Состав колонок фиксируется при создании. Редактирования в таблице пока
  нет. Клиентский режим пересчитывает цепочку при правке ячейки — большие наборы держите в
  серверном ([подробно](./pitfalls.md#уровни)).

## См. также

- Рецепт [45-data-table](https://github.com/AlexandrBukhtatyy/ReFormer/blob/main/packages/reformer/docs/llms/45-data-table.md)
  — своя разметка, фильтр-список, SSR и границы страницы.
- [Table кита](../ui-kit/table.mdx) — `DataGrid` и части таблицы.
- [Загрузка данных](./resource.md) — на ней стоит серверный режим.
- [Маршрутизатор](./router.md) — `bindQuery` и кодеки адреса.
- [Справочник API: table](/docs/api/table).
