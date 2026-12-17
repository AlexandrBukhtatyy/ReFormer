/**
 * Воспроизведение снимка (`src/model/replay.ts`): гидратация модели под флагом.
 *
 * Гидратация пишет в модель значения, которые уже несут итог реакций. Поэтому запись снимка идёт
 * под флагом воспроизведения, и операторы модели (`watchField`, `copyFrom`, `transformValue`,
 * `syncFields`) на неё не отвечают: `watchField(country, () => city = '')` не стирает только что
 * гидрированный город. Вычисляемое поле (`computeFrom`) пересчитывается из гидрированных
 * источников, а запись данных его не трогает — в том числе массив целиком.
 */

import { describe, expect, it } from 'vitest';
import { effect } from '@preact/signals-core';
import {
  arrayOf,
  computeFrom,
  copyFrom,
  createModel,
  resetWhen,
  runOutsideEffect,
  syncFields,
  transformValue,
  watchField,
} from '../../../src/model/index';
import { isReplaying, runReplaying } from '../../../src/model/replay';
import { runAssemblyWrites } from '../../../src/model/safe-effect';
import { tick } from '../../test-utils/async';

describe('runReplaying — флаг воспроизведения', () => {
  it('флаг поднят только внутри, вложенный вызов его не снимает', () => {
    const seen: boolean[] = [isReplaying()];

    const result = runReplaying(() => {
      seen.push(isReplaying());
      const inner = runReplaying(() => {
        seen.push(isReplaying());
        return 'вложенный';
      });
      seen.push(isReplaying());
      return inner;
    });
    seen.push(isReplaying());

    expect({ result, seen }).toEqual({
      result: 'вложенный',
      seen: [false, true, true, true, false],
    });
  });

  it('флаг снимается, и когда запись снимка бросила', () => {
    expect(() =>
      runReplaying(() => {
        throw new Error('сломанный снимок');
      })
    ).toThrowError('сломанный снимок');

    expect(isReplaying()).toBe(false);
  });

  it('запись снимка — один batch: эффект видит итоговые значения один раз и ещё под флагом', () => {
    const model = createModel({ a: 0, b: 0 });
    const runs: Array<{ sum: number; replaying: boolean }> = [];
    const stop = effect(() => {
      runs.push({ sum: model.$.a.value + model.$.b.value, replaying: isReplaying() });
    });

    runReplaying(() => model.patch({ a: 1, b: 2 }));
    stop();

    expect(runs).toEqual([
      { sum: 0, replaying: false },
      { sum: 3, replaying: true },
    ]);
  });

  it('записи, поставленные до гидратации, выполняются сразу и без флага', () => {
    const order: string[] = [];
    runOutsideEffect(() => {
      order.push(`до гидратации, флаг: ${isReplaying()}`);
    });

    runReplaying(() => order.push('снимок'));

    expect(order).toEqual(['до гидратации, флаг: false', 'снимок']);
  });

  it('записи, поставленные гидратацией, выполняются до возврата и ещё под флагом', () => {
    const order: string[] = [];

    runReplaying(() => {
      runOutsideEffect(() => {
        order.push(`запись гидратации, флаг: ${isReplaying()}`);
      });
      order.push('снимок');
    });
    order.push('после');

    expect(order).toEqual(['снимок', 'запись гидратации, флаг: true', 'после']);
  });

  it('сборка внутри гидратации: её записи выполняются до возврата и ещё под флагом', () => {
    const order: string[] = [];

    runReplaying(() =>
      runAssemblyWrites(() => {
        runOutsideEffect(() => {
          order.push(`запись сборки, флаг: ${isReplaying()}`);
        });
        order.push('снимок');
      })
    );
    order.push('после');

    expect(order).toEqual(['снимок', 'запись сборки, флаг: true', 'после']);
  });
});

describe('операторы модели и гидратация', () => {
  interface Address {
    country: string;
    city: string;
  }

  it('watchField не стирает гидрированный город; после гидратации реакция прежняя', async () => {
    const model = createModel<Address>({ country: 'RU', city: 'Казань' });
    const reactions: string[] = [];
    const stop = watchField(model.$.country, (country) => {
      reactions.push(country);
      model.city = '';
    });

    runReplaying(() => model.patch({ country: 'US', city: 'Нью-Йорк' }));
    await tick();
    const hydrated = model.get();
    model.country = 'DE';
    stop();

    expect({ hydrated, reactions, after: model.get() }).toEqual({
      hydrated: { country: 'US', city: 'Нью-Йорк' },
      reactions: ['DE'],
      after: { country: 'DE', city: '' },
    });
  });

  it('ключевой массив: строка с тем же ключом остаётся узлом, а её реакция на снимок молчит', async () => {
    const model = createModel({
      rows: arrayOf(null, [{ id: 1, country: 'RU', city: 'Казань' }], { key: 'id' }),
    });
    const row = model.$.rows[0]!;
    const reactions: string[] = [];
    const stop = watchField(row.country, (country) => {
      reactions.push(country);
      row.city.value = '';
    });

    runReplaying(() => model.patch({ rows: [{ id: 1, country: 'US', city: 'Нью-Йорк' }] }));
    await tick();
    const kept = model.$.rows[0]!.country === row.country;
    const hydrated = model.get().rows;
    row.country.value = 'DE';
    stop();

    expect({ kept, hydrated, reactions, after: model.get().rows }).toEqual({
      kept: true,
      hydrated: [{ id: 1, country: 'US', city: 'Нью-Йорк' }],
      reactions: ['DE'],
      after: [{ id: 1, country: 'DE', city: '' }],
    });
  });

  it('copyFrom цель не переписывает; подписка на условие после гидратации жива', async () => {
    const model = createModel({ email: '', backup: '', same: false });
    const stop = copyFrom(model.$.email, model.$.backup, { when: () => model.same });

    runReplaying(() => model.patch({ same: true, email: 'a@site.ru', backup: 'b@site.ru' }));
    await tick();
    const hydrated = model.backup;
    model.same = false;
    model.same = true;
    stop();

    expect({ hydrated, after: model.backup }).toEqual({
      hydrated: 'b@site.ru',
      after: 'a@site.ru',
    });
  });

  it('copyFrom с transform: гидратация пропущена, следующая правка копируется', () => {
    const model = createModel({ name: '', title: '' });
    const transformed: string[] = [];
    const stop = copyFrom(model.$.name, model.$.title, {
      transform: (name) => {
        transformed.push(name);
        return name.trim();
      },
    });

    runReplaying(() => model.patch({ name: ' Анна ', title: 'черновик' }));
    const hydrated = model.title;
    model.name = ' Борис ';
    stop();

    expect({ hydrated, after: model.title, transformed }).toEqual({
      hydrated: 'черновик',
      after: 'Борис',
      transformed: ['', ' Борис '], // создание и правка; значение снимка transform не видит
    });
  });

  it('resetWhen работает как обычно: условие из снимка сбрасывает поле до возврата', () => {
    const model = createModel({ payment: 'card', cardNumber: '' });
    const stop = resetWhen(model.$.cardNumber, () => model.payment !== 'card', { resetValue: '' });

    runReplaying(() => model.patch({ payment: 'cash', cardNumber: '4111' }));
    stop();

    // Сброс — инвариант условия, а не реакция на правку: так же он сработал бы при создании
    // правила над гидрированной моделью.
    expect(model.cardNumber).toBe('');
  });

  it('transformValue не пишет после гидратации; правка пользователя нормализуется', async () => {
    const model = createModel({ code: '' });
    const stop = transformValue(model.$.code, (code) => code.toUpperCase());

    runReplaying(() => model.patch({ code: 'abc' }));
    await tick();
    const hydrated = model.code;
    model.code = 'xyz';
    await tick();
    stop();

    expect({ hydrated, after: model.code }).toEqual({ hydrated: 'abc', after: 'XYZ' });
  });

  it('transformValue: нормализация, поставленная до гидратации, не переписывает снимок', async () => {
    const model = createModel({ code: '' });
    const stop = transformValue(model.$.code, (code) => code.toUpperCase());
    await tick();
    model.code = 'abc'; // нормализация ждёт микротаска

    runReplaying(() => model.patch({ code: 'def' }));
    await tick();
    stop();

    expect(model.code).toBe('def');
  });

  it('syncFields не синхронизирует пару из снимка; после гидратации — в обе стороны', async () => {
    const model = createModel({ a: '1', b: '1' });
    const stop = syncFields(model.$.a, model.$.b);
    await tick();

    runReplaying(() => model.patch({ a: '2', b: '3' }));
    await tick();
    const hydrated = model.get();
    model.a = '4';
    await tick();
    const forward = model.get();
    model.b = '5';
    await tick();
    stop();

    expect({ hydrated, forward, backward: model.get() }).toEqual({
      hydrated: { a: '2', b: '3' },
      forward: { a: '4', b: '4' },
      backward: { a: '5', b: '5' },
    });
  });

  it('watchField с immediate, созданный при гидратации, вызывается сразу', () => {
    const model = createModel({ country: 'RU' });
    const calls: string[] = [];

    const stop = runReplaying(() =>
      watchField(model.$.country, (country) => calls.push(country), { immediate: true })
    );
    stop();

    expect(calls).toEqual(['RU']);
  });
});

describe('производные поля и гидратация', () => {
  it('сумма computeFrom — из гидрированных источников, а не из снимка', () => {
    const model = createModel({ price: 2, qty: 3, total: 0 });
    const stop = computeFrom([model.$.price, model.$.qty], model.$.total, (p, q) => p * q);

    runReplaying(() => model.patch({ price: 10, qty: 4, total: 1 }));
    stop();

    expect(model.get()).toEqual({ price: 10, qty: 4, total: 40 });
  });

  it('производный массив снимок не перезаписывает: он пересчитан из источника', () => {
    const model = createModel({ count: 1, items: ['a'] });
    const stop = computeFrom([model.$.count], model.$.items, (count: number) =>
      Array.from({ length: count }, (_, index) => `#${index}`)
    );

    runReplaying(() => model.patch({ count: 2, items: ['из снимка'] }));
    stop();

    expect(model.get()).toEqual({ count: 2, items: ['#0', '#1'] });
  });
});
