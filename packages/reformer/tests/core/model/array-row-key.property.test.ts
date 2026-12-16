/**
 * Ключевой массив модели под случайными последовательностями операций (fast-check, `fc.commands`).
 *
 * Эталон — обычный JS-массив строк с уникальным `id`. Операции: `push`, `insertAt`, `removeAt`,
 * `move`, `swap`, `clear` (через фасад массива модели или через `FormArray` той же модели) и
 * запись массива целиком — любой перестановкой подмножества строк с правкой значений и новыми
 * строками — четырьмя путями: `model.$.items.value =`, `model.set`, `model.patch`, присваиванием
 * поля. После каждой операции сверяются:
 * - значения и длина — с эталоном;
 * - пути листьев каждой строки — `items.<i>.<k>`;
 * - идентичность по ключу: у строки с тем же `id`, сколько бы раз её ни переставляли и
 *   перезаписывали, тот же фасад, тот же сигнал поля, та же форма строки и тот же `keyAt`;
 * - состояние формы строки (`touched`) переживает запись массива целиком.
 *
 * Отдельное свойство — запись того же состава и значений не уведомляет подписчиков массива, модели
 * и полей строк, с ключом и без.
 *
 * Воспроизведение: `FC_SEED=<seed> FC_NUM_RUNS=1000 npx vitest run <файл>`.
 */

import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import { arrayOf, createModel, eachLeafSignal } from '../../../src/model/index';
import type { FormModel, PathAwareSignal } from '../../../src/model/index';
import { createForm } from '../../../src/form/form-bundle';
import type { FormArray, FormGroup } from '../../../src/form/types/nodes';
import { disposeForm } from '../../test-utils/dispose-form';
import { propertyParams } from '../../test-utils/property';
import { InputStub } from '../../test-utils/stubs';

interface Row {
  id: number;
  title: string;
  qty: number;
}
interface Shape {
  items: Row[];
}

/** Эталон: строки по порядку, следующий свободный `id` и строки, которые форма отметила. */
interface Reference {
  rows: Row[];
  nextId: number;
  touched: Set<number>;
}

/** Проверяемая система и то, что запомнено о строке при её появлении — по `id`. */
interface Real {
  model: FormModel<Shape>;
  form: object;
  array: FormArray<Row>;
  facades: Map<number, FormModel<Row>>;
  titles: Map<number, PathAwareSignal<string>>;
  forms: Map<number, FormGroup<Row> | undefined>;
  keys: Map<number, string>;
}

type Via = 'model' | 'form';
type Write = 'value' | 'set' | 'patch' | 'assign';

const blankRow = (): Row => ({ id: 0, title: '', qty: 0 });

const rowSchema = (row: FormModel<Row>) => ({
  children: [
    { model: row.$.title, component: InputStub },
    { model: row.$.qty, component: InputStub },
  ],
});

/** Запомнить строку по `id` при первом появлении; после — сверять с запомненным. */
function rememberOrCompare(real: Real, id: number, index: number): void {
  const facade = real.model.items.at(index);
  if (!real.facades.has(id)) {
    real.facades.set(id, facade);
    real.titles.set(id, real.model.$.items[index].title);
    real.forms.set(id, real.array.at(index));
    real.keys.set(id, real.array.keyAt(index));
    return;
  }
  expect(facade).toBe(real.facades.get(id));
  expect(real.model.$.items[index].title).toBe(real.titles.get(id));
  expect(real.array.at(index)).toBe(real.forms.get(id));
  expect(real.array.keyAt(index)).toBe(real.keys.get(id));
}

/** Строки, которых больше нет, забываются: `id` не возвращается, но так проверка строже. */
function forgetGone(reference: Reference, real: Real): void {
  const alive = new Set(reference.rows.map((row) => row.id));
  for (const id of [...real.facades.keys()]) {
    if (alive.has(id)) continue;
    real.facades.delete(id);
    real.titles.delete(id);
    real.forms.delete(id);
    real.keys.delete(id);
    reference.touched.delete(id);
  }
}

function verify(reference: Reference, real: Real): void {
  const { model, array } = real;
  expect(model.items.toArray()).toEqual(reference.rows);
  expect(model.items.length).toBe(reference.rows.length);
  expect(array.length).toBe(reference.rows.length);
  expect(array.value.value).toEqual(reference.rows);

  reference.rows.forEach((row, index) => {
    rememberOrCompare(real, row.id, index);
    const paths: string[] = [];
    eachLeafSignal(model.items.at(index), (signal) => paths.push(signal.__path));
    expect(paths).toEqual(['id', 'title', 'qty'].map((key) => `items.${index}.${key}`));
    expect(array.at(index)!.title.path.value).toBe(`items.${index}.title`);
    expect(array.at(index)!.title.touched.value).toBe(reference.touched.has(row.id));
  });
  forgetGone(reference, real);
}

abstract class ArrayCommand implements fc.Command<Reference, Real> {
  check(_reference: Readonly<Reference>): boolean {
    return true;
  }
  run(reference: Reference, real: Real): void {
    this.apply(reference, real);
    verify(reference, real);
  }
  protected abstract apply(reference: Reference, real: Real): void;
  abstract toString(): string;
}

abstract class RowCommand extends ArrayCommand {
  check(reference: Readonly<Reference>): boolean {
    return reference.rows.length > 0;
  }
}

class Push extends ArrayCommand {
  constructor(
    private readonly title: string,
    private readonly via: Via
  ) {
    super();
  }
  protected apply(reference: Reference, real: Real): void {
    const row = { id: reference.nextId++, title: this.title, qty: 0 };
    if (this.via === 'model') real.model.items.push(row);
    else real.array.push(row);
    reference.rows.push(row);
  }
  toString(): string {
    return `${this.via}.push(${this.title})`;
  }
}

class InsertAt extends ArrayCommand {
  constructor(
    private readonly at: number,
    private readonly title: string,
    private readonly via: Via
  ) {
    super();
  }
  protected apply(reference: Reference, real: Real): void {
    const index = this.at % (reference.rows.length + 1);
    const row = { id: reference.nextId++, title: this.title, qty: 0 };
    if (this.via === 'model') real.model.items.insertAt(index, row);
    else real.array.insert(index, row);
    reference.rows.splice(index, 0, row);
  }
  toString(): string {
    return `${this.via}.insertAt(${this.at} mod (length+1), ${this.title})`;
  }
}

class RemoveAt extends RowCommand {
  constructor(
    private readonly at: number,
    private readonly via: Via
  ) {
    super();
  }
  protected apply(reference: Reference, real: Real): void {
    const index = this.at % reference.rows.length;
    if (this.via === 'model') real.model.items.removeAt(index);
    else real.array.removeAt(index);
    reference.rows.splice(index, 1);
  }
  toString(): string {
    return `${this.via}.removeAt(${this.at} mod length)`;
  }
}

class Move extends RowCommand {
  constructor(
    private readonly from: number,
    private readonly to: number,
    private readonly via: Via
  ) {
    super();
  }
  protected apply(reference: Reference, real: Real): void {
    const from = this.from % reference.rows.length;
    const to = this.to % reference.rows.length;
    if (this.via === 'model') real.model.items.move(from, to);
    else real.array.move(from, to);
    const [row] = reference.rows.splice(from, 1);
    reference.rows.splice(to, 0, row);
  }
  toString(): string {
    return `${this.via}.move(${this.from} mod length, ${this.to} mod length)`;
  }
}

class Swap extends RowCommand {
  constructor(
    private readonly a: number,
    private readonly b: number,
    private readonly via: Via
  ) {
    super();
  }
  protected apply(reference: Reference, real: Real): void {
    const a = this.a % reference.rows.length;
    const b = this.b % reference.rows.length;
    if (this.via === 'model') real.model.items.swap(a, b);
    else real.array.swap(a, b);
    [reference.rows[a], reference.rows[b]] = [reference.rows[b], reference.rows[a]];
  }
  toString(): string {
    return `${this.via}.swap(${this.a} mod length, ${this.b} mod length)`;
  }
}

class Clear extends ArrayCommand {
  constructor(private readonly via: Via) {
    super();
  }
  protected apply(reference: Reference, real: Real): void {
    if (this.via === 'model') real.model.items.clear();
    else real.array.clear();
    reference.rows.length = 0;
  }
  toString(): string {
    return `${this.via}.clear()`;
  }
}

/** Отметить поле строки формы как тронутое — состояние, которое должно пережить запись массива. */
class Touch extends RowCommand {
  constructor(private readonly at: number) {
    super();
  }
  protected apply(reference: Reference, real: Real): void {
    const index = this.at % reference.rows.length;
    real.array.at(index)!.title.markAsTouched();
    reference.touched.add(reference.rows[index].id);
  }
  toString(): string {
    return `touch(${this.at} mod length)`;
  }
}

/**
 * Запись массива целиком: строки эталона в порядке `order` (сырые числа сортируют строки), часть
 * строк выпадает (`keep`), у части меняется значение (`edit`), на позиции `inserts` встают новые.
 */
class Rewrite extends ArrayCommand {
  constructor(
    private readonly order: readonly number[],
    private readonly keep: readonly boolean[],
    private readonly edit: readonly (string | null)[],
    private readonly inserts: readonly number[],
    private readonly write: Write
  ) {
    super();
  }
  protected apply(reference: Reference, real: Real): void {
    const sortKey = (index: number) => this.order[index % this.order.length] ?? 0;
    const next: Row[] = reference.rows
      .map((row, index) => ({ row, index }))
      .filter(({ index }) => this.keep[index % this.keep.length] ?? true)
      .sort((x, y) => sortKey(x.index) - sortKey(y.index) || x.index - y.index)
      .map(({ row, index }) => {
        const title = this.edit[index % this.edit.length] ?? null;
        return title === null ? { ...row } : { ...row, title, qty: row.qty + 1 };
      });
    for (const at of this.inserts) {
      next.splice(at % (next.length + 1), 0, { id: reference.nextId++, title: 'новая', qty: 0 });
    }
    const copy = next.map((row) => ({ ...row }));
    if (this.write === 'value') real.model.$.items.value = copy;
    else if (this.write === 'set') real.model.set({ items: copy });
    else if (this.write === 'patch') real.model.patch({ items: copy });
    else (real.model as unknown as { items: Row[] }).items = copy;
    reference.rows = next;
  }
  toString(): string {
    return `rewrite[${this.write}](order=${this.order}, keep=${this.keep}, edit=${this.edit}, inserts=${this.inserts})`;
  }
}

const titleArb = fc.constantFrom('', 'a', 'b', 'ab');
const viaArb = fc.constantFrom<Via>('model', 'form');
const indexArb = fc.nat(40);

const commandArbs = [
  fc.tuple(titleArb, viaArb).map(([title, via]) => new Push(title, via)),
  fc.tuple(indexArb, titleArb, viaArb).map(([at, title, via]) => new InsertAt(at, title, via)),
  fc.tuple(indexArb, viaArb).map(([at, via]) => new RemoveAt(at, via)),
  fc.tuple(indexArb, indexArb, viaArb).map(([from, to, via]) => new Move(from, to, via)),
  fc.tuple(indexArb, indexArb, viaArb).map(([a, b, via]) => new Swap(a, b, via)),
  viaArb.map((via) => new Clear(via)),
  indexArb.map((at) => new Touch(at)),
  fc
    .tuple(
      fc.array(fc.nat(10), { minLength: 1, maxLength: 6 }),
      fc.array(fc.boolean(), { minLength: 1, maxLength: 6 }),
      fc.array(fc.option(titleArb), { minLength: 1, maxLength: 6 }),
      fc.array(indexArb, { maxLength: 3 }),
      fc.constantFrom<Write>('value', 'set', 'patch', 'assign')
    )
    .map(([order, keep, edit, inserts, write]) => new Rewrite(order, keep, edit, inserts, write)),
];

function setup(initial: number): { reference: Reference; real: Real } {
  const rows = Array.from({ length: initial }, (_, id) => ({ id, title: 'a', qty: 0 }));
  const model = createModel<Shape>({
    items: arrayOf(
      blankRow,
      rows.map((row) => ({ ...row })),
      { key: 'id' }
    ),
  });
  const bundle = createForm<Shape>({
    model,
    schema: (form) => ({ children: [{ model: form.$.items, item: rowSchema }] }),
  });
  const reference: Reference = { rows, nextId: initial, touched: new Set() };
  const real: Real = {
    model: bundle.model,
    form: bundle.form,
    array: bundle.form.items,
    facades: new Map(),
    titles: new Map(),
    forms: new Map(),
    keys: new Map(),
  };
  return { reference, real };
}

describe('ключевой массив — свойства сверки строк против эталона', () => {
  it('значения, пути, идентичность строк по ключу и состояние форм строк — после каждой операции', () => {
    fc.assert(
      fc.property(fc.nat(4), fc.commands(commandArbs, { maxCommands: 30 }), (initial, commands) => {
        const { reference, real } = setup(initial);
        try {
          verify(reference, real);
          fc.modelRun(() => ({ model: reference, real }), commands);
        } finally {
          disposeForm(real.form);
        }
      }),
      propertyParams()
    );
  });
});

describe('запись того же состава и значений — свойство', () => {
  const rowArb = fc.record({
    id: fc.nat(6),
    title: titleArb,
    qty: fc.integer({ min: 0, max: 3 }),
  });

  it('ни массив, ни модель, ни поля строк не уведомляются — с ключом и без', () => {
    fc.assert(
      fc.property(
        fc.uniqueArray(rowArb, { selector: (row) => row.id, maxLength: 6 }),
        fc.boolean(),
        fc.constantFrom<Write>('value', 'set', 'patch', 'assign'),
        (rows, withKey, write) => {
          const model = createModel<Shape>({
            items: arrayOf(
              blankRow,
              rows.map((row) => ({ ...row })),
              withKey ? { key: 'id' } : undefined
            ),
          });
          let notified = 0;
          const stops = [
            model.$.subscribe(() => notified++),
            model.$.items.subscribe(() => notified++),
          ];
          model.items.forEach((_row, index) => {
            stops.push(model.$.items[index].title.subscribe(() => notified++));
          });
          const before = notified;
          const facades = model.items.map((row) => row);

          const copy = rows.map((row) => ({ ...row }));
          if (write === 'value') model.$.items.value = copy;
          else if (write === 'set') model.set({ items: copy });
          else if (write === 'patch') model.patch({ items: copy });
          else (model as unknown as { items: Row[] }).items = copy;

          stops.forEach((stop) => stop());
          expect(notified).toBe(before);
          expect(model.items.map((row) => row)).toEqual(facades);
          model.items.forEach((row, index) => expect(row).toBe(facades[index]));
        }
      ),
      propertyParams()
    );
  });
});
