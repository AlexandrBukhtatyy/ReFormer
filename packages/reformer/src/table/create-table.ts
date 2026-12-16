/**
 * Уровень таблицы над моделью: сортировка, фильтры, страницы, видимость колонок и выбор строк —
 * сигналами. Строками владеет модель (клиентский режим) или провайдер (серверный); таблица
 * владеет только состоянием вида.
 *
 * Определение — {@link tableLevel} на наборе уровня: чистый `setup` (состояние вида, правила,
 * лица колонок и строк), первая загрузка серверного режима — в `ctx.onLoad`, поправка привязанной
 * страницы на старте — в `ctx.onStart`. {@link createTable} — тот же уровень вне приложения.
 *
 * @module table/create-table
 */

import {
  batch,
  computed,
  signal,
  untracked,
  type ReadonlySignal,
  type Signal,
} from '@preact/signals-core';
import { canReadNodeEnvironment } from '../runtime-environment';
import { isSignal } from '../signals';
import { watchField } from '../model/behaviors-value';
import { isModelArraySignal } from '../model/model-signals-proxy';
import { modelOf } from '../model/model-value-proxy';
import { rowKeyOf } from '../model/row-key';
import { shallowEqual } from '../model/scope';
import type { LevelContext } from '../levels/context';
import { createLevel, defineLevel, type LevelDef, type LevelSpec } from '../levels/define-level';
import type { DepsMap, ResolvedDeps } from '../levels/token';
import { resourceLevel } from '../resource/resource';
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
  TablePage,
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
   * Число строк известно и верно для текущих фильтров — по нему правило ограничивает номер
   * страницы. Серверный режим — когда пришёл ответ на запрос с теми же фильтрами (число строк от
   * страницы и сортировки не зависит); клиентский — когда в массиве есть строки (пустой массив —
   * данные ещё не пришли).
   */
  readonly sized: ReadonlySignal<boolean>;
  /**
   * Число строк известно хотя бы по прежнему ответу — по нему команды страниц ограничивают номер.
   * Серверный режим — после первого ответа, в том числе во время перезагрузки; клиентский — как
   * {@link Source.sized}.
   */
  readonly counted: ReadonlySignal<boolean>;
  reload(): void;
  /** Дождаться загрузки страницы; клиентский режим — сразу. */
  settled(): Promise<void>;
}

/** Состояние вида: записываемые источники и то, что видно снаружи. */
interface ViewState {
  readonly sorting: Signal<readonly SortEntry[]>;
  /** Карта фильтров колонок без своей привязки: поле `state.filters` или свой сигнал. */
  readonly filterMap: Signal<TableFilters>;
  /** Сигналы фильтров колонок с привязкой `ColumnDef.filter`: id колонки → сигнал. */
  readonly columnFilters: ReadonlyMap<string, Signal<unknown>>;
  /** Активные фильтры: карта плюс непустые привязанные фильтры колонок. Только чтение. */
  readonly filters: ReadonlySignal<TableFilters>;
  readonly pageIndex: Signal<number>;
  readonly pageSize: Signal<number>;
  readonly selected: Signal<ReadonlySet<RowKey>>;
  readonly hidden: Signal<ReadonlySet<string>>;
  /** Только чтение для лица: привязанное поле модели наружу не уходит. */
  readonly views: {
    readonly sorting: ReadonlySignal<readonly SortEntry[]>;
    readonly pageIndex: ReadonlySignal<number>;
    readonly pageSize: ReadonlySignal<number>;
    readonly selected: ReadonlySignal<ReadonlySet<RowKey>>;
  };
}

/** Лицо уровня таблицы: `dispose` добавляет хозяин (`createLevel` или приложение). */
type TableFace<Row, Id extends string> = Omit<Table<Row, Id>, 'dispose'>;

/**
 * Пустой выбор — каждый раз новый `Set`. Общий на модуль экземпляр не годится: `Object.freeze`
 * не мешает `add`, и выбор, испорченный в одной таблице, оказался бы во всех (на сервере — во всех
 * запросах).
 */
const emptyKeys = (): ReadonlySet<RowKey> => new Set<RowKey>();

/** Множество в снимке — массивом строк: снимок SSR и devtools — JSON. */
const SET_STATE = {
  serialize: (value: ReadonlySet<string>): string[] => [...value],
  parse: (raw: unknown): ReadonlySet<string> | undefined =>
    Array.isArray(raw) && raw.every((item) => typeof item === 'string') ? new Set(raw) : undefined,
};

/**
 * Определение уровня таблицы — для приложения и своих уровней. Generic, как {@link createTable}:
 * тип строки и id колонок выводятся из опций.
 *
 * @group Table
 */
export interface TableLevel extends Omit<
  LevelDef<TableFace<unknown, string>, TableOptions<unknown, string>>,
  'with'
> {
  /** Спецификация уровня с опциями — см. {@link TableOptions}. */
  <Row, const Id extends string = string>(
    options: TableOptions<Row, Id>
  ): LevelSpec<TableFace<Row, Id>>;
  /**
   * Спецификация, опции которой зависят от других уровней: например, язык коллации — от уровня
   * языка приложения.
   *
   * @param deps - Зависимости опций: имя → токен.
   * @param options - Опции по лицам зависимостей.
   */
  with<E extends DepsMap, Row, const Id extends string = string>(
    deps: E,
    options: (deps: ResolvedDeps<E>) => TableOptions<Row, Id>
  ): LevelSpec<TableFace<Row, Id>>;
}

/**
 * Уровень таблицы на наборе уровня: `tableLevel(options)` — спецификация для приложения или
 * `createLevel`.
 *
 * - `setup` чистый: объявляет состояние вида и правила, в привязанные поля модели не пишет и
 *   запросов не шлёт.
 * - Серверный режим запрашивает первую страницу в `ctx.onLoad`: на сервере до снимка, на клиенте
 *   при первом старте. Готовность приложения ждёт ответа.
 * - Привязанная страница за последней на старте становится последней в `ctx.onStart`.
 * - Сортировка, фильтры, страница, размер страницы, выбор и скрытые колонки — состояние для снимка
 *   SSR (`ctx.state`); в серверном режиме — и загруженная страница с её запросом (`page.state`,
 *   `page.request`): после гидратации тот же запрос не повторяется. Состояние, привязанное к полю
 *   модели, в снимок уровня не попадает: его источник — модель.
 * - Правила таблицы гидратацию (`ctx.replaying`) пропускают. Фильтр и страница, записанные в одном
 *   `batch` (восстановление из адреса), страницу не сбрасывают.
 * - Команды лица — команды уровня (`ctx.command`): в приложении их видит трассировка.
 *
 * @example
 * ```typescript
 * import { createLevel } from '@reformer/core/app';
 * import { tableLevel } from '@reformer/core/table';
 *
 * const users = createLevel(
 *   tableLevel({
 *     data: model.$.users,
 *     columns: [{ id: 'name', sortable: true }],
 *     getRowKey: (u) => u.id,
 *     locale: () => 'ru', // одна коллация на сервере и в браузере
 *   })
 * );
 * await users.settled();
 * ```
 *
 * @group Table
 */
export const tableLevel = defineLevel<TableFace<unknown, string>, TableOptions<unknown, string>>({
  id: 'reformer/table@1',
  setup: setupTable,
}) as unknown as TableLevel;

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
 * страница (если страница не записана в том же `batch`); строк стало меньше — номер страницы не
 * дальше последней; строки пропали — их ключи уходят из выбора.
 * Номер страницы ограничивается, только когда число строк известно: в серверном режиме — после
 * ответа на те же фильтры, в клиентском — на непустом массиве. Страница из адреса переживает
 * загрузку данных. В серверном режиме страница за последней известной в запрос не идёт: первая
 * загрузка со страницей за пределами данных — два запроса (`[7]`, затем `[2]`), дальше — один
 * запрос сразу за последней страницей или ни одного, если она уже показана.
 *
 * Это {@link tableLevel} вне приложения (`createLevel`): уровень собирается и сразу стартует.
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
 * await orders.settled(); // первая страница пришла
 * ```
 *
 * @group Table
 */
export function createTable<Row, const Id extends string = string>(
  options: TableOptions<Row, Id>
): Table<Row, Id> {
  return createLevel(tableLevel(options));
}

/** `setup` уровня таблицы. */
function setupTable<Row, Id extends string>(
  ctx: LevelContext<unknown>,
  options: TableOptions<Row, Id>
): TableFace<Row, Id> {
  const columns = options.columns;
  const byId = new Map<string, ColumnDef<Row, Id>>(columns.map((c) => [c.id, c]));
  const selectionMode = options.selection ?? 'none';
  const multiSort = options.multiSort ?? true;
  // Состояние и его объявления для снимка — до правил: значения из снимка их не будят.
  const state = createViewState(ctx, options);
  const server = 'dataProvider' in options;

  // Ключ строки — индекс: выбор по нему ненадёжен. Без выбора индекс ничему не мешает.
  const onIndexKey = selectionMode === 'none' ? undefined : indexKeyWarning(server);
  const onKeys = options.getRowKey ? duplicateKeyWarning() : undefined;
  const source: Source<Row> = server
    ? serverSource(
        ctx,
        options as ServerTableOptions<Row, Id>,
        () => query.value,
        state.filters,
        onIndexKey,
        onKeys
      )
    : clientSource(ctx, options as ClientTableOptions<Row, Id>, state, byId, onIndexKey, onKeys);

  /** `setup` закончен: правила пишут в привязанные поля только после сборки. */
  let built = false;
  const pageCount = computed(() =>
    Math.max(1, Math.ceil(source.total.value / Math.max(1, state.pageSize.value)))
  );
  // Последняя страница, когда число строк известно (см. R2); иначе границы нет.
  const lastPage = computed(() => (source.sized.value ? pageCount.value - 1 : Infinity));

  // Запрос страницы. В серверном режиме страница за последней известной в запрос не идёт: запрос
  // сразу уходит за последней, а номер страницы догоняет его по правилу R2. Так страница из адреса
  // за пределами данных не стоит лишнего запроса, когда число строк уже известно.
  const query = computed<TableQuery>(() => ({
    filters: state.filters.value,
    pagination: {
      pageIndex: server ? Math.min(state.pageIndex.value, lastPage.value) : state.pageIndex.value,
      pageSize: state.pageSize.value,
    },
    sorting: state.sorting.value.map((entry) => ({ id: entry.id, desc: entry.desc })),
  }));

  // ── Правила: внешние записи в привязанные поля ─────────────────────────────────────────
  // Каждое правило читает один сигнал и пишет другой, поэтому пишет сразу, в том же проходе
  // эффектов: смена ключа загрузки и поправка страницы дают один запрос. Гидратацию
  // (ctx.replaying) правила пропускают: снимок согласован сам с собой.
  // R1. Сменились фильтры — первая страница. Страница, сменившаяся в той же записи (`batch`:
  // восстановление из адреса или снимка), остаётся: она пришла из того же источника, что и фильтр.
  let seenFilters = state.filters.peek();
  let seenPage = state.pageIndex.peek();
  ctx.scope.effect(() => {
    const filters = state.filters.value;
    let page = state.pageIndex.value;
    untracked(() => {
      if (filters !== seenFilters && page === seenPage && page !== 0 && !ctx.replaying) {
        state.pageIndex.value = page = 0;
      }
    });
    seenFilters = filters;
    seenPage = page;
  });
  // R2. Строк стало меньше — номер страницы не дальше последней. Только когда число строк
  // известно: серверный режим — после ответа на те же фильтры, клиентский — на непустом массиве.
  // Иначе страница из адреса обрезалась бы до первой, пока данные не загружены. Серверный режим
  // ограничивает так же запись страницы за последней известной (адрес, модель): запрос уже ушёл за
  // последней (query), номер страницы догоняет его. Первый прогон эффекта — на сборке, а setup в
  // привязанные поля не пишет: граница из снимка (гидратация) уже известна, но страница из адреса
  // ограничивается на старте (onStart ниже). Запрос и без записи идёт за последней страницей.
  const trimPage = (last: number): void => {
    if (state.pageIndex.peek() > last) state.pageIndex.value = last;
  };
  if (server) {
    ctx.scope.effect(() => {
      const last = lastPage.value;
      if (state.pageIndex.value > last && built && !ctx.replaying) untracked(() => trimPage(last));
    });
  } else {
    watchField(lastPage, (last) => {
      if (!ctx.replaying) trimPage(last);
    });
  }
  // Привязанная страница за последней уже на старте — на последнюю. В onStart: setup в
  // привязанные поля не пишет, иначе сервер и гидратация увидели бы разные значения.
  ctx.onStart(() => trimPage(lastPage.peek()));
  /** Значения выбранных строк в момент выбора: строка с другой страницы в `page` уже не лежит. */
  const remembered = new Map<RowKey, Row>();
  // R3. Строки пропали — их ключи уходят из выбора, а запомненные значения — из `remembered`:
  // иначе ключ, снова записанный в выбор извне, показал бы в `selection.rows` удалённую строку.
  // Без стабильного ключа серверного режима ключ — индекс на странице: в новых строках он
  // указывает на другую строку, выбор и запомненные значения сбрасываются целиком. Со
  // стабильным ключом строки других страниц остаются выбранными — правило их не трогает.
  watchField(source.all, (entries) => {
    if (ctx.replaying || (server && options.getRowKey)) return;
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
    (faces as Record<string, TableColumnFace>)[column.id] = columnFace(
      ctx,
      column,
      state,
      multiSort
    );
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
  /**
   * Выбор строки по ключу. Выбрать можно только известную строку — строку страницы или, в
   * клиентском режиме, любую строку данных: её значение помнит `selection.rows`. Снять — любую.
   */
  const selectRow = ctx.command('select', (key: RowKey, on: boolean): void => {
    if (selectionMode === 'none') return;
    const current = state.selected.peek();
    if (current.has(key) === on && (selectionMode === 'multiple' || !on || current.size === 1))
      return;
    if (on) {
      const entry: Entry<Row> | undefined =
        rowFaces.get(key) ?? source.all.peek().find((candidate) => candidate.key === key);
      if (!entry) return;
      remembered.set(key, entry.value);
    }
    if (selectionMode === 'single') {
      write(on ? new Set([key]) : emptyKeys());
      return;
    }
    const next = new Set(current);
    if (on) next.add(key);
    else next.delete(key);
    write(next);
  });

  const rows = computed(() => {
    const page = source.page.value;
    const next = page.map((entry) => {
      const cached = rowFaces.get(entry.key);
      if (cached && cached.value === entry.value && cached.model === entry.model) return cached;
      const face = rowFace(entry, state.selected, selectRow);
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
    keys: state.views.selected,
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
    toggleAllOnPage: ctx.command('toggleAllOnPage', (): void => {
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
    }),
    clear: ctx.command('clearSelection', (): void => {
      if (state.selected.peek().size > 0) write(emptyKeys());
    }),
  };

  /**
   * Последняя страница для команд: пока число строк неизвестно, границы нет. Во время
   * перезагрузки граница — по прежнему ответу: подряд идущие «вперёд» не уходят за последнюю.
   */
  const commandLastPage = (): number => (source.counted.peek() ? pageCount.peek() - 1 : Infinity);

  const face: TableFace<Row, Id> = {
    mode: server ? 'server' : 'client',
    columns: faces,
    visibleColumns,
    rows,
    // Чтение внутри computed или эффекта подписывает на строки страницы.
    row: (key: RowKey) => rows.value.find((row) => row.key === key),
    sorting: state.views.sorting,
    filters: state.filters,
    pageIndex: state.views.pageIndex,
    pageSize: state.views.pageSize,
    pageCount,
    total: source.total,
    query,
    status: source.status,
    refreshing: source.refreshing,
    error: source.error,
    selection,
    setPage: ctx.command('setPage', (index: number): void => {
      state.pageIndex.value = Math.max(0, Math.min(Math.trunc(index), commandLastPage()));
    }),
    nextPage: ctx.command('nextPage', (): void => {
      if (state.pageIndex.peek() < commandLastPage()) state.pageIndex.value += 1;
    }),
    prevPage: ctx.command('prevPage', (): void => {
      if (state.pageIndex.peek() > 0) state.pageIndex.value -= 1;
    }),
    setPageSize: ctx.command('setPageSize', (size: number): void => {
      batch(() => {
        state.pageSize.value = Math.max(1, Math.trunc(size));
        state.pageIndex.value = 0;
      });
    }),
    setSorting: ctx.command('setSorting', (sorting: readonly SortEntry[]): void => {
      state.sorting.value = sorting.map((entry) => ({ id: entry.id, desc: entry.desc }));
    }),
    clearFilters: ctx.command('clearFilters', (): void => {
      batch(() => {
        if (Object.keys(state.filterMap.peek()).length > 0) state.filterMap.value = {};
        for (const bound of state.columnFilters.values()) {
          const current = bound.peek();
          if (!isEmptyBoundFilter(current)) bound.value = clearedFilter(current);
        }
        state.pageIndex.value = 0;
      });
    }),
    reload: ctx.command('reload', (): void => source.reload()),
    settled: () => source.settled(),
  };
  // Шов для слоёв поверх таблицы (редактирование строк): их состояние — в реестре расширений.
  registerTable(face, ctx.scope);
  built = true;
  return face;
}

/**
 * Состояние вида: привязанные поля из `state` или свои сигналы с начальными значениями, и его
 * объявления для снимка (`ctx.state`). Привязанное к полю модели в снимок уровня не попадает.
 */
function createViewState<Row, Id extends string>(
  ctx: LevelContext<unknown>,
  options: TableOptions<Row, Id>
): ViewState {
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
  const sorting = ctx.bind<readonly SortEntry[]>(bound.sorting, []);
  const filterMap = ctx.bind<TableFilters>(bound.filters, initialFilters);
  const pageIndex = ctx.bind(bound.pageIndex, 0);
  const pageSize = ctx.bind(bound.pageSize, options.pageSize ?? 10);
  const selected = ctx.bind<ReadonlySet<RowKey>>(bound.selected, emptyKeys());
  const hidden = ctx.bind<ReadonlySet<string>>(bound.hidden, initialHidden);
  ctx.state('sorting', sorting.write);
  ctx.state('filters', filterMap.write);
  ctx.state('pageIndex', pageIndex.write);
  ctx.state('pageSize', pageSize.write);
  ctx.state('selected', selected.write, SET_STATE);
  ctx.state('hidden', hidden.write, SET_STATE);
  return {
    sorting: sorting.write,
    filterMap: filterMap.write,
    columnFilters,
    filters:
      columnFilters.size === 0 ? filterMap.view : mergeFilters(filterMap.write, columnFilters),
    pageIndex: pageIndex.write,
    pageSize: pageSize.write,
    selected: selected.write,
    hidden: hidden.write,
    views: {
      sorting: sorting.view,
      pageIndex: pageIndex.view,
      pageSize: pageSize.view,
      selected: selected.view,
    },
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

/**
 * Лицо колонки: сигналы её состояния и команды. Команды — команды уровня с именем
 * `columns.<id>.<команда>`.
 */
function columnFace<Row, Id extends string>(
  ctx: LevelContext<unknown>,
  column: ColumnDef<Row, Id>,
  state: ViewState,
  multiSort: boolean
): TableColumnFace<Id> {
  const { id } = column;
  const sortable = column.sortable ?? false;
  const filterable = column.filterable ?? false;
  const command = <A extends unknown[]>(name: string, fn: (...args: A) => void) =>
    ctx.command(`columns.${id}.${name}`, fn);
  const sortIndex = computed(() => state.sorting.value.findIndex((entry) => entry.id === id));
  const sort = computed<SortDirection | null>(() => {
    const entry = state.sorting.value[sortIndex.value];
    return entry === undefined ? null : entry.desc ? 'desc' : 'asc';
  });
  const applySort = (direction: SortDirection | null, options?: { multi?: boolean }): void => {
    if (!sortable) return;
    state.sorting.value = withSort(
      state.sorting.peek(),
      id,
      direction,
      multiSort && (options?.multi ?? false)
    );
  };
  const bound = state.columnFilters.get(id);
  const applyFilter = (value: unknown): void => {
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
    toggleSort: command('toggleSort', (options?: { multi?: boolean }) =>
      applySort(nextDirection(sort.peek()), options)
    ),
    setSort: command('setSort', applySort),
    setFilter: command('setFilter', applyFilter),
    clearFilter: command('clearFilter', () => applyFilter(undefined)),
    setVisible: command('setVisible', (visible: boolean) => {
      const hidden = state.hidden.peek();
      if (hidden.has(id) !== visible) return;
      const next = new Set(hidden);
      if (visible) next.delete(id);
      else next.add(id);
      state.hidden.value = next;
    }),
  });
}

/** Лицо строки. Выбор — команда уровня `select(key, on)`. */
function rowFace<Row>(
  entry: Entry<Row>,
  selected: ReadonlySignal<ReadonlySet<RowKey>>,
  select: (key: RowKey, on: boolean) => void
): TableRow<Row> {
  const isSelected = computed(() => selected.value.has(entry.key));
  return Object.freeze({
    key: entry.key,
    value: entry.value,
    model: entry.model,
    selected: isSelected,
    select: (on = true) => select(entry.key, on),
    toggle: () => select(entry.key, !isSelected.peek()),
  });
}

/** Ветки предупреждений разработки: бандлер потребителя вырезает их по `NODE_ENV`. */
const inDevelopment = (): boolean =>
  /* @__PURE__ */ canReadNodeEnvironment() && process.env.NODE_ENV !== 'production';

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
    if (inDevelopment()) {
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

/**
 * Предупреждение об одинаковых ключах `getRowKey` — одно на таблицу, в режиме разработки. Строки
 * с одним ключом таблица не различает: выбор, лицо строки и `row(key)` у них общие.
 */
function duplicateKeyWarning(): (entries: readonly Entry<unknown>[]) => void {
  let warned = false;
  return (entries) => {
    if (warned || !inDevelopment()) return;
    const seen = new Set<RowKey>();
    for (const { key } of entries) {
      if (seen.has(key)) {
        warned = true;
        console.warn(
          `[@reformer/core/table] getRowKey: ключ «${key}» у нескольких строк — выбор и лицо ` +
            'строки у них общие. Ключ должен быть уникальным.'
        );
        return;
      }
      seen.add(key);
    }
  };
}

/** Клиентский режим: фильтр → сортировка → страница на `computed`. */
function clientSource<Row, Id extends string>(
  ctx: LevelContext<unknown>,
  options: ClientTableOptions<Row, Id>,
  state: ViewState,
  byId: ReadonlyMap<string, ColumnDef<Row, Id>>,
  onIndexKey: (() => void) | undefined,
  onKeys: ((entries: readonly Entry<Row>[]) => void) | undefined
): Source<Row> {
  const { data, getRowKey } = options;
  const keyOf = (value: Row, index: number, model: object | undefined): RowKey => {
    if (getRowKey) return String(getRowKey(value));
    if (model !== undefined) return String(rowKeyOf(model));
    onIndexKey?.();
    return String(index);
  };

  const entries = computed<readonly Entry<Row>[]>(() => {
    let result: readonly Entry<Row>[];
    if (isModelArraySignal(data)) {
      const values = (data as ReadonlySignal<readonly Row[]>).value;
      const facade = modelOf(data as unknown as { peek(): Row[] }) as unknown as {
        at(index: number): unknown;
      };
      result = values.map((value, index) => {
        const row = facade.at(index);
        const model = row !== null && typeof row === 'object' ? (row as RowModel<Row>) : undefined;
        return { key: keyOf(value, index, model), value, model };
      });
    } else {
      const values = isSignal(data) ? (data as ReadonlySignal<readonly Row[]>).value : data;
      result = (values as readonly Row[]).map((value, index) => ({
        key: keyOf(value, index, undefined),
        value,
        model: undefined,
      }));
    }
    onKeys?.(result);
    return result;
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

  const collator = computed(() => {
    // Коллация рантайма на сервере и в браузере разная: без языка порядок строк из HTML сервера
    // и после гидратации может разойтись. Без языка computed не пересчитывается — одно на таблицу.
    if (ctx.env.ssr && !options.locale && inDevelopment()) {
      console.warn(
        '[@reformer/core/table] сортировка на сервере без locale: коллация сервера и браузера ' +
          'разная, порядок строк после гидратации может разойтись. Задайте locale.'
      );
    }
    return new Intl.Collator(options.locale?.(), { numeric: true });
  });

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

  // Пустой массив — данных ещё нет (массив модели до загрузки): номер страницы не ограничиваем.
  const known = computed(() => entries.value.length > 0);
  return {
    all: entries,
    page,
    total: computed(() => filtered.value.length),
    // Только чтение снаружи: строки в памяти, загрузки нет.
    status: ctx.owned<AsyncStatus>('ready').view,
    refreshing: ctx.owned(false).view,
    error: ctx.owned<unknown>(null).view,
    sized: known,
    counted: known,
    reload: () => {},
    settled: () => Promise.resolve(),
  };
}

/**
 * Серверный режим: страница — ответ провайдера на запрос; загрузка в контексте уровня таблицы
 * (`resourceLevel.setup`, имя `page`).
 *
 * Загрузка — часть уровня: первый запрос — его первая загрузка (`ctx.onLoad`, `setup` запросов не
 * шлёт), ответ ждут готовность приложения и `app.settled()`, страница и её запрос — в снимке
 * таблицы (`page.state`, `page.request`), поэтому после гидратации тот же запрос не повторяется.
 * Команды загрузки (`page.reload`) видит трассировка, снятие таблицы отменяет запрос.
 */
function serverSource<Row, Id extends string>(
  ctx: LevelContext<unknown>,
  options: ServerTableOptions<Row, Id>,
  query: () => TableQuery,
  filters: ReadonlySignal<TableFilters>,
  onIndexKey: (() => void) | undefined,
  onKeys: ((entries: readonly Entry<Row>[]) => void) | undefined
): Source<Row> {
  const { getRowKey } = options;
  /** Запрос последней загрузки: ответ применяется только у последней (`latestOnly` ресурса). */
  let requested: TableQuery | undefined;
  /** Фильтры запроса, ответ на который показан: `total` страницы верен для них. */
  const answered = signal<TableFilters | undefined>(undefined);
  const page = resourceLevel.setup<TablePage<Row>, TableQuery>(ctx, {
    name: 'page',
    key: query,
    load: (q, { signal: abort }) => {
      requested = q;
      return options.dataProvider(q, { signal: abort });
    },
    onSuccess: () => {
      answered.value = requested?.filters;
    },
    enabled: options.enabled,
    keepPrevious: true, // перезагрузка не размонтирует таблицу: фокус не улетает
  });
  // Страница из снимка (гидратация) — ответ на запрос с фильтрами того же снимка: они уже
  // записаны при объявлении состояния. Снимок посреди перезагрузки число строк не даёт.
  if (page.status.peek() === 'ready' && !page.refreshing.peek()) answered.value = filters.peek();
  const keyOf = (value: Row, index: number): RowKey => {
    if (getRowKey) return String(getRowKey(value));
    onIndexKey?.();
    return String(index);
  };
  const entries = computed<readonly Entry<Row>[]>(() => {
    const result = (page.data.value?.rows ?? []).map((value, index) => ({
      key: keyOf(value, index),
      value,
      model: undefined,
    }));
    onKeys?.(result);
    return result;
  });
  return {
    all: entries,
    page: entries,
    total: computed(() => page.data.value?.total ?? 0),
    status: page.status,
    refreshing: page.refreshing,
    error: page.error,
    sized: computed(() => {
      const known = answered.value;
      return known !== undefined && shallowEqual(known, filters.value);
    }),
    counted: computed(() => page.data.value !== undefined),
    reload: () => page.reload(),
    settled: () => page.settled(),
  };
}
