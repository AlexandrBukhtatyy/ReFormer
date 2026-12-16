/**
 * Копия значения снимка для гидратации (`src/model/clone-for-hydration.ts`).
 *
 * Лист модели хранит значение по ссылке, поэтому значение снимка копируется перед записью в
 * модель: `Date`, `Map` и `Set` из константы модуля не становятся общими для приложений,
 * гидрированных из неё, — на сервере это были бы общие объекты разных запросов.
 */

import { describe, expect, it } from 'vitest';
import { arrayOf, createModel, opaque } from '../../../src/model/index';
import { cloneForHydration } from '../../../src/model/clone-for-hydration';
import { runReplaying } from '../../../src/model/replay';
import { blankOf, rowKeyOf } from '../../../src/model/model-nodes';

describe('cloneForHydration — значение снимка без общих ссылок', () => {
  class Money {
    constructor(readonly amount: number) {}
  }

  it('копирует plain-объекты, массивы, Date, Map и Set — вглубь', () => {
    const since = new Date(0);
    const key = { id: 1 };
    const source = {
      since,
      list: [{ name: 'a' }],
      byId: new Map<object, { name: string }>([[key, { name: 'b' }]]),
      tags: new Set([{ tag: 'c' }]),
      bare: Object.assign(Object.create(null) as Record<string, unknown>, { n: 1 }),
    };

    const copy = cloneForHydration(source);
    const [mapKey, mapValue] = [...copy.byId][0]!;

    expect(copy).toEqual(source);
    expect({
      root: copy !== source,
      since: copy.since !== since && copy.since.getTime() === 0,
      list: copy.list !== source.list && copy.list[0] !== source.list[0],
      map: copy.byId !== source.byId && mapValue !== source.byId.get(key),
      mapKey: mapKey === key,
      set: copy.tags !== source.tags && [...copy.tags][0] !== [...source.tags][0],
      bare: copy.bare !== source.bare,
    }).toEqual({
      root: true,
      since: true,
      list: true,
      map: true,
      mapKey: true,
      set: true,
      bare: true,
    });
  });

  it('экземпляр класса и примитивы остаются как есть', () => {
    const price = new Money(100);

    const copy = cloneForHydration({ price, text: 'x', count: 1, empty: null });

    expect(copy.price).toBe(price);
    expect(copy).toEqual({ price, text: 'x', count: 1, empty: null });
    expect(cloneForHydration('строка')).toBe('строка');
  });

  it('шаблон arrayOf переживает копию', () => {
    const blankRow = () => ({ name: '' });
    const source = { rows: arrayOf(blankRow, [{ name: 'a' }]) };

    const copy = cloneForHydration(source);

    expect({ blank: blankOf(copy.rows), rows: copy.rows }).toEqual({
      blank: blankRow,
      rows: [{ name: 'a' }],
    });
  });

  it('ключ строки arrayOf переживает копию — и без шаблона', () => {
    const blankRow = () => ({ id: 0 });
    const source = {
      keyed: arrayOf(blankRow, [{ id: 1 }], { key: 'id' }),
      keyOnly: arrayOf(null, [{ id: 2 }], { key: 'id' }),
    };

    const copy = cloneForHydration(source);
    const marks = (rows: unknown) => ({
      blank: blankOf(rows),
      key: rowKeyOf(rows),
      rows,
    });

    expect({ keyed: marks(copy.keyed), keyOnly: marks(copy.keyOnly) }).toEqual({
      keyed: { blank: blankRow, key: 'id', rows: [{ id: 1 }] },
      keyOnly: { blank: undefined, key: 'id', rows: [{ id: 2 }] },
    });
  });

  it('значение opaque — по ссылке: строка из данных остаётся листом, как в источнике', () => {
    const settings = opaque({ theme: 'dark' });
    const source = createModel<{ links: Array<{ theme: string }> }>({ links: [] });
    source.$.links.value = [settings];
    const target = createModel<{ links: Array<{ theme: string }> }>({ links: [] });

    const copy = cloneForHydration(source.get());
    runReplaying(() => target.patch(copy));

    expect({
      copied: copy.links[0] === settings,
      leaf: target.get().links[0] === settings,
      noFieldHandle: (target.$.links[0] as unknown as { theme?: unknown }).theme,
    }).toEqual({ copied: true, leaf: true, noFieldHandle: undefined });
  });

  it('общая ссылка внутри значения остаётся общей, цикл — циклом', () => {
    const shared = { n: 1 };
    const looped: { self?: unknown } = {};
    looped.self = looped;

    const copy = cloneForHydration({ first: shared, second: shared, looped });

    expect({
      shared: copy.first === copy.second && copy.first !== shared,
      cycle: copy.looped.self === copy.looped && copy.looped !== looped,
    }).toEqual({ shared: true, cycle: true });
  });

  it('два приложения из одной константы снимка не делят Date и Map', () => {
    const SNAPSHOT = { since: new Date(0), limits: new Map([['day', 10]]) };
    const initial = () => ({ since: new Date(1), limits: new Map<string, number>() });
    const first = createModel(initial());
    const second = createModel(initial());

    runReplaying(() => first.patch(cloneForHydration(SNAPSHOT)));
    runReplaying(() => second.patch(cloneForHydration(SNAPSHOT)));
    first.since.setFullYear(2030);
    first.limits.set('day', 99);

    expect({
      second: [second.since.getTime(), second.limits.get('day')],
      snapshot: [SNAPSHOT.since.getTime(), SNAPSHOT.limits.get('day')],
    }).toEqual({ second: [0, 10], snapshot: [0, 10] });
  });
});
