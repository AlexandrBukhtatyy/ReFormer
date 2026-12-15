/**
 * Уровень таблицы над моделью: сортировка, фильтры, страницы, видимость колонок и выбор строк —
 * сигналами. Строками владеет модель (клиентский режим) или провайдер (серверный); таблица
 * владеет только состоянием вида.
 *
 * @module table/create-table
 */

import { batch, computed, signal, type ReadonlySignal, type Signal } from '@preact/signals-core';
import { canReadNodeEnvironment } from '../runtime-environment';
import { isSignal } from '../signals';
import { watchField } from '../model/behaviors-value';
import { isModelArraySignal } from '../model/model-signals-proxy';
import { modelOf } from '../model/model-value-proxy';
import { rowKeyOf } from '../model/row-key';
import { createStore, shallowEqual, type Scope } from '../model/scope';
import { resource } from '../resource/resource';
import type { AsyncStatus } from '../resource/machine';
import {
  clearedFilter,
  defaultCompare,
  defaultMatch,
  isEmptyBoundFilter,
  isEmptyFilter,
  nextDirection,
  withSort,
} from './pipeline';
import { registerTable } from './extensions';
import type {
  ClientTableOptions,
  ColumnDef,
  RowKey,
  RowModel,
  ServerTableOptions,
  SortDirection,
  SortEntry,
  Table,
  TableColumnFace,
  TableFilters,
  TableOptions,
  TableQuery,
  TableRow,
  TableSelection,
} from './types';

/** Строка до лица: ключ, значение и под-модель. */
interface Entry<Row> {
  readonly key: RowKey;
  readonly value: Row;
  readonly model: RowModel<Row> | undefined;
}

/** Откуда таблица берёт строки. */
interface Source<Row> {
  /** Все строки (клиентский режим — до фильтра; серверный — страница). Для согласования выбора. */
  readonly all: ReadonlySignal<readonly Entry<Row>[]>;
  /** Строки текущей страницы. */
  readonly page: ReadonlySignal<readonly Entry<Row>[]>;
  readonly total: ReadonlySignal<number>;
  readonly status: ReadonlySignal<AsyncStatus>;
  readonly refreshing: ReadonlySignal<boolean>;
  readonly error: ReadonlySignal<unknown>;
  /**
   * Число строк известно: можно ограничивать номер страницы сверху. Серверный режим — после
   * ответа, клиентский — когда в массиве есть строки (пустой массив — данные ещё не пришли).
   */
  readonly settled: ReadonlySignal<boolean>;
  reload(): void;
}

/** Состояние вида: свои сигналы или привязанные поля модели. */
interface ViewState {
  readonly sorting: Signal<readonly SortEntry[]>;
  /** Карта фильтров колонок без своей привязки: поле `state.filters` или свой сигнал. */
  readonly filterMap: Signal<TableFilters>;
  /** Сигналы фильтров колонок с привязкой `ColumnDef.filter`: id колонки → сигнал. */
  readonly columnFilters: ReadonlyMap<string, Signal<unknown>>;
  /** Активные фильтры: карта плюс непустые привязанные фильтры колонок. */
  readonly filters: ReadonlySignal<TableFilters>;
  readonly pageIndex: Signal<number>;
  readonly pageSize: Signal<number>;
  readonly selected: Signal<ReadonlySet<RowKey>>;
  readonly hidden: Signal<ReadonlySet<string>>;
}

/**
 * Пустой выбор — каждый раз новый `Set`. Общий на модуль экземпляр не годится: `Object.freeze`
 * не мешает `add`, и выбор, испорченный в одной таблице, оказался бы во всех (на сервере — во всех
 * запросах).
 */
const emptyKeys = (): ReadonlySet<RowKey> => new Set<RowKey>();

/**
 * Создать уровень таблицы.
 *
 * Режим задаёт конфиг: `data` — клиентский (фильтр → сортировка → страница на `computed` над
 * строками; массив модели даёт строкам под-модель и стабильный ключ), `dataProvider` — серверный
 * (запрос страницы на каждую смену состояния; устаревший запрос отменяется).
 *
 * Команды держат инварианты сами: новый фильтр и новый размер страницы возвращают на первую
 * страницу в той же записи, поэтому одно действие даёт один запрос. Те же правила следят и за
 * внешними записями в привязанные поля (`state` и `filter` колонки): фильтр сменился — первая
 * страница; строк стало меньше — номер страницы не дальше последней; строки пропали — их ключи
 * уходят из выбора.
 * Номер страницы ограничивается, только когда число строк известно: в серверном режиме — после
 * ответа, в клиентском — на непустом массиве. Страница из адреса переживает загрузку данных.
 *
 * Таблица принадлежит текущей области (`createStore`) и снимается вместе с ней.
 *
 * @param options - См. {@link TableOptions}.
 * @returns Уровень таблицы.
 *
 * @example Клиентская таблица над массивом модели
 * ```typescript
 * import { arrayOf, createModel, createStore } from '@reformer/core/model';
 * import { createTable } from '@reformer/core/table';
 *
 * const page = createStore(() => {
 *   const model = createModel({ users: arrayOf(() => ({ id: 0, name: '', role: 'user' })) });
 *   const users = createTable({
 *     data: model.$.users,
 *     columns: [
 *       { id: 'name', sortable: true, filterable: true },
 *       { id: 'role', sortable: true },
 *     ],
 *     getRowKey: (u) => u.id,
 *     selection: 'multiple',
 *   });
 *   return { model, users };
 * });
 *
 * page.users.columns.name.toggleSort(); // по имени, по возрастанию
 * page.users.columns.name.setFilter('ив'); // и на первую страницу
 * page.users.rows.value; // строки страницы
 * ```
 *
 * @example Серверная таблица
 * ```typescript
 * const orders = createTable({
 *   dataProvider: (query, { signal }) =>
 *     fetch(`/api/orders?${toSearchParams(query)}`, { signal }).then((r) => r.json()),
 *   columns: [{ id: 'number', sortable: true }, { id: 'customer', filterable: true }],
 *   getRowKey: (order: Order) => order.id,
 * });
 * ```
 *
 * @group Table
 */
export function createTable<Row, const Id extends string = string>(
  options: TableOptions<Row, Id>
): Table<Row, Id> {
  let tableScope!: Scope;
  const table = createStore((scope) => {
    tableScope = scope;
    const columns = options.columns;
    const byId = new Map<string, ColumnDef<Row, Id>>(columns.map((c) => [c.id, c]));
    const selectionMode = options.selection ?? 'none';
    const multiSort = options.multiSort ?? true;
    const state = createViewState(options);
    const server = 'dataProvider' in options;

    const query = computed<TableQuery>(() => ({
      filters: state.filters.value,
      pagination: { pageIndex: state.pageIndex.value, pageSize: state.pageSize.value },
      sorting: state.sorting.value.map((entry) => ({ id: entry.id, desc: entry.desc })),
    }));

    // Ключ строки — индекс: выбор по нему ненадёжен. Без выбора индекс ничему не мешает.
    const onIndexKey = selectionMode === 'none' ? undefined : indexKeyWarning(server);
    const source: Source<Row> = server
      ? serverSource(options as ServerTableOptions<Row, Id>, query, onIndexKey)
      : clientSource(options as ClientTableOptions<Row, Id>, state, byId, onIndexKey);

    const pageCount = computed(() =>
      Math.max(1, Math.ceil(source.total.value / Math.max(1, state.pageSize.value)))
    );

    // ── Правила: внешние записи в привязанные поля ─────────────────────────────────────────
    // Каждое правило читает один сигнал и пишет другой, поэтому пишет сразу, в том же проходе
    // эффектов: смена ключа загрузки и поправка страницы дают один запрос.
    // R1. Сменились фильтры — первая страница.
    watchField(state.filters, () => {
      if (state.pageIndex.peek() !== 0) state.pageIndex.value = 0;
    });
    // R2. Строк стало меньше — номер страницы не дальше последней. Только когда число строк
    // известно: серверный режим — после ответа, клиентский — на непустом массиве. Иначе страница
    // из адреса обрезалась бы до первой, пока массив модели ещё пуст и данные не загружены.
    const lastPage = computed(() => (source.settled.value ? pageCount.value - 1 : Infinity));
    watchField(
      lastPage,
      (last) => {
        if (state.pageIndex.peek() > last) state.pageIndex.value = last;
      },
      { immediate: true }
    );
    /** Значения выбранных строк в момент выбора: строка с другой страницы в `page` уже не лежит. */
    const remembered = new Map<RowKey, Row>();
    // R3. Строки пропали — их ключи уходят из выбора, а запомненные значения — из `remembered`:
    // иначе ключ, снова записанный в выбор извне, показал бы в `selection.rows` удалённую строку.
    // Без стабильного ключа серверного режима ключ — индекс на странице: в новых строках он
    // указывает на другую строку, выбор и запомненные значения сбрасываются целиком. Со
    // стабильным ключом строки других страниц остаются выбранными — правило их не трогает.
    watchField(source.all, (entries) => {
      if (server && options.getRowKey) return;
      const selected = state.selected.peek();
      if (selected.size === 0 && remembered.size === 0) return;
      const alive = new Set(server ? [] : entries.map((entry) => entry.key));
      for (const key of [...remembered.keys()]) if (!alive.has(key)) remembered.delete(key);
      const kept = [...selected].filter((key) => alive.has(key));
      if (kept.length !== selected.size) state.selected.value = new Set(kept);
    });

    // ── Колонки ─────────────────────────────────────────────────────────────────────────────
    const faces = {} as { [K in Id]: TableColumnFace<K> };
    for (const column of columns) {
      (faces as Record<string, TableColumnFace>)[column.id] = columnFace(column, state, multiSort);
    }
    Object.freeze(faces);
    const visibleColumns = computed(() =>
      columns.filter((column) => !state.hidden.value.has(column.id)).map((column) => column.id)
    );

    // ── Выбор и строки ──────────────────────────────────────────────────────────────────────
    const rowFaces = new Map<RowKey, TableRow<Row>>();

    const write = (next: ReadonlySet<RowKey>): void => {
      for (const key of [...remembered.keys()]) if (!next.has(key)) remembered.delete(key);
      state.selected.value = next;
    };
    const select = (entry: Entry<Row>, on: boolean): void => {
      if (selectionMode === 'none') return;
      const current = state.selected.peek();
      if (
        current.has(entry.key) === on &&
        (selectionMode === 'multiple' || !on || current.size === 1)
      )
        return;
      remembered.set(entry.key, entry.value);
      if (selectionMode === 'single') {
        write(on ? new Set([entry.key]) : emptyKeys());
        return;
      }
      const next = new Set(current);
      if (on) next.add(entry.key);
      else next.delete(entry.key);
      write(next);
    };

    const rows = computed(() => {
      const page = source.page.value;
      const next = page.map((entry) => {
        const cached = rowFaces.get(entry.key);
        if (cached && cached.value === entry.value && cached.model === entry.model) return cached;
        const face = rowFace(entry, state.selected, select);
        rowFaces.set(entry.key, face);
        return face;
      });
      // Кэш — только строки этой страницы: лица ушедших строк не держим.
      const onPage = new Set(page.map((entry) => entry.key));
      for (const key of [...rowFaces.keys()]) if (!onPage.has(key)) rowFaces.delete(key);
      return next;
    });

    const pageKeys = computed(() => rows.value.map((row) => row.key));
    const selection: TableSelection<Row> = {
      mode: selectionMode,
      keys: state.selected,
      rows: computed(() => {
        const known = new Map<RowKey, Row>();
        for (const entry of source.all.value) known.set(entry.key, entry.value);
        const result: Row[] = [];
        for (const key of state.selected.value) {
          if (known.has(key)) result.push(known.get(key)!);
          else if (remembered.has(key)) result.push(remembered.get(key)!);
        }
        return result;
      }),
      allOnPage: computed(() => {
        const keys = pageKeys.value;
        const selected = state.selected.value;
        return keys.length > 0 && keys.every((key) => selected.has(key));
      }),
      someOnPage: computed(() => {
        const keys = pageKeys.value;
        const selected = state.selected.value;
        const count = keys.filter((key) => selected.has(key)).length;
        return count > 0 && count < keys.length;
      }),
      toggleAllOnPage(): void {
        if (selectionMode !== 'multiple') return;
        const page = rows.peek();
        if (page.length === 0) return;
        const selected = state.selected.peek();
        const all = page.every((row) => selected.has(row.key));
        const next = new Set(selected);
        for (const row of page) {
          if (all) next.delete(row.key);
          else {
            next.add(row.key);
            remembered.set(row.key, row.value);
          }
        }
        write(next);
      },
      clear(): void {
        if (state.selected.peek().size > 0) write(emptyKeys());
      },
    };

    const setPage = (index: number): void => {
      const last = lastPage.peek();
      state.pageIndex.value = Math.max(0, Math.min(Math.trunc(index), last));
    };

    return {
      mode: (server ? 'server' : 'client') as 'client' | 'server',
      columns: faces,
      visibleColumns,
      rows,
      row: (key: RowKey) => rows.peek().find((row) => row.key === key),
      sorting: state.sorting,
      filters: state.filters,
      pageIndex: state.pageIndex,
      pageSize: state.pageSize,
      pageCount,
      total: source.total,
      query,
      status: source.status,
      refreshing: source.refreshing,
      error: source.error,
      selection,
      setPage,
      nextPage(): void {
        if (state.pageIndex.peek() < lastPage.peek()) state.pageIndex.value += 1;
      },
      prevPage(): void {
        if (state.pageIndex.peek() > 0) state.pageIndex.value -= 1;
      },
      setPageSize(size: number): void {
        batch(() => {
          state.pageSize.value = Math.max(1, Math.trunc(size));
          state.pageIndex.value = 0;
        });
      },
      setSorting(sorting: readonly SortEntry[]): void {
        state.sorting.value = sorting.map((entry) => ({ id: entry.id, desc: entry.desc }));
      },
      clearFilters(): void {
        batch(() => {
          if (Object.keys(state.filterMap.peek()).length > 0) state.filterMap.value = {};
          for (const bound of state.columnFilters.values()) {
            const current = bound.peek();
            if (!isEmptyBoundFilter(current)) bound.value = clearedFilter(current);
          }
          state.pageIndex.value = 0;
        });
      },
      reload: () => source.reload(),
    };
  });
  // Шов для слоёв поверх таблицы (редактирование строк): их состояние — в реестре расширений.
  registerTable(table, tableScope);
  return table;
}

/** Состояние вида: привязанные поля из `state` или свои сигналы с начальными значениями. */
function createViewState<Row, Id extends string>(options: TableOptions<Row, Id>): ViewState {
  const bound = options.state ?? {};
  const columnFilters = new Map<string, Signal<unknown>>();
  const initialFilters: TableFilters = {};
  for (const column of options.columns) {
    if (column.filter) columnFilters.set(column.id, column.filter);
    else if (!isEmptyFilter(column.initialFilter)) initialFilters[column.id] = column.initialFilter;
  }
  const initialHidden = new Set(
    options.columns.filter((column) => column.visible === false).map((column) => column.id)
  );
  const filterMap = bound.filters ?? signal<TableFilters>(initialFilters);
  return {
    sorting: bound.sorting ?? signal<readonly SortEntry[]>([]),
    filterMap,
    columnFilters,
    filters: columnFilters.size === 0 ? filterMap : mergeFilters(filterMap, columnFilters),
    pageIndex: bound.pageIndex ?? signal(0),
    pageSize: bound.pageSize ?? signal(options.pageSize ?? 10),
    selected: bound.selected ?? signal<ReadonlySet<RowKey>>(emptyKeys()),
    hidden: bound.hidden ?? signal<ReadonlySet<string>>(initialHidden),
  };
}

/**
 * Активные фильтры: карта без колонок с привязкой плюс их непустые сигналы (пустой массив
 * поля-списка — тоже пустой фильтр). Пересчёт с тем же составом отдаёт прежний объект: иначе
 * правило «новый фильтр — первая страница» и ключ загрузки серверного режима сработали бы на
 * запись, которая фильтров не изменила (ключ привязанной колонки в карте, пустое значение вместо
 * пустого).
 */
function mergeFilters(
  filterMap: ReadonlySignal<TableFilters>,
  columnFilters: ReadonlyMap<string, ReadonlySignal<unknown>>
): ReadonlySignal<TableFilters> {
  let previous: TableFilters | undefined;
  return computed(() => {
    const merged: TableFilters = {};
    for (const [id, value] of Object.entries(filterMap.value)) {
      if (!columnFilters.has(id)) merged[id] = value;
    }
    for (const [id, bound] of columnFilters) {
      const value = bound.value;
      if (!isEmptyBoundFilter(value)) merged[id] = value;
    }
    if (previous !== undefined && shallowEqual(previous, merged)) return previous;
    previous = merged;
    return merged;
  });
}

/** Лицо колонки: сигналы её состояния и команды. */
function columnFace<Row, Id extends string>(
  column: ColumnDef<Row, Id>,
  state: ViewState,
  multiSort: boolean
): TableColumnFace<Id> {
  const { id } = column;
  const sortable = column.sortable ?? false;
  const filterable = column.filterable ?? false;
  const sortIndex = computed(() => state.sorting.value.findIndex((entry) => entry.id === id));
  const sort = computed<SortDirection | null>(() => {
    const entry = state.sorting.value[sortIndex.value];
    return entry === undefined ? null : entry.desc ? 'desc' : 'asc';
  });
  const setSort = (direction: SortDirection | null, options?: { multi?: boolean }): void => {
    if (!sortable) return;
    state.sorting.value = withSort(
      state.sorting.peek(),
      id,
      direction,
      multiSort && (options?.multi ?? false)
    );
  };
  const bound = state.columnFilters.get(id);
  const setFilter = (value: unknown): void => {
    if (!filterable) return;
    if (bound) {
      // Привязка: фильтр — значение сигнала, сброс пишет пустое значение того же вида.
      const empty = isEmptyBoundFilter(value);
      const current = bound.peek();
      if (empty ? isEmptyBoundFilter(current) : Object.is(current, value)) return;
      batch(() => {
        bound.value = empty ? clearedFilter(current) : value;
        state.pageIndex.value = 0;
      });
      return;
    }
    const empty = isEmptyFilter(value);
    const current = state.filterMap.peek();
    if (empty ? !(id in current) : Object.is(current[id], value)) return;
    const next: TableFilters = { ...current };
    if (empty) delete next[id];
    else next[id] = value;
    batch(() => {
      state.filterMap.value = next;
      state.pageIndex.value = 0;
    });
  };
  return Object.freeze({
    id,
    sortable,
    filterable,
    meta: column.meta,
    sort,
    sortIndex,
    filter: computed(() => state.filters.value[id]),
    visible: computed(() => !state.hidden.value.has(id)),
    toggleSort(options?: { multi?: boolean }): void {
      setSort(nextDirection(sort.peek()), options);
    },
    setSort,
    setFilter,
    clearFilter: () => setFilter(undefined),
    setVisible(visible: boolean): void {
      const hidden = state.hidden.peek();
      if (hidden.has(id) !== visible) return;
      const next = new Set(hidden);
      if (visible) next.delete(id);
      else next.add(id);
      state.hidden.value = next;
    },
  });
}

/** Лицо строки. */
function rowFace<Row>(
  entry: Entry<Row>,
  selected: ReadonlySignal<ReadonlySet<RowKey>>,
  select: (entry: Entry<Row>, on: boolean) => void
): TableRow<Row> {
  const isSelected = computed(() => selected.value.has(entry.key));
  return Object.freeze({
    key: entry.key,
    value: entry.value,
    model: entry.model,
    selected: isSelected,
    select: (on = true) => select(entry, on),
    toggle: () => select(entry, !isSelected.peek()),
  });
}

/**
 * Предупреждение о ключе-индексе — одно на таблицу, в режиме разработки. Ключ строки — индекс,
 * когда `getRowKey` не задан и своего ключа у строки нет: строки обычного массива или сигнала,
 * строки-примитивы массива модели (ключ под-модели есть только у строк-объектов), строки серверной
 * страницы. Выбор по такому ключу ненадёжен: в клиентском режиме после вставки или удаления строк
 * он переходит на другие строки, в серверном — сбрасывается на каждой загрузке.
 */
function indexKeyWarning(server: boolean): () => void {
  let warned = false;
  return () => {
    if (warned) return;
    warned = true;
    if (/* @__PURE__ */ canReadNodeEnvironment() && process.env.NODE_ENV !== 'production') {
      console.warn(
        server
          ? '[@reformer/core/table] у строк нет ключа: ключ строки — её индекс на странице, и ' +
              'выбор сбрасывается на каждой загрузке. Задайте getRowKey: (row) => row.id.'
          : '[@reformer/core/table] у строк нет ключа: ключ строки — её индекс в массиве, и ' +
              'после вставки или удаления строк выбор переходит на другие строки. Задайте ' +
              'getRowKey: (row) => row.id или передайте строки-объекты массивом модели ' +
              '(model.$.rows): у них есть свой ключ.'
      );
    }
  };
}

/** Клиентский режим: фильтр → сортировка → страница на `computed`. */
function clientSource<Row, Id extends string>(
  options: ClientTableOptions<Row, Id>,
  state: ViewState,
  byId: ReadonlyMap<string, ColumnDef<Row, Id>>,
  onIndexKey: (() => void) | undefined
): Source<Row> {
  const { data, getRowKey } = options;
  const keyOf = (value: Row, index: number, model: object | undefined): RowKey => {
    if (getRowKey) return String(getRowKey(value));
    if (model !== undefined) return String(rowKeyOf(model));
    onIndexKey?.();
    return String(index);
  };

  const entries = computed<readonly Entry<Row>[]>(() => {
    if (isModelArraySignal(data)) {
      const values = (data as ReadonlySignal<readonly Row[]>).value;
      const facade = modelOf(data as unknown as { peek(): Row[] }) as unknown as {
        at(index: number): unknown;
      };
      return values.map((value, index) => {
        const row = facade.at(index);
        const model = row !== null && typeof row === 'object' ? (row as RowModel<Row>) : undefined;
        return { key: keyOf(value, index, model), value, model };
      });
    }
    const values = isSignal(data) ? (data as ReadonlySignal<readonly Row[]>).value : data;
    return (values as readonly Row[]).map((value, index) => ({
      key: keyOf(value, index, undefined),
      value,
      model: undefined,
    }));
  });

  const read = (column: ColumnDef<Row, Id>, row: Row): unknown =>
    column.value ? column.value(row) : (row as Record<string, unknown>)?.[column.id];

  const filtered = computed(() => {
    const active = Object.entries(state.filters.value).filter(([id]) => byId.has(id));
    if (active.length === 0) return entries.value;
    return entries.value.filter((entry) =>
      active.every(([id, filter]) => {
        const column = byId.get(id)!;
        return (column.match ?? defaultMatch)(read(column, entry.value), filter);
      })
    );
  });

  const collator = computed(() => new Intl.Collator(options.locale?.(), { numeric: true }));

  const sorted = computed(() => {
    const sorting = state.sorting.value.filter((entry) => byId.has(entry.id));
    if (sorting.length === 0) return filtered.value;
    const by = collator.value;
    return [...filtered.value].sort((a, b) => {
      for (const { id, desc } of sorting) {
        const column = byId.get(id)!;
        const order = (column.compare ?? defaultCompare)(
          read(column, a.value),
          read(column, b.value),
          by
        );
        if (order !== 0) return desc ? -order : order;
      }
      return 0;
    });
  });

  const page = computed(() => {
    const size = Math.max(1, state.pageSize.value);
    const start = state.pageIndex.value * size;
    return sorted.value.slice(start, start + size);
  });

  return {
    all: entries,
    page,
    total: computed(() => filtered.value.length),
    status: signal<AsyncStatus>('ready'),
    refreshing: signal(false),
    error: signal<unknown>(null),
    // Пустой массив — данных ещё нет (массив модели до загрузки): номер страницы не ограничиваем.
    settled: computed(() => entries.value.length > 0),
    reload: () => {},
  };
}

/** Серверный режим: страница — ответ провайдера на запрос; поверх `resource()`. */
function serverSource<Row, Id extends string>(
  options: ServerTableOptions<Row, Id>,
  query: ReadonlySignal<TableQuery>,
  onIndexKey: (() => void) | undefined
): Source<Row> {
  const { getRowKey } = options;
  const page = resource<{ rows: Row[]; total: number }, TableQuery>({
    key: () => query.value,
    load: (q, { signal: abort }) => options.dataProvider(q, { signal: abort }),
    enabled: options.enabled,
    keepPrevious: true, // перезагрузка не размонтирует таблицу: фокус не улетает
  });
  const keyOf = (value: Row, index: number): RowKey => {
    if (getRowKey) return String(getRowKey(value));
    onIndexKey?.();
    return String(index);
  };
  const entries = computed<readonly Entry<Row>[]>(() =>
    (page.data.value?.rows ?? []).map((value, index) => ({
      key: keyOf(value, index),
      value,
      model: undefined,
    }))
  );
  return {
    all: entries,
    page: entries,
    total: computed(() => page.data.value?.total ?? 0),
    status: page.status,
    refreshing: page.refreshing,
    error: page.error,
    settled: computed(() => page.status.value === 'ready' && !page.refreshing.value),
    reload: () => page.reload(),
  };
}
