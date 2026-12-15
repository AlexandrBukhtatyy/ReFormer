/**
 * Compile-time тест определения уровня таблицы `tableLevel`. Проверяется `tsc`; vitest его не
 * запускает.
 *
 * - `tableLevel(options)` generic, как `createTable`: тип строки и литералы id колонок выводятся
 *   из опций без явных generic-ов, чужой id — ошибка.
 * - `with` выводит строку и колонки из опций, собранных по лицам зависимостей.
 * - `createLevel(tableLevel(…))` даёт лицо таблицы с `dispose`; `createTable` — прежний `Table`.
 * - Определение — токен зависимости: зависимый уровень получает лицо таблицы.
 */

import { expectTypeOf } from 'vitest';
import type { ReadonlySignal } from '@preact/signals-core';
import { createModel } from '../../src/model/create-model';
import { arrayOf } from '../../src/model/model-nodes';
import { createLevel, defineLevel, type LevelSpec } from '../../src/levels/define-level';
import { defineToken, type FaceOf, type Token } from '../../src/levels/token';
import { createTable, tableLevel, type TableLevel } from '../../src/table/create-table';
import type { Table, TableColumnFace, TableRow } from '../../src/table/types';

type User = { id: number; name: string; role: 'admin' | 'user' };

export function tableLevelTypeChecks(): void {
  const model = createModel({ users: arrayOf((): User => ({ id: 0, name: '', role: 'user' })) });

  // Спецификация: строка — из массива модели, id колонок — литералы.
  const spec = tableLevel({
    data: model.$.users,
    columns: [{ id: 'name', sortable: true }, { id: 'role' }],
    getRowKey: (u) => u.id,
  });
  expectTypeOf(spec).toEqualTypeOf<LevelSpec<Omit<Table<User, 'name' | 'role'>, 'dispose'>>>();

  const users = createLevel(spec);
  expectTypeOf(users.columns.name).toEqualTypeOf<TableColumnFace<'name'>>();
  expectTypeOf(users.rows.value[0]!).toEqualTypeOf<TableRow<User>>();
  expectTypeOf(users.dispose).toEqualTypeOf<() => void>();
  expectTypeOf(users.settled).toEqualTypeOf<() => Promise<void>>();
  // @ts-expect-error — колонки 'email' в опциях нет
  void users.columns.email;
  // Лицо уровня — то же, что у createTable.
  expectTypeOf(users).toMatchTypeOf<Table<User, 'name' | 'role'>>();
  expectTypeOf(createTable({ data: model.$.users, columns: [{ id: 'name' }] })).toEqualTypeOf<
    Table<User, 'name'>
  >();

  // with: опции по лицам зависимостей; строка — из провайдера.
  const LanguageToken = defineToken<{ code: ReadonlySignal<string> }>('test/language@1');
  const orders = tableLevel.with({ language: LanguageToken }, ({ language }) => {
    expectTypeOf(language.code).toEqualTypeOf<ReadonlySignal<string>>();
    return {
      dataProvider: async () => ({ rows: [{ id: 'o1', total: 1 }], total: 1 }),
      columns: [{ id: 'total', sortable: true }],
      locale: () => language.code.value,
    };
  });
  expectTypeOf(orders).toEqualTypeOf<
    LevelSpec<Omit<Table<{ id: string; total: number }, 'total'>, 'dispose'>>
  >();

  // Определение — токен: зависимый уровень получает лицо таблицы.
  expectTypeOf(tableLevel).toMatchTypeOf<Token<object>>();
  expectTypeOf<FaceOf<TableLevel>['rows']>().toEqualTypeOf<
    ReadonlySignal<readonly TableRow<unknown>[]>
  >();
  const summary = defineLevel({
    id: 'test/summary@1',
    deps: { table: tableLevel },
    setup: (ctx) => ({ total: ctx.deps.table.total }),
  });
  expectTypeOf(createLevel(summary()).total).toEqualTypeOf<ReadonlySignal<number>>();

  // Опции обязательны: без колонок и данных спецификации нет.
  // @ts-expect-error — у таблицы обязательные опции
  void tableLevel();
}
