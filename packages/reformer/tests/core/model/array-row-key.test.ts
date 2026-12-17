/**
 * Ключ строки массива модели — `arrayOf(blank, items, { key })`.
 *
 * С ключом запись массива целиком (`set`, `patch`, `reset`, присваивание) сверяет строки по ключу:
 * строка с тем же ключом остаётся прежним узлом — те же сигналы, под-модель, форма строки и ключ
 * строки в списке, — а в ней меняются только отличающиеся значения. Строки с новым ключом
 * собираются заново, пропавшие снимаются. Без ключа строки пересобираются, как прежде, а запись в
 * снятую строку в разработке предупреждает: модель её не видит. Запись с тем же составом и
 * значениями подписчиков не будит — с ключом и без.
 */

import { afterEach, describe, expect, it, vi } from 'vitest';
import { effect } from '@preact/signals-core';
import { arrayOf, createModel } from '../../../src/model/index';
import { markDerived } from '../../../src/model/derived-registry';
import { rowKeyOf } from '../../../src/model/row-key';
import { createForm } from '../../../src/form/form-bundle';
import type { FormModel } from '../../../src/model/types';
import { disposeForm } from '../../test-utils/dispose-form';
import { InputStub } from '../../test-utils/stubs';

interface User {
  id: number;
  name: string;
}
interface Shape {
  users: User[];
}

const blankUser = (): User => ({ id: 0, name: '' });
const anna = (): User => ({ id: 1, name: 'Анна' });
const boris = (): User => ({ id: 2, name: 'Борис' });
const vera = (): User => ({ id: 3, name: 'Вера' });

const keyed = (...users: User[]) =>
  createModel<Shape>({ users: arrayOf(blankUser, users, { key: 'id' }) });
const plain = (...users: User[]) => createModel<Shape>({ users: arrayOf(blankUser, users) });

/** Сколько раз сработал подписчик сигнала после подписки (первый вызов — не в счёт). */
function notifications(signal: { subscribe(fn: (value: unknown) => void): () => void }): {
  readonly count: number;
} {
  const counter = { count: -1 };
  signal.subscribe(() => {
    counter.count += 1;
  });
  return counter;
}

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});

describe('arrayOf — ключ строки', () => {
  it('ключ не виден в значении: ключи массива и JSON — как у обычного массива', () => {
    const users = arrayOf(blankUser, [anna()], { key: 'id' });

    expect(Object.keys(users)).toEqual(['0']);
    expect(JSON.stringify(users)).toBe('[{"id":1,"name":"Анна"}]');
  });

  it('массив без шаблона, но с ключом: arrayOf(null, items, { key })', () => {
    const model = createModel<Shape>({ users: arrayOf(null, [anna()], { key: 'id' }) });
    const first = model.users.at(0);

    model.$.users.value = [boris(), anna()];

    expect(model.users.at(1)).toBe(first);
    expect(() => model.users.push()).toThrow(/шаблона у массива нет/);
  });

  it('arrayOf без шаблона и ключа — обычная копия массива', () => {
    const model = createModel<Shape>({ users: arrayOf<User>(null, [anna()]) });

    expect(model.get()).toEqual({ users: [anna()] });
    expect(() => model.users.push()).toThrow(/шаблона у массива нет/);
  });
});

describe('ключевой массив — сверка строк', () => {
  it('перестановка сохраняет узлы строк: фасад, сигналы и ключ строки те же, пути новые', () => {
    const model = keyed(anna(), boris(), vera());
    const [a, b, c] = [model.users.at(0), model.users.at(1), model.users.at(2)];
    const nameOfA = model.$.users[0].name;
    const keyOfA = rowKeyOf(a);

    model.$.users.value = [vera(), anna(), boris()];

    expect([model.users.at(0), model.users.at(1), model.users.at(2)]).toEqual([c, a, b]);
    expect(model.users.at(1)).toBe(a);
    expect(model.$.users[1].name).toBe(nameOfA);
    expect(rowKeyOf(model.users.at(1))).toBe(keyOfA);
    expect(nameOfA.__path).toBe('users.1.name');
    expect(model.$.users[0].name.__path).toBe('users.0.name');
    expect(model.get().users).toEqual([vera(), anna(), boris()]);
  });

  it('в строке с тем же ключом пишутся только отличающиеся значения', () => {
    const model = keyed(anna(), boris());
    const name = notifications(model.$.users[0].name);
    const id = notifications(model.$.users[0].id);
    const other = notifications(model.$.users[1].name);

    model.$.users.value = [{ id: 1, name: 'Аня' }, boris()];

    expect(model.users.at(0).name).toBe('Аня');
    expect(name.count).toBe(1);
    expect(id.count).toBe(0);
    expect(other.count).toBe(0);
  });

  it('новые ключи — новые узлы, пропавшие строки снимаются', () => {
    const model = keyed(anna(), boris());
    const a = model.users.at(0);
    const b = model.users.at(1);

    model.$.users.value = [vera(), anna()];

    expect(model.users.at(1)).toBe(a);
    expect(model.users.at(0)).not.toBe(b);
    expect(model.users.at(0).name).toBe('Вера');
    expect(model.users.length).toBe(2);
  });

  it('set, patch, присваивание поля и reset модели сверяют строки так же', () => {
    const model = keyed(anna(), boris());
    const a = model.users.at(0);
    const b = model.users.at(1);

    model.set({ users: [boris(), anna()] });
    expect([model.users.at(0), model.users.at(1)]).toEqual([b, a]);

    model.patch({ users: [anna(), { id: 2, name: 'Боря' }] });
    expect([model.users.at(0), model.users.at(1)]).toEqual([a, b]);
    expect(model.users.at(1).name).toBe('Боря');

    (model as unknown as { users: User[] }).users = [boris(), anna()];
    expect([model.users.at(0), model.users.at(1)]).toEqual([b, a]);

    model.reset();
    expect([model.users.at(0), model.users.at(1)]).toEqual([a, b]);
    expect(model.get().users).toEqual([anna(), boris()]);
    expect(model.isDirty()).toBe(false);
  });

  it('ключ-функция и строки-примитивы: сигнал строки с тем же ключом сохраняется', () => {
    const model = createModel({
      tags: arrayOf<string>(null, ['a', 'b'], { key: (tag) => tag }),
    });
    const a = model.$.tags[0];

    model.$.tags.value = ['c', 'a'];

    expect(model.$.tags[1]).toBe(a);
    expect(a.__path).toBe('tags.1');
    expect(model.get().tags).toEqual(['c', 'a']);
  });

  it('одинаковые ключи сопоставляются по порядку', () => {
    const model = keyed({ id: 0, name: 'первый' }, { id: 0, name: 'второй' });
    const [first, second] = [model.users.at(0), model.users.at(1)];

    model.$.users.value = [
      { id: 0, name: 'первый' },
      { id: 5, name: 'новый' },
      { id: 0, name: 'второй' },
    ];

    expect(model.users.at(0)).toBe(first);
    expect(model.users.at(2)).toBe(second);
    expect(model.get().users.map((user) => user.name)).toEqual(['первый', 'новый', 'второй']);
  });

  it('строка null — лист без ключа: собирается и сопоставляется как значение', () => {
    const model = createModel({
      users: arrayOf<User | null>(null, [anna(), null], { key: (user) => user.id }),
    });
    const a = model.users.at(0);

    model.$.users.value = [null, anna(), null];

    expect(model.users.at(1)).toBe(a);
    expect(model.get().users).toEqual([null, anna(), null]);
  });

  it('строка с другим набором полей собирается заново — дерево то же, что без ключа', () => {
    const model = createModel({
      rows: arrayOf<{ id: number; note?: string | { text: string } }>(
        null,
        [
          { id: 1, note: 'текст' },
          { id: 2, note: 'x' },
        ],
        { key: 'id' }
      ),
    });
    const first = model.rows.at(0);
    const second = model.rows.at(1);

    model.$.rows.value = [{ id: 1, note: { text: 'группа' } }, { id: 2 }];

    expect(model.rows.at(0)).not.toBe(first);
    expect(model.rows.at(1)).not.toBe(second);
    // Поле, ставшее объектом, — группа, как у строки, собранной из того же значения.
    expect((model.$.rows[0] as unknown as { note: { __kind: string } }).note.__kind).toBe('group');
    expect(model.get().rows).toEqual([{ id: 1, note: { text: 'группа' } }, { id: 2 }]);
  });

  it('лист, ставший массивом, и массив, ставший листом, — тоже другая форма', () => {
    const model = createModel({
      rows: arrayOf<{ id: number; data: unknown }>(
        null,
        [
          { id: 1, data: 'лист' },
          { id: 2, data: ['массив'] },
        ],
        { key: 'id' }
      ),
    });
    const [first, second] = [model.rows.at(0), model.rows.at(1)];

    model.$.rows.value = [
      { id: 1, data: ['массив'] },
      { id: 2, data: 'лист' },
    ];

    expect(model.rows.at(0)).not.toBe(first);
    expect(model.rows.at(1)).not.toBe(second);
    expect(model.get().rows).toEqual([
      { id: 1, data: ['массив'] },
      { id: 2, data: 'лист' },
    ]);
  });

  it('строка-группа на месте прежнего листа собирается заново', () => {
    const model = createModel({
      rows: arrayOf<{ id: number } | number>(null, [1], {
        key: (row) => (typeof row === 'number' ? row : row.id),
      }),
    });
    const first = model.$.rows[0];

    model.$.rows.value = [{ id: 1 }];

    expect(model.$.rows[0]).not.toBe(first);
    expect(model.get().rows).toEqual([{ id: 1 }]);
  });

  it('строка-лист на месте прежней группы с тем же ключом тоже собирается заново', () => {
    const model = createModel({
      rows: arrayOf<{ id: number } | number>(null, [{ id: 1 }], {
        key: (row) => (typeof row === 'number' ? row : row.id),
      }),
    });
    const first = model.$.rows[0];

    model.$.rows.value = [1];

    expect(model.$.rows[0]).not.toBe(first);
    expect(model.get().rows).toEqual([1]);
  });

  it('производное поле прежней строки значением записи не затирается', () => {
    interface Line {
      id: number;
      qty: number;
      total: number;
    }
    const model = createModel({
      lines: arrayOf<Line>(null, [{ id: 1, qty: 2, total: 20 }], { key: 'id' }),
    });
    markDerived(model.$.lines[0].total);

    model.$.lines.value = [{ id: 1, qty: 3, total: 0 }];

    expect(model.get().lines).toEqual([{ id: 1, qty: 3, total: 20 }]);
  });

  it('равная дата в строке подписчиков не будит', () => {
    const model = createModel({
      events: arrayOf<{ id: number; at: Date }>(null, [{ id: 1, at: new Date(0) }], {
        key: 'id',
      }),
    });
    const at = notifications(model.$.events[0].at);

    model.$.events.value = [{ id: 1, at: new Date(0) }];

    expect(at.count).toBe(0);
  });

  it('вложенный массив берёт ключ из шаблона родителя и сверяет свои строки', () => {
    interface Phone {
      id: number;
      number: string;
    }
    interface Contact {
      id: number;
      phones: Phone[];
    }
    const blankContact = (): Contact => ({
      id: 0,
      phones: arrayOf((): Phone => ({ id: 0, number: '' }), [], { key: 'id' }),
    });
    const model = createModel({ contacts: arrayOf(blankContact, [], { key: 'id' }) });
    model.$.contacts.value = [
      {
        id: 1,
        phones: [
          { id: 10, number: '1' },
          { id: 11, number: '2' },
        ],
      },
    ];
    const contact = model.contacts.at(0);
    const phone = contact.phones.at(1);

    model.$.contacts.value = [
      { id: 2, phones: [] },
      {
        id: 1,
        phones: [
          { id: 11, number: '22' },
          { id: 12, number: '3' },
        ],
      },
    ];

    expect(model.contacts.at(1)).toBe(contact);
    expect(contact.phones.at(0)).toBe(phone);
    expect(phone.number).toBe('22');
    expect(model.$.contacts[1].phones[0].number.__path).toBe('contacts.1.phones.0.number');
    expect(model.$.contacts[1].phones[1].number.__path).toBe('contacts.1.phones.1.number');
  });

  describe('проверка не-объекта на месте группы строки — по ключу, а не по индексу', () => {
    interface Person {
      id: number;
      address: { city: string } | null;
    }
    const people = () =>
      createModel({
        people: arrayOf<Person>(
          null,
          [
            { id: 1, address: { city: 'Москва' } },
            { id: 2, address: null },
          ],
          { key: 'id' }
        ),
      });

    it('перестановка: строка сверяется со своей прежней строкой, а не с соседней по индексу', () => {
      const model = people();
      const first = model.people.at(0);

      model.$.people.value = [
        { id: 2, address: null },
        { id: 1, address: { city: 'Казань' } },
      ];

      expect(model.people.at(1)).toBe(first);
      expect(model.get().people[1].address).toEqual({ city: 'Казань' });
    });

    it('null на месте группы строки с тем же ключом — ошибка, модель прежняя', () => {
      const model = people();

      expect(() => {
        model.$.people.value = [
          { id: 2, address: null },
          { id: 1, address: null },
        ];
      }).toThrow(/model\.people\.0\.address/);
      expect(model.get().people[0].address).toEqual({ city: 'Москва' });
    });
  });

  it('isDirty видит правку строки, сделанную через сохранённую ссылку после записи массива', () => {
    const model = keyed(anna(), boris());
    const a = model.users.at(0);

    model.$.users.value = [boris(), anna()];
    a.name = 'Аня';

    expect(model.get().users).toEqual([boris(), { id: 1, name: 'Аня' }]);
    expect(model.isDirty()).toBe(true);
  });
});

describe('запись массива с тем же составом и значениями', () => {
  it('с ключом: подписчики массива и модели не уведомляются', () => {
    const model = keyed(anna(), boris());
    const array = notifications(model.$.users);
    const root = notifications(model.$);

    model.$.users.value = [anna(), boris()];
    model.patch({ users: [anna(), boris()] });

    expect(array.count).toBe(0);
    expect(root.count).toBe(0);
  });

  it('без ключа: строки не пересобираются и подписчики не уведомляются', () => {
    const model = plain(anna(), boris());
    const first = model.users.at(0);
    const array = notifications(model.$.users);

    model.$.users.value = [anna(), boris()];
    model.reset();

    expect(model.users.at(0)).toBe(first);
    expect(array.count).toBe(0);
  });

  it('без ключа: строка-лист с записанным объектом собирается группой, как при любой записи', () => {
    type Handle = { value: unknown; __kind?: string };
    const model = createModel({ items: arrayOf<{ a: number } | null>(null, [null]) });
    const handles = model.$.items as unknown as Handle[];
    handles[0].value = { a: 1 };
    expect(handles[0].__kind).toBeUndefined();

    model.$.items.value = [{ a: 1 }];

    expect(handles[0].__kind).toBe('group');
    expect(model.get().items).toEqual([{ a: 1 }]);
  });

  it('без ключа: вид строк вложенного массива сверяется тоже', () => {
    type Handle = { value: unknown; __kind?: string };
    const model = createModel({
      rows: arrayOf<{ tags: ({ a: number } | null)[] }>(null, [{ tags: [null] }]),
    });
    const tags = (): Handle[] => (model.$.rows as unknown as Array<{ tags: Handle[] }>)[0].tags;
    tags()[0].value = { a: 1 };

    model.$.rows.value = [{ tags: [{ a: 1 }] }];

    expect(tags()[0].__kind).toBe('group');
  });

  it('clear пустого массива подписчиков не будит', () => {
    const model = plain();
    const array = notifications(model.$.users);

    model.users.clear();

    expect(array.count).toBe(0);
  });

  it('изменённая строка уведомляет подписчиков массива один раз', () => {
    const model = keyed(anna(), boris(), vera());
    const array = notifications(model.$.users);

    model.$.users.value = [vera(), { id: 1, name: 'Аня' }, { id: 4, name: 'Глеб' }];

    expect(array.count).toBe(1);
  });
});

describe('запись в снятую строку — предупреждение в разработке', () => {
  it('без ключа: запись в сигнал строки после замены массива предупреждает и советует ключ', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const model = plain(anna(), boris());
    const stale = model.$.users[0].name;
    const staleRow = model.users.at(0);

    model.$.users.value = [{ id: 1, name: 'Аня' }, boris()];
    stale.value = 'потеряно';
    staleRow.id = 7;

    expect(model.get().users).toEqual([{ id: 1, name: 'Аня' }, boris()]);
    expect(stale.value).toBe('потеряно');
    expect(warn).toHaveBeenCalledTimes(1);
    expect(warn.mock.calls[0][0]).toMatch(/model\.users\.0: запись в строку, которой больше нет/);
    expect(warn.mock.calls[0][0]).toMatch(/model\.users: запись массива целиком .* заново/);
    expect(warn.mock.calls[0][0]).toMatch(/key: 'id'/);
  });

  it('с ключом: запись в строку с пропавшим ключом предупреждает без совета о ключе', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const model = keyed(anna(), boris());
    const gone = model.users.at(1);

    model.$.users.value = [anna()];
    gone.name = 'потеряно';

    expect(warn).toHaveBeenCalledTimes(1);
    expect(warn.mock.calls[0][0]).toMatch(/model\.users\.1: запись в строку/);
    expect(warn.mock.calls[0][0]).toMatch(/нет строки с её ключом/);
    expect(warn.mock.calls[0][0]).not.toMatch(/key: 'id'/);
  });

  it('с ключом: строка, у которой сменился набор полей, — тоже снятая', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const model = createModel({
      rows: arrayOf<{ id: number; note?: string }>(null, [{ id: 1, note: 'a' }], { key: 'id' }),
    });
    const note = model.$.rows[0].note!;

    model.$.rows.value = [{ id: 1 }];
    note.value = 'потеряно';

    expect(model.get().rows).toEqual([{ id: 1 }]);
    expect(warn).toHaveBeenCalledTimes(1);
    expect(warn.mock.calls[0][0]).toMatch(/сменился набор полей/);
  });

  it('удалённая и очищенная строка — тоже снятая; чтение снятой строки не предупреждает', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const model = plain(anna(), boris());
    const removed = model.$.users[0].name;
    const cleared = model.$.users[1].name;

    model.users.removeAt(0);
    expect(removed.value).toBe('Анна');
    expect(warn).not.toHaveBeenCalled();
    removed.value = 'x';
    model.users.clear();
    cleared.value = 'y';

    expect(warn).toHaveBeenCalledTimes(2);
    for (const [message] of warn.mock.calls) {
      expect(message).toMatch(/её удалили \(removeAt, clear\)/);
      expect(message).not.toMatch(/key: 'id'/);
    }
  });

  it('вложенный массив снятой строки: push в него предупреждает', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const model = createModel({
      groups: arrayOf(() => ({ id: 0, tags: arrayOf(() => '') }), [{ id: 1, tags: ['a'] }]),
    });
    const tags = model.groups.at(0).tags;

    model.groups.removeAt(0);
    tags.push();

    expect(warn).toHaveBeenCalledTimes(1);
    expect(warn.mock.calls[0][0]).toMatch(/model\.groups\.0: запись в строку/);
  });

  it('эффект над снятым сигналом по-прежнему срабатывает на запись', () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const model = plain(anna());
    const stale = model.$.users[0].name;
    const seen: string[] = [];
    const stop = effect(() => {
      seen.push(stale.value);
    });

    model.users.clear();
    stale.value = 'после';
    stop();

    expect(seen).toEqual(['Анна', 'после']);
  });

  it('в production предупреждения нет', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    vi.stubEnv('NODE_ENV', 'production');
    const model = plain(anna());
    const stale = model.$.users[0].name;

    model.$.users.value = [boris()];
    stale.value = 'потеряно';

    expect(warn).not.toHaveBeenCalled();
  });
});

describe('ключ строки — объект: предупреждение в разработке', () => {
  // Предупреждение одно на массив за весь модуль: у каждого теста — свой путь массива.
  interface Linked {
    ref: { id: number };
    title: string;
  }
  const linked = (title: string): Linked => ({ ref: { id: 1 }, title });

  it('ключ-объект: строки собираются заново, одно предупреждение на массив', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const model = createModel({ links: arrayOf<Linked>(null, [linked('а')], { key: 'ref' }) });
    const first = model.links.at(0);

    model.$.links.value = [linked('б')];
    model.$.links.value = [linked('в')];

    expect(model.links.at(0)).not.toBe(first);
    expect(warn).toHaveBeenCalledTimes(1);
    expect(warn.mock.calls[0][0]).toMatch(/model\.links\.0: ключ строки — объект/);
  });

  it('ключ-функция, вернувшая объект, и вложенные массивы разных строк — одно предупреждение', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const blankGroup = () => ({
      id: 0,
      items: arrayOf<Linked>(null, [], { key: (row) => row.ref }),
    });
    const model = createModel({ groups: arrayOf(blankGroup, [], { key: 'id' }) });
    model.$.groups.value = [
      { id: 1, items: [linked('а')] },
      { id: 2, items: [linked('б')] },
    ];

    model.$.groups.value = [
      { id: 1, items: [linked('в')] },
      { id: 2, items: [linked('г')] },
    ];

    expect(warn).toHaveBeenCalledTimes(1);
    expect(warn.mock.calls[0][0]).toMatch(/model\.groups\.0\.items\.0: ключ строки — объект/);
  });

  it('ключ-примитив и строка null не предупреждают', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const model = createModel({
      people: arrayOf<User | null>(null, [anna(), null], { key: 'id' }),
    });

    model.$.people.value = [null, boris(), anna()];

    expect(warn).not.toHaveBeenCalled();
  });

  it('в production предупреждения нет', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    vi.stubEnv('NODE_ENV', 'production');
    const model = createModel({ refs: arrayOf<Linked>(null, [linked('а')], { key: 'ref' }) });

    model.$.refs.value = [linked('б')];

    expect(warn).not.toHaveBeenCalled();
  });
});

/** Форма над массивом `users` модели: поле имени в каждой строке. */
const createUsersForm = (model = keyed(anna(), boris(), vera())) =>
  createForm<Shape>({
    model,
    schema: (form) => ({
      children: [
        {
          model: form.$.users,
          item: (row: FormModel<User>) => ({
            children: [{ model: row.$.name, component: InputStub }],
          }),
        },
      ],
    }),
  });

describe('форма над ключевым массивом модели', () => {
  it('строки формы с тем же ключом сохраняют ноды, touched, замечания и ключ строки', () => {
    const { model, form } = createUsersForm();
    try {
      const boriss = form.users.at(1)!;
      const key = form.users.keyAt(1);
      boriss.name.markAsTouched();
      boriss.name.setIssues([{ code: 'server.duplicate' }]);

      model.$.users.value = [boris(), { id: 4, name: 'Глеб' }, anna()];

      expect(form.users.length).toBe(3);
      expect(form.users.at(0)).toBe(boriss);
      expect(form.users.keyAt(0)).toBe(key);
      expect(boriss.name.touched.value).toBe(true);
      expect(boriss.name.issues.value).toEqual([{ code: 'server.duplicate' }]);
      expect(boriss.name.path.value).toBe('users.0.name');
      expect(form.users.at(1)!.name.value.value).toBe('Глеб');
    } finally {
      disposeForm(form);
    }
  });

  it('строка формы с пропавшим ключом снимается, новая — собирается', () => {
    const { model, form } = createUsersForm();
    try {
      const vera = form.users.at(2)!;

      model.patch({ users: [anna(), boris()] });

      expect(form.users.length).toBe(2);
      expect(form.users.map((row) => row)).not.toContain(vera);
    } finally {
      disposeForm(form);
    }
  });
});

describe('точка отсчёта строк — captureInitial переснимает и строки', () => {
  // Гидратация, опрос, восстановление: запись массива целиком и новая точка отсчёта.
  const load = (model: ReturnType<typeof keyed>): void => {
    model.$.users.value = [{ id: 1, name: 'Аня' }, boris()];
    model.captureInitial();
  };

  it.each([
    ['с ключом', keyed],
    ['без ключа', plain],
  ])('%s: сброс поля строки, под-модели строки и модели — к загруженному', (_, create) => {
    const { model, form } = createUsersForm(create(anna(), boris()));
    try {
      load(model);
      const name = form.users.at(0)!.name;

      name.setValue('правка');
      expect([model.isDirty(), model.users.at(0).isDirty()]).toEqual([true, true]);
      name.reset();
      expect(name.value.value).toBe('Аня');

      name.setValue('правка');
      model.users.at(0).reset();
      expect(model.users.at(0).name).toBe('Аня');

      name.setValue('правка');
      model.reset();
      expect(model.get().users).toEqual([{ id: 1, name: 'Аня' }, boris()]);
      expect([model.isDirty(), model.users.at(0).isDirty()]).toEqual([false, false]);
    } finally {
      disposeForm(form);
    }
  });

  it('строка, которую не переписывали, сбрасывается к последнему captureInitial', () => {
    const model = plain(anna(), boris());
    model.users.at(1).name = 'Боря';
    model.captureInitial();

    model.users.at(1).name = 'правка';
    model.users.at(1).reset();

    expect(model.users.at(1).name).toBe('Боря');
    expect(model.isDirty()).toBe(false);
  });

  it('строки вложенного массива тоже получают новую точку отсчёта', () => {
    interface Tag {
      id: number;
      label: string;
    }
    const blankTag = (): Tag => ({ id: 0, label: '' });
    const model = createModel({
      groups: arrayOf(() => ({ id: 0, tags: arrayOf(blankTag, [], { key: 'id' }) }), [], {
        key: 'id',
      }),
    });
    model.$.groups.value = [{ id: 1, tags: [{ id: 10, label: 'старый' }] }];
    const tag = model.groups.at(0).tags.at(0);

    model.$.groups.value = [{ id: 1, tags: [{ id: 10, label: 'новый' }] }];
    model.captureInitial();
    tag.label = 'правка';
    tag.reset();

    expect(model.groups.at(0).tags.at(0)).toBe(tag);
    expect(tag.label).toBe('новый');
  });
});
