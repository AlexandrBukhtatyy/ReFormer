/**
 * Агрегат модели при любой последовательности записей (fast-check).
 *
 * Модель фиксированной формы: группы, массив строк с ключом, массив без ключа, массив примитивов,
 * поле `nullable` и лист `opaque`. Случайные последовательности записей — поля, `set`, `patch`,
 * мутации массивов, запись массивов целиком, `null` и объект в поле `nullable`, `reset`,
 * `captureInitial`. После каждой записи:
 * - агрегат `model.$.value` равен `get()` по значению;
 * - ветка, значение которой по значению не изменилось, — тот же объект агрегата (структурный
 *   шаринг). Исключение — массив, строки которого переставили (`swap` двух равных строк, запись
 *   с ключом в другом порядке): значение то же, а состав другой, поэтому массив и группы над ним —
 *   новые объекты, но строки в нём — прежние объекты;
 * - прежний снимок агрегата модель не меняет.
 *
 * Половина прогонов читает агрегат подписчиком (`effect`), половина — без подписки: у
 * `computed` с подписчиком и без него разные пути пересчёта. Воспроизведение:
 * `FC_SEED=<seed> FC_NUM_RUNS=1000 npx vitest run <файл>`.
 */

import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import { effect } from '@preact/signals-core';
import { arrayOf, createModel, nullable, opaque } from '../../../src/model/index';
import type { DeepPartial, Model, Opaque } from '../../../src/model/index';
import { propertyParams } from '../../test-utils/property';

interface Row {
  id: number;
  label: string;
  meta: { done: boolean };
}
interface User {
  name: string;
  tags: string[];
}
interface State {
  profile: { name: string; address: { city: string } };
  rows: Row[];
  plain: Row[];
  tags: string[];
  user: User | null;
  link: Opaque<URL>;
}

const plainRecord = { noNullPrototype: true } as const;
const text = fc.constantFrom('', 'a', 'b');
const id = fc.integer({ min: 1, max: 4 });
const rowArb: fc.Arbitrary<Row> = fc.record(
  { id, label: text, meta: fc.record({ done: fc.boolean() }, plainRecord) },
  plainRecord
);
const rowsArb = fc.array(rowArb, { maxLength: 4 });
const tagsArb = fc.array(text, { maxLength: 3 });
const userArb: fc.Arbitrary<User | null> = fc.option(
  fc.record({ name: text, tags: tagsArb }, plainRecord),
  { nil: null }
);

const blankRow = (): Row => ({ id: 0, label: '', meta: { done: false } });
const blankUser = (): User => ({ name: '', tags: arrayOf<string>(() => '') });
const firstLink = new URL('https://example.com/a');

const createState = (): Model<State> =>
  createModel<State>({
    profile: { name: 'a', address: { city: 'b' } },
    rows: arrayOf(blankRow, [], { key: 'id' }),
    plain: arrayOf(blankRow),
    tags: [],
    user: nullable(blankUser),
    link: opaque(firstLink),
  });

type Op =
  | { kind: 'name' | 'city' | 'user-name'; value: string }
  | { kind: 'rows' | 'plain'; value: Row[] }
  | { kind: 'row-label'; index: number; value: string }
  | { kind: 'row-done'; index: number; value: boolean }
  | { kind: 'push'; value: Row }
  | { kind: 'remove'; index: number }
  | { kind: 'move' | 'swap'; from: number; to: number }
  | { kind: 'tags'; value: string[] }
  | { kind: 'user'; value: User | null }
  | { kind: 'link'; fresh: boolean }
  | { kind: 'patch'; value: DeepPartial<State> }
  | { kind: 'set'; value: Omit<State, 'link'> }
  | { kind: 'reset' | 'capture' };

const index = fc.nat({ max: 5 });
const opArb: fc.Arbitrary<Op> = fc.oneof(
  text.map((value): Op => ({ kind: 'name', value })),
  text.map((value): Op => ({ kind: 'city', value })),
  text.map((value): Op => ({ kind: 'user-name', value })),
  rowsArb.map((value): Op => ({ kind: 'rows', value })),
  rowsArb.map((value): Op => ({ kind: 'plain', value })),
  fc.record({ index, value: text }).map((op): Op => ({ kind: 'row-label', ...op })),
  fc.record({ index, value: fc.boolean() }).map((op): Op => ({ kind: 'row-done', ...op })),
  rowArb.map((value): Op => ({ kind: 'push', value })),
  index.map((at): Op => ({ kind: 'remove', index: at })),
  fc.record({ from: index, to: index }).map((op): Op => ({ kind: 'move', ...op })),
  fc.record({ from: index, to: index }).map((op): Op => ({ kind: 'swap', ...op })),
  tagsArb.map((value): Op => ({ kind: 'tags', value })),
  userArb.map((value): Op => ({ kind: 'user', value })),
  fc.boolean().map((fresh): Op => ({ kind: 'link', fresh })),
  fc
    .record(
      {
        profile: fc.record(
          { name: text, address: fc.record({ city: text }, plainRecord) },
          { ...plainRecord, requiredKeys: [] }
        ),
        tags: tagsArb,
        user: userArb,
      },
      { ...plainRecord, requiredKeys: [] }
    )
    .map((value): Op => ({ kind: 'patch', value })),
  fc
    .record(
      {
        profile: fc.record(
          { name: text, address: fc.record({ city: text }, plainRecord) },
          plainRecord
        ),
        rows: rowsArb,
        plain: rowsArb,
        tags: tagsArb,
        user: userArb,
      },
      plainRecord
    )
    .map((value): Op => ({ kind: 'set', value })),
  fc.constant<Op>({ kind: 'reset' }),
  fc.constant<Op>({ kind: 'capture' })
);

function apply(model: Model<State>, op: Op): void {
  const rows = model.rows;
  const at = (i: number): number => i % Math.max(rows.length, 1);
  switch (op.kind) {
    case 'name':
      model.profile.name = op.value;
      break;
    case 'city':
      model.profile.address.city = op.value;
      break;
    case 'user-name':
      if (model.user !== null)
        (model.$.user as unknown as { name: { value: string } }).name.value = op.value;
      break;
    case 'rows':
      model.$.rows.value = op.value;
      break;
    case 'plain':
      model.$.plain.value = op.value;
      break;
    case 'row-label':
      if (rows.length > 0) rows.at(at(op.index)).label = op.value;
      break;
    case 'row-done':
      if (rows.length > 0) rows.at(at(op.index)).meta.done = op.value;
      break;
    case 'push':
      rows.push(op.value);
      break;
    case 'remove':
      rows.removeAt(at(op.index));
      break;
    case 'move':
      if (rows.length > 0) rows.move(at(op.from), at(op.to));
      break;
    case 'swap':
      rows.swap(at(op.from), at(op.to));
      break;
    case 'tags':
      model.$.tags.value = op.value;
      break;
    case 'user':
      model.user = op.value;
      break;
    case 'link':
      model.link = op.fresh ? new URL('https://example.com/b') : model.link;
      break;
    case 'patch':
      model.patch(op.value);
      break;
    case 'set':
      model.set({ ...op.value, link: model.link });
      break;
    case 'reset':
      model.reset();
      break;
    case 'capture':
      model.captureInitial();
      break;
  }
}

/** Равенство значений: URL — по ссылке (лист `opaque`), остальное — по содержимому. */
function sameValue(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (a instanceof URL || b instanceof URL) return false;
  if (typeof a !== 'object' || typeof b !== 'object' || a === null || b === null) return false;
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  const keys = Object.keys(a);
  if (keys.length !== Object.keys(b).length) return false;
  return keys.every((key) =>
    sameValue((a as Record<string, unknown>)[key], (b as Record<string, unknown>)[key])
  );
}

const isGroup = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value) && !(value instanceof URL);

/**
 * Ветка с тем же значением — тот же объект агрегата; отдаёт, тот ли это объект. В группы
 * спускается по ключам. Массив с тем же значением — тот же объект либо перестановка прежних строк
 * (состав другой); группа с тем же значением — тот же объект, если все её ветки — те же объекты.
 */
function expectShared(
  previous: unknown,
  next: unknown,
  valueBefore: unknown,
  valueAfter: unknown,
  path: string
): boolean {
  const at = `ветка «${path || 'model'}»`;
  const same = sameValue(valueBefore, valueAfter);
  if (Array.isArray(next)) {
    if (same && next !== previous) {
      for (const row of next) expect(previous as unknown[], `${at}: строки прежние`).toContain(row);
    }
    return next === previous;
  }
  if (!isGroup(next) || !isGroup(previous)) {
    if (same) expect(next, at).toBe(previous);
    return next === previous;
  }
  let children = true;
  for (const key of Object.keys(next)) {
    const shared = expectShared(
      previous[key],
      next[key],
      (valueBefore as Record<string, unknown>)[key],
      (valueAfter as Record<string, unknown>)[key],
      path === '' ? key : `${path}.${key}`
    );
    children &&= shared;
  }
  if (same && children) expect(next, at).toBe(previous);
  return next === previous;
}

describe('агрегат модели — свойства на случайных записях', () => {
  it('агрегат равен get(), нетронутые ветки — те же объекты, прежний снимок не меняется', () => {
    fc.assert(
      fc.property(fc.array(opArb, { maxLength: 25 }), fc.boolean(), (ops, subscribed) => {
        const model = createState();
        let seen: unknown;
        const stop = subscribed
          ? effect(() => {
              seen = model.$.value;
            })
          : undefined;
        try {
          let aggregate: unknown = model.$.value;
          let value = model.get();
          for (const op of ops) {
            apply(model, op);
            const nextAggregate = model.$.value;
            const nextValue = model.get();

            expect(nextAggregate).toEqual(nextValue);
            expectShared(aggregate, nextAggregate, value, nextValue, '');
            expect(aggregate).toEqual(value); // прежний снимок модель не тронула
            if (subscribed) expect(seen).toBe(nextAggregate);

            aggregate = nextAggregate;
            value = nextValue;
          }
        } finally {
          stop?.();
        }
      }),
      propertyParams(150)
    );
  });
});
