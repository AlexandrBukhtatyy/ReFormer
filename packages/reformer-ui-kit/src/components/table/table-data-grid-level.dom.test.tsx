// @vitest-environment happy-dom
/**
 * DataGrid как вид над уровнем таблицы.
 *
 * Режим `table`: грид рисует таблицу из стора приложения — клиентскую над массивом модели. Правка
 * модели (формой, кодом) сразу видна гриду, сортировка и фильтр идут в памяти, видимость колонок
 * задаёт уровень. Подписки — по частям: смена выбора перерисовывает только затронутые строки,
 * флажок шапки знает неопределённое состояние, направление сортировки — из колонки уровня.
 * Режим `settings`: устаревший запрос отменяется через `AbortSignal`, поле фильтра серверной
 * таблицы пишет после паузы, клиентская таблица из `data` сортирует и фильтрует по значению
 * колонки.
 *
 * Без глобалов vitest автоочистки testing-library нет — снимаем отрисовку сами (`afterEach`).
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { createApp } from '@reformer/core/app';
import { arrayOf, createModel, createStore } from '@reformer/core/model';
import { createTable, tableLevel } from '@reformer/core/table';
import { DataGrid, type TableColumn, type TableQuery } from './index';

afterEach(cleanup);

interface User {
  id: number;
  name: string;
  role: string;
}

const USERS: User[] = [
  { id: 1, name: 'Иван', role: 'admin' },
  { id: 2, name: 'анна', role: 'user' },
  { id: 3, name: 'Борис', role: 'user' },
];

const COLUMNS: TableColumn<User>[] = [
  { id: 'name', header: 'Имя', accessor: (u) => u.name },
  { id: 'role', header: 'Роль', accessor: (u) => u.role },
  { id: 'actions', header: 'Действия', accessor: (u) => `#${u.id}` },
];

function usersStore() {
  return createStore(() => {
    const model = createModel({
      users: arrayOf((): User => ({ id: 0, name: '', role: 'user' }), USERS),
    });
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
}

const bodyNames = () =>
  screen
    .getAllByRole('row')
    .slice(1)
    .map((row) => within(row).getAllByRole('cell')[1]!.textContent);

describe('DataGrid — режим table (клиентская таблица над моделью)', () => {
  it('рисует строки модели, колонка без пары в таблице — всегда', () => {
    const app = usersStore();
    render(<DataGrid table={app.table} columns={COLUMNS} />);
    expect(bodyNames()).toEqual(['Иван', 'анна', 'Борис']);
    expect(screen.getByText('#2')).toBeTruthy();
    app.dispose();
  });

  it('клик по заголовку сортирует в памяти; фильтр тулбара фильтрует', () => {
    const app = usersStore();
    render(<DataGrid table={app.table} columns={COLUMNS} />);
    fireEvent.click(screen.getByRole('button', { name: /Имя/ }));
    expect(bodyNames()).toEqual(['анна', 'Борис', 'Иван']);
    expect(screen.getByRole('columnheader', { name: /Имя/ }).getAttribute('aria-sort')).toBe(
      'ascending'
    );
    // Роль сортируема в уровне, но в тулбаре фильтра у неё нет: фильтр — только у name.
    fireEvent.change(screen.getByRole('textbox', { name: 'Filter: Имя' }), {
      target: { value: 'нн' },
    });
    expect(bodyNames()).toEqual(['анна']);
    app.dispose();
  });

  it('правка модели сразу видна гриду', () => {
    const app = usersStore();
    render(<DataGrid table={app.table} columns={COLUMNS} />);
    act(() => {
      app.model.users.at(0)!.name = 'Игорь';
    });
    expect(bodyNames()[0]).toBe('Игорь');
    act(() => {
      app.model.users.push({ id: 4, name: 'Глеб', role: 'user' });
    });
    expect(bodyNames()).toHaveLength(4);
    app.dispose();
  });

  it('выбор строк и onSelectionChange; «выбрать всё» на странице', () => {
    const app = usersStore();
    const onSelectionChange = vi.fn();
    render(<DataGrid table={app.table} columns={COLUMNS} onSelectionChange={onSelectionChange} />);
    fireEvent.click(screen.getAllByRole('checkbox', { name: 'Select row' })[1]!);
    expect(onSelectionChange).toHaveBeenLastCalledWith({ keys: ['2'], rows: [USERS[1]] });
    fireEvent.click(screen.getByRole('checkbox', { name: 'Select all' }));
    expect(onSelectionChange).toHaveBeenLastCalledWith({
      keys: ['2', '1', '3'],
      rows: [USERS[1], USERS[0], USERS[2]],
    });
    expect(app.table.selection.allOnPage.value).toBe(true);
    app.dispose();
  });

  it('скрытая уровнем колонка не рисуется', () => {
    const app = usersStore();
    render(<DataGrid table={app.table} columns={COLUMNS} />);
    expect(screen.getByRole('columnheader', { name: 'Роль' })).toBeTruthy();
    act(() => app.table.columns.role.setVisible(false));
    expect(screen.queryByRole('columnheader', { name: 'Роль' })).toBeNull();
    app.dispose();
  });

  it('таблица уровня приложения createApp — лицо без dispose, им владеет приложение', () => {
    const app = createApp({
      model: { users: arrayOf((): User => ({ id: 0, name: '', role: 'user' }), USERS) },
      levels: (model) => ({
        users: tableLevel({
          data: model.$.users,
          columns: [{ id: 'name', sortable: true }, { id: 'role' }],
          getRowKey: (u: User) => u.id,
          selection: 'multiple',
        }),
      }),
    });
    const view = render(<DataGrid table={app.users} columns={COLUMNS} />);
    expect(bodyNames()).toEqual(['Иван', 'анна', 'Борис']);
    act(() => {
      app.model.users.at(1).name = 'Анна';
    });
    expect(bodyNames()).toEqual(['Иван', 'Анна', 'Борис']);
    // Грид таблицу не снимает: после размонтирования она жива.
    view.unmount();
    expect(app.users.rows.value).toHaveLength(3);
    app.dispose();
  });
});

describe('DataGrid — подписки по частям', () => {
  /** Колонки со счётчиком рендеров строк: accessor зовётся на каждый рендер строки. */
  function countingColumns() {
    const renders = new Map<number, number>();
    const columns: TableColumn<User>[] = [
      {
        id: 'name',
        header: 'Имя',
        accessor: (u) => {
          renders.set(u.id, (renders.get(u.id) ?? 0) + 1);
          return u.name;
        },
      },
      { id: 'role', header: 'Роль', accessor: (u) => u.role },
    ];
    return { renders, columns };
  }

  it('смена выбора перерисовывает только затронутую строку, а не весь грид', () => {
    const app = usersStore();
    const { renders, columns } = countingColumns();
    render(<DataGrid table={app.table} columns={columns} />);
    const before = new Map(renders);

    fireEvent.click(screen.getAllByRole('checkbox', { name: 'Select row' })[1]!);
    expect(app.table.selection.keys.value).toEqual(new Set(['2']));
    expect(renders.get(2)).toBe(before.get(2)! + 1);
    expect(renders.get(1)).toBe(before.get(1));
    expect(renders.get(3)).toBe(before.get(3));

    // Выбор извне (код, правило уровня) — так же: перерисована только строка 3.
    act(() => app.table.rows.value[2]!.select());
    expect(renders.get(3)).toBe(before.get(3)! + 1);
    expect(renders.get(1)).toBe(before.get(1));
    app.dispose();
  });

  it('сортировка переставляет строки, не перерисовывая их: лица строк те же', () => {
    const app = usersStore();
    const { renders, columns } = countingColumns();
    render(<DataGrid table={app.table} columns={columns} />);
    const before = renders.get(1)!;
    act(() => app.table.columns.name.toggleSort());
    expect(bodyNames()).toEqual(['анна', 'Борис', 'Иван']);
    expect(renders.get(1)).toBe(before);
    app.dispose();
  });

  it('флажок шапки: часть строк — неопределённое состояние, все — отмечен', () => {
    const app = usersStore();
    render(<DataGrid table={app.table} columns={COLUMNS} />);
    const all = screen.getByRole('checkbox', { name: 'Select all' }) as HTMLInputElement;
    expect(all.indeterminate).toBe(false);
    expect(all.checked).toBe(false);

    fireEvent.click(screen.getAllByRole('checkbox', { name: 'Select row' })[0]!);
    expect(all.indeterminate).toBe(true);
    expect(all.checked).toBe(false);

    // Щелчок по неопределённому флажку выбирает все строки страницы.
    fireEvent.click(all);
    expect(all.indeterminate).toBe(false);
    expect(all.checked).toBe(true);

    act(() => app.table.selection.clear());
    expect(all.indeterminate).toBe(false);
    expect(all.checked).toBe(false);
    app.dispose();
  });

  it('направление сортировки — из колонки уровня: aria-sort у главной колонки', () => {
    const app = usersStore();
    render(<DataGrid table={app.table} columns={COLUMNS} />);
    const nameHeader = () => screen.getByRole('columnheader', { name: /Имя/ });
    const roleHeader = () => screen.getByRole('columnheader', { name: /Роль/ });

    act(() => app.table.columns.name.setSort('desc'));
    expect(nameHeader().getAttribute('aria-sort')).toBe('descending');
    expect(bodyNames()).toEqual(['Иван', 'Борис', 'анна']);

    // Сортировка по двум колонкам: aria-sort — только у первой по приоритету.
    act(() =>
      app.table.setSorting([
        { id: 'role', desc: false },
        { id: 'name', desc: true },
      ])
    );
    expect(roleHeader().getAttribute('aria-sort')).toBe('ascending');
    expect(nameHeader().getAttribute('aria-sort')).toBeNull();

    // Shift-щелчок добавляет колонку к сортировке, а не заменяет её.
    act(() => app.table.setSorting([]));
    fireEvent.click(screen.getByRole('button', { name: /Роль/ }));
    fireEvent.click(screen.getByRole('button', { name: /Имя/ }), { shiftKey: true });
    expect(app.table.sorting.value).toEqual([
      { id: 'role', desc: false },
      { id: 'name', desc: false },
    ]);
    app.dispose();
  });

  it('поле фильтра показывает фильтр, сменившийся не вводом', () => {
    const app = usersStore();
    render(<DataGrid table={app.table} columns={COLUMNS} />);
    const input = screen.getByRole('textbox', { name: 'Filter: Имя' }) as HTMLInputElement;
    act(() => app.table.columns.name.setFilter('Бор'));
    expect(input.value).toBe('Бор');
    expect(bodyNames()).toEqual(['Борис']);
    act(() => app.table.clearFilters());
    expect(input.value).toBe('');
    expect(bodyNames()).toHaveLength(3);
    app.dispose();
  });
});

describe('DataGrid — задержка фильтра', () => {
  function serverStore(filterDelay?: number) {
    const queries: TableQuery[] = [];
    const store = createStore(() => ({
      table: createTable<User, string>({
        dataProvider: async (query) => {
          queries.push(query);
          const needle = String(query.filters.name ?? '');
          const rows = USERS.filter((u) => u.name.includes(needle));
          return { rows, total: rows.length };
        },
        columns: [{ id: 'name', filterable: true }],
        getRowKey: (u) => u.id,
      }),
    }));
    const columns: TableColumn<User>[] = [
      { id: 'name', header: 'Имя', accessor: (u) => u.name, filterDelay },
    ];
    return { store, queries, columns };
  }

  it('серверная таблица: набор подряд — один запрос после паузы', async () => {
    const { store, queries, columns } = serverStore();
    render(<DataGrid table={store.table} columns={columns} />);
    await screen.findByText('Иван');
    expect(queries).toHaveLength(1);

    const input = screen.getByRole('textbox', { name: 'Filter: Имя' }) as HTMLInputElement;
    for (const text of ['Б', 'Бо', 'Бор']) fireEvent.change(input, { target: { value: text } });
    // Поле показывает набранное сразу, фильтр таблицы ещё прежний — запроса нет.
    expect(input.value).toBe('Бор');
    expect(store.table.filters.value).toEqual({});
    expect(queries).toHaveLength(1);

    await waitFor(() => expect(queries).toHaveLength(2));
    expect(queries[1]!.filters).toEqual({ name: 'Бор' });
    await screen.findByText('Борис');
    expect(screen.queryByText('Иван')).toBeNull();
    store.dispose();
  });

  it('фильтр, сменённый извне во время паузы, отменяет отложенную запись', async () => {
    const { store, queries, columns } = serverStore(30);
    render(<DataGrid table={store.table} columns={columns} />);
    await screen.findByText('Иван');
    const input = screen.getByRole('textbox', { name: 'Filter: Имя' }) as HTMLInputElement;

    fireEvent.change(input, { target: { value: 'Ив' } });
    await waitFor(() => expect(store.table.filters.value).toEqual({ name: 'Ив' }));

    fireEvent.change(input, { target: { value: 'Иван' } });
    act(() => store.table.columns.name.setFilter('Бор'));
    expect(input.value).toBe('Бор');
    await act(() => new Promise((resolve) => setTimeout(resolve, 60)));
    expect(store.table.filters.value).toEqual({ name: 'Бор' });
    expect(queries.map((query) => query.filters.name)).not.toContain('Иван');
    store.dispose();
  });

  it('размонтирование отменяет отложенную запись', async () => {
    const { store, columns } = serverStore(20);
    const { unmount } = render(<DataGrid table={store.table} columns={columns} />);
    await screen.findByText('Иван');
    fireEvent.change(screen.getByRole('textbox', { name: 'Filter: Имя' }), {
      target: { value: 'Бор' },
    });
    unmount();
    await new Promise((resolve) => setTimeout(resolve, 40));
    expect(store.table.filters.value).toEqual({});
    store.dispose();
  });

  it('клиентская таблица фильтрует сразу; filterDelay колонки задаёт паузу и ей', async () => {
    const app = usersStore();
    const columns: TableColumn<User>[] = [
      { id: 'name', header: 'Имя', accessor: (u) => u.name, filterDelay: 20 },
    ];
    render(<DataGrid table={app.table} columns={columns} />);
    fireEvent.change(screen.getByRole('textbox', { name: 'Filter: Имя' }), {
      target: { value: 'Бор' },
    });
    expect(app.table.filters.value).toEqual({});
    await waitFor(() => expect(bodyNames()).toEqual(['Борис']));
    app.dispose();
  });
});

describe('DataGrid — клиентская таблица из settings.data', () => {
  /** Колонка без поля строки: сортировка и фильтр — только по `value`. */
  const LABELLED: TableColumn<User>[] = [
    {
      id: 'label',
      header: 'Сотрудник',
      accessor: (u) => <b>{u.name}</b>,
      value: (u) => u.name,
      sortable: true,
      filterable: true,
    },
    { id: 'role', header: 'Роль', accessor: (u) => u.role },
  ];

  const labels = () =>
    screen
      .getAllByRole('row')
      .slice(1)
      .map((row) => within(row).getAllByRole('cell')[0]!.textContent);

  it('строки сразу, без загрузки; сортировка и фильтр — по value колонки', () => {
    render(<DataGrid settings={{ data: USERS, columns: LABELLED, rowKey: (u) => u.id }} />);
    expect(labels()).toEqual(['Иван', 'анна', 'Борис']);

    fireEvent.click(screen.getByRole('button', { name: /Сотрудник/ }));
    expect(labels()).toEqual(['анна', 'Борис', 'Иван']);
    expect(screen.getByRole('columnheader', { name: /Сотрудник/ }).getAttribute('aria-sort')).toBe(
      'ascending'
    );

    fireEvent.change(screen.getByRole('textbox', { name: 'Filter: Сотрудник' }), {
      target: { value: 'ор' },
    });
    expect(labels()).toEqual(['Борис']);
  });

  it('новый массив data — новые строки; сортировка и страница остаются', () => {
    const { rerender } = render(
      <DataGrid settings={{ data: USERS, columns: LABELLED, rowKey: (u) => u.id, pageSize: 2 }} />
    );
    fireEvent.click(screen.getByRole('button', { name: /Сотрудник/ }));
    fireEvent.click(screen.getByRole('link', { name: '2' }));
    expect(labels()).toEqual(['Иван']);

    const more = [...USERS, { id: 4, name: 'Глеб', role: 'user' }];
    rerender(
      <DataGrid settings={{ data: more, columns: LABELLED, rowKey: (u) => u.id, pageSize: 2 }} />
    );
    expect(labels()).toEqual(['Глеб', 'Иван']);
  });

  it('выбор строк и onSelectionChange — как у серверной таблицы', () => {
    const onSelectionChange = vi.fn();
    render(
      <DataGrid
        settings={{
          data: USERS,
          columns: LABELLED,
          rowKey: (u) => u.id,
          selection: 'multiple',
          onSelectionChange,
        }}
      />
    );
    fireEvent.click(screen.getAllByRole('checkbox', { name: 'Select row' })[2]!);
    expect(onSelectionChange).toHaveBeenLastCalledWith({ keys: ['3'], rows: [USERS[2]] });
  });

  it('без value колонка без поля строки не сортирует строки', () => {
    const columns = LABELLED.map((column) => ({ ...column, value: undefined }));
    render(<DataGrid settings={{ data: USERS, columns, rowKey: (u) => u.id }} />);
    fireEvent.click(screen.getByRole('button', { name: /Сотрудник/ }));
    expect(labels()).toEqual(['Иван', 'анна', 'Борис']);
  });
});

describe('DataGrid — режим settings: отмена устаревших запросов', () => {
  it('переход на другую страницу отменяет идущий запрос', async () => {
    const signals: AbortSignal[] = [];
    const queries: TableQuery[] = [];
    let release: (() => void) | undefined;
    const provider = vi.fn(async (query: TableQuery, ctx: { signal: AbortSignal }) => {
      queries.push(query);
      signals.push(ctx.signal);
      if (query.pagination.pageIndex === 1) await new Promise<void>((r) => (release = r));
      const start = query.pagination.pageIndex * 10;
      return {
        rows: Array.from({ length: 10 }, (_, i) => ({
          id: start + i + 1,
          name: `u-${start + i + 1}`,
          role: 'user',
        })),
        total: 30,
      };
    });
    render(
      <DataGrid
        settings={{
          dataProvider: provider,
          columns: COLUMNS.slice(0, 2),
          rowKey: (u: User) => u.id,
        }}
      />
    );
    await screen.findByText('u-1');
    fireEvent.click(screen.getByRole('link', { name: '2' }));
    await waitFor(() => expect(provider).toHaveBeenCalledTimes(2));
    fireEvent.click(screen.getByRole('link', { name: '3' }));
    await screen.findByText('u-21');
    expect(signals[1]!.aborted).toBe(true);
    await act(async () => release?.());
    expect(screen.queryByText('u-11')).toBeNull(); // ответ отменённого запроса не применён
    expect(queries.map((q) => q.pagination.pageIndex)).toEqual([0, 1, 2]);
  });

  it('ошибка провайдера — блок ошибки с повтором', async () => {
    let fail = true;
    const provider = vi.fn(async () => {
      if (fail) throw new Error('Сервис недоступен');
      return { rows: USERS, total: USERS.length };
    });
    render(
      <DataGrid
        settings={{ dataProvider: provider, columns: COLUMNS.slice(0, 2), rowKey: (u) => u.id }}
      />
    );
    await screen.findByText('Сервис недоступен');
    fail = false;
    fireEvent.click(screen.getByRole('button', { name: /Retry|Повторить/ }));
    await screen.findByText('Иван');
  });
});
