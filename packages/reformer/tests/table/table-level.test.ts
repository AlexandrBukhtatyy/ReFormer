/**
 * Уровень таблицы на наборе уровня (`tableLevel`): то, что видит контейнер приложения.
 *
 * - `setup` чистый: в привязанные поля модели не пишет, запросов не шлёт; привязанная страница
 *   за последней становится последней только при старте, первая страница сервера — в `onLoad`.
 * - Состояние вида — в снимке (`ctx.state`): множества массивами, привязанное к модели — нет.
 * - Правила таблицы гидратацию пропускают; фильтр и страница из одного `batch` страницу не
 *   сбрасывают.
 * - Наружу — только чтение; команды лица — команды уровня (трассировка); `settled()`.
 * - Мелочи: `row(key)` реактивен, одинаковые ключи и сортировка без языка на сервере —
 *   предупреждения в разработке, «вперёд» во время перезагрузки не уходит за последнюю страницу.
 */

import { afterEach, describe, expect, it, vi } from 'vitest';
import { batch, computed, signal, type ReadonlySignal, type Signal } from '@preact/signals-core';
import { arrayOf, createModel } from '../../src/model/index';
import { OwnedSignal } from '../../src/model/owned-signal';
import { buildLevel, type LevelHost } from '../../src/levels/context';
import { createLevel } from '../../src/levels/define-level';
import { resolveEnv, type AppEnv } from '../../src/levels/env';
import { hydrateLevel, levelReady, settleLevel, snapshotLevel } from '../../src/levels/host';
import { defineToken } from '../../src/levels/token';
import { commandTracer, type CommandEvent } from '../../src/levels/trace';
import {
  createTable,
  tableLevel,
  type TableOptions,
  type TablePage,
  type TableQuery,
} from '../../src/table/index';
import { deferred, flushMicrotasks, type Deferred } from '../test-utils/async';

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});

type User = { id: number; name: string; role: string; age: number | null };

const USERS: User[] = [
  { id: 1, name: 'Иван', role: 'admin', age: 30 },
  { id: 2, name: 'анна', role: 'user', age: 25 },
  { id: 3, name: 'Борис', role: 'user', age: null },
  { id: 4, name: 'вера', role: 'admin', age: 41 },
  { id: 5, name: 'Глеб', role: 'user', age: 19 },
];

const COLUMNS = [
  { id: 'name', sortable: true, filterable: true },
  { id: 'role', sortable: true, filterable: true },
  { id: 'age', sortable: true },
] as const;

const blankUser = (): User => ({ id: 0, name: '', role: '', age: null });

/** Собрать уровень таблицы без старта, как это делает контейнер. */
function build<Row, Id extends string>(
  options: TableOptions<Row, Id>,
  host: { env?: Partial<AppEnv> } & Omit<LevelHost, 'env'> = {}
) {
  return buildLevel(tableLevel(options), { ...host, env: resolveEnv(host.env) });
}

/** Провайдер под контролем теста. */
function controlledProvider() {
  const calls: { query: TableQuery; answer: Deferred<TablePage<User>> }[] = [];
  const dataProvider = vi.fn((query: TableQuery) => {
    const answer = deferred<TablePage<User>>();
    calls.push({ query, answer });
    return answer.promise;
  });
  const respond = async (index: number, rows: User[], total: number) => {
    calls[index]!.answer.resolve({ rows, total });
    await flushMicrotasks(6);
  };
  return { dataProvider, calls, respond };
}

const tableWarnings = (warn: { mock: { calls: unknown[][] } }) =>
  warn.mock.calls.map(([message]) => String(message)).filter((m) => m.includes('core/table'));

describe('tableLevel — чистый setup', () => {
  it('setup не пишет в привязанное поле: страница за последней — на последнюю при старте', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const model = createModel({ page: 99, users: arrayOf(blankUser, USERS) });
    const level = build({
      data: model.$.users,
      columns: COLUMNS,
      getRowKey: (u) => u.id,
      pageSize: 2,
      state: { pageIndex: model.$.page },
    });
    expect(model.page).toBe(99);
    expect(level.face.pageIndex.value).toBe(99);
    expect(warn).not.toHaveBeenCalled(); // и предупреждения набора о записи в поле нет
    const stop = level.start();
    expect(model.page).toBe(2);
    stop();
    level.dispose();
  });

  it('серверный режим из снимка: число строк известно на сборке, а страница меняется только на старте', async () => {
    const server = controlledProvider();
    const onServer = build(
      { dataProvider: server.dataProvider, columns: COLUMNS, getRowKey: (u) => u.id, pageSize: 2 },
      { env: { ssr: true } }
    );
    onServer.load();
    await flushMicrotasks();
    await server.respond(0, USERS.slice(0, 2), 5);
    const snapshot = snapshotLevel(onServer);
    onServer.dispose();

    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const client = controlledProvider();
    const pageIndex = signal(7);
    const writes: number[] = [];
    const stopWatch = pageIndex.subscribe((value) => writes.push(value));
    const level = build(
      {
        dataProvider: client.dataProvider,
        columns: COLUMNS,
        getRowKey: (u) => u.id,
        pageSize: 2,
        state: { pageIndex },
      },
      { snapshot: JSON.parse(JSON.stringify(snapshot)) as Record<string, unknown> }
    );
    // Сборка: граница из снимка уже известна, но setup в привязанное поле не пишет.
    expect(pageIndex.value).toBe(7);
    expect(writes).toEqual([7]);
    expect(warn).not.toHaveBeenCalled();
    level.start();
    expect(writes).toEqual([7, 2]);
    await flushMicrotasks();
    expect(client.calls.map((call) => call.query.pagination.pageIndex)).toEqual([2]);
    stopWatch();
    level.dispose();
    warn.mockRestore();
  });

  it('серверный режим на сервере: страница за пределами данных — на последнюю по ответу', async () => {
    // На сервере старта нет: номер страницы догоняет ответ сразу, и HTML показывает страницу,
    // строки которой отрисованы.
    const server = controlledProvider();
    const pageIndex = signal(7);
    const level = build(
      {
        dataProvider: server.dataProvider,
        columns: COLUMNS,
        getRowKey: (u) => u.id,
        pageSize: 2,
        state: { pageIndex },
      },
      { env: { ssr: true } }
    );
    level.load();
    await flushMicrotasks();
    await server.respond(0, [], 5);
    expect(pageIndex.value).toBe(2);
    await flushMicrotasks();
    expect(server.calls.map((call) => call.query.pagination.pageIndex)).toEqual([7, 2]);
    level.dispose();
  });

  it('на сервере onStart нет: привязанная страница не тронута, хранилище и DOM не нужны', () => {
    const model = createModel({ page: 99 });
    const t = createLevel(
      tableLevel({
        data: USERS,
        columns: COLUMNS,
        pageSize: 2,
        state: { pageIndex: model.$.page },
      }),
      { env: { ssr: true } }
    );
    expect(model.page).toBe(99);
    expect(t.rows.value).toEqual([]); // страница за последней — пустая, как и на клиенте до старта
    t.dispose();
  });

  it('серверный режим: setup запросов не шлёт, первая страница — load(), готовность ждёт её', async () => {
    const { dataProvider, calls, respond } = controlledProvider();
    const level = build({ dataProvider, columns: COLUMNS, getRowKey: (u) => u.id });
    await flushMicrotasks();
    expect(calls).toHaveLength(0);
    expect(level.face.status.value).toBe('idle');
    expect(level.face.total.value).toBe(0); // ответа ещё нет
    expect(settleLevel(level)).toEqual([]); // нечего ждать
    level.load();
    expect(level.face.status.value).toBe('loading');
    let ready = false;
    void levelReady(level).then(() => (ready = true));
    await flushMicrotasks();
    expect(calls).toHaveLength(1);
    expect(ready).toBe(false);
    expect(settleLevel(level)).toHaveLength(1); // идёт запрос — вклад в app.settled()
    await respond(0, [USERS[0]!], 1);
    await flushMicrotasks(6); // allSettled готовности — ещё несколько микрозадач
    expect(ready).toBe(true);
    expect(level.face.rows.value.map((r) => r.key)).toEqual(['1']);
    level.dispose();
  });

  it('серверный режим на сервере: createLevel с ssr загружает сразу, settled() ждёт ответа', async () => {
    const { dataProvider, calls, respond } = controlledProvider();
    const t = createLevel(tableLevel({ dataProvider, columns: COLUMNS }), { env: { ssr: true } });
    let settled = false;
    void t.settled().then(() => (settled = true));
    await flushMicrotasks();
    expect(calls).toHaveLength(1);
    expect(settled).toBe(false);
    await respond(0, USERS.slice(0, 2), 2);
    expect(settled).toBe(true);
    expect(t.total.value).toBe(2);
    t.dispose();
  });

  it('серверный режим с выключенной загрузкой: первая загрузка ничего не ждёт', async () => {
    const { dataProvider, calls } = controlledProvider();
    const level = build({ dataProvider, columns: COLUMNS, enabled: () => false });
    level.load();
    await levelReady(level);
    expect(calls).toHaveLength(0);
    expect(level.face.status.value).toBe('idle');
    level.dispose();
  });
});

describe('tableLevel — снимок', () => {
  it('состояние вида в снимке; множества — массивами; привязанное к модели — не в снимке', () => {
    const model = createModel({ size: 2 });
    const level = build({
      data: USERS,
      columns: COLUMNS,
      getRowKey: (u) => u.id,
      selection: 'multiple',
      state: { pageSize: model.$.size },
    });
    level.start();
    const t = level.face;
    t.columns.name.setSort('desc');
    t.columns.role.setFilter('user');
    t.nextPage();
    t.rows.value[0]!.select();
    t.columns.age.setVisible(false);
    expect(snapshotLevel(level)).toEqual({
      sorting: [{ id: 'name', desc: true }],
      filters: { role: 'user' },
      pageIndex: 1,
      selected: ['2'],
      hidden: ['age'],
    });
    level.dispose();
  });

  it('гидратация: значения снимка — до правил; фильтр из снимка не сбрасывает страницу', () => {
    const level = build(
      { data: USERS, columns: COLUMNS, getRowKey: (u) => u.id, selection: 'multiple' },
      {
        snapshot: {
          sorting: [{ id: 'name', desc: false }],
          filters: { role: 'user' },
          pageIndex: 1,
          pageSize: 1,
          selected: ['3'],
          hidden: ['age'],
        },
      }
    );
    level.start();
    const t = level.face;
    expect(t.pageIndex.value).toBe(1);
    expect(t.rows.value.map((r) => r.value.name)).toEqual(['Борис']);
    expect(t.selection.keys.value).toEqual(new Set(['3']));
    expect(t.rows.value[0]!.selected.value).toBe(true);
    expect(t.columns.age.visible.value).toBe(false);
    level.dispose();
  });

  it('серверный режим: страница и её запрос — в снимке; после гидратации тот же запрос не повторяется', async () => {
    const server = controlledProvider();
    const onServer = build(
      { dataProvider: server.dataProvider, columns: COLUMNS, getRowKey: (u) => u.id, pageSize: 2 },
      { env: { ssr: true } }
    );
    onServer.load();
    await flushMicrotasks();
    await server.respond(0, USERS.slice(0, 2), 5);
    const snapshot = snapshotLevel(onServer);
    expect(snapshot).toMatchObject({
      pageIndex: 0,
      'page.state': { status: 'ready', data: { rows: USERS.slice(0, 2), total: 5 } },
      'page.request': { key: server.calls[0]!.query, answered: true },
    });
    onServer.dispose();

    // Клиент из снимка: страница уже на экране, первый старт её не запрашивает.
    const client = controlledProvider();
    const level = build(
      { dataProvider: client.dataProvider, columns: COLUMNS, getRowKey: (u) => u.id, pageSize: 2 },
      { snapshot: JSON.parse(JSON.stringify(snapshot)) as Record<string, unknown> }
    );
    expect(level.face.rows.value.map((row) => row.key)).toEqual(['1', '2']);
    expect(level.face.total.value).toBe(5);
    level.start();
    await flushMicrotasks();
    expect(client.calls).toHaveLength(0);
    // Новый запрос — запрашивается.
    level.face.nextPage();
    await flushMicrotasks();
    expect(client.calls.map((call) => call.query.pagination.pageIndex)).toEqual([1]);
    level.dispose();

    // Страница из адреса за пределами страницы из снимка: число строк известно из снимка — номер
    // ограничивается на старте, и запрос сразу за последней страницей, без запроса за седьмой.
    const restored = controlledProvider();
    const pageIndex = signal(7);
    const fromAddress = build(
      {
        dataProvider: restored.dataProvider,
        columns: COLUMNS,
        getRowKey: (u) => u.id,
        pageSize: 2,
        state: { pageIndex },
      },
      { snapshot: JSON.parse(JSON.stringify(snapshot)) as Record<string, unknown> }
    );
    fromAddress.start();
    expect(pageIndex.value).toBe(2);
    await flushMicrotasks();
    expect(restored.calls.map((call) => call.query.pagination.pageIndex)).toEqual([2]);
    fromAddress.dispose();

    // Фильтры и страница одной записью после гидратации: число строк снимка — для прежних
    // фильтров, и страница идёт в запрос как есть.
    const later = controlledProvider();
    const filters = signal<Record<string, unknown>>({});
    const laterPage = signal(0);
    const filtered = build(
      {
        dataProvider: later.dataProvider,
        columns: COLUMNS,
        getRowKey: (u) => u.id,
        pageSize: 2,
        state: { pageIndex: laterPage, filters },
      },
      { snapshot: JSON.parse(JSON.stringify(snapshot)) as Record<string, unknown> }
    );
    filtered.start();
    batch(() => {
      filters.value = { role: 'admin' };
      laterPage.value = 7;
    });
    await flushMicrotasks();
    expect(later.calls.map((call) => call.query.pagination.pageIndex)).toEqual([7]);
    expect(laterPage.value).toBe(7);
    filtered.dispose();
  });

  it('гидратация: множество не массивом строк — значение отвергается', () => {
    const level = build(
      { data: USERS, columns: COLUMNS, getRowKey: (u) => u.id, selection: 'multiple' },
      { snapshot: { selected: 'не массив', hidden: [1, 2] } }
    );
    expect(level.face.selection.keys.value.size).toBe(0);
    expect(level.face.visibleColumns.value).toEqual(['name', 'role', 'age']);
    level.dispose();
  });

  it('живая гидратация (replaying): правила таблицы её пропускают', () => {
    let replaying = false;
    const data = signal<readonly User[]>(USERS);
    const level = build(
      { data, columns: COLUMNS, getRowKey: (u) => u.id, pageSize: 2, selection: 'multiple' },
      { replaying: () => replaying }
    );
    level.start();
    const t = level.face;
    t.setPage(2);
    t.rows.value[0]!.select(); // Глеб
    // Перемотка: фильтр сменился, страница та же; строк стало меньше; выбранной строки нет.
    replaying = true;
    batch(() => {
      hydrateLevel(level, { filters: { role: 'admin' } });
      data.value = USERS.slice(0, 4);
    });
    replaying = false;
    expect(t.pageIndex.value).toBe(2); // R1 и R2 не сработали
    expect([...t.selection.keys.value]).toEqual(['5']); // R3 не сработал
    // Вне перемотки те же записи правила замечают.
    hydrateLevel(level, { filters: { role: 'user' } });
    expect(t.pageIndex.value).toBe(0);
    data.value = USERS.slice(0, 3);
    expect(t.selection.keys.value.size).toBe(0);
    level.dispose();
  });

  it('живая гидратация (replaying), серверный режим: страница за последней не ограничивается', async () => {
    let replaying = false;
    const server = controlledProvider();
    const level = build(
      { dataProvider: server.dataProvider, columns: COLUMNS, getRowKey: (u) => u.id, pageSize: 2 },
      { replaying: () => replaying }
    );
    level.start();
    await flushMicrotasks();
    await server.respond(0, USERS.slice(0, 2), 5);
    const t = level.face;
    // Перемотка пишет страницу за последней: снимок согласован сам с собой, правило молчит.
    replaying = true;
    hydrateLevel(level, { pageIndex: 7 });
    replaying = false;
    expect(t.pageIndex.value).toBe(7);
    // Вне перемотки та же запись ограничивается по известному числу строк.
    hydrateLevel(level, { pageIndex: 8 });
    expect(t.pageIndex.value).toBe(2);
    level.dispose();
  });

  it('R1: фильтр и страница в одном batch (восстановление из адреса) — страница остаётся', () => {
    const filters = signal<Record<string, unknown>>({});
    const pageIndex = signal(0);
    const t = createTable<User, 'name' | 'role' | 'age'>({
      data: USERS,
      columns: COLUMNS,
      pageSize: 1,
      state: { filters, pageIndex },
    });
    batch(() => {
      filters.value = { role: 'user' };
      pageIndex.value = 2;
    });
    expect(pageIndex.value).toBe(2);
    expect(t.rows.value.map((r) => r.value.name)).toEqual(['Глеб']);
    filters.value = { role: 'admin' }; // только фильтр — первая страница
    expect(pageIndex.value).toBe(0);
    t.dispose();
  });
});

describe('tableLevel — лицо', () => {
  it('наружу — только чтение: состояние вида и статусы клиентской таблицы', () => {
    const pageIndex = signal(1);
    const t = createTable<User, 'name' | 'role' | 'age'>({
      data: USERS,
      columns: COLUMNS,
      getRowKey: (u) => u.id,
      pageSize: 2,
      selection: 'multiple',
      state: { pageIndex },
    });
    const readonly: ReadonlySignal<unknown>[] = [
      t.sorting,
      t.filters,
      t.pageIndex,
      t.pageSize,
      t.selection.keys,
      t.status,
      t.refreshing,
      t.error,
    ];
    for (const view of readonly) {
      expect(() => ((view as Signal<unknown>).value = undefined)).toThrow(TypeError);
    }
    expect(t.status).toBeInstanceOf(OwnedSignal);
    expect(t.refreshing).toBeInstanceOf(OwnedSignal);
    expect(t.error).toBeInstanceOf(OwnedSignal);
    expect(t.pageIndex).not.toBe(pageIndex); // поле модели наружу не уходит
    pageIndex.value = 2; // а запись в него — видна
    expect(t.pageIndex.value).toBe(2);
    t.dispose();
  });

  it('settled(): клиентская таблица — сразу; серверная — после ответа, ошибка не отклоняет', async () => {
    const client = createTable<User, 'name'>({ data: USERS, columns: [{ id: 'name' }] });
    await expect(client.settled()).resolves.toBeUndefined();
    client.dispose();
    const { dataProvider, calls } = controlledProvider();
    const server = createTable({ dataProvider, columns: COLUMNS });
    const settled = server.settled();
    await flushMicrotasks();
    calls[0]!.answer.reject(new Error('503'));
    await expect(settled).resolves.toBeUndefined();
    expect(server.status.value).toBe('error');
    server.dispose();
  });

  it('row(key) реактивен: computed над ним следует за строками страницы', () => {
    const data = signal<readonly User[]>(USERS);
    const t = createTable<User, 'name'>({
      data,
      columns: [{ id: 'name' }],
      getRowKey: (u) => u.id,
    });
    const anna = computed(() => t.row('2')?.value.name);
    expect(anna.value).toBe('анна');
    data.value = USERS.map((u) => (u.id === 2 ? { ...u, name: 'Анна' } : u));
    expect(anna.value).toBe('Анна');
    data.value = USERS.filter((u) => u.id !== 2);
    expect(anna.value).toBeUndefined();
    t.dispose();
  });

  it('команды лица — команды уровня: трассировка видит имя и аргументы', () => {
    const events: CommandEvent[] = [];
    const level = build(
      { data: USERS, columns: COLUMNS, getRowKey: (u) => u.id, pageSize: 2, selection: 'multiple' },
      { trace: commandTracer((event) => events.push(event)) }
    );
    level.start();
    const t = level.face;
    t.columns.name.toggleSort();
    t.columns.name.setSort('desc', { multi: true });
    t.columns.role.setFilter('user');
    t.columns.role.clearFilter();
    t.columns.age.setVisible(false);
    t.rows.value[0]!.select();
    t.rows.value[0]!.toggle();
    t.selection.toggleAllOnPage();
    t.selection.clear();
    t.setPage(1);
    t.nextPage();
    t.prevPage();
    t.setPageSize(3);
    t.setSorting([]);
    t.clearFilters();
    t.reload();
    expect(events.filter((e) => e.phase === 'start').map((e) => [e.name, e.args])).toEqual([
      ['columns.name.toggleSort', []],
      ['columns.name.setSort', ['desc', { multi: true }]],
      ['columns.role.setFilter', ['user']],
      ['columns.role.clearFilter', []],
      ['columns.age.setVisible', [false]],
      ['select', ['1', true]],
      ['select', ['1', false]],
      ['toggleAllOnPage', []],
      ['clearSelection', []],
      ['setPage', [1]],
      ['nextPage', []],
      ['prevPage', []],
      ['setPageSize', [3]],
      ['setSorting', [[]]],
      ['clearFilters', []],
      ['reload', []],
    ]);
    expect(events.every((e) => e.level === 'reformer/table@1' && e.parent === undefined)).toBe(
      true
    );
    level.dispose();
  });

  it('серверный режим: перезагрузка страницы — вложенная команда загрузки page.reload', async () => {
    const events: CommandEvent[] = [];
    const { dataProvider, respond } = controlledProvider();
    const level = build(
      { dataProvider, columns: COLUMNS },
      { trace: commandTracer((event) => events.push(event)) }
    );
    level.start();
    await flushMicrotasks();
    await respond(0, USERS.slice(0, 1), 1);
    level.face.reload();
    expect(events.map((event) => [event.phase, event.name, event.parent !== undefined])).toEqual([
      ['start', 'reload', false],
      ['start', 'page.reload', true],
      ['end', 'page.reload', true],
      ['end', 'reload', false],
    ]);
    level.dispose();
  });

  it('выбор строки, ушедшей со страницы: клиентский режим находит её в данных', () => {
    const t = createTable<User, 'name'>({
      data: USERS,
      columns: [{ id: 'name' }],
      getRowKey: (u) => u.id,
      pageSize: 2,
      selection: 'multiple',
    });
    const ivan = t.rows.value[0]!;
    t.nextPage();
    expect(t.rows.value.map((r) => r.key)).toEqual(['3', '4']); // лицо Ивана ушло из кэша
    ivan.select();
    expect(t.selection.rows.value.map((u) => u.name)).toEqual(['Иван']);
    t.dispose();
  });

  it('выбор строки, которой больше нет: выбрать нельзя, снять — можно', async () => {
    const { dataProvider, respond } = controlledProvider();
    const t = createTable({
      dataProvider,
      columns: COLUMNS,
      getRowKey: (u: User) => u.id,
      pageSize: 1,
      selection: 'multiple',
    });
    await flushMicrotasks();
    await respond(0, [USERS[0]!], 2);
    const ivan = t.rows.value[0]!;
    ivan.select();
    t.nextPage();
    await flushMicrotasks();
    await respond(1, [USERS[1]!], 2);
    expect(t.rows.value.map((r) => r.key)).toEqual(['2']);
    ivan.select(false); // снять выбор строки другой страницы — можно
    expect(t.selection.keys.value.size).toBe(0);
    ivan.select(); // выбрать строку, которой нет ни на странице, ни в данных, — нельзя
    expect(t.selection.keys.value.size).toBe(0);
    t.dispose();
  });

  it('nextPage и setPage во время перезагрузки ограничены прежним ответом', async () => {
    const { dataProvider, calls, respond } = controlledProvider();
    const t = createTable({ dataProvider, columns: COLUMNS, pageSize: 10 });
    await flushMicrotasks();
    await respond(0, USERS, 30); // три страницы
    t.nextPage();
    t.nextPage();
    expect(t.refreshing.value).toBe(true);
    t.nextPage(); // перезагрузка идёт, но последняя страница известна
    expect(t.pageIndex.value).toBe(2);
    t.setPage(9);
    expect(t.pageIndex.value).toBe(2);
    await flushMicrotasks();
    expect(calls.at(-1)!.query.pagination.pageIndex).toBe(2);
    t.dispose();
  });

  it('tableLevel.with: опции по лицам зависимостей — язык коллации от уровня языка', () => {
    const LanguageToken = defineToken<{ code: ReadonlySignal<string> }>('test/language@1');
    const code = signal('sv');
    const t = createLevel(
      tableLevel.with({ language: LanguageToken }, ({ language }) => ({
        data: [{ w: 'ä' }, { w: 'z' }, { w: 'a' }],
        columns: [{ id: 'w', sortable: true }],
        locale: () => language.code.value,
      })),
      { deps: { language: { code } } }
    );
    t.columns.w.setSort('asc');
    expect(t.rows.value.map((r) => r.value.w)).toEqual(['a', 'z', 'ä']); // шведская коллация
    code.value = 'en';
    expect(t.rows.value.map((r) => r.value.w)).toEqual(['a', 'ä', 'z']);
    t.dispose();
  });
});

describe('tableLevel — предупреждения в разработке', () => {
  it('одинаковые ключи getRowKey — одно предупреждение на таблицу', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const data = signal<readonly User[]>([USERS[0]!, { ...USERS[1]!, id: 1 }]);
    const t = createTable<User, 'name'>({
      data,
      columns: [{ id: 'name' }],
      getRowKey: (u) => u.id,
    });
    expect(t.rows.value).toHaveLength(2);
    data.value = [...data.value, { ...USERS[2]!, id: 1 }];
    expect(t.rows.value).toHaveLength(3);
    expect(tableWarnings(warn)).toHaveLength(1);
    expect(tableWarnings(warn)[0]).toMatch(/getRowKey.*«1»/);
    t.dispose();
  });

  it('одинаковые ключи страницы сервера — то же предупреждение', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const { dataProvider, respond } = controlledProvider();
    const t = createTable({ dataProvider, columns: COLUMNS, getRowKey: () => 'один' });
    await flushMicrotasks();
    await respond(0, USERS.slice(0, 2), 2);
    expect(t.rows.value).toHaveLength(2);
    expect(tableWarnings(warn)).toHaveLength(1);
    t.dispose();
  });

  it('уникальные ключи и production — без предупреждения', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const unique = createTable<User, 'name'>({
      data: USERS,
      columns: [{ id: 'name' }],
      getRowKey: (u) => u.id,
    });
    expect(unique.rows.value).toHaveLength(5);
    unique.dispose();
    vi.stubEnv('NODE_ENV', 'production');
    const duplicates = createTable<User, 'name'>({
      data: USERS,
      columns: [{ id: 'name' }],
      getRowKey: () => 'x',
    });
    expect(duplicates.rows.value).toHaveLength(5);
    duplicates.dispose();
    expect(tableWarnings(warn)).toHaveLength(0);
  });

  it('клиентская сортировка на сервере без locale — предупреждение; с locale и на клиенте — нет', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const onServer = (locale?: () => string) =>
      createLevel(tableLevel({ data: USERS, columns: COLUMNS, locale }), { env: { ssr: true } });
    const unsorted = onServer();
    expect(unsorted.rows.value).toHaveLength(5); // без сортировки коллация не нужна
    expect(tableWarnings(warn)).toHaveLength(0);
    unsorted.columns.name.setSort('asc');
    expect(unsorted.rows.value[0]!.value.name).toBe('анна');
    unsorted.columns.name.setSort('desc'); // пересортировка — то же предупреждение, не новое
    expect(unsorted.rows.value[0]!.value.name).toBe('Иван');
    expect(tableWarnings(warn)).toHaveLength(1);
    expect(tableWarnings(warn)[0]).toMatch(/без locale/);
    unsorted.dispose();
    const withLocale = onServer(() => 'ru');
    withLocale.columns.name.setSort('asc');
    expect(withLocale.rows.value).toHaveLength(5);
    withLocale.dispose();
    const onClient = createTable<User, 'name'>({
      data: USERS,
      columns: [{ id: 'name', sortable: true }],
    });
    onClient.columns.name.setSort('asc');
    expect(onClient.rows.value).toHaveLength(5);
    onClient.dispose();
    vi.stubEnv('NODE_ENV', 'production');
    const production = onServer();
    production.columns.name.setSort('asc');
    expect(production.rows.value).toHaveLength(5);
    production.dispose();
    expect(tableWarnings(warn)).toHaveLength(1);
  });
});
