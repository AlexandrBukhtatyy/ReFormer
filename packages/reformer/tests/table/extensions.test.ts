/**
 * Расширения таблицы — шов для слоёв поверх уровня (редактирование строк).
 *
 * Слой хранит своё состояние в реестре «таблица → расширения», а не в узлах модели и не в лице
 * таблицы. Проверяется: расширение создаётся лениво и одно на ключ; создаётся в области таблицы и
 * снимается вместе с ней (в том числе со стором, внутри которого собрана таблица); чужой объект и
 * снятая таблица дают понятную ошибку, а не молчаливое расширение без владельца; фабрика,
 * запросившая своё же расширение, — тоже ошибку, а не бесконечную рекурсию.
 */

import { describe, expect, it, vi } from 'vitest';
import { signal } from '@preact/signals-core';
import {
  arrayOf,
  createModel,
  createStore,
  onScopeDispose,
  watchField,
} from '../../src/model/index';
import { createTable } from '../../src/table/index';
import { peekTableExtension, tableExtension } from '../../src/table/extensions';

type User = { id: number; name: string };

const USERS: User[] = [
  { id: 1, name: 'Иван' },
  { id: 2, name: 'Анна' },
];

const EDITING = Symbol('editing');
const OTHER = Symbol('other');

describe('расширения таблицы', () => {
  it('создаются лениво, одно на ключ; ключи разных слоёв не пересекаются', () => {
    const t = createTable<User, 'name'>({ data: USERS, columns: [{ id: 'name' }] });
    expect(peekTableExtension(t, EDITING)).toBeUndefined();
    const create = vi.fn(() => ({ rows: new Map<string, User>() }));
    const first = tableExtension(t, EDITING, create);
    expect(tableExtension(t, EDITING, create)).toBe(first);
    expect(create).toHaveBeenCalledTimes(1);
    expect(peekTableExtension(t, EDITING)).toBe(first);
    const other = tableExtension(t, OTHER, () => 'другой слой');
    expect(other).toBe('другой слой');
    expect(peekTableExtension(t, EDITING)).toBe(first);
    // У другой таблицы — свои расширения.
    const second = createTable<User, 'name'>({ data: USERS, columns: [{ id: 'name' }] });
    expect(peekTableExtension(second, EDITING)).toBeUndefined();
    t.dispose();
    second.dispose();
  });

  it('создаются в области таблицы: реакции и очистки снимает table.dispose()', () => {
    const app = createStore(() => {
      const model = createModel({ users: arrayOf(() => ({ id: 0, name: '' }), USERS) });
      const table = createTable({ data: model.$.users, columns: [{ id: 'name' as const }] });
      return { model, table };
    });
    const seen: number[] = [];
    const cleanup = vi.fn();
    tableExtension(app.table, EDITING, () => {
      // Слой следит за строками таблицы: правка модели видна ему через row.model.
      watchField(app.table.rows, (rows) => seen.push(rows.length));
      onScopeDispose(cleanup);
      return {};
    });
    app.model.users.push({ id: 3, name: 'Глеб' });
    expect(seen).toEqual([3]);
    app.table.dispose();
    expect(cleanup).toHaveBeenCalledTimes(1);
    app.model.users.push({ id: 4, name: 'Вера' });
    expect(seen).toEqual([3]);
    expect(peekTableExtension(app.table, EDITING)).toBeUndefined();
    app.dispose();
  });

  it('таблица в сторе: снятие стора снимает и расширения', () => {
    const cleanup = vi.fn();
    const page = createStore(() => ({
      table: createTable<User, 'name'>({ data: USERS, columns: [{ id: 'name' }] }),
    }));
    // Расширение создают позже, вне области стора: владелец — всё равно таблица.
    tableExtension(page.table, EDITING, () => {
      onScopeDispose(cleanup);
      return {};
    });
    page.dispose();
    expect(cleanup).toHaveBeenCalledTimes(1);
  });

  it('снятая таблица — ошибка вместо расширения без владельца', () => {
    const t = createTable<User, 'name'>({ data: USERS, columns: [{ id: 'name' }] });
    t.dispose();
    const create = vi.fn(() => ({}));
    expect(() => tableExtension(t, EDITING, create)).toThrow(TypeError);
    expect(() => tableExtension(t, EDITING, create)).toThrow(/уже снята/);
    expect(create).not.toHaveBeenCalled();
  });

  it('фабрика запросила своё расширение — ошибка вместо рекурсии; чужое — можно', () => {
    const t = createTable<User, 'name'>({ data: USERS, columns: [{ id: 'name' }] });
    const looped = vi.fn((): unknown => tableExtension(t, EDITING, looped));
    expect(() => tableExtension(t, EDITING, looped)).toThrow(/Symbol\(editing\).*своей же фабрики/);
    expect(looped).toHaveBeenCalledTimes(1);
    expect(peekTableExtension(t, EDITING)).toBeUndefined();
    // Фабрика бросила — ключ свободен: следующий запрос создаёт расширение заново.
    const nested = tableExtension(t, EDITING, () => ({
      other: tableExtension(t, OTHER, () => 'другой слой'),
    }));
    expect(nested.other).toBe('другой слой');
    expect(peekTableExtension(t, EDITING)).toBe(nested);
    t.dispose();
  });

  it('не таблица createTable — ошибка; peek отдаёт undefined', () => {
    const fake = { rows: signal([]) };
    expect(() => tableExtension(fake, EDITING, () => ({}))).toThrow(/не таблица createTable/);
    expect(peekTableExtension(fake, EDITING)).toBeUndefined();
  });
});
