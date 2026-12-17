/**
 * Данные, которые модель не может хранить как есть.
 *
 * Поле с именем из API модели (`get`, `$`, `value`, …) затеняет член API: фасад и ручка `$` отдают
 * поле раньше метода. Это разрешено — форма отдаёт такое поле через `form.$`, — но рискованно: код
 * приложения, который зовёт `model.get()`, получит значение поля. В dev о таком поле предупреждает
 * консоль, по одному разу на имя. Сама форма с таким полем работает
 * (`integration/reserved-field-names`).
 *
 * Значение с циклом (объект ссылается сам на себя, DOM-элемент) модель, копия и сравнение
 * разбирают рекурсивно. Вместо переполнения стека — ошибка, которая называет путь цикла.
 */

import { afterEach, describe, expect, it, vi } from 'vitest';
import { createModel, deepEqual } from '../../../src/model/index';
import { forgetRuntimeStamps } from '../../test-utils/runtime-realm';

afterEach(() => {
  vi.restoreAllMocks();
});

const spyWarn = () => vi.spyOn(console, 'warn').mockImplementation(() => {});

/** Текст единственного предупреждения. */
const onlyWarning = (warn: ReturnType<typeof spyWarn>): string => {
  expect(warn).toHaveBeenCalledTimes(1);
  return String(warn.mock.calls[0]![0]);
};

/**
 * Объект, который ссылается сам на себя по ключу `self`. Дата рядом — лист: поиск цикла в неё не
 * спускается.
 */
const selfReferencing = (): Record<string, unknown> => {
  const node: Record<string, unknown> = { title: 'узел', created: new Date(0) };
  node.self = node;
  return node;
};

describe('зарезервированные имена полей — предупреждение в dev', () => {
  it('поле get называет метод, который затеняет, и путь поля', () => {
    const warn = spyWarn();
    const model = createModel({ get: 'значение', title: '' });

    const message = onlyWarning(warn);
    expect(message).toMatch(/^\[@reformer\/core\] model\.get: имя поля «get» совпадает с API/);
    expect(message).toContain('метод model.get()');
    expect(message).toContain('вместо метода читается значение поля. Если можете');
    // Поведение прежнее: поле затеняет метод и доступно.
    expect(model.get as unknown).toBe('значение');
  });

  it('поле $ называет ручку сигналов и подсказывает signalAt', () => {
    const warn = spyWarn();
    const model = createModel({ $: 1 });

    const message = onlyWarning(warn);
    expect(message).toContain('ручку сигналов model.$');
    expect(message).toContain('model.signalAt(path)');
    expect(model.signalAt('$')?.value).toBe(1);
  });

  it('поле value строки массива называет ручку строки — одно предупреждение на имя', () => {
    const warn = spyWarn();
    const model = createModel({
      contacts: [
        { type: 'email', value: 'a@b.c' },
        { type: 'tel', value: '+7' },
      ],
    });
    model.contacts.push({ type: 'tel', value: '+8' });

    const message = onlyWarning(warn);
    expect(message).toMatch(/model\.contacts\.0\.value: имя поля «value»/);
    expect(message).toContain('свойство model.$.contacts.0.value');
    expect(message).toContain('читайте через model.contacts.0.get()');
  });

  it('служебное имя: поле недоступно', () => {
    const warn = spyWarn();
    createModel({ group: { __path: 'x' } });

    expect(onlyWarning(warn)).toContain(
      'служебное свойство model.group.__path — поле так недоступно'
    );
  });

  it('toString — метод фасада', () => {
    const warn = spyWarn();
    createModel({ toString: 'x' });

    expect(onlyWarning(warn)).toContain('метод model.toString()');
  });

  it('о каждом имени из API модели — и только о них', () => {
    const warn = spyWarn();
    const facadeMethods = ['set', 'patch', 'isDirty', 'reset', 'captureInitial', 'signalAt'];
    const handleProperties = ['peek', 'subscribe', 'valueOf', 'toJSON', 'brand'];

    for (const name of [...facadeMethods, ...handleProperties, '__kind']) {
      createModel({ [name]: 0 });
    }
    createModel({ length: 0, then: 0, status: 0, id: 0 });

    const named = warn.mock.calls.map(([message]) => /«([^»]+)»/.exec(String(message))?.[1]);
    expect(named).toEqual([...facadeMethods, ...handleProperties, '__kind']);

    // Имена списка — действительно API: методы фасада и свойства ручки группы.
    const empty = createModel({ group: {} });
    for (const name of facadeMethods) expect(name in empty).toBe(true);
    for (const name of handleProperties) {
      expect(Reflect.get(empty.$.group as object, name)).toBeDefined();
    }
  });

  it('в production не предупреждает', () => {
    vi.stubEnv('NODE_ENV', 'production');
    const warn = spyWarn();

    createModel({ peek: 1, get: 2 });

    expect(warn).not.toHaveBeenCalled();
  });
});

describe('циклические структуры — ошибка с путём вместо переполнения стека', () => {
  it('корень, который ссылается сам на себя', () => {
    const initial = selfReferencing();

    expect(() => createModel(initial)).toThrow(TypeError);
    expect(() => createModel(initial)).toThrow(
      /^\[@reformer\/core\] циклическая структура: model\.self ссылается на model\. /
    );
  });

  it('обратная ссылка во вложенной группе называет оба пути', () => {
    const address: Record<string, unknown> = { city: 'Казань' };
    address.owner = { address };

    expect(() => createModel({ profile: { address } })).toThrow(
      /model\.profile\.address\.owner\.address ссылается на model\.profile\.address\./
    );
  });

  it('цикл через массив', () => {
    const items: unknown[] = [];
    items.push({ list: items });

    expect(() => createModel({ items })).toThrow(
      /model\.items\.0\.list ссылается на model\.items\./
    );
  });

  it('строка с циклом, добавленная в массив, — путь от строки', () => {
    const model = createModel({ rows: [] as Array<Record<string, unknown>> });

    expect(() => model.rows.push(selfReferencing())).toThrow(
      /model\.rows\.0\.self ссылается на model\.rows\.0\./
    );
  });

  it('общая ссылка в соседних ветках — не цикл', () => {
    const address = { city: 'Казань' };
    const model = createModel({ home: address, work: address });

    model.home.city = 'Москва';

    expect(model.get()).toEqual({ home: { city: 'Москва' }, work: { city: 'Казань' } });
  });

  it('объект с циклом в листе: снимок называет путь листа', () => {
    const model = createModel<{ anchor: unknown }>({ anchor: null });
    model.anchor = selfReferencing();

    expect(() => model.captureInitial()).toThrow(
      /model\.anchor\.self ссылается на model\.anchor\./
    );
  });

  it('объект с циклом в листе строки массива: снимок называет путь от модели', () => {
    const model = createModel<{ rows: unknown[] }>({ rows: ['первая', null] });
    (model.rows as unknown as unknown[])[1] = selfReferencing();

    expect(() => model.captureInitial()).toThrow(
      /циклическая структура: model\.rows\.1\.self ссылается на model\.rows\.1\./
    );
  });

  it('deepEqual двух циклических значений — путь от значения', () => {
    expect(() => deepEqual(selfReferencing(), selfReferencing())).toThrow(
      /циклическая структура: значение\.self ссылается на значение\./
    );
  });

  it('deepEqual: цикл через значение Map', () => {
    const loop = (): Map<string, unknown> => {
      const map = new Map<string, unknown>();
      map.set('inner', { map });
      return map;
    };

    expect(() => deepEqual(loop(), loop())).toThrow(/значение\.inner\.map ссылается на значение\./);
  });

  it('модель, созданная во время сборки другой, собирается своим путём', () => {
    const initial = {
      get nested() {
        return createModel({ inner: selfReferencing() }).get();
      },
    };

    expect(() => createModel(initial)).toThrow(/model\.inner\.self ссылается на model\.inner\./);
  });
});

describe('циклические структуры — что ошибкой о цикле не становится', () => {
  it('переполнение на очень глубоком значении без цикла остаётся RangeError', () => {
    const deep = (): Record<string, unknown> => {
      let node: Record<string, unknown> = {};
      for (let i = 0; i < 50_000; i++) node = { next: node };
      return node;
    };

    expect(() => deepEqual(deep(), deep())).toThrow(RangeError);
  });

  it('RangeError не от цикла пробрасывается как есть', () => {
    let reads = 0;
    const flaky = {
      get value() {
        reads += 1;
        if (reads === 1) throw new RangeError('сбой чтения');
        return 1;
      },
    };

    expect(() => deepEqual(flaky, { value: 1 })).toThrow(new RangeError('сбой чтения'));
  });

  it('другая ошибка из данных пробрасывается как есть', () => {
    const broken = {
      get field(): string {
        throw new Error('геттер сломан');
      },
    };

    expect(() => createModel({ broken })).toThrow(new Error('геттер сломан'));
  });
});

describe('циклические структуры — в production без поиска пути', () => {
  it('создание модели, снимок и deepEqual бросают исходное переполнение стека', async () => {
    // Обёртки с поиском цикла выбираются при загрузке модуля — модель загружается заново.
    vi.stubEnv('NODE_ENV', 'production');
    vi.resetModules();
    forgetRuntimeStamps();
    const fresh = await import('../../../src/model/index');

    expect(() => fresh.createModel(selfReferencing())).toThrow(RangeError);
    expect(() => fresh.deepEqual(selfReferencing(), selfReferencing())).toThrow(RangeError);
    const model = fresh.createModel<{ anchor: unknown }>({ anchor: null });
    model.anchor = selfReferencing();
    expect(() => model.captureInitial()).toThrow(RangeError);

    // Данные без цикла — как в разработке.
    const plain = fresh.createModel({ rows: [{ city: 'Казань' }] });
    plain.rows.push({ city: 'Москва' });
    expect(fresh.deepEqual(plain.get(), { rows: [{ city: 'Казань' }, { city: 'Москва' }] })).toBe(
      true
    );
  });
});
