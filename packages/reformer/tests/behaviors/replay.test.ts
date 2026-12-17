/**
 * Операторы поведения формы и гидратация (`runReplaying` из `src/model/replay.ts`).
 *
 * Одноимённые операторы поведения (`copyFrom` над группой, `onChange` над `watchField`,
 * `transformValue`, `syncFields`) на запись снимка не отвечают — как операторы модели. Вычисления
 * (`compute`) и доступность поля (`enableWhen`) работают как обычно: они выводят состояние из
 * гидрированных значений, а доступности поля в снимке модели нет.
 */

import { describe, expect, it } from 'vitest';
import type { ReadonlySignal } from '@preact/signals-core';
import { createModel } from '../../src/model/index';
import { runReplaying } from '../../src/model/replay';
import { createFormFromModel } from '../../src/form/create-form';
import {
  compute,
  copyFrom,
  defineFormBehavior,
  enableWhen,
  onChange,
  syncFields,
  transformValue,
} from '../../src/form/behaviors';
import { tick } from '../test-utils/async';

interface Address {
  city: string;
  zip: string;
}
interface Profile {
  country: string;
  city: string;
  code: string;
  phone: string;
  phoneCopy: string;
  same: boolean;
  price: number;
  qty: number;
  total: number;
  card: string;
  payByCard: boolean;
  registration: Address;
  residence: Address;
}

const createProfile = () =>
  createModel<Profile>({
    country: 'RU',
    city: 'Казань',
    code: '',
    phone: '',
    phoneCopy: '',
    same: true,
    price: 2,
    qty: 3,
    total: 0,
    card: '',
    payByCard: true,
    registration: { city: '', zip: '' },
    residence: { city: '', zip: '' },
  });

type Model = ReturnType<typeof createProfile>;

const build = (model: Model, setup: (m: Model) => void) =>
  createFormFromModel<Profile>({
    model,
    behavior: defineFormBehavior<Profile>(({ model: m }) => setup(m)),
  });

describe('операторы поведения формы и гидратация', () => {
  it('onChange не стирает гидрированный город; после гидратации реакция прежняя', async () => {
    const model = createProfile();
    build(model, (m) =>
      onChange(m.$.country, () => {
        m.city = '';
      })
    );

    runReplaying(() => model.patch({ country: 'US', city: 'Нью-Йорк' }));
    await tick();
    const hydrated = model.city;
    model.country = 'DE';
    await tick();

    expect({ hydrated, after: model.city }).toEqual({ hydrated: 'Нью-Йорк', after: '' });
  });

  it('copyFrom над группой цель не переписывает; подписка на условие жива', async () => {
    const model = createProfile();
    build(model, (m) => copyFrom(m.$.registration, m.$.residence, { when: () => m.same }));
    await tick();

    runReplaying(() =>
      model.patch({
        registration: { city: 'Самара', zip: '443000' },
        residence: { city: 'Тула', zip: '300000' },
      })
    );
    await tick();
    const hydrated = model.get().residence;
    model.same = false;
    model.same = true;
    await tick();

    expect({ hydrated, after: model.get().residence }).toEqual({
      hydrated: { city: 'Тула', zip: '300000' },
      after: { city: 'Самара', zip: '443000' },
    });
  });

  it('copyFrom над группой без условия: снимок не копируется, следующая правка — да', async () => {
    const model = createProfile();
    build(model, (m) => copyFrom(m.$.registration, m.$.residence));
    await tick();

    runReplaying(() =>
      model.patch({
        registration: { city: 'Самара', zip: '443000' },
        residence: { city: 'Тула', zip: '300000' },
      })
    );
    await tick();
    const hydrated = model.get().residence;
    model.registration.zip = '443001';
    await tick();

    expect({ hydrated, after: model.get().residence }).toEqual({
      hydrated: { city: 'Тула', zip: '300000' },
      after: { city: 'Самара', zip: '443001' },
    });
  });

  it('transformValue и syncFields не пишут после гидратации', async () => {
    const model = createProfile();
    build(model, (m) => {
      transformValue(m.$.code, (code) => code.toUpperCase());
      syncFields(m.$.phone, m.$.phoneCopy);
    });
    await tick();

    runReplaying(() => model.patch({ code: 'abc', phone: '+7 900', phoneCopy: '+7 901' }));
    await tick();

    expect({ code: model.code, phone: model.phone, phoneCopy: model.phoneCopy }).toEqual({
      code: 'abc',
      phone: '+7 900',
      phoneCopy: '+7 901',
    });
  });

  it('compute пересчитывает цель из гидрированных источников', () => {
    const model = createProfile();
    build(model, (m) => compute(m.$.total, () => m.price * m.qty));

    runReplaying(() => model.patch({ price: 10, qty: 4, total: 1 }));

    expect(model.total).toBe(40);
  });

  it('enableWhen выключает поле по гидрированному условию до возврата гидратации', async () => {
    const model = createProfile();
    const form = build(model, (m) => enableWhen(m.$.card, () => m.payByCard)) as unknown as {
      card: { disabled: ReadonlySignal<boolean> };
    };
    await tick();
    const before = form.card.disabled.value;

    runReplaying(() => model.patch({ payByCard: false }));

    expect({ before, after: form.card.disabled.value }).toEqual({ before: false, after: true });
  });
});
