/**
 * Агрегат модели (`model.$.value`, `model.$.<группа>.value`, `model.$.<массив>.value`) —
 * структурный шаринг.
 *
 * Значение поддерева собирается из значений листьев и агрегатов вложенных контейнеров, у каждого
 * уровня — свой `computed`. Поэтому запись листа пересобирает только уровни на пути от листа к
 * читаемому агрегату, по одному объекту на уровень, а нетронутые поддеревья остаются теми же
 * объектами (`===`). Здесь это проверяется счётом: какие объекты агрегата после записи новые, а
 * какие прежние. В разработке уровни заморожены, значения листьев — нет; `get()` — своя изменяемая
 * копия, не связанная с агрегатом.
 */

import { describe, expect, it, vi } from 'vitest';
import { effect } from '@preact/signals-core';
import { arrayOf, createModel } from '../../../src/model/index';
import { forgetRuntimeStamps } from '../../test-utils/runtime-realm';

interface Line {
  id: number;
  title: string;
  meta: { tag: string };
}
interface Shape {
  profile: { name: string; address: { city: string; zip: string } };
  settings: { theme: string };
  lines: Line[];
  tags: string[];
}

const blankLine = (): Line => ({ id: 0, title: '', meta: { tag: '' } });
const line = (id: number, title = `строка ${id}`): Line => ({ id, title, meta: { tag: 't' } });

const shape = (key = true) =>
  createModel<Shape>({
    profile: { name: 'Анна', address: { city: 'Казань', zip: '420000' } },
    settings: { theme: 'light' },
    lines: arrayOf(blankLine, [line(1), line(2), line(3)], key ? { key: 'id' } : undefined),
    tags: ['a', 'b'],
  });

/** Все объекты-уровни агрегата по путям: группы и массивы, без значений листьев. */
function levels(value: unknown, path = '', out = new Map<string, object>()): Map<string, object> {
  if (typeof value !== 'object' || value === null) return out;
  out.set(path, value);
  for (const [key, item] of Object.entries(value)) {
    levels(item, path === '' ? key : `${path}.${key}`, out);
  }
  return out;
}

/** Пути уровней, которые после записи — новые объекты (или появились). */
function rebuilt(before: unknown, after: unknown): string[] {
  const previous = levels(before);
  return [...levels(after)]
    .filter(([path, object]) => previous.get(path) !== object)
    .map(([path]) => path)
    .sort();
}

describe('агрегат модели — нетронутые поддеревья сохраняют идентичность', () => {
  it('запись листа группы пересобирает только уровни на пути к листу', () => {
    const model = shape();
    const before = model.$.value;

    model.profile.address.city = 'Самара';

    const after = model.$.value;
    expect(rebuilt(before, after)).toEqual(['', 'profile', 'profile.address']);
    expect(after.settings).toBe(before.settings);
    expect(after.lines).toBe(before.lines);
    expect(after.tags).toBe(before.tags);
    expect(after.profile.address.city).toBe('Самара');
  });

  it('запись листа строки: массив новый, остальные строки и соседние ветки — прежние', () => {
    const model = shape();
    const before = model.$.value;

    model.lines.at(1).meta.tag = 'x';

    const after = model.$.value;
    expect(rebuilt(before, after)).toEqual(['', 'lines', 'lines.1', 'lines.1.meta']);
    expect(after.lines[0]).toBe(before.lines[0]);
    expect(after.lines[2]).toBe(before.lines[2]);
    expect(after.profile).toBe(before.profile);
  });

  it('агрегат вложенного контейнера — тот же объект, что и в агрегате родителя', () => {
    const model = shape();

    expect(model.$.profile.value).toBe(model.$.value.profile);
    expect(model.$.lines.value).toBe(model.$.value.lines);
    expect(model.$.lines[0].value).toBe(model.$.value.lines[0]);
    model.settings.theme = 'dark';
    expect(model.$.profile.value).toBe(model.$.value.profile);
  });

  it('без изменений агрегат — тот же объект при каждом чтении', () => {
    const model = shape();
    const first = model.$.value;

    model.settings.theme = 'light'; // то же значение — сигнал не меняется

    expect(model.$.value).toBe(first);
  });

  it('запись массива с ключом: строки с тем же ключом и значениями — прежние объекты', () => {
    const model = shape();
    const before = model.$.value;

    model.$.lines.value = [line(1), line(2, 'новая'), line(3)];

    const after = model.$.value;
    expect(rebuilt(before, after)).toEqual(['', 'lines', 'lines.1']);
    expect(after.lines[0]).toBe(before.lines[0]);
    expect(after.lines[2]).toBe(before.lines[2]);
  });

  it('перестановка и удаление строк с ключом не пересобирают сами строки', () => {
    const model = shape();
    const [first, second, third] = model.$.value.lines;

    model.$.lines.value = [line(3), line(1)];

    expect(model.$.value.lines).toEqual([line(3), line(1)]);
    expect(model.$.value.lines[0]).toBe(third);
    expect(model.$.value.lines[1]).toBe(first);
    expect(model.$.value.lines).not.toContain(second);
  });

  it('запись массива без ключа: строки собраны заново, соседние ветки — прежние', () => {
    const model = shape(false);
    const before = model.$.value;

    model.$.lines.value = [line(1), line(2, 'новая'), line(3)];

    const after = model.$.value;
    expect(after.lines).not.toBe(before.lines);
    expect(after.lines[0]).not.toBe(before.lines[0]); // строка пересобрана — новый узел
    expect(after.lines[0]).toEqual(before.lines[0]);
    expect(after.profile).toBe(before.profile);
    expect(after.settings).toBe(before.settings);
  });

  it('запись массива без ключа тем же составом и значениями агрегат не трогает', () => {
    const model = shape(false);
    const before = model.$.value;

    model.$.lines.value = [line(1), line(2), line(3)];

    expect(model.$.value).toBe(before);
  });

  it('push, insertAt, removeAt, move и swap: сами строки остаются прежними объектами', () => {
    const model = shape();
    const [a, b, c] = model.$.value.lines;

    model.lines.push(line(4));
    expect(model.$.value.lines.slice(0, 3)).toEqual([a, b, c]);
    expect(model.$.value.lines[0]).toBe(a);

    model.lines.insertAt(0, line(0));
    model.lines.removeAt(2); // строка 2
    model.lines.move(0, 2);
    model.lines.swap(0, 1);

    const lines = model.$.value.lines;
    expect(lines.map((item) => item.id)).toEqual([3, 1, 0, 4]);
    expect(lines[0]).toBe(c);
    expect(lines[1]).toBe(a);
    expect(lines).not.toContain(b);
  });

  it('patch: группы без переданных ключей — прежние объекты', () => {
    const model = shape();
    const before = model.$.value;

    model.patch({ profile: { name: 'Вера' } });

    const after = model.$.value;
    expect(rebuilt(before, after)).toEqual(['', 'profile']);
    expect(after.profile.address).toBe(before.profile.address);
  });

  it('patch и set с прежними значениями агрегат не трогают', () => {
    const model = shape();
    const before = model.$.value;

    model.patch({ profile: { address: { city: 'Казань' } }, settings: { theme: 'light' } });
    model.set(model.get());

    expect(model.$.value).toBe(before);
  });

  it('set: пересобраны только группы, где значение отличается', () => {
    const model = shape();
    const before = model.$.value;

    model.set({ ...model.get(), settings: { theme: 'dark' } });

    expect(rebuilt(before, model.$.value)).toEqual(['', 'settings']);
  });

  it('reset: возврат к снимку пересобирает только изменённые ветки', () => {
    const model = shape();
    model.profile.name = 'Вера';
    const before = model.$.value;

    model.reset();

    expect(rebuilt(before, model.$.value)).toEqual(['', 'profile']);
    expect(model.$.value.lines).toBe(before.lines);
  });

  it('подписчик агрегата: одно уведомление на запись, значение — свежее', () => {
    const model = shape();
    const seen: unknown[] = [];
    const stop = effect(() => {
      seen.push(model.$.value);
    });

    model.lines.at(0).title = 'первая';
    model.profile.address.zip = '443000';
    stop();

    expect(seen).toHaveLength(3);
    expect((seen[2] as Shape).lines[0].title).toBe('первая');
    expect((seen[2] as Shape).lines[1]).toBe((seen[0] as Shape).lines[1]);
  });

  it('снятая строка выпадает из агрегата, её поля больше не будят подписчика', () => {
    const model = shape();
    const removed = model.lines.at(0);
    let runs = 0;
    const stop = effect(() => {
      void model.$.value;
      runs++;
    });

    model.lines.removeAt(0);
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    removed.title = 'мимо модели';
    stop();

    expect(runs).toBe(2);
    expect(model.$.value.lines.map((item) => item.id)).toEqual([2, 3]);
  });
});

describe('агрегат модели — заморозка и get()', () => {
  it('в разработке заморожены все уровни, а значения листьев — нет', () => {
    const when = new Date(0);
    const model = createModel({ group: { when, nested: { list: [{ x: 1 }] } } });
    const value = model.$.value;

    for (const level of levels(value).values()) {
      if (level !== when) expect(Object.isFrozen(level)).toBe(true);
    }
    expect(Object.isFrozen(when)).toBe(false);
    expect(() => {
      (value.group.nested.list as { x: number }[]).push({ x: 2 });
    }).toThrow(TypeError);
  });

  it('после записи замороженным остаётся и новый уровень, и прежние', () => {
    const model = shape();
    model.lines.at(0).title = 'новая';

    expect(Object.isFrozen(model.$.value.lines)).toBe(true);
    expect(Object.isFrozen(model.$.value.lines[0])).toBe(true);
    expect(Object.isFrozen(model.$.value.lines[1])).toBe(true);
  });

  it('get() — своя изменяемая копия, не связанная с агрегатом', () => {
    const model = shape();
    const value = model.get();

    expect(value).toEqual(model.$.value);
    expect(value.profile).not.toBe(model.$.value.profile);
    expect(Object.isFrozen(value)).toBe(false);
    value.profile.name = 'правка копии';
    expect(model.$.value.profile.name).toBe('Анна');
  });

  it('в production уровни не заморожены, но шаринг тот же', async () => {
    vi.stubEnv('NODE_ENV', 'production');
    vi.resetModules();
    forgetRuntimeStamps();
    const fresh = await import('../../../src/model/index');
    const model = fresh.createModel({ a: { x: 1 }, b: { y: [1, 2] } });
    const before = model.$.value;

    model.a.x = 2;

    expect(Object.isFrozen(model.$.value)).toBe(false);
    expect(Object.isFrozen(model.$.value.b.y)).toBe(false);
    expect(model.$.value.b).toBe(before.b);
    expect(model.$.value.a).not.toBe(before.a);
    expect(before.a.x).toBe(1); // прежний снимок модель не меняет
  });
});
