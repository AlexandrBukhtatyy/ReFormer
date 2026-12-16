/**
 * Цель примитива `computeFrom` из `./model` и производный массив.
 *
 * Примитив модели помечает цель производной, как одноимённый оператор поведения: запись данных
 * (`set`, `patch`) и сброс её не трогают, а `isDirty` её не учитывает — значением владеет расчёт.
 * Пометку производного видит и массив целиком: цель `computeFrom` либо поле с `markDerived`.
 */

import { describe, expect, it } from 'vitest';
import {
  arrayOf,
  computeFrom,
  createModel,
  createScope,
  isDerived,
  markDerived,
  unmarkDerived,
} from '../../../src/model/index';

describe('computeFrom из модели — цель производная', () => {
  interface Order {
    price: number;
    qty: number;
    total: number;
  }
  const createOrder = () => createModel<Order>({ price: 2, qty: 3, total: 0 });

  it('цель помечена: set, patch и reset её не трогают, isDirty её не учитывает', () => {
    const model = createOrder();
    const stop = computeFrom([model.$.price, model.$.qty], model.$.total, (p, q) => p * q);
    const marked = isDerived(model.$.total);

    model.patch({ total: 999 });
    const afterPatch = model.total;
    model.set({ price: 5, qty: 3, total: 999 });
    const afterSet = model.total;
    const dirty = model.isDirty();
    model.reset();
    stop();

    expect({ marked, afterPatch, afterSet, dirty, afterReset: model.total }).toEqual({
      marked: true,
      afterPatch: 6,
      afterSet: 15,
      dirty: true, // изменена цена, а не сумма
      afterReset: 6,
    });
  });

  it('пока идёт расчёт, сумма не в счёт изменений; после отписки — снова в счёт', () => {
    const model = createOrder();
    const stop = computeFrom([model.$.price], model.$.total, (price: number) => price * 100);
    const whileComputed = model.isDirty();
    stop();
    model.total = 1;

    expect({ whileComputed, marked: isDerived(model.$.total), after: model.isDirty() }).toEqual({
      whileComputed: false,
      marked: false,
      after: true,
    });
  });

  it('отписка снимает пометку — один раз, даже если её зовут и область, и вызывающий', () => {
    const model = createOrder();
    markDerived(model.$.total); // второй владелец пометки — сервер
    const scope = createScope();
    const stop = scope.run(() =>
      computeFrom([model.$.price], model.$.total, (price: number) => price * 100)
    );

    scope.dispose();
    stop();
    const ownerLeft = isDerived(model.$.total);
    unmarkDerived(model.$.total);

    expect({ ownerLeft, after: isDerived(model.$.total) }).toEqual({
      ownerLeft: true,
      after: false,
    });
  });
});

describe('производный массив — запись данных его не перезаписывает', () => {
  interface Catalog {
    count: number;
    items: string[];
    rows: Array<{ tags: string[] }>;
  }
  const createCatalog = () =>
    createModel<Catalog>({ count: 1, items: ['a'], rows: [{ tags: ['x'] }] });

  it('цель computeFrom: patch, set и reset её не пишут, isDirty её не учитывает', () => {
    const model = createCatalog();
    const stop = computeFrom([model.$.count], model.$.items, (count: number) =>
      Array.from({ length: count }, (_, index) => `#${index}`)
    );

    model.patch({ items: ['из снимка'] });
    const afterPatch = model.$.items.value;
    model.set({ count: 2, items: ['из данных'], rows: [{ tags: ['x'] }] });
    const afterSet = model.$.items.value;
    model.count = 1;
    const dirty = model.isDirty();
    model.reset();
    stop();

    expect({ afterPatch, afterSet, dirty, afterReset: model.$.items.value }).toEqual({
      afterPatch: ['#0'],
      afterSet: ['#0', '#1'],
      dirty: false,
      afterReset: ['#0'],
    });
  });

  it('прямая запись в ручку массива пишет; без пометки patch снова пишет', () => {
    const model = createCatalog();
    markDerived(model.$.items);

    model.$.items.value = ['вручную'];
    const direct = model.$.items.value;
    unmarkDerived(model.$.items);
    model.patch({ items: ['из снимка'] });

    expect({ direct, after: model.$.items.value }).toEqual({
      direct: ['вручную'],
      after: ['из снимка'],
    });
  });

  it('производный массив в строке: изменённым модель не делает', () => {
    const model = createCatalog();
    const tags = model.$.rows[0]!.tags;
    markDerived(tags);

    tags.value = ['y', 'z'];
    const dirty = model.isDirty();
    unmarkDerived(tags);

    expect({ dirty, afterUnmark: model.isDirty() }).toEqual({ dirty: false, afterUnmark: true });
  });

  it('массив без ручки в `$` производным не бывает: запись данных его пишет', () => {
    const model = createCatalog();

    model.patch({ items: ['из снимка'] });

    expect(model.get().items).toEqual(['из снимка']);
  });

  it('производный массив строки ключевого массива: сверка по ключу его не пишет', () => {
    const model = createModel({
      rows: arrayOf(null, [{ id: 1, title: 'a', tags: ['x'] }], { key: 'id' }),
    });
    const tags = model.$.rows[0]!.tags;
    markDerived(tags);

    model.patch({ rows: [{ id: 1, title: 'b', tags: ['из данных'] }] });
    const derived = { title: model.rows.at(0)!.title, tags: model.get().rows[0]!.tags };
    unmarkDerived(tags);
    model.patch({ rows: [{ id: 1, title: 'c', tags: ['из данных'] }] });

    expect({ derived, afterUnmark: model.get().rows[0]!.tags }).toEqual({
      derived: { title: 'b', tags: ['x'] },
      afterUnmark: ['из данных'],
    });
  });
});
