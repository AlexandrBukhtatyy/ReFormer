/**
 * Кодек снимка приложения: `encodeSnapshot`, `decodeSnapshot`, `serializeSnapshot` и
 * `readSnapshot` без DOM.
 *
 * JSON теряет типы листьев: дата приходит строкой, `Map` и `Set` — пустым объектом, `BigInt` роняет
 * `JSON.stringify`, `undefined` пропадает. Здесь проверяется, что после круга «кодирование → JSON →
 * декодирование» значения возвращаются теми же типами, что неподходящее значение (функция, символ,
 * экземпляр класса, цикл) — ошибка с кодом и путём, и что строка `<script>` от сервера не ломает
 * HTML. Чтение `<script>` в документе — `snapshot-codec.dom.test.ts`.
 */

import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  decodeSnapshot,
  encodeSnapshot,
  readSnapshot,
  serializeSnapshot,
} from '../../src/app/snapshot-codec';
import type { AppSnapshot } from '../../src/app/types';
import * as app from '../../src/app/index';

afterEach(() => {
  vi.restoreAllMocks();
});

/** Круг, который проходит снимок от сервера до клиента: кодирование, JSON, декодирование. */
const roundTrip = (snapshot: AppSnapshot): AppSnapshot | undefined =>
  decodeSnapshot(JSON.parse(JSON.stringify(encodeSnapshot(snapshot))));

/** Значение модели после круга. */
const throughJson = (model: unknown): unknown => roundTrip({ v: 1, model })?.model;

/** Содержимое элемента `<script>` из строки `serializeSnapshot`. */
const scriptBody = (html: string): string => /^<script[^>]*>([\s\S]*)<\/script>$/.exec(html)![1];

describe('кодек снимка — типы, которые теряет JSON', () => {
  it('Date: валидная — та же точка времени, невалидная — Invalid Date', () => {
    const date = new Date('2026-12-16T10:20:30.400Z');
    const decoded = throughJson({ date, invalid: new Date(Number.NaN) }) as {
      date: Date;
      invalid: Date;
    };
    expect(decoded.date).toBeInstanceOf(Date);
    expect(decoded.date.getTime()).toBe(date.getTime());
    expect(decoded.date).not.toBe(date);
    expect(decoded.invalid).toBeInstanceOf(Date);
    expect(Number.isNaN(decoded.invalid.getTime())).toBe(true);
    // Дата в JSON читается человеком: ISO-строка под меткой.
    expect(JSON.stringify(encodeSnapshot({ v: 1, model: date }))).toContain(
      '"2026-12-16T10:20:30.400Z"'
    );
  });

  it('Map: ключи и значения любых поддерживаемых типов, порядок записей сохраняется', () => {
    const key = { id: 1 };
    const map = new Map<unknown, unknown>([
      ['a', 1],
      [2, new Date(0)],
      [key, new Set([1n])],
      [undefined, 'нет ключа'],
    ]);
    const decoded = throughJson(map) as Map<unknown, unknown>;
    expect(decoded).toBeInstanceOf(Map);
    expect([...decoded.keys()]).toEqual(['a', 2, { id: 1 }, undefined]);
    expect(decoded.get('a')).toBe(1);
    expect((decoded.get(2) as Date).getTime()).toBe(0);
    expect([...decoded.values()][2]).toEqual(new Set([1n]));
    expect(decoded.get(undefined)).toBe('нет ключа');
  });

  it('Set, BigInt, NaN и бесконечности', () => {
    const decoded = throughJson({
      tags: new Set(['a', 'b']),
      big: 12345678901234567890n,
      negative: -5n,
      nan: Number.NaN,
      plus: Number.POSITIVE_INFINITY,
      minus: Number.NEGATIVE_INFINITY,
      zero: 0,
    });
    expect(decoded).toEqual({
      tags: new Set(['a', 'b']),
      big: 12345678901234567890n,
      negative: -5n,
      nan: Number.NaN,
      plus: Number.POSITIVE_INFINITY,
      minus: Number.NEGATIVE_INFINITY,
      zero: 0,
    });
  });

  it('undefined в объекте остаётся ключом, в массиве — элементом, дырка массива — undefined', () => {
    // eslint-disable-next-line no-sparse-arrays
    const decoded = throughJson({ empty: undefined, list: [1, undefined, null, , 5] }) as {
      empty: undefined;
      list: unknown[];
    };
    expect('empty' in decoded).toBe(true);
    expect(decoded.empty).toBeUndefined();
    expect(decoded.list).toEqual([1, undefined, null, undefined, 5]);
    expect(3 in decoded.list).toBe(true);
  });

  it('вложенные структуры: Map в массиве в Set в объекте — целиком', () => {
    const model = {
      user: { name: 'Анна', birthDate: new Date('1990-05-01T00:00:00.000Z'), score: 10n },
      history: [
        new Map([['visits', new Set([new Date(1), new Date(2)])]]),
        { nested: [[undefined]] },
      ],
    };
    const snapshot: AppSnapshot = {
      v: 1,
      model,
      levels: { theme: { preference: 'dark' }, table: { selected: new Set(['r1']) } },
      local: { billing: { since: new Date(5) } },
    };
    expect(roundTrip(snapshot)).toEqual(snapshot);
  });

  it('Error — имя и сообщение, без стека и чужих свойств', () => {
    const error = Object.assign(new TypeError('сеть недоступна'), { status: 503 });
    // Стек ошибки называет файлы сервера — в снимок он не попадает.
    expect(error.stack).toContain('snapshot-codec.test');
    expect(JSON.stringify(encodeSnapshot({ v: 1, model: { error } }))).not.toContain(
      'snapshot-codec.test'
    );
    const decoded = throughJson({ error }) as { error: Error };
    expect(decoded.error).toBeInstanceOf(Error);
    expect(decoded.error.name).toBe('TypeError');
    expect(decoded.error.message).toBe('сеть недоступна');
    expect('status' in decoded.error).toBe(false);
  });

  it('свой объект с ключом метки не путается с меткой; ключ «__proto__» остаётся ключом', () => {
    const tricky = JSON.parse('{"$t":"Date","v":"не дата","__proto__":{"polluted":true}}');
    const decoded = throughJson({ tricky, inside: { $t: 'undefined' } }) as {
      tricky: Record<string, unknown>;
      inside: Record<string, unknown>;
    };
    expect(decoded.tricky.$t).toBe('Date');
    expect(decoded.tricky.v).toBe('не дата');
    expect(Object.keys(decoded.tricky)).toEqual(['$t', 'v', '__proto__']);
    expect(Object.getPrototypeOf(decoded.tricky)).toBe(Object.prototype);
    expect((decoded.tricky as { polluted?: unknown }).polluted).toBeUndefined();
    expect(decoded.inside).toEqual({ $t: 'undefined' });
    expect(({} as { polluted?: unknown }).polluted).toBeUndefined();
  });

  it('объект без прототипа — как plain; ключи-символы пропускаются, как в JSON', () => {
    const bare = Object.assign(Object.create(null) as object, { a: 1 });
    const decoded = throughJson({ bare, [Symbol('скрыт')]: 1, plain: { [Symbol('x')]: 2, b: 2 } });
    expect(decoded).toEqual({ bare: { a: 1 }, plain: { b: 2 } });
  });

  it('общая ссылка в соседних ветках — не цикл: кодируется дважды, копии не связаны', () => {
    const shared = { at: new Date(7) };
    const decoded = throughJson({ left: shared, right: shared, list: [shared, shared] }) as Record<
      string,
      unknown
    >;
    expect(decoded.left).toEqual(shared);
    expect(decoded.right).toEqual(shared);
    expect(decoded.left).not.toBe(decoded.right);
  });

  it('декодированный снимок не делит ссылок со входом', () => {
    const encoded = encodeSnapshot({ v: 1, model: { list: [{ a: 1 }] } }) as {
      model: { list: object[] };
    };
    const decoded = decodeSnapshot(encoded)!.model as { list: object[] };
    expect(decoded.list).toEqual(encoded.model.list);
    expect(decoded.list).not.toBe(encoded.model.list);
    expect(decoded.list[0]).not.toBe(encoded.model.list[0]);
  });

  it('закодированное значение переживает JSON без потерь; неизвестная метка — обычный объект', () => {
    const encoded = encodeSnapshot({
      v: 1,
      model: { at: new Date(1), id: 1n, missing: undefined, map: new Map([[1, 2]]) },
    });
    expect(JSON.parse(JSON.stringify(encoded))).toEqual(encoded);
    expect(decodeSnapshot({ v: 1, model: { $t: 'Future', v: 1 } })?.model).toEqual({
      $t: 'Future',
      v: 1,
    });
  });
});

describe('кодек снимка — что в снимок не переносится', () => {
  class Money {
    constructor(readonly amount: number) {}
  }

  it('функция — SNAPSHOT_UNSERIALIZABLE с путём и подсказкой', () => {
    expect(() => encodeSnapshot({ v: 1, model: { user: { onSave: () => {} } } })).toThrow(
      expect.objectContaining({
        name: 'TypeError',
        code: 'SNAPSHOT_UNSERIALIZABLE',
        message: expect.stringMatching(
          /^\[@reformer\/core\] SNAPSHOT_UNSERIALIZABLE: model\.user\.onSave — функция .*ssr: false/
        ),
      })
    );
  });

  it('символ и экземпляр класса — путь через массив, Set и Map, имя класса', () => {
    expect(() => encodeSnapshot({ v: 1, model: { list: [1, Symbol('s')] } })).toThrow(
      /SNAPSHOT_UNSERIALIZABLE: model\.list\.1 — символ/
    );
    expect(() =>
      encodeSnapshot({ v: 1, levels: { cart: { items: new Set([new Money(5)]) } } })
    ).toThrow(/SNAPSHOT_UNSERIALIZABLE: levels\.cart\.items\.0 — экземпляр класса Money/);
    expect(() =>
      encodeSnapshot({ v: 1, model: { prices: new Map([['USD', new Money(1)]]) } })
    ).toThrow(/model\.prices\.USD — экземпляр класса Money/);
    // Ключ-объект в пути — номер записи.
    expect(() =>
      encodeSnapshot({ v: 1, model: { byOwner: new Map([[{ id: 1 }, () => 1]]) } })
    ).toThrow(/model\.byOwner\.0 — функция/);
    expect(() => encodeSnapshot({ v: 1, model: new URL('https://example.com') })).toThrow(
      /SNAPSHOT_UNSERIALIZABLE: model — экземпляр класса URL/
    );
  });

  it('экземпляр без имени класса и сам снимок не объект', () => {
    const anonymous = Object.create(Object.create(Object.prototype, { constructor: {} })) as object;
    expect(() => encodeSnapshot({ v: 1, model: anonymous })).toThrow(
      /model — экземпляр класса \(без имени\)/
    );
    expect(() => encodeSnapshot((() => 1) as never)).toThrow(
      /SNAPSHOT_UNSERIALIZABLE: snapshot — функция/
    );
  });

  it('цикл — SNAPSHOT_CYCLE: где замкнулся и на что ссылается', () => {
    const user: Record<string, unknown> = { name: 'Анна' };
    user.self = { owner: user };
    expect(() => encodeSnapshot({ v: 1, model: { user } })).toThrow(
      expect.objectContaining({
        code: 'SNAPSHOT_CYCLE',
        message: expect.stringMatching(
          /^\[@reformer\/core\] SNAPSHOT_CYCLE: model\.user\.self\.owner ссылается на model\.user — /
        ),
      })
    );
    const list: unknown[] = [];
    list.push(new Map([['back', list]]));
    expect(() => encodeSnapshot({ v: 1, model: list })).toThrow(
      /SNAPSHOT_CYCLE: model\.0\.back ссылается на model/
    );
    const set = new Set<unknown>();
    set.add(set);
    expect(() => encodeSnapshot({ v: 1, levels: { x: { set } } })).toThrow(
      /levels\.x\.set\.0 ссылается на levels\.x\.set/
    );
  });

  it('в production — короткие сообщения с кодом и путём', () => {
    vi.stubEnv('NODE_ENV', 'production');
    expect(() => encodeSnapshot({ v: 1, model: { onSave: () => {} } })).toThrow(
      expect.objectContaining({
        code: 'SNAPSHOT_UNSERIALIZABLE',
        message: '[@reformer/core] SNAPSHOT_UNSERIALIZABLE: model.onSave',
      })
    );
    expect(() => encodeSnapshot({ v: 1, model: new Money(1) })).toThrow(
      expect.objectContaining({ message: '[@reformer/core] SNAPSHOT_UNSERIALIZABLE: model' })
    );
    const node: Record<string, unknown> = {};
    node.next = node;
    expect(() => encodeSnapshot({ v: 1, model: { node } })).toThrow(
      expect.objectContaining({
        code: 'SNAPSHOT_CYCLE',
        message: '[@reformer/core] SNAPSHOT_CYCLE: model.node.next → model.node',
      })
    );
  });
});

describe('decodeSnapshot — версия формата', () => {
  it('другая версия и не снимок — undefined с предупреждением в разработке', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    expect(decodeSnapshot({ v: 2, model: 1 })).toBeUndefined();
    expect(warn).toHaveBeenCalledTimes(1);
    expect(warn.mock.calls[0][0]).toMatch(
      /^\[@reformer\/core\] снимок приложения не прочитан: версия формата 2, а эта версия/
    );
    for (const value of [null, undefined, 'снимок', 1, [], { model: {} }]) {
      expect(decodeSnapshot(value)).toBeUndefined();
    }
    expect(warn).toHaveBeenCalledTimes(7);
    expect(warn.mock.calls[6][0]).toContain('версия формата undefined');
  });

  it('в production — undefined без предупреждения', () => {
    vi.stubEnv('NODE_ENV', 'production');
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    expect(decodeSnapshot({ v: 0 })).toBeUndefined();
    expect(warn).not.toHaveBeenCalled();
  });

  it('снимок версии 1 без частей — как есть', () => {
    expect(decodeSnapshot({ v: 1 })).toEqual({ v: 1 });
  });
});

describe('serializeSnapshot — элемент <script> для HTML ответа', () => {
  it('тип application/json, id по умолчанию, без nonce; содержимое — закодированный снимок', () => {
    const snapshot: AppSnapshot = { v: 1, model: { at: new Date(0), id: 1n } };
    const html = serializeSnapshot(snapshot);
    expect(html).toMatch(/^<script type="application\/json" id="__REFORMER_STATE__">\{/);
    expect(html).not.toContain('nonce');
    expect(JSON.parse(scriptBody(html))).toEqual(encodeSnapshot(snapshot));
    expect(decodeSnapshot(JSON.parse(scriptBody(html)))).toEqual(snapshot);
  });

  it('свой id и CSP-nonce; значения атрибутов экранированы', () => {
    expect(serializeSnapshot({ v: 1 }, { id: 'state', nonce: 'r4nd0m+/=' })).toBe(
      '<script type="application/json" id="state" nonce="r4nd0m+/=">{"v":1}</script>'
    );
    expect(serializeSnapshot({ v: 1 }, { id: 'a"b', nonce: '"><script>&' })).toBe(
      '<script type="application/json" id="a&#34;b" nonce="&#34;&#62;&#60;script&#62;&#38;">' +
        '{"v":1}</script>'
    );
  });

  it('строка </script>, комментарий, & и > в данных — escape-последовательности, данные целы', () => {
    const text = '</script><script>alert(1)</script><!-- a & b > c';
    const html = serializeSnapshot({ v: 1, model: { text } });
    const body = scriptBody(html);
    expect(body).not.toMatch(/[<>&]/);
    expect(html.match(/<\/script>/g)).toHaveLength(1);
    expect(body).toContain('\\u003c/script\\u003e');
    expect(body).toContain('\\u0026');
    expect(decodeSnapshot(JSON.parse(body))?.model).toEqual({ text });
  });

  it('U+2028 и U+2029 — escape-последовательности, данные целы', () => {
    const text = 'строка\u2028вторая\u2029третья';
    const body = scriptBody(serializeSnapshot({ v: 1, levels: { notes: { text } } }));
    expect(body).not.toMatch(/[\u2028\u2029]/);
    expect(body).toContain('\\u2028');
    expect(body).toContain('\\u2029');
    expect(decodeSnapshot(JSON.parse(body))?.levels).toEqual({ notes: { text } });
  });

  it('неподходящее значение — ошибка кодека, а не строка', () => {
    expect(() => serializeSnapshot({ v: 1, model: { save: () => {} } })).toThrow(
      /SNAPSHOT_UNSERIALIZABLE: model\.save/
    );
  });
});

describe('readSnapshot без DOM', () => {
  it('на сервере (нет document) — undefined', () => {
    expect(typeof document).toBe('undefined');
    expect(readSnapshot()).toBeUndefined();
    expect(readSnapshot('state')).toBeUndefined();
  });
});

describe('вход @reformer/core/app', () => {
  it('кодек снимка экспортирован входом приложения', () => {
    expect(app.serializeSnapshot).toBe(serializeSnapshot);
    expect(app.readSnapshot).toBe(readSnapshot);
    expect(app.encodeSnapshot).toBe(encodeSnapshot);
    expect(app.decodeSnapshot).toBe(decodeSnapshot);
  });
});
