/**
 * Пометка `nullable(blank, value?)` — поле «группа или null».
 *
 * Без пометки вид поля задаёт первое значение: группа не принимает `null`, а лист из `null` не
 * имеет сигналов полей. С пометкой поле — группа, пока значение не `null`: запись объекта
 * собирает группу (недостающие ключи — из шаблона), запись `null` снимает её — сигналов полей
 * больше нет, прежние отсоединены, и запись в них в разработке предупреждает. Объект в поле с
 * объектом пишет только отличающиеся значения, `patch` сливает ключи. Значение поля — `null` или
 * снимок группы из агрегата; ручка `model.$.<поле>` — сигнал значения целиком, к ней привязывают
 * поле формы.
 */

import { describe, expect, it, vi } from 'vitest';
import { effect } from '@preact/signals-core';
import {
  arrayOf,
  computeFrom,
  createModel,
  eachLeafSignal,
  eachValueSignal,
  isModelContainerSignal,
  isValueSignal,
  markDerived,
  modelOf,
  nullable,
  opaque,
  unmarkDerived,
} from '../../../src/model/index';
import type { Model, PathAwareSignal } from '../../../src/model/index';
import type { FormControl } from '../../../src/form/types/nodes';
import { createForm } from '../../../src/form/form-bundle';
import { defineValidation, validate } from '../../../src/form/validation';
import { required } from '../../../src/form/validators';
import { disposeForm } from '../../test-utils/dispose-form';
import { issueCodes } from '../../test-utils/issues';
import { forgetRuntimeStamps } from '../../test-utils/runtime-realm';
import { InputStub, SelectStub } from '../../test-utils/stubs';

interface User {
  name: string;
  email: string;
  address: { city: string };
}
interface App {
  user: User | null;
  theme: string;
}

const blankUser = (): User => ({ name: '', email: '', address: { city: '' } });
const anna = (): User => ({ name: 'Анна', email: 'anna@example.com', address: { city: 'Казань' } });

const app = (user: User | null = null): Model<App> =>
  createModel<App>({ user: nullable(blankUser, user), theme: 'light' });

/** Сколько раз сработал подписчик после подписки (первый вызов — не в счёт). */
function notifications(signal: { subscribe(fn: (value: unknown) => void): () => void }) {
  let count = -1;
  const values: unknown[] = [];
  const stop = signal.subscribe((value) => {
    count++;
    values.push(value);
  });
  return { count: () => count, values, stop };
}

describe('nullable — null и объект', () => {
  it('поле из null: значение null, сигналов полей нет, ручка — сигнал значения', () => {
    const model = app();

    expect(model.user).toBeNull();
    expect(model.get()).toEqual({ user: null, theme: 'light' });
    expect(model.$.user.value).toBeNull();
    expect((model.$.user as unknown as Record<string, unknown>).name).toBeUndefined();
    expect(Object.keys(model.$.user)).toEqual([]);
    expect(isValueSignal(model.$.user)).toBe(true);
    expect(isModelContainerSignal(model.$.user)).toBe(false);
    expect(model.signalAt('user')).toBe(model.$.user);
    expect(model.signalAt('user.name')).toBeUndefined();
  });

  it('null → объект: группа собрана, у неё сигналы полей и под-модель', () => {
    const model = app();

    model.user = anna();

    expect(model.user).toEqual(anna());
    const signals = model.$.user as unknown as { name: { value: string } };
    expect(signals.name.value).toBe('Анна');
    expect(model.signalAt('user.name')).toBe(signals.name);
    expect(Object.keys(model.$.user)).toEqual(['name', 'email', 'address']);
    const user = modelOf(model.$.user);
    user.name = 'Вера';
    expect(model.user?.name).toBe('Вера');
    expect(model.get().user).toEqual({ ...anna(), name: 'Вера' });
  });

  it('объект без части ключей дополняется из шаблона', () => {
    const model = app();

    model.$.user.value = { name: 'Борис' } as User;

    expect(model.user).toEqual({ name: 'Борис', email: '', address: { city: '' } });
  });

  it('объект → объект той же формы: сигналы полей прежние, уведомлён только изменённый', () => {
    const model = app(anna());
    const signals = model.$.user as unknown as { name: object; email: PathAwareSignal<string> };
    const name = signals.name;
    const email = notifications(signals.email);

    model.user = { ...anna(), name: 'Вера' };

    expect((model.$.user as unknown as { name: object }).name).toBe(name);
    expect(email.count()).toBe(0);
    expect(model.user?.name).toBe('Вера');
    email.stop();
  });

  it('объект → null: сигналов полей нет, прежние отсоединены — запись в них предупреждает', () => {
    const model = app(anna());
    const name = (model.$.user as unknown as { name: { value: string } }).name;
    const facade = modelOf(model.$.user);
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});

    model.user = null;
    name.value = 'мимо';
    facade.email = 'тоже мимо';

    expect(model.user).toBeNull();
    expect(model.get().user).toBeNull();
    expect(Object.keys(model.$.user)).toEqual([]);
    expect(warn).toHaveBeenCalledTimes(1);
    expect(warn.mock.calls[0][0]).toMatch(/model\.user: запись в поле группы, которой больше нет/);
    warn.mockRestore();
  });

  it('null → объект → null → объект: каждая группа — новая, с новыми сигналами', () => {
    const model = app();
    model.user = anna();
    const first = modelOf(model.$.user);

    model.user = null;
    model.user = anna();

    expect(modelOf(model.$.user)).not.toBe(first);
    expect(model.user).toEqual(anna());
  });

  it('modelOf на поле со значением null бросает', () => {
    const model = app();

    expect(() => modelOf(model.$.user)).toThrow(/model\.user — null, под-модели нет/);
  });

  it('объект с другим набором полей собирает группу заново (поле без шаблона)', () => {
    const model = createModel<{ meta: Record<string, string> | null }>({
      meta: nullable<Record<string, string>>(null, { a: '1' }),
    });
    const first = modelOf(model.$.meta);

    model.meta = { a: '1', b: '2' };

    expect(model.meta).toEqual({ a: '1', b: '2' });
    expect(modelOf(model.$.meta)).not.toBe(first);
  });

  it('поле без шаблона собирает вложенные группы из записанного объекта', () => {
    const model = createModel<{ meta: { tag: { name: string } } | null }>({
      meta: nullable<{ tag: { name: string } }>(null),
    });

    model.meta = { tag: { name: 'a' } };
    modelOf(model.$.meta).tag.name = 'b';

    expect(model.meta).toEqual({ tag: { name: 'b' } });
  });

  it('значение поля — снимок группы, в разработке замороженный', () => {
    const model = app(anna());

    expect(model.user).toBe(model.$.user.value);
    expect(model.user).toBe(model.$.value.user);
    expect(Object.isFrozen(model.user)).toBe(true);
    expect(() => {
      (model.user as User).name = 'правка снимка';
    }).toThrow(TypeError);
  });
});

describe('nullable — подписки', () => {
  it('подписчик ручки видит null → объект → правку поля → null', () => {
    const model = app();
    const seen = notifications(model.$.user);

    model.user = anna();
    modelOf(model.$.user).email = 'new@example.com';
    model.user = null;
    seen.stop();

    expect(seen.count()).toBe(3);
    expect(seen.values[1]).toEqual(anna());
    expect((seen.values[2] as User).email).toBe('new@example.com');
    expect(seen.values[3]).toBeNull();
  });

  it('computed над сигналом поля группы переходит на новую группу', () => {
    const model = app();
    const names: unknown[] = [];
    const stop = effect(() => {
      names.push((model.$.user as unknown as { name?: { value: string } }).name?.value);
    });

    model.user = anna();
    model.user = null;
    model.user = { ...anna(), name: 'Вера' };
    (model.$.user as unknown as { name: { value: string } }).name.value = 'Глеб';
    stop();

    expect(names).toEqual([undefined, 'Анна', undefined, 'Вера', 'Глеб']);
  });

  it('value-доступ реактивен', () => {
    const model = app();
    const names: unknown[] = [];
    const stop = effect(() => {
      names.push(model.user?.name ?? null);
    });

    model.user = anna();
    modelOf(model.$.user).name = 'Вера';
    stop();

    expect(names).toEqual([null, 'Анна', 'Вера']);
  });

  it('агрегат модели: соседние ветки сохраняют идентичность при смене null и объекта', () => {
    const model = createModel({ user: nullable(blankUser), settings: { theme: 'light' } });
    const before = model.$.value;

    model.user = anna();

    expect(model.$.value.settings).toBe(before.settings);
    expect(model.$.value.user).toEqual(anna());
  });

  it('обход листьев посещает поле как лист — ручкой значения целиком', () => {
    const model = app(anna());
    const leaves: unknown[] = [];
    const values: unknown[] = [];

    eachLeafSignal(model, (signal) => leaves.push(signal));
    eachValueSignal(model, (signal) => values.push(signal));

    expect(leaves).toEqual([model.$.user, model.$.theme]);
    expect(values).toEqual([model.$.user, model.$.theme]);
  });
});

describe('nullable — set, patch, reset', () => {
  it('patch: null → объект из шаблона и переданных ключей, затем слияние, затем null', () => {
    const model = app();

    model.patch({ user: { name: 'Анна' } });
    expect(model.user).toEqual({ name: 'Анна', email: '', address: { city: '' } });

    model.patch({ user: { address: { city: 'Самара' } } });
    expect(model.user).toEqual({ name: 'Анна', email: '', address: { city: 'Самара' } });

    model.patch({ user: null });
    expect(model.user).toBeNull();
  });

  it('patch без ключа поля и с undefined поле не трогает', () => {
    const model = app(anna());

    model.patch({ theme: 'dark' });
    model.patch({ user: undefined });

    expect(model.user).toEqual(anna());
  });

  it('set группы-родителя пишет и null, и объект', () => {
    const model = app();

    model.set({ user: anna(), theme: 'dark' });
    expect(model.user).toEqual(anna());

    model.set({ user: null, theme: 'dark' });
    expect(model.user).toBeNull();
  });

  it('isDirty и reset: начальный null', () => {
    const model = app();

    model.user = anna();
    expect(model.isDirty()).toBe(true);
    model.reset();

    expect(model.user).toBeNull();
    expect(model.isDirty()).toBe(false);
  });

  it('isDirty и reset: начальный объект', () => {
    const model = app(anna());

    model.user = null;
    expect(model.isDirty()).toBe(true);
    model.reset();
    expect(model.user).toEqual(anna());
    expect(model.isDirty()).toBe(false);

    modelOf(model.$.user).name = 'Вера';
    expect(model.isDirty()).toBe(true);
    model.reset();
    expect(model.get().user?.name).toBe('Анна');
  });

  it('производное поле (markDerived на ручке) запись группы, сброс и isDirty не трогают', () => {
    const model = app();
    markDerived(model.$.user);
    model.user = anna(); // прямая запись — явный код, пишет как обычно

    expect(model.isDirty()).toBe(false);
    model.patch({ user: null });
    expect(model.user).toEqual(anna());
    model.set({ user: null, theme: 'dark' });
    expect(model.get()).toEqual({ user: anna(), theme: 'dark' });
    model.reset();
    expect(model.get()).toEqual({ user: anna(), theme: 'light' });

    unmarkDerived(model.$.user);
    expect(model.isDirty()).toBe(true);
    model.patch({ user: null });
    expect(model.user).toBeNull();
  });

  it('цель computeFrom — поле nullable: запись данных её не перезаписывает', () => {
    const model = app();
    const stop = computeFrom([model.$.theme], model.$.user, (theme: string) =>
      theme === 'dark' ? anna() : null
    );
    model.theme = 'dark';
    expect(model.user).toEqual(anna());
    // Источник не сменился — расчёт не повторится, и значение из записи осталось бы навсегда.
    model.patch({ user: { ...anna(), name: 'Вера' } });
    expect(model.user).toEqual(anna());
    stop();
  });

  it('производное поле строки массива запись массива с ключом не трогает', () => {
    const model = createModel({
      tasks: arrayOf(() => ({ id: 0, owner: nullable(blankUser) }), [], { key: 'id' }),
    });
    model.$.tasks.value = [{ id: 1, owner: anna() }];
    const owner = model.$.tasks[0]!.owner;
    markDerived(owner);

    model.$.tasks.value = [{ id: 1, owner: null }];
    expect(model.get().tasks).toEqual([{ id: 1, owner: anna() }]);
    unmarkDerived(owner);
  });

  it('captureInitial: новая точка отсчёта поля и полей группы', () => {
    const model = app();
    model.user = anna();
    model.captureInitial();

    expect(model.isDirty()).toBe(false);
    const user = modelOf(model.$.user);
    user.name = 'Вера';
    user.reset(); // под-модель сбрасывается к снимку, снятому вместе с моделью
    expect(model.user?.name).toBe('Анна');

    model.user = null;
    model.reset();
    expect(model.user).toEqual(anna());
  });
});

describe('nullable — ошибки в разработке', () => {
  it('не объект и не null — ошибка до записи', () => {
    const model = app();

    expect(() => {
      model.$.user.value = 5 as never;
    }).toThrow(/model\.user: в поле «группа или null» передан не объект и не null/);
    expect(() => {
      model.user = ['a'] as never;
    }).toThrow(TypeError);
    expect(model.user).toBeNull();
  });

  it('не объект на месте вложенной группы — ошибка с путём группы', () => {
    const model = app(anna());

    expect(() => {
      model.user = { ...anna(), address: null } as never;
    }).toThrow(/model\.user\.address/);
    expect(() => model.set({ user: { ...anna(), address: 'x' } as never, theme: '' })).toThrow(
      /model\.user\.address/
    );
  });

  it('у поля со значением null вложенная группа сверяется с шаблоном', () => {
    const model = app();

    expect(() => {
      model.user = { name: 'Анна', address: 7 } as never;
    }).toThrow(/model\.user\.address/);
  });

  it('set группы-родителя с примитивом на месте поля — ошибка', () => {
    const model = app();

    expect(() => model.set({ user: 'x' as never, theme: '' })).toThrow(/model\.user/);
  });

  it('patch с примитивом на месте поля — предупреждение, поле прежнее', () => {
    const model = app(anna());
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});

    model.patch({ user: 'x' as never, theme: 'dark' });

    expect(model.user).toEqual(anna());
    expect(model.theme).toBe('dark');
    expect(warn).toHaveBeenCalledTimes(1);
    warn.mockRestore();
  });

  it('запись в ручку не в value — ошибка', () => {
    const model = app();

    expect(() => {
      (model.$.user as unknown as Record<string, unknown>).name = 'x';
    }).toThrow(/поля «группа или null» невозможна/);
  });
});

describe('nullable — production', () => {
  it('не объект не пишется и не бросает, снимок не заморожен', async () => {
    vi.stubEnv('NODE_ENV', 'production');
    vi.resetModules();
    forgetRuntimeStamps();
    const fresh = await import('../../../src/model/index');
    const model = fresh.createModel<App>({
      user: fresh.nullable(blankUser, anna()),
      theme: 'light',
    });

    model.$.user.value = 5 as never;

    expect(model.user).toEqual(anna());
    expect(Object.isFrozen(model.user)).toBe(false);
    model.user = null;
    expect(model.user).toBeNull();
  });
});

describe('nullable — в массиве и вложенные пометки', () => {
  interface Task {
    id: number;
    title: string;
    assignee: User | null;
  }
  const blankTask = (): Task => ({ id: 0, title: '', assignee: nullable(blankUser) });

  it('строки из обычных данных получают поле nullable по образцу шаблона', () => {
    const model = createModel({ tasks: arrayOf(blankTask, [], { key: 'id' }) });

    model.$.tasks.value = [
      { id: 1, title: 'a', assignee: null },
      { id: 2, title: 'b', assignee: anna() },
    ];

    expect(model.get().tasks.map((task) => task.assignee)).toEqual([null, anna()]);
    const first = model.$.tasks[0] as unknown as { assignee: { value: unknown } };
    first.assignee.value = anna();
    expect(model.tasks.at(0).assignee).toEqual(anna());
  });

  it('push без значения берёт пометку из шаблона, с частичным значением — тоже', () => {
    const model = createModel({ tasks: arrayOf(blankTask) });

    model.tasks.push();
    model.tasks.push({ id: 2, title: 'b' } as Task);
    model.tasks.at(1).assignee = { name: 'Вера' } as User;

    expect(model.get().tasks).toEqual([
      { id: 0, title: '', assignee: null },
      { id: 2, title: 'b', assignee: { name: 'Вера', email: '', address: { city: '' } } },
    ]);
  });

  it('запись массива с ключом пишет в поле прежней строки: объект, null, объект', () => {
    const model = createModel({ tasks: arrayOf(blankTask, [], { key: 'id' }) });
    model.$.tasks.value = [{ id: 1, title: 'a', assignee: anna() }];
    const row = model.tasks.at(0);

    model.$.tasks.value = [{ id: 1, title: 'a', assignee: { ...anna(), name: 'Вера' } }];
    expect(model.tasks.at(0)).toBe(row);
    expect(row.assignee?.name).toBe('Вера');

    model.$.tasks.value = [{ id: 1, title: 'a', assignee: null }];
    expect(model.tasks.at(0)).toBe(row);
    expect(row.assignee).toBeNull();
  });

  it('строка без поля в записи массива с ключом берёт значение поля из шаблона', () => {
    const model = createModel({ tasks: arrayOf(blankTask, [], { key: 'id' }) });
    model.$.tasks.value = [{ id: 1, title: 'a', assignee: anna() }];
    const row = model.tasks.at(0);

    model.$.tasks.value = [{ id: 1, title: 'a' } as Task];

    expect(model.tasks.at(0)).toBe(row);
    expect(row.assignee).toBeNull();
  });

  it('запись массива без ключа тем же значением пропускается, другим — пишется', () => {
    const model = createModel({ tasks: arrayOf(blankTask) });
    model.$.tasks.value = [{ id: 1, title: 'a', assignee: anna() }];
    const row = model.tasks.at(0);

    model.$.tasks.value = [{ id: 1, title: 'a', assignee: anna() }];
    expect(model.tasks.at(0)).toBe(row);

    model.$.tasks.value = [{ id: 1, title: 'a', assignee: null }];
    expect(model.tasks.at(0)).not.toBe(row);
    expect(model.tasks.at(0).assignee).toBeNull();
  });

  it('путь поля строки меняется вместе с индексом строки', () => {
    const model = createModel({ tasks: arrayOf(blankTask) });
    model.$.tasks.value = [
      { id: 1, title: 'a', assignee: anna() },
      { id: 2, title: 'b', assignee: anna() },
    ];
    const handle = model.$.tasks[1] as unknown as { assignee: { __path: string } };

    model.tasks.removeAt(0);

    expect(handle.assignee.__path).toBe('tasks.0.assignee');
    expect(model.signalAt('tasks.0.assignee.name')).toBeDefined();
  });

  it('удалённая строка с полем nullable: запись в его ручку предупреждает', () => {
    const model = createModel({ tasks: arrayOf(blankTask) });
    model.$.tasks.value = [{ id: 1, title: 'a', assignee: anna() }];
    const handle = model.$.tasks[0] as unknown as { assignee: { value: unknown } };
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});

    model.tasks.removeAt(0);
    handle.assignee.value = null;

    expect(warn).toHaveBeenCalledTimes(1);
    expect(warn.mock.calls[0][0]).toMatch(/model\.tasks\.0: запись в строку/);
    warn.mockRestore();
  });

  it('шаблон группы передаёт вложенным массивам и листам свои пометки', () => {
    interface Profile {
      tags: string[];
      site: URL;
      manager: { name: string } | null;
    }
    const blankProfile = (): Profile => ({
      tags: arrayOf<string>(() => ''),
      site: opaque(new URL('about:blank')),
      manager: nullable(() => ({ name: '' })),
    });
    const model = createModel({ profile: nullable(blankProfile) });
    const site = new URL('https://example.com');

    model.profile = { tags: ['a'], site, manager: { name: 'Глеб' } };
    const profile = modelOf(model.$.profile);
    profile.tags.push();

    expect(model.profile).toEqual({ tags: ['a', ''], site, manager: { name: 'Глеб' } });
    expect(profile.site).toBe(site);
    expect(isModelContainerSignal(profile.$.site)).toBe(false);
    profile.manager = null;
    expect(model.profile?.manager).toBeNull();
  });

  it('пометка с начальным объектом в начальных строках массива', () => {
    const model = createModel({
      tasks: arrayOf<Task>(blankTask, [
        { id: 1, title: 'a', assignee: nullable(blankUser, anna()) },
      ]),
    });

    expect(model.tasks.at(0).assignee).toEqual(anna());
    model.tasks.at(0).assignee = null;
    model.reset();
    expect(model.tasks.at(0).assignee).toEqual(anna());
  });

  it('шаблон вызывается один раз на сборку группы — и ещё раз ради образца', () => {
    let calls = 0;
    const counted = (): User => {
      calls++;
      return blankUser();
    };
    const model = createModel({ user: nullable(counted) });

    model.user = anna();
    const first = calls;
    model.user = null;
    model.user = anna();
    model.user = { ...anna(), name: 'Вера' };

    expect(first).toBeLessThanOrEqual(2);
    expect(calls - first).toBe(2); // вторая сборка и запись в группу — по вызову на дополнение
  });
});

describe('nullable — форма над полем', () => {
  it('поле формы над значением целиком: запись объекта и null, required, сброс', async () => {
    const model = app();
    const bundle = createForm<App>({
      model,
      schema: (form) => ({ children: [{ model: form.$.user, component: SelectStub }] }),
      validation: defineValidation<App>(({ model: rules }) => {
        validate(rules.$.user, [required()]);
      }),
    });
    try {
      // Поле над значением целиком — нода поля, и тип формы для `User | null` — поле.
      const field: FormControl<User | null> = bundle.form.user;

      expect(field.value.value).toBeNull();
      expect((await bundle.validate()).status).toBe('invalid');
      expect(issueCodes(field)).toEqual(['required']);

      field.setValue(anna());
      expect(model.user).toEqual(anna());
      expect((await bundle.validate()).status).toBe('valid');

      field.reset();
      expect(model.user).toBeNull();
      expect(field.path.value).toBe('user');
    } finally {
      disposeForm(bundle);
    }
  });

  it('форма над под-моделью группы: правки идут в модель, после null — отсоединены', () => {
    const model = app(anna());
    const bundle = createForm<User>({
      model: modelOf(model.$.user),
      schema: (form) => ({ children: [{ model: form.$.name, component: InputStub }] }),
    });
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      bundle.form.name.setValue('Вера');
      expect(model.user?.name).toBe('Вера');

      model.user = null;
      bundle.form.name.setValue('мимо');

      expect(model.user).toBeNull();
      expect(warn).toHaveBeenCalledTimes(1);
    } finally {
      warn.mockRestore();
      disposeForm(bundle);
    }
  });
});
