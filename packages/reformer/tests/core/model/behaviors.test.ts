/**
 * Unit tests: behavior на сигналах модели (M1, Ф5).
 * computeFrom / copyFrom / watchField — value-операции, model-level (без нод).
 */

import { describe, it, expect, vi } from 'vitest';
import { tick } from '../../test-utils/async';
import {
  createModel,
  computeFrom,
  copyFrom,
  watchField,
  transformValue,
  resetWhen,
  syncFields,
  revalidateWhen,
  deferredWritesSettled,
  onDeferredWriteError,
} from '../../../src/model/index';

// микротаск-флаш (transformValue/resetWhen/syncFields/revalidateWhen пишут через runOutsideEffect)

describe('computeFrom (signals)', () => {
  it('вычисляет target из источников и реагирует на изменения', () => {
    const m = createModel<{ price: number; qty: number; total: number }>({
      price: 0,
      qty: 0,
      total: 0,
    });
    const stop = computeFrom([m.$.price, m.$.qty], m.$.total, (price, qty) => price * qty);
    m.price = 10;
    m.qty = 3;
    expect(m.total).toBe(30);
    stop();
    m.price = 100;
    expect(m.total).toBe(30); // после отписки не пересчитывается
  });

  it('условие when пропускает вычисление', () => {
    const m = createModel<{ a: number; b: number; sum: number; on: boolean }>({
      a: 1,
      b: 2,
      sum: 0,
      on: false,
    });
    computeFrom([m.$.a, m.$.b], m.$.sum, (a, b) => a + b, { when: () => m.on });
    expect(m.sum).toBe(0); // on=false
    m.on = true;
    m.a = 5; // триггерит пересчёт (on=true)
    expect(m.sum).toBe(7);
  });

  // ReFormer-ee4: чтение в `fn` и `when` раньше подписывало эффект — явный список был нестрогим.
  it('пересчёт запускают только sources: сигналы из fn и when — снимок, а не зависимость', () => {
    const m = createModel<{ amount: number; rate: number; total: number; on: boolean }>({
      amount: 10,
      rate: 2,
      total: 0,
      on: true,
    });
    const fn = vi.fn((amount: number) => amount * m.rate);
    computeFrom([m.$.amount], m.$.total, fn, { when: () => m.on });
    expect(m.total).toBe(20);

    m.rate = 3; // не источник — пересчёта нет
    m.on = false; // и это не источник
    m.on = true;
    expect(fn).toHaveBeenCalledTimes(1);
    expect(m.total).toBe(20);

    m.amount = 5; // источник — пересчёт с текущей ставкой
    expect(m.total).toBe(15);
  });

  it('цепочка вычислений A→B', () => {
    const m = createModel<{ x: number; doubled: number; plusOne: number }>({
      x: 1,
      doubled: 0,
      plusOne: 0,
    });
    computeFrom([m.$.x], m.$.doubled, (x) => x * 2);
    computeFrom([m.$.doubled], m.$.plusOne, (d) => d + 1);
    m.x = 5;
    expect(m.doubled).toBe(10);
    expect(m.plusOne).toBe(11);
  });
});

describe('copyFrom (signals)', () => {
  it('копирует source → target', () => {
    const m = createModel<{ a: string; b: string }>({ a: '', b: '' });
    copyFrom(m.$.a, m.$.b);
    m.a = 'hello';
    expect(m.b).toBe('hello');
  });

  it('по условию when (реактивно на условие)', () => {
    const m = createModel<{ same: boolean; src: string; dst: string }>({
      same: false,
      src: 'x',
      dst: '',
    });
    copyFrom(m.$.src, m.$.dst, { when: () => m.same });
    expect(m.dst).toBe(''); // same=false
    m.same = true;
    expect(m.dst).toBe('x'); // условие изменилось → скопировалось
  });

  it('transform', () => {
    const m = createModel<{ a: string; b: string }>({ a: 'abc', b: '' });
    copyFrom(m.$.a, m.$.b, { transform: (v) => v.toUpperCase() });
    m.a = 'xy';
    expect(m.b).toBe('XY');
  });
});

describe('watchField (signals)', () => {
  it('вызывает cb на изменение, не на инициализации', () => {
    const m = createModel<{ country: string }>({ country: 'RU' });
    const cb = vi.fn();
    watchField(m.$.country, cb);
    expect(cb).not.toHaveBeenCalled();
    m.country = 'US';
    expect(cb).toHaveBeenCalledWith('US');
  });

  it('immediate вызывает cb сразу', () => {
    const m = createModel<{ x: number }>({ x: 42 });
    const cb = vi.fn();
    watchField(m.$.x, cb, { immediate: true });
    expect(cb).toHaveBeenCalledWith(42);
  });

  it('cleanup останавливает наблюдение', () => {
    const m = createModel<{ x: number }>({ x: 0 });
    const cb = vi.fn();
    const stop = watchField(m.$.x, cb);
    m.x = 1;
    stop();
    m.x = 2;
    expect(cb).toHaveBeenCalledTimes(1);
  });

  it('сигналы, прочитанные колбэком, его не перезапускают', () => {
    const m = createModel<{ a: number; b: number }>({ a: 0, b: 0 });
    const seen: Array<[number, number]> = [];
    watchField(m.$.a, (a) => {
      seen.push([a, m.$.b.value]); // чтение b — не подписка
    });
    m.a = 1;
    m.b = 10;
    m.b = 20;
    expect(seen).toEqual([[1, 0]]);
    m.a = 2;
    expect(seen).toEqual([
      [1, 0],
      [2, 20],
    ]);
  });
});

describe('transformValue (signals)', () => {
  it('идемпотентно трансформирует значение поля', async () => {
    const m = createModel<{ code: string }>({ code: '' });
    transformValue(m.$.code, (v) => (v ?? '').toUpperCase());
    m.code = 'abc';
    await tick();
    expect(m.code).toBe('ABC');
  });

  it('два transformValue с противоположной нормализацией: цикл обрывается ошибкой, а не виснет', async () => {
    const m = createModel<{ code: string }>({ code: '' });
    // Страховка прогона: без предела цепочки нормализации сдадутся здесь, а не повесят воркер.
    let calls = 0;
    const tired = (): boolean => ++calls > 20_000;
    transformValue(m.$.code, (v) => (tired() ? v : v.toUpperCase()));
    transformValue(m.$.code, (v) => (tired() ? v : v.toLowerCase()));
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      m.code = 'Ab';
      // Ожидание отправки и перехода шага: с циклом оно не завершалось никогда.
      await deferredWritesSettled();

      // Запись до первого микротаска начинает несколько цепочек — каждая оборвана на 1000 раундах,
      // а сообщение о цикле одно.
      expect(calls).toBeLessThan(5000);
      expect(errors).toHaveBeenCalledTimes(1);
      expect(String(errors.mock.calls[0]![1])).toContain('Поля-участники: «code».');
      expect(deferredWritesSettled()).toBeUndefined();
    } finally {
      errors.mockRestore();
    }
  });

  it('три transformValue с несовместимой нормализацией: цепочка ширится, бюджет её обрывает', async () => {
    const m = createModel<{ code: string }>({ code: '' });
    // Каждая запись будит два других правила: цепочка растёт вдвое за раунд, и предел раундов до
    // неё не доходит. Страховка прогона: без бюджета нормализации сдадутся здесь, а не повесят
    // воркер.
    let calls = 0;
    const tired = (): boolean => ++calls > 200_000;
    transformValue(m.$.code, (v) => (tired() ? v : v.toUpperCase()));
    transformValue(m.$.code, (v) => (tired() ? v : v.toLowerCase()));
    transformValue(m.$.code, (v) =>
      tired() ? v : v.charAt(0).toUpperCase() + v.slice(1).toLowerCase()
    );
    await tick(); // первые прогоны правил над пустым полем ничего не пишут
    calls = 0;
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      m.code = 'aB';
      await deferredWritesSettled();

      // Запись начинает три цепочки — по одной на правило; каждая не больше бюджета, сообщение
      // одно.
      expect(calls).toBeLessThanOrEqual(30_000);
      expect(errors).toHaveBeenCalledTimes(1);
      const message = String(errors.mock.calls[0]![1]);
      expect(message).toContain('ширится раунд за раундом и поставила уже 10000 записей');
      expect(message).toContain('Поля-участники: «code».');
      expect(deferredWritesSettled()).toBeUndefined();
    } finally {
      errors.mockRestore();
    }
  });

  it('восемь transformValue с несовместимой нормализацией: ветвление 7 обрывает общий потолок', async () => {
    const m = createModel<{ code: string }>({ code: '' });
    // Каждая запись будит семь других правил: бюджет ширящейся цепочки сработал бы лишь на раунде в
    // миллионы записей. Страховка прогона: без потолка нормализации сдадутся здесь, а не повесят
    // воркер.
    let calls = 0;
    const tired = (): boolean => ++calls > 400_000;
    for (let rule = 0; rule < 8; rule++) {
      transformValue(m.$.code, (v) => (tired() || v === '' ? v : `r${rule}`));
    }
    await tick(); // первые прогоны правил над пустым полем ничего не пишут
    calls = 0;
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      m.code = 'start';
      await deferredWritesSettled();

      // Запись начинает восемь цепочек; потолок у них общий — 200 000 продолжений, по семь на
      // выполненную запись, — и сообщение одно.
      expect(calls).toBeLessThanOrEqual(30_000);
      expect(errors).toHaveBeenCalledTimes(1);
      const message = String(errors.mock.calls[0]![1]);
      expect(message).toContain(
        'продолжает записи, когда после последней записи приложения их поставлено уже 200000'
      );
      expect(message).toContain('Поля-участники: «code».');
      expect(deferredWritesSettled()).toBeUndefined();
    } finally {
      errors.mockRestore();
    }
  });

  it('две сходящиеся нормализации, приложение пишет поле по микротаскам — без ложного обрыва', async () => {
    const m = createModel<{ code: string }>({ code: '' });
    transformValue(m.$.code, (v) => v.trim());
    transformValue(m.$.code, (v) => v.toUpperCase());
    await tick();
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      // Отложенная запись читает поле при выполнении: цепочка прошлой записи нормализует уже новое
      // значение и продолжается, пока приложение пишет, — дольше 1000 раундов.
      for (let index = 0; index < 5000; index++) {
        m.code = ` v${index} `;
        await Promise.resolve();
      }
      await deferredWritesSettled();

      expect(errors).not.toHaveBeenCalled();
      expect(m.code).toBe('V4999');
    } finally {
      errors.mockRestore();
    }
  });

  it('сбой нормализации получает обработчик onDeferredWriteError', async () => {
    const m = createModel<{ code: string }>({ code: '' });
    const failure = new Error('нормализация упала');
    transformValue(m.$.code, (v) => {
      if (v === 'boom') throw failure;
      return v;
    });
    await tick(); // первый прогон оператора отработал
    const errors: unknown[] = [];
    const stop = onDeferredWriteError((error) => errors.push(error));
    try {
      m.code = 'boom';
      await deferredWritesSettled();
    } finally {
      stop();
    }

    expect(errors).toEqual([failure]);
  });
});

describe('resetWhen (signals)', () => {
  it('сбрасывает значение при истинном условии', async () => {
    const m = createModel<{ type: string; card: string }>({ type: 'card', card: '1234' });
    resetWhen(m.$.card, () => m.type !== 'card', { resetValue: '' });
    await tick();
    expect(m.card).toBe('1234'); // условие ложно
    m.type = 'cash';
    await tick();
    expect(m.card).toBe(''); // сброшено
  });
});

describe('syncFields (signals)', () => {
  it('двусторонняя синхронизация', async () => {
    const m = createModel<{ a: string; b: string }>({ a: '', b: '' });
    syncFields(m.$.a, m.$.b);
    m.a = 'x';
    await tick();
    expect(m.b).toBe('x');
    m.b = 'y';
    await tick();
    expect(m.a).toBe('y');
  });

  it('запись в b, согласованную с a, обратно не пишется — a хранит свою форму значения', async () => {
    const digits = (value: string): string => value.replace(/\D/g, '');
    const m = createModel<{ phone: string; sms: string }>({ phone: '', sms: '' });
    syncFields(m.$.phone, m.$.sms, { transform: digits });
    m.phone = '+7 (900) 123';
    await tick();
    expect(m.sms).toBe('7900123');

    // Так пишет сброс: поле за полем, последней — сторона b, а значение уже совпало с transform(a).
    m.phone = '+7 (900) 555';
    m.sms = '7900555';
    await tick();
    expect([m.phone, m.sms]).toEqual(['+7 (900) 555', '7900555']);

    // Несогласованная запись в b по-прежнему идёт в a.
    m.sms = '7999';
    await tick();
    expect(m.phone).toBe('7999');
  });

  it('приложение пишет тысячу моделей в цикле по микротаскам — без ложного обрыва и потерь', async () => {
    const models = Array.from({ length: 1000 }, () => {
      const m = createModel<{ a: string; b: string }>({ a: '', b: '' });
      syncFields(m.$.a, m.$.b);
      transformValue(m.$.b, (v) => v.toUpperCase());
      return m;
    });
    await deferredWritesSettled();
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      // Массовый импорт через async-функцию без ввода-вывода: отложенные записи между итерациями
      // не затихают, но каждая запись приложения сходится за несколько раундов.
      for (let index = 0; index < 140_000; index++) {
        models[index % 1000]!.a = `v${index}`;
        await Promise.resolve();
      }
      await deferredWritesSettled();

      expect(errors).not.toHaveBeenCalled();
      models.forEach((m, index) => {
        const last = `V${139_000 + index}`;
        expect([m.a, m.b]).toEqual([last, last]);
      });
    } finally {
      errors.mockRestore();
    }
  });
});

describe('revalidateWhen (signals)', () => {
  it('вызывает колбэк при изменении зависимостей (не на инициализации)', async () => {
    const m = createModel<{ maxAmount: number }>({ maxAmount: 1000 });
    const cb = vi.fn();
    revalidateWhen([m.$.maxAmount], cb);
    await tick();
    expect(cb).not.toHaveBeenCalled();
    m.maxAmount = 500;
    await tick();
    expect(cb).toHaveBeenCalledTimes(1);
  });
});
