import { useMemo, useState } from 'react';
import { arrayOf, createModel, createStore } from '@reformer/core/model';
import { useStore } from '@reformer/core/react';
import { createTable } from '@reformer/core/table';
import {
  Table,
  TableHeader,
  TableBody,
  TableFooter,
  TableRow,
  TableHead,
  TableCell,
  TableCaption,
  DataGrid,
  type TableColumn,
  type TableSettings,
  type ClientTableSettings,
  type TableQuery,
  type TablePage,
} from '@reformer/ui-kit/table';
import { Badge, Button } from '@reformer/ui-kit';
import type { ComponentDocConfig } from '../types';

/**
 * Table — не поле формы, два уровня. Части Table… — разметка таблицы руками. DataGrid — вид над
 * уровнем таблицы `@reformer/core/table`: страницы у `dataProvider`, строки в памяти (`data`) или
 * готовая таблица из стора (`table`). Своих библиотек у DataGrid нет — состояние держит уровень
 * таблицы ядра; импорт только из `@reformer/ui-kit/table`, как у тяжёлых компонентов кита.
 * Variants — оба уровня и три источника строк, Examples — состояния DataGrid, API — таблица props.
 * Обёртка `<div style>` в render — рамка демо, в `code` её нет.
 */

interface User {
  id: number;
  name: string;
  email: string;
  role: 'Админ' | 'Пользователь' | 'Гость';
}

const ROLES: User['role'][] = ['Админ', 'Пользователь', 'Гость'];
const USERS: User[] = Array.from({ length: 43 }, (_, i) => ({
  id: i + 1,
  name: `Пользователь ${i + 1}`,
  email: `user${i + 1}@example.com`,
  role: ROLES[i % 3],
}));

// Имитация сервера: фильтр, сортировка и страница считаются по массиву в памяти.
function fakeServer({ filters, sorting, pagination }: TableQuery): Promise<TablePage<User>> {
  const query = String(filters.name ?? '').toLowerCase();
  const sort = sorting[0];
  const found = USERS.filter((u) => u.name.toLowerCase().includes(query));
  if (sort) {
    const key = sort.id as keyof User;
    found.sort((a, b) => String(a[key]).localeCompare(String(b[key]), 'ru', { numeric: true }));
    if (sort.desc) found.reverse();
  }
  const start = pagination.pageIndex * pagination.pageSize;
  const page = { rows: found.slice(start, start + pagination.pageSize), total: found.length };
  return new Promise((resolve) => setTimeout(() => resolve(page), 350));
}

const gridSettings: TableSettings<User> = {
  columns: [
    { id: 'id', header: 'ID', accessor: (u) => u.id, sortable: true },
    {
      id: 'name',
      header: 'Имя',
      accessor: (u) => u.name,
      sortable: true,
      filterable: true,
      filterPlaceholder: 'Поиск по имени',
    },
    { id: 'email', header: 'E-mail', accessor: (u) => u.email },
    {
      id: 'role',
      header: 'Роль',
      accessor: (u) => (
        <Badge variant={u.role === 'Админ' ? 'default' : 'secondary'}>{u.role}</Badge>
      ),
      align: 'center',
    },
  ],
  pageSize: 8,
  rowKey: (u) => u.id,
  dataProvider: fakeServer,
};

const selectionSettings: TableSettings<User> = {
  ...gridSettings,
  pageSize: 5,
  selection: 'multiple',
};

// Выбранные строки читает onSelectionChange; с rowKey выбор переживает перелистывание.
function SelectionGrid() {
  const [selected, setSelected] = useState<User[]>([]);
  const settings = useMemo<TableSettings<User>>(
    () => ({ ...selectionSettings, onSelectionChange: ({ rows }) => setSelected(rows) }),
    []
  );
  return (
    <div className="space-y-2">
      <DataGrid settings={settings} />
      <p className="text-sm text-muted-foreground">
        Выбрано: {selected.length > 0 ? selected.map((u) => u.name).join(', ') : 'ничего'}
      </p>
    </div>
  );
}

const emptySettings: TableSettings<User> = {
  columns: gridSettings.columns,
  rowKey: (u) => u.id,
  dataProvider: () => Promise.resolve({ rows: [], total: 0 }),
};

// Первый запрос падает, повтор проходит — чтобы показать блок ошибки и кнопку «Повторить».
function FlakyGrid() {
  const [settings] = useState<TableSettings<User>>(() => {
    let calls = 0;
    return {
      ...gridSettings,
      pageSize: 5,
      dataProvider: (query) => {
        calls += 1;
        if (calls === 1) return Promise.reject(new Error('Сервис временно недоступен'));
        return fakeServer(query);
      },
    };
  });
  return <DataGrid settings={settings} />;
}

// Клиентская таблица из `data`: строки в памяти, грид сортирует, фильтрует и режет на страницы
// сам. В ячейке роли — Badge, поэтому значение для сортировки задаёт `value`.
const clientSettings: ClientTableSettings<User> = {
  data: USERS.slice(0, 12),
  columns: [
    {
      id: 'name',
      header: 'Имя',
      accessor: (u) => u.name,
      sortable: true,
      filterable: true,
      filterPlaceholder: 'Поиск по имени',
    },
    {
      id: 'role',
      header: 'Роль',
      accessor: (u) => (
        <Badge variant={u.role === 'Админ' ? 'default' : 'secondary'}>{u.role}</Badge>
      ),
      value: (u) => u.role,
      sortable: true,
    },
  ],
  pageSize: 5,
  rowKey: (u) => u.id,
};

const blankUser = (): User => ({ id: 0, name: '', email: '', role: 'Гость' });

const modelColumns: TableColumn<User>[] = [
  { id: 'name', header: 'Имя', accessor: (u) => u.name },
  { id: 'email', header: 'E-mail', accessor: (u) => u.email },
  { id: 'role', header: 'Роль', accessor: (u) => u.role },
];

// Таблица уровня над массивом модели: стор держит модель и таблицу, грид только рисует. Правка
// модели — новая строка, правка ячейки формой — сразу видна гриду.
function ModelGrid() {
  const app = useStore(() =>
    createStore(() => {
      const model = createModel({ users: arrayOf(blankUser, USERS.slice(0, 7)) });
      const table = createTable({
        data: model.$.users,
        columns: [
          { id: 'name', sortable: true, filterable: true },
          { id: 'email' },
          { id: 'role', sortable: true },
        ],
        getRowKey: (u) => u.id,
        pageSize: 5,
        selection: 'multiple',
        locale: () => 'ru', // одна коллация на сервере и в браузере
      });
      return { model, table };
    })
  );
  const add = () => {
    const id = app.model.users.length + 1;
    app.model.users.push({ id, name: `Новый ${id}`, email: `new${id}@example.com`, role: 'Гость' });
  };
  return (
    <div className="space-y-2">
      <DataGrid table={app.table} columns={modelColumns} />
      <Button variant="outline" onClick={add}>
        Добавить строку в модель
      </Button>
    </div>
  );
}

export const tableDocConfig: ComponentDocConfig = {
  name: 'Table',
  importFrom: '@reformer/ui-kit/table',
  description:
    'Части Table… для разметки таблицы руками и DataGrid — таблица, которая сама запрашивает страницы данных.',
  variants: [
    {
      id: 'presentational',
      title: 'Разметка из частей',
      description:
        'Table, TableHeader, TableBody, TableFooter, TableRow, TableHead, TableCell, TableCaption — стилизованные теги таблицы. Данные подставляете сами.',
      render: () => (
        <div style={{ width: '100%', maxWidth: 520 }}>
          <Table>
            <TableCaption>Последние платежи</TableCaption>
            <TableHeader>
              <TableRow>
                <TableHead>Счёт</TableHead>
                <TableHead>Статус</TableHead>
                <TableHead className="text-right">Сумма</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              <TableRow>
                <TableCell className="font-medium">INV-001</TableCell>
                <TableCell>Оплачен</TableCell>
                <TableCell className="text-right">2 500 ₽</TableCell>
              </TableRow>
              <TableRow>
                <TableCell className="font-medium">INV-002</TableCell>
                <TableCell>Ожидает</TableCell>
                <TableCell className="text-right">1 200 ₽</TableCell>
              </TableRow>
            </TableBody>
            <TableFooter>
              <TableRow>
                <TableCell colSpan={2}>Итого</TableCell>
                <TableCell className="text-right">3 700 ₽</TableCell>
              </TableRow>
            </TableFooter>
          </Table>
        </div>
      ),
      code: `<Table>
  <TableCaption>Последние платежи</TableCaption>
  <TableHeader>
    <TableRow>
      <TableHead>Счёт</TableHead>
      <TableHead>Статус</TableHead>
      <TableHead className="text-right">Сумма</TableHead>
    </TableRow>
  </TableHeader>
  <TableBody>
    <TableRow>
      <TableCell className="font-medium">INV-001</TableCell>
      <TableCell>Оплачен</TableCell>
      <TableCell className="text-right">2 500 ₽</TableCell>
    </TableRow>
    <TableRow>
      <TableCell className="font-medium">INV-002</TableCell>
      <TableCell>Ожидает</TableCell>
      <TableCell className="text-right">1 200 ₽</TableCell>
    </TableRow>
  </TableBody>
  <TableFooter>
    <TableRow>
      <TableCell colSpan={2}>Итого</TableCell>
      <TableCell className="text-right">3 700 ₽</TableCell>
    </TableRow>
  </TableFooter>
</Table>`,
    },
    {
      id: 'data-grid',
      title: 'DataGrid: страницы и фильтр',
      description:
        'dataProvider получает { filters, sorting, pagination } и возвращает { rows, total }. Ввод в фильтр (запрос — после паузы в наборе, а не на каждую клавишу), щелчок по заголовку ID или Имя и переход по страницам — новый запрос. Блок загрузки виден только до первой страницы, дальше таблица на время запроса приглушается.',
      render: () => (
        <div style={{ width: '100%' }}>
          <DataGrid settings={gridSettings} />
        </div>
      ),
      code: `// Имитация сервера: фильтр, сортировка и страница считаются по массиву в памяти.
function fakeServer({ filters, sorting, pagination }: TableQuery): Promise<TablePage<User>> {
  const query = String(filters.name ?? '').toLowerCase();
  const sort = sorting[0];
  const found = USERS.filter((u) => u.name.toLowerCase().includes(query));
  if (sort) {
    const key = sort.id as keyof User;
    found.sort((a, b) => String(a[key]).localeCompare(String(b[key]), 'ru', { numeric: true }));
    if (sort.desc) found.reverse();
  }
  const start = pagination.pageIndex * pagination.pageSize;
  const page = { rows: found.slice(start, start + pagination.pageSize), total: found.length };
  return new Promise((resolve) => setTimeout(() => resolve(page), 350));
}

const gridSettings: TableSettings<User> = {
  columns: [
    { id: 'id', header: 'ID', accessor: (u) => u.id, sortable: true },
    {
      id: 'name',
      header: 'Имя',
      accessor: (u) => u.name,
      sortable: true,
      filterable: true,
      filterPlaceholder: 'Поиск по имени',
    },
    { id: 'email', header: 'E-mail', accessor: (u) => u.email },
    {
      id: 'role',
      header: 'Роль',
      accessor: (u) => (
        <Badge variant={u.role === 'Админ' ? 'default' : 'secondary'}>{u.role}</Badge>
      ),
      align: 'center',
    },
  ],
  pageSize: 8,
  rowKey: (u) => u.id,
  dataProvider: fakeServer,
};

<DataGrid settings={gridSettings} />`,
    },
    {
      id: 'data-grid-selection',
      title: 'DataGrid: выбор строк',
      description:
        'selection="multiple" добавляет колонку флажков и флажок «выбрать все на странице» в шапке. selection="single" — переключатель на строку. onSelectionChange отдаёт выбранные строки наружу; с rowKey выбор сохраняется при перелистывании.',
      render: () => (
        <div style={{ width: '100%' }}>
          <SelectionGrid />
        </div>
      ),
      code: `function SelectionGrid() {
  const [selected, setSelected] = useState<User[]>([]);
  const settings = useMemo<TableSettings<User>>(
    () => ({
      ...gridSettings, // rowKey: (u) => u.id — без него выбор сбрасывается при смене страницы
      pageSize: 5,
      selection: 'multiple', // 'none' | 'single' | 'multiple'
      onSelectionChange: ({ rows }) => setSelected(rows),
    }),
    []
  );
  return (
    <>
      <DataGrid settings={settings} />
      <p>Выбрано: {selected.length > 0 ? selected.map((u) => u.name).join(', ') : 'ничего'}</p>
    </>
  );
}`,
    },
    {
      id: 'data-grid-model',
      title: 'DataGrid над таблицей уровня',
      description:
        'Таблица уровня из @reformer/core/table над массивом модели живёт в сторе, грид только рисует её: table={app.table}. Сортировка, фильтр и страницы считаются в памяти, правка модели сразу видна гриду. Флажок шапки показывает неопределённое состояние, когда выбрана часть строк страницы.',
      render: () => (
        <div style={{ width: '100%' }}>
          <ModelGrid />
        </div>
      ),
      code: `import { arrayOf, createModel, createStore } from '@reformer/core/model';
import { useStore } from '@reformer/core/react';
import { createTable } from '@reformer/core/table';
import { DataGrid, type TableColumn } from '@reformer/ui-kit/table';

const columns: TableColumn<User>[] = [
  { id: 'name', header: 'Имя', accessor: (u) => u.name },
  { id: 'email', header: 'E-mail', accessor: (u) => u.email },
  { id: 'role', header: 'Роль', accessor: (u) => u.role },
];

function ModelGrid() {
  const app = useStore(() =>
    createStore(() => {
      const model = createModel({ users: arrayOf(blankUser, users) });
      const table = createTable({
        data: model.$.users,
        // Сортируемость и фильтр колонки — у таблицы уровня, отрисовка — у колонок грида.
        columns: [
          { id: 'name', sortable: true, filterable: true },
          { id: 'email' },
          { id: 'role', sortable: true },
        ],
        getRowKey: (u) => u.id,
        pageSize: 5,
        selection: 'multiple',
        locale: () => 'ru', // одна коллация на сервере и в браузере
      });
      return { model, table };
    })
  );
  const add = () => {
    const id = app.model.users.length + 1;
    app.model.users.push({ id, name: \`Новый \${id}\`, email: \`new\${id}@example.com\`, role: 'Гость' });
  };
  return (
    <>
      <DataGrid table={app.table} columns={columns} />
      <Button variant="outline" onClick={add}>Добавить строку в модель</Button>
    </>
  );
}`,
    },
  ],
  examples: [
    {
      id: 'client-data',
      title: 'Строки в памяти: settings.data',
      description:
        'Вместо dataProvider — data: грид сам сортирует, фильтрует и режет строки на страницы, загрузки нет. В ячейке роли — Badge, поэтому сортирует колонку value: (u) => u.role, а не разметка ячейки.',
      render: () => (
        <div style={{ width: '100%' }}>
          <DataGrid settings={clientSettings} />
        </div>
      ),
      code: `const clientSettings: ClientTableSettings<User> = {
  data: users,
  columns: [
    {
      id: 'name',
      header: 'Имя',
      accessor: (u) => u.name,
      sortable: true,
      filterable: true,
      filterPlaceholder: 'Поиск по имени',
    },
    {
      id: 'role',
      header: 'Роль',
      accessor: (u) => (
        <Badge variant={u.role === 'Админ' ? 'default' : 'secondary'}>{u.role}</Badge>
      ),
      value: (u) => u.role, // значение для сортировки и фильтра
      sortable: true,
    },
  ],
  pageSize: 5,
  rowKey: (u) => u.id,
};

<DataGrid settings={clientSettings} />`,
    },
    {
      id: 'empty',
      title: 'Пустой результат',
      description:
        'dataProvider вернул { rows: [], total: 0 }: шапка остаётся, в теле одна строка «Нет данных», пагинации нет.',
      render: () => (
        <div style={{ width: '100%' }}>
          <DataGrid settings={emptySettings} />
        </div>
      ),
      code: `const emptySettings: TableSettings<User> = {
  columns: gridSettings.columns,
  rowKey: (u) => u.id,
  dataProvider: () => Promise.resolve({ rows: [], total: 0 }),
};

<DataGrid settings={emptySettings} />`,
    },
    {
      id: 'error-retry',
      title: 'Ошибка загрузки и повтор',
      description:
        'Первый запрос здесь падает. DataGrid показывает текст ошибки и кнопку «Повторить» — она повторяет запрос с теми же страницей и фильтром.',
      render: () => (
        <div style={{ width: '100%' }}>
          <FlakyGrid />
        </div>
      ),
      code: `// Первый запрос падает, повтор проходит — чтобы показать блок ошибки и кнопку «Повторить».
function FlakyGrid() {
  const [settings] = useState<TableSettings<User>>(() => {
    let calls = 0;
    return {
      ...gridSettings,
      pageSize: 5,
      dataProvider: (query) => {
        calls += 1;
        if (calls === 1) return Promise.reject(new Error('Сервис временно недоступен'));
        return fakeServer(query);
      },
    };
  });
  return <DataGrid settings={settings} />;
}`,
    },
  ],
  props: [
    {
      name: 'Table, TableHeader, …',
      type: "ComponentProps<'table'>, <'thead'>, …",
      description:
        'Части принимают атрибуты своего HTML-тега (colSpan, scope, data-*) и className. Table дополнительно оборачивает <table> в контейнер с горизонтальной прокруткой.',
    },
    {
      name: 'DataGrid.settings',
      type: 'TableSettings<Row> | ClientTableSettings<Row>',
      description:
        'Грид сам создаёт таблицу: колонки, источник строк (dataProvider — серверная таблица, data — клиентская), размер страницы, ключ строки, выбор и колбэк выбора. Либо settings, либо table.',
    },
    {
      name: 'DataGrid.table',
      type: 'Table<Row, string>',
      description:
        'Готовая таблица уровня (createTable из @reformer/core/table) — её создаёт стор приложения. Сортируемость, фильтр, страницы и режим выбора задаёт она; грид только рисует. Либо table, либо settings.',
    },
    {
      name: 'DataGrid.columns',
      type: 'TableColumn<Row>[]',
      description:
        'С table — отрисовка колонок по id. Колонка без пары в таблице (действия) рисуется всегда, колонку, скрытую уровнем, грид не рисует.',
    },
    {
      name: 'DataGrid.onSelectionChange',
      type: '(selection: TableSelection<Row>) => void',
      description: 'С table — выбранные строки после каждого изменения выбора.',
    },
    {
      name: 'DataGrid.className',
      type: 'string',
      description: 'Классы внешнего контейнера (поверх встроенных w-full space-y-3).',
    },
    {
      name: 'settings.dataProvider',
      type: '(query: TableQuery) => Promise<TablePage<Row>>',
      description:
        'Серверная таблица. Получает { filters, pagination: { pageIndex, pageSize }, sorting: { id, desc }[] }, возвращает { rows, total }. Вызывается при монтировании и при каждой смене страницы, фильтра или сортировки. Отказ промиса — блок ошибки с кнопкой «Повторить».',
    },
    {
      name: 'settings.data',
      type: 'readonly Row[]',
      description:
        'Клиентская таблица вместо dataProvider: строки в памяти, грид сам сортирует (по value колонки), фильтрует и режет на страницы. Новый массив — новые строки, сортировка и фильтр остаются.',
    },
    {
      name: 'settings.columns',
      type: 'TableColumn<Row>[]',
      description: 'Обязательный. Колонки слева направо, поля колонки — ниже.',
    },
    {
      name: 'settings.pageSize',
      type: 'number',
      default: '10',
      description:
        'Строк на странице; уходит в query.pagination.pageSize. Смена значения перезапрашивает данные с первой страницы.',
    },
    {
      name: 'settings.rowKey',
      type: '(row: Row) => string | number',
      description:
        'Стабильный ключ строки. С ним выбор переживает перелистывание. Без него ключ — номер строки на странице, и выбор сбрасывается при каждой смене строк (страница, фильтр, сортировка, перезагрузка).',
    },
    {
      name: 'settings.selection',
      type: "'none' | 'single' | 'multiple'",
      default: "'none'",
      description:
        'Колонка выбора: переключатель на строку (single) или флажки с «выбрать все на странице» (multiple).',
    },
    {
      name: 'settings.onSelectionChange',
      type: '(selection: TableSelection<Row>) => void',
      description:
        'Вызывается после каждого изменения выбора, в том числе сброса. selection — { keys, rows }: ключи и сами строки, с rowKey — и выбранные на других страницах.',
    },
    {
      name: 'column.id',
      type: 'string',
      description: 'Обязательный. Уникальный id колонки — ключ в query.filters и query.sorting.',
    },
    {
      name: 'column.header',
      type: 'ReactNode',
      description: 'Обязательный. Заголовок колонки.',
    },
    {
      name: 'column.accessor',
      type: '(row: Row) => ReactNode',
      description: 'Содержимое ячейки: текст, Badge, ссылка. Без него ячейка пустая.',
    },
    {
      name: 'column.value',
      type: '(row: Row) => unknown',
      default: 'row[id]',
      description:
        'Значение для сортировки и фильтра клиентской таблицы из settings.data — когда в ячейке разметка, а сортировать надо по данным. Серверная таблица сортирует сама; с table значение задаёт колонка уровня.',
    },
    {
      name: 'column.sortable',
      type: 'boolean',
      default: 'false',
      description:
        'Кнопка сортировки в заголовке: первый щелчок — по возрастанию, второй — по убыванию, третий снимает сортировку. Направление уходит в query.sorting, у заголовка — aria-sort.',
    },
    {
      name: 'column.filterable',
      type: 'boolean',
      default: 'false',
      description:
        'Текстовое поле фильтра над таблицей. Значение уходит в query.filters[id] после паузы в наборе (filterDelay); смена фильтра возвращает на первую страницу.',
    },
    {
      name: 'column.filterDelay',
      type: 'number',
      default: '300 / 0',
      description:
        'Пауза в миллисекундах между последним нажатием и записью фильтра. По умолчанию у серверной таблицы 300 — запрос не на каждую клавишу, у клиентской 0 — строки фильтруются сразу.',
    },
    {
      name: 'column.filterPlaceholder',
      type: 'string',
      description: 'Подсказка в поле фильтра. По умолчанию — id колонки.',
    },
    {
      name: 'column.filterLabel',
      type: 'string',
      description:
        'Подпись поля фильтра для скринридера. По умолчанию — kit.table.filter с заголовком колонки («Фильтр: Имя»); если header не строка — с id.',
    },
    {
      name: 'column.align',
      type: "'left' | 'center' | 'right'",
      default: "'left'",
      description: 'Выравнивание заголовка и ячеек колонки.',
    },
    {
      name: 'column.className',
      type: 'string',
      description: 'Классы заголовка и ячеек колонки.',
    },
  ],
};
