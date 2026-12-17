import { useKitMessages } from '@/i18n/messages';
import * as React from 'react';
import { ArrowDown, ArrowUp, ChevronsUpDown } from 'lucide-react';
import { createStore, watchField } from '@reformer/core/model';
import { useLevel, useStore } from '@reformer/core/react';
import { signal } from '@reformer/core/signals';
import {
  createTable,
  type ColumnDef,
  type SelectionMode,
  type Table as TableLevel,
  type TableColumnFace,
  type TableFilters,
  type TablePage,
  type TableQuery,
  type TableRow as TableRowFace,
  type TableSelection as TableSelectionFace,
} from '@reformer/core/table';

import { cn } from '@/lib/utils';
import { AsyncBoundary } from '@/components/async-boundary';
import {
  Pagination,
  PaginationContent,
  PaginationItem,
  PaginationLink,
  PaginationNext,
  PaginationPrevious,
  PaginationEllipsis,
} from '@/components/pagination';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '../base/table-base';

// DataGrid — вид над уровнем таблицы `@reformer/core/table` поверх презентационного Table
// (variants/base). Не form-control. Состояние (сортировка, фильтры, страницы, выбор, загрузка)
// держит уровень таблицы, вид только рисует его сигналы и вызывает команды. Режимы: `settings` —
// грид сам создаёт таблицу: серверную из `dataProvider` или клиентскую из `data`; `table` — грид
// рисует готовую таблицу (клиентскую над массивом модели или серверную), созданную в сторе
// приложения. Состояния loading / error / empty — через AsyncBoundary; навигация — Pagination.
//
// Подписки — по частям: грид читает лицо таблицы одним `useLevel` (строки, статусы, страницы,
// видимые колонки), а выбор, сортировку колонки и фильтр — свои компоненты (строка, флажок шапки,
// заголовок, поле фильтра). Поэтому смена выбора перерисовывает только затронутые строки и флажок
// шапки, а не весь грид.

export type { TableFilters, TablePage, TableQuery };

/** Режим выделения строк DataGrid. */
export type TableSelectionMode = SelectionMode;

/** Описание одной колонки DataGrid — отрисовка; состояние колонки держит уровень таблицы. */
export interface TableColumn<Row> {
  /** Уникальный id колонки (ключ; попадает в `sorting[].id` и `filters`). */
  id: string;
  /** Заголовок колонки. */
  header: React.ReactNode;
  /** Извлекатель содержимого ячейки из строки. Если не задан — ячейка пустая. */
  accessor?: (row: Row) => React.ReactNode;
  /**
   * Значение колонки для сортировки и фильтра клиентской таблицы из `settings.data`. По умолчанию
   * — `row[id]`. Ячейку рисует `accessor`, а значение нужно, когда в ячейке разметка (`Badge`,
   * ссылка), а сортировать надо по данным. Серверная таблица сортирует и фильтрует сама; режим
   * `table` берёт значение из колонки уровня (`ColumnDef.value`).
   */
  value?: (row: Row) => unknown;
  /**
   * Разрешить сортировку по колонке (кликабельный заголовок). По умолчанию `false`. Режим `table`
   * берёт это из колонки уровня таблицы.
   */
  sortable?: boolean;
  /**
   * Разрешить фильтрацию по колонке (текстовый инпут в тулбаре). По умолчанию `false`. Режим
   * `table` берёт это из колонки уровня таблицы.
   */
  filterable?: boolean;
  /**
   * Задержка записи фильтра после ввода, мс. По умолчанию у серверной таблицы `300`: запрос уходит
   * после паузы в наборе, а не на каждую клавишу. У клиентской — `0`: строки фильтруются сразу.
   */
  filterDelay?: number;
  /** Плейсхолдер для фильтр-инпута колонки. По умолчанию — `id`. */
  filterPlaceholder?: string;
  /**
   * Подпись фильтр-инпута для скринридера. По умолчанию — `kit.table.filter` с заголовком колонки
   * («Фильтр: Имя»); если `header` не строка — с `id` колонки.
   */
  filterLabel?: string;
  /** Горизонтальное выравнивание содержимого. По умолчанию `left`. */
  align?: 'left' | 'center' | 'right';
  /** Доп. className для ячеек и заголовка колонки. */
  className?: string;
}

/** Выбранные строки DataGrid — аргумент `onSelectionChange`. */
export interface TableSelection<Row> {
  /** Ключи выбранных строк: `String(rowKey(row))`, без `rowKey` — индекс строки. */
  keys: string[];
  /** Сами выбранные строки (в том числе выбранные на других страницах — при заданном `rowKey`). */
  rows: Row[];
}

/** Контракт настроек DataGrid (режим `settings`): серверная таблица. */
export interface TableSettings<Row> {
  /**
   * Провайдер данных. Вызывается при монтировании и при любом изменении
   * pagination / sorting / filters — одно действие, один вызов. Должен вернуть строки текущей
   * страницы и общее число строк. Отклонение промиса → состояние ошибки с кнопкой «Повторить».
   * `signal` отменяется, когда запрос устарел (новая страница, фильтр, размонтирование).
   */
  dataProvider: (query: TableQuery, ctx: { signal: AbortSignal }) => Promise<TablePage<Row>>;
  /**
   * Колонки таблицы. Смена состава (id, сортируемость, фильтруемость) пересоздаёт таблицу:
   * состояние сортировки, фильтров и выбора начинается заново.
   */
  columns: TableColumn<Row>[];
  /**
   * Размер страницы. По умолчанию `10`. Смена значения перезапрашивает данные с первой страницы.
   */
  pageSize?: number;
  /**
   * Стабильный ключ строки (для React-key и выделения). По умолчанию — индекс на странице: тогда
   * выделение сбрасывается при каждой смене строк (страница, фильтр, сортировка, перезагрузка) —
   * индекс уже указывает на другую строку. С `rowKey` выделение переживает перелистывание.
   */
  rowKey?: (row: Row) => string | number;
  /** Режим выделения строк. По умолчанию `none`. */
  selection?: TableSelectionMode;
  /**
   * Вызывается после каждого изменения выделения (в том числе сброса) — так выбранные строки
   * читаются снаружи, например для массового действия.
   */
  onSelectionChange?: (selection: TableSelection<Row>) => void;
}

/**
 * Настройки клиентской таблицы DataGrid (режим `settings` с `data`): строки — в памяти, грид сам
 * сортирует, фильтрует и режет их на страницы. Поля — как у {@link TableSettings}, вместо
 * `dataProvider` — `data`; значение колонки для сортировки и фильтра — `TableColumn.value`.
 */
export interface ClientTableSettings<Row> extends Omit<
  TableSettings<Row>,
  'dataProvider' | 'rowKey'
> {
  /**
   * Строки таблицы. Новый массив — новые строки: сортировка, фильтр и страница остаются, номер
   * страницы — не дальше последней, ключи пропавших строк уходят из выбора.
   */
  data: readonly Row[];
  /**
   * Стабильный ключ строки (для React-key и выделения). По умолчанию — индекс строки в `data`:
   * выбор переживает сортировку и страницы, но после вставки или удаления строк переходит на
   * другие строки. С `rowKey` выбор держится за строку.
   */
  rowKey?: (row: Row) => string | number;
}

/** Props {@link DataGrid}: настройки таблицы или готовая таблица уровня. */
export type DataGridProps<Row> =
  | {
      /**
       * Настройки грида: колонки, пагинация, выделение и источник строк — `dataProvider`
       * (серверная таблица) или `data` (клиентская).
       */
      settings: TableSettings<Row> | ClientTableSettings<Row>;
      /** Доп. className контейнера. */
      className?: string;
    }
  | {
      /**
       * Таблица уровня: `createTable` из `@reformer/core/table` или лицо `tableLevel` приложения
       * `createApp` (без `dispose`). Таблицей владеет стор или приложение, грид её не снимает.
       */
      table: Omit<TableLevel<Row, string>, 'dispose'>;
      /** Отрисовка колонок по id. Колонка без пары в таблице рисуется как есть (действия). */
      columns: TableColumn<Row>[];
      /** Изменение выделения. Режим выделения задаёт таблица. */
      onSelectionChange?: (selection: TableSelection<Row>) => void;
      /** Доп. className контейнера. */
      className?: string;
    };

/** Задержка фильтра серверной таблицы по умолчанию, мс: запрос — после паузы в наборе. */
const SERVER_FILTER_DELAY = 300;

/** Формирует набор индексов страниц с многоточиями для компактной навигации. */
function pageWindow(pageIndex: number, pageCount: number): (number | 'ellipsis')[] {
  if (pageCount <= 7) {
    return Array.from({ length: pageCount }, (_, i) => i);
  }
  const pages = new Set<number>([0, pageCount - 1, pageIndex]);
  if (pageIndex - 1 > 0) pages.add(pageIndex - 1);
  if (pageIndex + 1 < pageCount - 1) pages.add(pageIndex + 1);
  const sorted = [...pages].filter((p) => p >= 0 && p < pageCount).sort((a, b) => a - b);
  const result: (number | 'ellipsis')[] = [];
  let prev = -1;
  for (const p of sorted) {
    if (prev !== -1 && p - prev > 1) result.push('ellipsis');
    result.push(p);
    prev = p;
  }
  return result;
}

const ALIGN_CLASS: Record<NonNullable<TableColumn<unknown>['align']>, string> = {
  left: 'text-left',
  center: 'text-center',
  right: 'text-right',
};

/** Классы заголовка и ячеек колонки: выравнивание и свой className. */
const cellClass = (col: TableColumn<never>): string =>
  cn(col.align ? ALIGN_CLASS[col.align] : undefined, col.className);

/**
 * Data-driven таблица — вид над уровнем таблицы `@reformer/core/table` поверх презентационного
 * {@link Table}. Режим `settings` создаёт таблицу сам: серверную из `dataProvider` или клиентскую из
 * `data`; режим `table` рисует готовую таблицу из стора приложения — клиентскую над массивом
 * модели или серверную.
 *
 * @example Server-driven список с сортировкой и пагинацией
 * ```tsx
 * import { DataGrid, type TableSettings } from '@reformer/ui-kit/table';
 *
 * const settings: TableSettings<User> = {
 *   columns: [
 *     { id: 'name', header: 'Имя', accessor: (u) => u.name, sortable: true },
 *     { id: 'email', header: 'E-mail', accessor: (u) => u.email },
 *   ],
 *   pageSize: 20,
 *   rowKey: (u) => u.id,
 *   dataProvider: async ({ pagination, sorting }, { signal }) => {
 *     const res = await fetch(`/api/users?page=${pagination.pageIndex}&sort=${sorting[0]?.id ?? ''}`, { signal });
 *     const { rows, total } = await res.json();
 *     return { rows, total };
 *   },
 * };
 *
 * <DataGrid settings={settings} />
 * ```
 *
 * @example Клиентская таблица: строки в памяти, сортировка по значению колонки
 * ```tsx
 * <DataGrid
 *   settings={{
 *     data: users,
 *     columns: [
 *       { id: 'name', header: 'Имя', accessor: (u) => u.name, sortable: true, filterable: true },
 *       {
 *         id: 'role',
 *         header: 'Роль',
 *         accessor: (u) => <Badge>{u.role}</Badge>,
 *         value: (u) => u.role, // сортировка — по тексту роли, а не по разметке ячейки
 *         sortable: true,
 *       },
 *     ],
 *     rowKey: (u) => u.id,
 *   }}
 * />
 * ```
 *
 * @example Таблица из стора приложения: строки — массив модели
 * ```tsx
 * import { arrayOf, createModel, createStore } from '@reformer/core/model';
 * import { createTable } from '@reformer/core/table';
 *
 * const app = createStore(() => {
 *   const model = createModel({ users: arrayOf(blankUser, users) });
 *   const table = createTable({
 *     data: model.$.users,
 *     columns: [{ id: 'name', sortable: true, filterable: true }, { id: 'email' }],
 *     getRowKey: (u) => u.id,
 *     selection: 'multiple',
 *   });
 *   return { model, table };
 * });
 *
 * <DataGrid
 *   table={app.table}
 *   columns={[
 *     { id: 'name', header: 'Имя', accessor: (u) => u.name },
 *     { id: 'email', header: 'E-mail', accessor: (u) => u.email },
 *   ]}
 * />
 * ```
 */
export function DataGrid<Row>(props: DataGridProps<Row>): React.ReactNode {
  if ('table' in props) {
    return (
      <DataGridView
        table={props.table}
        columns={props.columns}
        onSelectionChange={props.onSelectionChange}
        className={props.className}
      />
    );
  }
  const { settings } = props;
  // Состав таблицы фиксируется при создании: сменился — новая таблица (ключ компонента).
  const shape = [
    'data' in settings ? 'client' : 'server',
    settings.selection ?? 'none',
    settings.rowKey ? 'key' : 'index',
    ...settings.columns.map(
      (c) => `${c.id}:${c.sortable ? 's' : ''}${c.filterable ? 'f' : ''}${c.value ? 'v' : ''}`
    ),
  ].join('|');
  return <SettingsDataGrid key={shape} settings={settings} className={props.className} />;
}

/** Колонка настроек по id — свежие колбэки колонки (значение) читаются через неё. */
function columnOf<Row>(
  settings: TableSettings<Row> | ClientTableSettings<Row>,
  id: string
): TableColumn<Row> | undefined {
  return settings.columns.find((column) => column.id === id);
}

/** Режим `settings`: таблица уровня, созданная гридом, — серверная или клиентская. */
function SettingsDataGrid<Row>({
  settings,
  className,
}: {
  settings: TableSettings<Row> | ClientTableSettings<Row>;
  className?: string;
}): React.ReactNode {
  // Свежие колбэки — через ref: их идентичность меняется на каждый рендер родителя.
  const latest = React.useRef(settings);
  latest.current = settings;
  const store = useStore(() =>
    createStore(() => {
      const columns: ColumnDef<Row, string>[] = settings.columns.map((c) => ({
        id: c.id,
        sortable: c.sortable ?? false,
        filterable: c.filterable ?? false,
        ...(c.value ? { value: (row: Row) => columnOf(latest.current, c.id)?.value?.(row) } : {}),
      }));
      const common = {
        columns,
        getRowKey: settings.rowKey ? (row: Row) => latest.current.rowKey!(row) : undefined,
        pageSize: settings.pageSize ?? 10,
        selection: settings.selection ?? 'none',
      };
      if ('data' in settings) {
        // Клиентская таблица: строки — сигнал, новый массив из настроек пишется в него.
        const data = signal<readonly Row[]>(settings.data);
        return {
          table: createTable<Row, string>({ ...common, data }),
          mount: (): void => {},
          setData: (rows: readonly Row[]): void => {
            if (data.peek() !== rows) data.value = rows;
          },
        };
      }
      // Загрузка — после монтирования: на сервере и в отброшенном рендере StrictMode запроса нет.
      const mounted = signal(false);
      const table = createTable<Row, string>({
        ...common,
        dataProvider: (query, ctx) =>
          (latest.current as TableSettings<Row>).dataProvider(query, ctx),
        enabled: () => mounted.value,
      });
      return {
        table,
        mount: (): void => {
          mounted.value = true;
        },
        setData: (): void => {},
      };
    })
  );
  const { table } = store;
  React.useEffect(() => store.mount(), [store]);

  // `pageSize` из настроек — не только начальное значение: смена — на первую страницу.
  const pageSize = settings.pageSize ?? 10;
  React.useEffect(() => {
    if (table.pageSize.peek() !== pageSize) table.setPageSize(pageSize);
  }, [table, pageSize]);

  // Новый массив строк клиентской таблицы — в её сигнал.
  const data = 'data' in settings ? settings.data : undefined;
  React.useEffect(() => {
    if (data) store.setData(data);
  }, [store, data]);

  return (
    <DataGridView
      table={table}
      columns={settings.columns}
      onSelectionChange={(selection) => latest.current.onSelectionChange?.(selection)}
      className={className}
    />
  );
}

/** Вид: рисует таблицу уровня и вызывает её команды. */
function DataGridView<Row>({
  table,
  columns,
  onSelectionChange,
  className,
}: {
  table: Omit<TableLevel<Row, string>, 'dispose'>;
  columns: TableColumn<Row>[];
  onSelectionChange?: (selection: TableSelection<Row>) => void;
  className?: string;
}): React.ReactNode {
  const t = useKitMessages();
  // Общее имя радио-группы режима `single`: без него радио не связаны — стрелки не переводят выбор,
  // а Tab заходит в каждую строку по отдельности.
  const radioGroupName = React.useId();

  // Лицо таблицы — одним useLevel: перерисовка только при смене прочитанного. Выбор, сортировку
  // колонки и фильтр читают свои компоненты ниже.
  const view = useLevel(table);
  const rows = view.rows;
  const status = view.status;
  const refreshing = view.refreshing;
  const error = view.error;
  const pageIndex = view.pageIndex;
  const pageCount = view.pageCount;
  const visibleIds = view.visibleColumns;
  const selection = table.selection.mode;

  // Выделение наружу — после каждого изменения выбора (не на старте).
  const onSelectionChangeRef = React.useRef(onSelectionChange);
  onSelectionChangeRef.current = onSelectionChange;
  React.useEffect(
    () =>
      watchField(table.selection.keys, (keys) =>
        onSelectionChangeRef.current?.({
          keys: [...keys],
          rows: [...table.selection.rows.peek()],
        })
      ),
    [table]
  );

  const faces = table.columns as Readonly<Record<string, TableColumnFace>>;
  const faceOf = (id: string): TableColumnFace | undefined =>
    Object.prototype.hasOwnProperty.call(faces, id) ? faces[id] : undefined;
  // Колонка уровня видна по его состоянию; колонка без пары (действия) — всегда. Тот же массив,
  // пока не сменились колонки или видимость: строки (`React.memo`) не перерисовываются зря.
  const shown = React.useMemo(
    () =>
      columns.filter(
        (col) => !Object.prototype.hasOwnProperty.call(faces, col.id) || visibleIds.includes(col.id)
      ),
    [columns, faces, visibleIds]
  );
  const filterable = shown.filter((col) => faceOf(col.id)?.filterable);
  const leafCount = shown.length + (selection === 'none' ? 0 : 1);
  const defaultFilterDelay = table.mode === 'server' ? SERVER_FILTER_DELAY : 0;

  // Ни разу не грузили (`idle` до монтирования) — тот же индикатор, что и первая загрузка.
  const shownStatus = status === 'idle' ? 'loading' : status;
  const errorMessage = error instanceof Error && error.message ? error.message : null;
  const canPrev = pageIndex > 0;
  const canNext = pageIndex < pageCount - 1;
  const selectRowLabel = t('kit.table.selectRow');

  return (
    <div data-slot="data-grid" className={cn('w-full space-y-3', className)}>
      {filterable.length > 0 && (
        <div data-slot="data-grid-toolbar" className="flex flex-wrap items-center gap-2">
          {filterable.map((col) => {
            // Плейсхолдер — не подпись: он исчезает при вводе и читается не всеми скринридерами.
            const headerText =
              typeof col.header === 'string' || typeof col.header === 'number'
                ? String(col.header)
                : col.id;
            return (
              <FilterInput
                key={col.id}
                face={faceOf(col.id)!}
                columnId={col.id}
                delay={col.filterDelay ?? defaultFilterDelay}
                label={col.filterLabel ?? t('kit.table.filter', { column: headerText })}
                placeholder={col.filterPlaceholder ?? col.id}
              />
            );
          })}
        </div>
      )}

      <AsyncBoundary
        status={shownStatus}
        refreshing={refreshing}
        error={errorMessage ?? t('kit.table.loadError')}
        onRetry={() => table.reload()}
      >
        <div
          data-slot="data-grid-ready"
          className={cn('space-y-3 transition-opacity', refreshing && 'opacity-60')}
        >
          <Table>
            <TableHeader>
              <TableRow>
                {selection !== 'none' && (
                  <TableHead>
                    {selection === 'multiple' ? (
                      <SelectAllCheckbox
                        selection={table.selection}
                        label={t('kit.table.selectAll')}
                      />
                    ) : null}
                  </TableHead>
                )}
                {shown.map((col) => {
                  const face = faceOf(col.id);
                  return face?.sortable ? (
                    <SortableHead key={col.id} face={face} className={cellClass(col)}>
                      {col.header}
                    </SortableHead>
                  ) : (
                    <TableHead key={col.id} className={cellClass(col)}>
                      {col.header}
                    </TableHead>
                  );
                })}
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows.length === 0 ? (
                <TableRow>
                  <TableCell colSpan={leafCount} className="h-24 text-center text-muted-foreground">
                    {t('kit.table.empty')}
                  </TableCell>
                </TableRow>
              ) : (
                rows.map((row) => (
                  <DataGridRow
                    key={row.key}
                    row={row}
                    columns={shown}
                    selection={selection}
                    radioGroupName={radioGroupName}
                    selectLabel={selectRowLabel}
                  />
                ))
              )}
            </TableBody>
          </Table>

          {pageCount > 1 && (
            <Pagination>
              <PaginationContent>
                <PaginationItem>
                  <PaginationPrevious
                    href="#"
                    aria-disabled={!canPrev}
                    className={cn(!canPrev && 'pointer-events-none opacity-50')}
                    onClick={(e) => {
                      e.preventDefault();
                      table.prevPage();
                    }}
                  />
                </PaginationItem>
                {pageWindow(pageIndex, pageCount).map((p, i) =>
                  p === 'ellipsis' ? (
                    <PaginationItem key={`e-${i}`}>
                      <PaginationEllipsis />
                    </PaginationItem>
                  ) : (
                    <PaginationItem key={p}>
                      <PaginationLink
                        href="#"
                        isActive={p === pageIndex}
                        onClick={(e) => {
                          e.preventDefault();
                          table.setPage(p);
                        }}
                      >
                        {p + 1}
                      </PaginationLink>
                    </PaginationItem>
                  )
                )}
                <PaginationItem>
                  <PaginationNext
                    href="#"
                    aria-disabled={!canNext}
                    className={cn(!canNext && 'pointer-events-none opacity-50')}
                    onClick={(e) => {
                      e.preventDefault();
                      table.nextPage();
                    }}
                  />
                </PaginationItem>
              </PaginationContent>
            </Pagination>
          )}
        </div>
      </AsyncBoundary>
    </div>
  );
}

/** Props строки грида. */
interface DataGridRowProps<Row> {
  row: TableRowFace<Row>;
  columns: readonly TableColumn<Row>[];
  selection: SelectionMode;
  radioGroupName: string;
  selectLabel: string;
}

/**
 * Строка грида. Выбор строки — своя подписка (`row.selected`): смена выбора перерисовывает только
 * эту строку. `React.memo`: перерисовка грида (загрузка поверх страницы, другая страница) не трогает
 * строки, лицо которых не сменилось.
 */
const DataGridRow = React.memo(function DataGridRow<Row>({
  row,
  columns,
  selection,
  radioGroupName,
  selectLabel,
}: DataGridRowProps<Row>): React.ReactNode {
  const values = useLevel(row);
  // Без колонки выбора `selected` не читается — и не подписывает строку.
  const selected = selection !== 'none' && values.selected;
  return (
    <TableRow data-state={selected ? 'selected' : undefined}>
      {selection !== 'none' && (
        <TableCell>
          <input
            type={selection === 'multiple' ? 'checkbox' : 'radio'}
            name={selection === 'single' ? radioGroupName : undefined}
            aria-label={selectLabel}
            checked={selected}
            onChange={() => (selection === 'multiple' ? row.toggle() : row.select())}
          />
        </TableCell>
      )}
      {columns.map((col) => (
        <TableCell key={col.id} className={cellClass(col)}>
          {col.accessor?.(row.value) ?? null}
        </TableCell>
      ))}
    </TableRow>
  );
}) as <Row>(props: DataGridRowProps<Row>) => React.ReactNode;

/**
 * Флажок «выбрать все на странице». Выбрана часть строк страницы — неопределённое состояние
 * (`indeterminate`): это свойство элемента, а не атрибут, его ставит ref.
 */
function SelectAllCheckbox({
  selection,
  label,
}: {
  selection: TableSelectionFace<unknown>;
  label: string;
}): React.ReactNode {
  const { allOnPage, someOnPage } = useLevel(selection);
  // Ref-колбэк — в фиксации, до отрисовки кадра: флажок не мигает прежним состоянием.
  const mark = React.useCallback(
    (element: HTMLInputElement | null) => {
      if (element) element.indeterminate = someOnPage;
    },
    [someOnPage]
  );
  return (
    <input
      ref={mark}
      type="checkbox"
      aria-label={label}
      checked={allOnPage}
      onChange={() => selection.toggleAllOnPage()}
    />
  );
}

/**
 * Заголовок сортируемой колонки. Направление и приоритет — из колонки уровня (`sort`,
 * `sortIndex`): своей копии сортировки у вида нет.
 */
function SortableHead({
  face,
  className,
  children,
}: {
  face: TableColumnFace;
  className: string;
  children: React.ReactNode;
}): React.ReactNode {
  const { sort, sortIndex } = useLevel(face);
  // aria-sort — только у главной колонки сортировки: по ARIA он ставится на один заголовок за раз.
  const ariaSort =
    sortIndex === 0 && sort !== null ? (sort === 'asc' ? 'ascending' : 'descending') : undefined;
  return (
    <TableHead aria-sort={ariaSort} className={className}>
      <button
        type="button"
        data-slot="data-grid-sort"
        onClick={(e) => face.toggleSort({ multi: e.shiftKey })}
        className="inline-flex items-center gap-1 select-none hover:text-foreground"
      >
        {children}
        {sort === 'asc' ? (
          <ArrowUp className="size-3.5" />
        ) : sort === 'desc' ? (
          <ArrowDown className="size-3.5" />
        ) : (
          <ChevronsUpDown className="size-3.5 opacity-50" />
        )}
      </button>
    </TableHead>
  );
}

/**
 * Поле фильтра колонки. Ввод — в своё состояние, в фильтр таблицы — после паузы `delay`: у
 * серверной таблицы запрос уходит не на каждую клавишу. Фильтр, сменившийся не вводом (сброс,
 * адрес, поле модели), поле показывает сразу, а отложенную запись отменяет.
 */
function FilterInput({
  face,
  columnId,
  delay,
  label,
  placeholder,
}: {
  face: TableColumnFace;
  columnId: string;
  delay: number;
  label: string;
  placeholder: string;
}): React.ReactNode {
  const { filter } = useLevel(face);
  const applied = filter === undefined || filter === null ? '' : String(filter);
  const [draft, setDraft] = React.useState(applied);
  /** Последнее значение, которое поле записало в фильтр, — его возврат от уровня не внешний. */
  const written = React.useRef(applied);
  const timer = React.useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  React.useEffect(() => {
    if (applied === written.current) return;
    written.current = applied;
    clearTimeout(timer.current);
    setDraft(applied);
  }, [applied]);
  React.useEffect(() => () => clearTimeout(timer.current), []);

  const write = (text: string): void => {
    written.current = text;
    face.setFilter(text || undefined);
  };

  return (
    <input
      type="text"
      data-slot="data-grid-filter"
      data-testid={`filter-${columnId}`}
      aria-label={label}
      placeholder={placeholder}
      value={draft}
      onChange={(e) => {
        const text = e.target.value;
        setDraft(text);
        clearTimeout(timer.current);
        if (delay > 0) timer.current = setTimeout(() => write(text), delay);
        else write(text);
      }}
      className="h-9 rounded-md border border-input bg-transparent px-3 text-sm shadow-xs outline-none focus-visible:ring-2 focus-visible:ring-ring"
    />
  );
}
