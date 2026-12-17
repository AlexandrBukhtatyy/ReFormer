/**
 * Уровень таблицы, серверный режим [ReFormer-cn5g.4].
 *
 * Страницу отдаёт провайдер. Проверяется контракт, который сейчас держит DataGrid ui-kit, и то,
 * чего ему не хватало: одно действие пользователя — один вызов провайдера (фильтр со сбросом
 * страницы, внешние записи в привязанные поля), отмена устаревшего запроса через `AbortSignal`,
 * прежняя страница на время перезагрузки, ограничение номера страницы только после ответа, выбор
 * с ключом и без.
 */

import { describe, expect, it, vi } from 'vitest';
import { batch, signal } from '@preact/signals-core';
import { createModel, createStore, defineBehavior, watchField } from '../../src/model/index';
import { createTable, type TablePage, type TableQuery } from '../../src/table/index';
import { deferred, flushMicrotasks, type Deferred } from '../test-utils/async';

type Order = { id: string; customer: string };

const order = (n: number): Order => ({ id: `o${n}`, customer: `Клиент ${n}` });

/** Провайдер под контролем теста. */
function controlledProvider() {
  const calls: { query: TableQuery; signal: AbortSignal; answer: Deferred<TablePage<Order>> }[] =
    [];
  const dataProvider = vi.fn((query: TableQuery, ctx: { signal: AbortSignal }) => {
    const answer = deferred<TablePage<Order>>();
    calls.push({ query, signal: ctx.signal, answer });
    return answer.promise;
  });
  const respond = async (index: number, rows: Order[], total: number) => {
    calls[index]!.answer.resolve({ rows, total });
    await flushMicrotasks(6);
  };
  return { dataProvider, calls, respond };
}

const COLUMNS = [
  { id: 'id', sortable: true },
  { id: 'customer', filterable: true },
] as const;

describe('createTable (server) — запросы', () => {
  it('первая загрузка: loading, затем строки страницы и total', async () => {
    const { dataProvider, calls, respond } = controlledProvider();
    const t = createTable({ dataProvider, columns: COLUMNS, getRowKey: (o: Order) => o.id });
    expect(t.mode).toBe('server');
    expect(t.status.value).toBe('loading');
    await flushMicrotasks();
    expect(calls).toHaveLength(1);
    expect(calls[0]!.query).toEqual({
      filters: {},
      pagination: { pageIndex: 0, pageSize: 10 },
      sorting: [],
    });
    await respond(0, [order(1), order(2)], 25);
    expect(t.status.value).toBe('ready');
    expect(t.rows.value.map((r) => r.key)).toEqual(['o1', 'o2']);
    expect(t.total.value).toBe(25);
    expect(t.pageCount.value).toBe(3);
    t.dispose();
  });

  it('фильтр на 3-й странице — один запрос: фильтр и первая страница', async () => {
    const { dataProvider, calls, respond } = controlledProvider();
    const t = createTable({ dataProvider, columns: COLUMNS });
    await flushMicrotasks();
    await respond(0, [order(1)], 50);
    t.setPage(2);
    await flushMicrotasks();
    await respond(1, [order(21)], 50);
    t.columns.customer.setFilter('ив');
    await flushMicrotasks();
    expect(calls).toHaveLength(3);
    expect(calls[2]!.query.filters).toEqual({ customer: 'ив' });
    expect(calls[2]!.query.pagination.pageIndex).toBe(0);
    t.dispose();
  });

  it('внешняя запись фильтра (адрес, модель) — тоже один запрос со сбросом страницы', async () => {
    const { dataProvider, calls, respond } = controlledProvider();
    const filters = signal<Record<string, unknown>>({});
    const pageIndex = signal(0);
    const t = createTable({ dataProvider, columns: COLUMNS, state: { filters, pageIndex } });
    await flushMicrotasks();
    await respond(0, [order(1)], 50);
    t.setPage(3);
    await flushMicrotasks();
    await respond(1, [order(31)], 50);
    filters.value = { customer: 'ан' };
    await flushMicrotasks();
    expect(calls).toHaveLength(3);
    expect(calls[2]!.query).toMatchObject({
      filters: { customer: 'ан' },
      pagination: { pageIndex: 0 },
    });
    t.dispose();
  });

  it('фильтр колонки в поле модели: внешняя запись и setFilter — по одному запросу', async () => {
    const { dataProvider, calls, respond } = controlledProvider();
    const app = createStore(() => {
      const model = createModel({ search: { customer: 'ив' } });
      const table = createTable({
        dataProvider,
        columns: [
          { id: 'id', sortable: true },
          { id: 'customer', filterable: true, filter: model.$.search.customer },
        ],
      });
      return { model, table };
    });
    await flushMicrotasks();
    expect(calls[0]!.query.filters).toEqual({ customer: 'ив' });
    await respond(0, [order(1)], 50);
    app.table.setPage(3);
    await flushMicrotasks();
    await respond(1, [order(31)], 50);
    app.model.search.customer = 'ан'; // адрес или форма поиска
    await flushMicrotasks();
    expect(calls).toHaveLength(3);
    expect(calls[2]!.query).toMatchObject({
      filters: { customer: 'ан' },
      pagination: { pageIndex: 0 },
    });
    await respond(2, [order(2)], 50);
    app.table.columns.customer.clearFilter();
    await flushMicrotasks();
    expect(calls).toHaveLength(4);
    expect(calls[3]!.query.filters).toEqual({});
    expect(app.model.search.customer).toBe('');
    app.dispose();
  });

  it('новый запрос отменяет устаревший, его ответ не применяется', async () => {
    const { dataProvider, calls, respond } = controlledProvider();
    const t = createTable({ dataProvider, columns: COLUMNS });
    await flushMicrotasks();
    await respond(0, [order(1)], 30);
    t.setPage(1);
    await flushMicrotasks();
    t.setPage(2);
    await flushMicrotasks();
    expect(calls[1]!.signal.aborted).toBe(true);
    await respond(1, [order(99)], 30);
    expect(t.rows.value.map((r) => r.value.id)).toEqual(['o1']); // прежняя страница
    expect(t.refreshing.value).toBe(true);
    await respond(2, [order(21)], 30);
    expect(t.rows.value.map((r) => r.value.id)).toEqual(['o21']);
    expect(t.refreshing.value).toBe(false);
    t.dispose();
  });

  it('ошибка провайдера — status error, прежняя страница на месте, reload повторяет', async () => {
    const { dataProvider, calls, respond } = controlledProvider();
    const t = createTable({ dataProvider, columns: COLUMNS });
    await flushMicrotasks();
    await respond(0, [order(1)], 1);
    t.reload();
    await flushMicrotasks();
    calls[1]!.answer.reject(new Error('503'));
    await flushMicrotasks(6);
    expect(t.status.value).toBe('error');
    expect((t.error.value as Error).message).toBe('503');
    expect(t.rows.value).toHaveLength(1);
    t.reload();
    await flushMicrotasks();
    expect(calls).toHaveLength(3);
    t.dispose();
  });

  it('страница из адреса не обрезается до первого ответа; после ответа — не дальше последней', async () => {
    const { dataProvider, calls, respond } = controlledProvider();
    const pageIndex = signal(7);
    const t = createTable({ dataProvider, columns: COLUMNS, pageSize: 10, state: { pageIndex } });
    t.setPage(5); // число строк неизвестно — верхней границы нет
    expect(pageIndex.value).toBe(5);
    await flushMicrotasks();
    expect(calls[0]!.query.pagination.pageIndex).toBe(5);
    await respond(0, [], 22); // три страницы
    expect(pageIndex.value).toBe(2);
    await flushMicrotasks();
    expect(calls[1]!.query.pagination.pageIndex).toBe(2);
    t.dispose();
  });

  it('страница за пределами данных: [7] → [2], пока число строк неизвестно; потом сразу [2]', async () => {
    const { dataProvider, calls, respond } = controlledProvider();
    const pageIndex = signal(7);
    const t = createTable({ dataProvider, columns: COLUMNS, pageSize: 10, state: { pageIndex } });
    const pages = () => calls.map((call) => call.query.pagination.pageIndex);
    await flushMicrotasks();
    // Первая загрузка: числа строк ещё нет — без запроса страницу за пределами не узнать.
    expect(pages()).toEqual([7]);
    await respond(0, [], 25); // три страницы: номер — на последнюю, и один повторный запрос
    expect(pageIndex.value).toBe(2);
    await flushMicrotasks();
    expect(pages()).toEqual([7, 2]);
    await respond(1, [order(21)], 25);

    // Число строк для тех же фильтров известно: страница из адреса ограничивается сразу, и
    // данные этой страницы уже показаны — запроса нет вовсе.
    pageIndex.value = 7;
    expect(pageIndex.value).toBe(2);
    expect(t.query.value.pagination.pageIndex).toBe(2);
    await flushMicrotasks();
    expect(pages()).toEqual([7, 2]);

    // С другой страницы — один запрос, сразу за последней, без лишнего первого.
    t.setPage(0);
    await flushMicrotasks();
    await respond(2, [order(1)], 25);
    pageIndex.value = 9;
    expect(pageIndex.value).toBe(2);
    await flushMicrotasks();
    expect(pages()).toEqual([7, 2, 0, 2]);
    expect(t.rows.value.map((row) => row.value.id)).toEqual(['o1']); // прежняя страница — до ответа
    t.dispose();
  });

  it('фильтры и страница одной записью: число строк прежних фильтров страницу не ограничивает', async () => {
    const { dataProvider, calls, respond } = controlledProvider();
    const filters = signal<Record<string, unknown>>({});
    const pageIndex = signal(0);
    const t = createTable({
      dataProvider,
      columns: COLUMNS,
      pageSize: 10,
      state: { filters, pageIndex },
    });
    await flushMicrotasks();
    await respond(0, [order(1)], 25); // три страницы без фильтра
    // Восстановление из адреса: фильтр и страница вместе. С фильтром строк может быть больше —
    // прежние три страницы к нему не относятся, и страница идёт в запрос как есть.
    batch(() => {
      filters.value = { customer: 'ив' };
      pageIndex.value = 7;
    });
    await flushMicrotasks();
    expect(calls[1]!.query).toMatchObject({
      filters: { customer: 'ив' },
      pagination: { pageIndex: 7 },
    });
    expect(pageIndex.value).toBe(7);
    await respond(1, [order(71)], 80);
    expect(pageIndex.value).toBe(7);
    expect(calls).toHaveLength(2);
    t.dispose();
  });

  it('выбор с getRowKey переживает страницы; rows помнит строки с других страниц', async () => {
    const { dataProvider, respond } = controlledProvider();
    const t = createTable({
      dataProvider,
      columns: COLUMNS,
      getRowKey: (o: Order) => o.id,
      pageSize: 1,
      selection: 'multiple',
    });
    await flushMicrotasks();
    await respond(0, [order(1)], 2);
    t.rows.value[0]!.select();
    t.nextPage();
    await flushMicrotasks();
    await respond(1, [order(2)], 2);
    expect([...t.selection.keys.value]).toEqual(['o1']);
    t.selection.toggleAllOnPage();
    expect(t.selection.rows.value.map((o) => o.id)).toEqual(['o1', 'o2']);
    t.dispose();
  });

  it('без getRowKey ключ — индекс: выбор сбрасывается на каждой загрузке', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const { dataProvider, respond } = controlledProvider();
    const t = createTable({ dataProvider, columns: COLUMNS, pageSize: 1, selection: 'multiple' });
    await flushMicrotasks();
    expect(warn).not.toHaveBeenCalled(); // строк ещё нет
    await respond(0, [order(1)], 2);
    t.rows.value[0]!.select();
    expect(t.selection.keys.value.size).toBe(1);
    t.nextPage();
    await flushMicrotasks();
    await respond(1, [order(2)], 2);
    expect(t.selection.keys.value.size).toBe(0);
    // Предупреждение в разработке — одно на таблицу, на первой странице со строками.
    expect(warn).toHaveBeenCalledTimes(1);
    expect(String(warn.mock.calls[0]![0])).toMatch(/индекс на странице.*getRowKey/);
    t.dispose();
    warn.mockRestore();
  });

  it('без getRowKey и без выбора — предупреждения нет: индекс ничему не мешает', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const { dataProvider, respond } = controlledProvider();
    const t = createTable({ dataProvider, columns: COLUMNS });
    await flushMicrotasks();
    await respond(0, [order(1)], 1);
    expect(t.rows.value.map((r) => r.key)).toEqual(['0']);
    expect(warn).not.toHaveBeenCalled();
    t.dispose();
    warn.mockRestore();
  });

  it('без getRowKey новая страница сбрасывает и запомненные значения строк', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const { dataProvider, respond } = controlledProvider();
    const selected = signal<ReadonlySet<string>>(new Set());
    const t = createTable({
      dataProvider,
      columns: COLUMNS,
      pageSize: 2,
      selection: 'multiple',
      state: { selected },
    });
    await flushMicrotasks();
    await respond(0, [order(1), order(2)], 3);
    t.rows.value[1]!.select(); // ключ '1' — индекс на странице, значение o2 запомнено
    selected.value = new Set(); // внешняя запись снимает выбор, запомненное значение остаётся
    t.nextPage();
    await flushMicrotasks();
    await respond(1, [order(3)], 3); // R3: индексы прежней страницы больше ничего не значат
    selected.value = new Set(['1']); // на новой странице строки с индексом 1 нет
    expect(t.selection.rows.value).toEqual([]);
    expect(warn).toHaveBeenCalledTimes(1);
    t.dispose();
    warn.mockRestore();
  });

  it('enabled: пока выключено — idle без запросов; включили — загрузка', async () => {
    const { dataProvider, calls } = controlledProvider();
    const mounted = signal(false);
    const t = createTable({ dataProvider, columns: COLUMNS, enabled: () => mounted.value });
    await flushMicrotasks();
    expect(t.status.value).toBe('idle');
    expect(calls).toHaveLength(0);
    mounted.value = true;
    expect(t.status.value).toBe('loading');
    await flushMicrotasks();
    expect(calls).toHaveLength(1);
    t.dispose();
  });

  it('снятие стора отменяет запрос и перестаёт запрашивать', async () => {
    const { dataProvider, calls } = controlledProvider();
    const store = createStore(() => ({ t: createTable({ dataProvider, columns: COLUMNS }) }));
    await flushMicrotasks();
    store.dispose();
    expect(calls[0]!.signal.aborted).toBe(true);
    store.t.setPage(3);
    await flushMicrotasks();
    expect(calls).toHaveLength(1);
  });
});

describe('createTable (server) — правило между уровнями', () => {
  it('defineBehavior: смена языка перезапрашивает страницу', async () => {
    const { dataProvider, calls, respond } = controlledProvider();
    const reloadOnLanguage = defineBehavior<{ lang: { value: string }; reload: () => void }>(
      ({ lang, reload }) => {
        watchField(lang as never, () => reload());
      }
    );
    const lang = signal('ru');
    const app = createStore(() => {
      const table = createTable({ dataProvider, columns: COLUMNS });
      reloadOnLanguage.attach({ lang, reload: table.reload });
      return { table };
    });
    await flushMicrotasks();
    await respond(0, [order(1)], 1);
    lang.value = 'en';
    await flushMicrotasks();
    expect(calls).toHaveLength(2);
    app.dispose();
    lang.value = 'de';
    await flushMicrotasks();
    expect(calls).toHaveLength(2);
  });
});
