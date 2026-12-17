/**
 * `model.set` и `model.patch` — разные операции.
 *
 * `patch` — частичное обновление: записываются только переданные ключи, вложенные группы
 * сливаются. `set` — полная установка: значение ожидается целиком, а нехватка ключей — ошибка
 * вызывающего кода, о которой в dev сообщает предупреждение (значения при этом не трогаются).
 *
 * Не объект (`null`, примитив) на месте группы группа не хранит: в dev `set` бросает, ничего не
 * записав, а `patch` предупреждает. В production группа молча остаётся прежней.
 */

import { afterEach, describe, expect, it, vi } from 'vitest';
import { arrayOf, createModel } from '../../../src/model/index';
import { markDerived } from '../../../src/model/derived-registry';

interface Profile {
  name: string;
  age: number | null;
  address: { city: string; street: string };
  tags: string[];
  total: number;
}

const createProfile = () =>
  createModel<Profile>({
    name: 'Анна',
    age: 30,
    address: { city: 'Казань', street: 'Баумана' },
    tags: ['a', 'b'],
    total: 0,
  });

const full = (): Profile => ({
  name: 'Борис',
  age: 41,
  address: { city: 'Москва', street: 'Арбат' },
  tags: ['x'],
  total: 7,
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});

describe('model.patch — частичное обновление', () => {
  it('записывает только переданные ключи и не предупреждает', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const model = createProfile();

    model.patch({ name: 'Борис' });

    expect(model.get()).toEqual({
      name: 'Борис',
      age: 30,
      address: { city: 'Казань', street: 'Баумана' },
      tags: ['a', 'b'],
      total: 0,
    });
    expect(warn).not.toHaveBeenCalled();
  });

  it('вложенную группу сливает, а не заменяет', () => {
    const model = createProfile();

    model.patch({ address: { city: 'Москва' } });

    expect(model.address.city).toBe('Москва');
    expect(model.address.street).toBe('Баумана');
  });

  it('массив заменяет целиком', () => {
    const model = createProfile();

    model.patch({ tags: ['x'] });

    expect(model.get().tags).toEqual(['x']);
  });

  it('лишние ключи значения игнорирует', () => {
    const model = createProfile();

    model.patch({ name: 'Борис', unknownKey: 1 } as never);

    expect(Object.keys(model.get())).toEqual(['name', 'age', 'address', 'tags', 'total']);
  });

  it('вычисляемое поле не затирает', () => {
    const model = createProfile();
    markDerived(model.$.total);

    model.patch({ total: 99, name: 'Борис' });

    expect(model.total).toBe(0);
    expect(model.name).toBe('Борис');
  });

  it('не объект на месте группы группу не меняет, остальное пишет и в dev предупреждает', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const model = createProfile();

    model.patch({ name: 'Борис', address: null } as never);

    expect(model.name).toBe('Борис');
    expect(model.address.city).toBe('Казань');
    expect(warn).toHaveBeenCalledTimes(1);
    const message = String(warn.mock.calls[0]![0]);
    expect(message).toMatch(/model\.patch\(\.\.\.\)/);
    expect(message).toContain('в группу model.address передан не объект');
    expect(message).toContain('группа осталась прежней');
  });

  it('не объект вместо самой группы в dev называет её и ничего не пишет', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const model = createProfile();

    model.patch(null as never);
    model.address.patch('Москва' as never);

    expect(model.get()).toEqual(createProfile().get());
    expect(String(warn.mock.calls[0]![0])).toContain('в группу model передан не объект');
    expect(String(warn.mock.calls[1]![0])).toMatch(/^\[@reformer\/core\] model\.address\.patch/);
  });

  it('о нескольких группах предупреждает одним сообщением', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const model = createModel({ home: { city: '' }, work: { city: '' } });

    model.patch({ home: null, work: 0 } as never);

    expect(warn).toHaveBeenCalledTimes(1);
    const message = String(warn.mock.calls[0]![0]);
    expect(message).toContain('в группы model.home, model.work');
    expect(message).toContain('группы остались прежними');
  });

  it('undefined на месте группы — «не трогать», без предупреждения', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const model = createProfile();

    model.patch({ address: undefined });

    expect(model.address.city).toBe('Казань');
    expect(warn).not.toHaveBeenCalled();
  });

  it('в production не объект на месте группы пропускает молча', () => {
    vi.stubEnv('NODE_ENV', 'production');
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const model = createProfile();

    model.patch(null as never);
    model.patch({ name: 'Борис', address: null } as never);

    expect(model.name).toBe('Борис');
    expect(model.address.city).toBe('Казань');
    expect(warn).not.toHaveBeenCalled();
  });

  it('уведомляет подписчика модели один раз на вызов', () => {
    const model = createProfile();
    const seen: Profile[] = [];
    const unsubscribe = model.$.subscribe((value) => seen.push(value));
    seen.length = 0;

    model.patch({ name: 'Борис', age: 41, address: { city: 'Москва' } });

    expect(seen).toHaveLength(1);
    unsubscribe();
  });

  it('на под-модели обновляет только её ключи', () => {
    const model = createProfile();

    model.address.patch({ street: 'Арбат' });

    expect(model.get().address).toEqual({ city: 'Казань', street: 'Арбат' });
  });
});

describe('model.set — полная установка', () => {
  it('записывает объект целиком и не предупреждает', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const model = createProfile();

    model.set(full());

    expect(model.get()).toEqual(full());
    expect(warn).not.toHaveBeenCalled();
  });

  it('недостающие ключи оставляет прежними и предупреждает списком путей', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const model = createProfile();

    model.set({ name: 'Борис', address: { city: 'Москва' }, tags: [], total: 1 } as never);

    expect(model.age).toBe(30);
    expect(model.address.street).toBe('Баумана');
    expect(model.name).toBe('Борис');
    expect(warn).toHaveBeenCalledTimes(1);
    const message = String(warn.mock.calls[0]![0]);
    expect(message).toMatch(/model\.set\(\.\.\.\)/);
    expect(message).toContain('«age»');
    expect(message).toContain('«address.street»');
    expect(message).toMatch(/patch/);
  });

  it('не объект на месте вложенной группы в dev — ошибка, и ничего не записано', () => {
    const model = createProfile();
    const write = () => model.set({ ...full(), address: null } as never);

    expect(write).toThrow(TypeError);
    expect(write).toThrow(
      /model\.set\(\.\.\.\): в группу model\.address передан не объект .* — ничего не записано/
    );
    expect(model.get()).toEqual(createProfile().get());
  });

  it('не объект вместо самой группы в dev — ошибка при любом способе записи', () => {
    const model = createModel({ address: { city: 'Казань' }, rows: [{ title: 'первая' }] });

    expect(() => model.set(null as never)).toThrow(
      /^\[@reformer\/core\] model\.set\(\.\.\.\): в группу model передан не объект/
    );
    expect(() => model.address.set(null as never)).toThrow(/model\.address\.set\(\.\.\.\)/);
    expect(() => {
      (model as { address: unknown }).address = null;
    }).toThrow(/в группу model\.address передан не объект/);
    expect(() => {
      (model.rows as unknown as unknown[])[0] = undefined;
    }).toThrow(/в группу model\.rows\.0 передан не объект/);
    expect(model.get()).toEqual({ address: { city: 'Казань' }, rows: [{ title: 'первая' }] });
  });

  it('в production не объект на месте группы оставляет её прежней, остальное пишет', () => {
    vi.stubEnv('NODE_ENV', 'production');
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const model = createProfile();

    model.set(null as never);
    model.set({ ...full(), address: null } as never);

    expect(model.name).toBe('Борис');
    expect(model.address.city).toBe('Казань');
    expect(warn).not.toHaveBeenCalled();
  });

  it('о вычисляемом поле не предупреждает: им владеет расчёт', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const model = createProfile();
    markDerived(model.$.total);
    const { total: _total, ...withoutDerived } = full();

    model.set(withoutDerived as never);

    expect(model.total).toBe(0);
    expect(warn).not.toHaveBeenCalled();
  });

  it('на под-модели называет в предупреждении её путь', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const model = createProfile();

    model.address.set({ city: 'Москва' } as never);

    expect(model.address.street).toBe('Баумана');
    const message = String(warn.mock.calls[0]![0]);
    expect(message).toMatch(/model\.address\.set\(\.\.\.\)/);
    expect(message).toContain('«address.street»');
  });

  it('в production не предупреждает', () => {
    vi.stubEnv('NODE_ENV', 'production');
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const model = createProfile();

    model.set({ name: 'Борис' } as never);

    expect(model.name).toBe('Борис');
    expect(warn).not.toHaveBeenCalled();
  });
});

describe('замена массива целиком — группы строк', () => {
  interface Order {
    title: string;
    rows: Array<{ name: string; address: { city: string } }>;
  }

  const createOrder = (template = false) => {
    const rows = [{ name: 'первая', address: { city: 'Казань' } }];
    return createModel<Order>({
      title: 'заказ',
      rows: template ? arrayOf(() => ({ name: '', address: { city: '' } }), rows) : rows,
    });
  };

  const withNullGroup = () => [{ name: 'новая', address: null }] as never;

  it('не объект на месте группы строки в dev — ошибка при любом способе записи, ничего не записано', () => {
    const model = createOrder();
    const before = model.get();

    expect(() => {
      model.rows = withNullGroup();
    }).toThrow(
      /^\[@reformer\/core\] model\.rows: в группу model\.rows\.0\.address передан не объект/
    );
    expect(() => {
      model.$.rows.value = withNullGroup();
    }).toThrow(/ничего не записано/);
    expect(() => model.set({ title: 'другой', rows: withNullGroup() })).toThrow(
      /model\.set\(\.\.\.\): в группу model\.rows\.0\.address передан не объект/
    );
    expect(model.get()).toEqual(before);
  });

  it('patch с такой строкой в dev — ошибка до записи: и поля до массива остаются прежними', () => {
    const model = createOrder();
    const before = model.get();

    expect(() => model.patch({ title: 'другой', rows: withNullGroup() })).toThrow(
      /^\[@reformer\/core\] model\.patch\(\.\.\.\): в группу model\.rows\.0\.address передан не объект.*ничего не записано/
    );
    expect(model.get()).toEqual(before);
  });

  it('patch: строка массива во вложенной группе тоже проверяется до записи', () => {
    const model = createModel<{ title: string; order: { rows: Order['rows'] } }>({
      title: 'заказ',
      order: { rows: [{ name: 'первая', address: { city: 'Казань' } }] },
    });

    expect(() => model.patch({ title: 'другой', order: { rows: withNullGroup() } })).toThrow(
      /в группу model\.order\.rows\.0\.address передан не объект/
    );
    expect(model.title).toBe('заказ');
  });

  it('без шаблона строка null, новая строка за концом прежних и полный объект — не ошибка', () => {
    const model = createOrder();

    model.rows = [null, { name: 'вторая', address: null }] as never;
    expect(model.get().rows).toEqual([null, { name: 'вторая', address: null }]);

    model.rows = [{ name: 'третья', address: { city: 'Москва' } }] as never;
    expect(model.rows.at(0)?.address.city).toBe('Москва');
  });

  it('с шаблоном undefined на месте группы берётся из шаблона, null — ошибка', () => {
    const model = createOrder(true);

    model.rows = [{ name: 'из шаблона', address: undefined }] as never;
    expect(model.get().rows).toEqual([{ name: 'из шаблона', address: { city: '' } }]);

    expect(() => {
      model.rows = withNullGroup();
    }).toThrow(/в группу model\.rows\.0\.address передан не объект/);
  });

  it('с шаблоном новая строка сверяется с ним: за концом прежних и на месте строки null', () => {
    const model = createOrder(true);
    const before = model.get();

    // За концом прежних: строки 1 не было — её группы задаёт шаблон.
    expect(() => {
      model.rows = [before.rows[0], { name: 'вторая', address: null }] as never;
    }).toThrow(/в группу model\.rows\.1\.address передан не объект/);
    expect(() => model.patch({ rows: [null, { name: 'вторая', address: 5 }] as never })).toThrow(
      /в группу model\.rows\.1\.address передан не объект/
    );
    expect(model.get()).toEqual(before);

    // Строка null — законный элемент; новое значение на её месте тоже сверяется с шаблоном.
    model.rows = [null] as never;
    expect(() => {
      model.rows = [{ name: 'снова', address: null }] as never;
    }).toThrow(/в группу model\.rows\.0\.address передан не объект/);

    // Полная новая строка и строка с undefined на месте группы — без ошибки.
    model.rows = [null, { name: 'вторая', address: undefined }] as never;
    expect(model.get().rows).toEqual([null, { name: 'вторая', address: { city: '' } }]);
  });

  it('шаблон-примитив групп не задаёт: строка-объект с ним не сверяется', () => {
    const model = createModel<{ codes: unknown[] }>({ codes: arrayOf(() => 0) });

    model.codes = [{ value: null }] as never;

    expect(model.get().codes).toEqual([{ value: null }]);
  });

  it('вложенная группа шаблона новой строки проверяется на любой глубине', () => {
    const model = createModel<{ rows: Array<{ contact: { address: { city: string } } }> }>({
      rows: arrayOf(() => ({ contact: { address: { city: '' } } })),
    });

    expect(() => {
      model.rows = [{ contact: { address: null } }] as never;
    }).toThrow(/в группу model\.rows\.0\.contact\.address передан не объект/);
    expect(model.get().rows).toEqual([]);

    model.rows = [{ contact: { address: { city: 'Казань' } } }] as never;
    expect(model.rows.at(0)?.contact.address.city).toBe('Казань');
  });

  it('сброс к снимку, в котором группа строки была листом, проходит без ошибки', () => {
    const model = createModel<{ rows: Array<{ address: { city: string } | null }> }>({
      rows: [{ address: null }],
    });
    model.rows = [{ address: { city: 'Казань' } }] as never;

    model.reset();

    expect(model.get()).toEqual({ rows: [{ address: null }] });
  });

  it('в production группа строки молча становится листом, как прежде', () => {
    vi.stubEnv('NODE_ENV', 'production');
    const model = createOrder();

    model.rows = withNullGroup();

    expect(model.get().rows).toEqual([{ name: 'новая', address: null }]);
  });
});
