/**
 * Unit-тесты планировщика отложенных записей safe-effect.
 *
 * Покрывают:
 * - F7  — маршрутизация ошибок: синхронный throw и async-rejection уходят в обработчик сбоев
 *          (без обработчиков — console.error), а не всплывают неперехваченными / не тонут как
 *          unhandledRejection; изоляция соседних записей.
 * - F7  — liveness: runOutsideEffect возвращает отменитель ещё не выполненной записи.
 * - F10 — safeCallback/safeDebouncedCallback: форвардинг аргументов, отсутствие двойного defer.
 * - deferredWritesSettled — ожидание отложенных записей тика вместе с порождёнными ими.
 * - runAssemblyWrites — записи, отложенные сборкой, выполняются до её возврата.
 * - flushDeferredWrites — поставленные записи выполняются сразу, не дожидаясь микротаска.
 * - writeSpan — метка такта записей; в отложенной записи — такт начала её цепочки.
 * - предел цепочки — записи, которые пишут друг другу по кругу, обрываются с ошибкой, называющей
 *   поля-участники, и ожидание завершается.
 * - onDeferredWriteError — обработчик сбоев вместо консоли.
 *
 * NB: записи НЕ оборачиваются в batch() (см. заметку в safe-effect.ts) — реципрокные guard'ы слоя
 * данных (syncFields) полагаются на синхронный встречный флаш во время записи; поэтому тут проверяется
 * отсутствие batch-семантики (записи применяются по отдельности).
 */

import { describe, it, expect, vi, afterEach } from 'vitest';
import { effect } from '@preact/signals-core';
import { tick } from '../../test-utils/async';
import { createModel } from '../../../src/model/create-model';
import {
  deferredWrites,
  deferredWritesSettled,
  flushDeferredWrites,
  inDeferredWrite,
  onDeferredWriteError,
  runAssemblyWrites,
  runOutsideEffect,
  safeCallback,
  safeDebouncedCallback,
  writeSpan,
} from '../../../src/model/safe-effect';

// setTimeout(0) — макрозадача, гарантированно после всех микрозадач текущего тика (после flush).

afterEach(() => {
  vi.restoreAllMocks();
});

describe('runOutsideEffect', () => {
  it('откладывает fn (не выполняет синхронно) и выполняет на микротаске', async () => {
    let ran = false;
    runOutsideEffect(() => {
      ran = true;
    });
    expect(ran).toBe(false);
    await tick();
    expect(ran).toBe(true);
  });

  it('несколько отложенных записей тика применяются в порядке постановки', async () => {
    const order: number[] = [];
    runOutsideEffect(() => void order.push(1));
    runOutsideEffect(() => void order.push(2));
    runOutsideEffect(() => void order.push(3));
    expect(order).toEqual([]); // отложено
    await tick();
    expect(order).toEqual([1, 2, 3]);
  });

  it('F7: синхронный throw уходит в dev-лог и НЕ рвёт соседние записи', async () => {
    const errSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    let ranAfter = false;
    runOutsideEffect(() => {
      throw new Error('boom');
    });
    runOutsideEffect(() => {
      ranAfter = true;
    });
    await tick();

    expect(ranAfter).toBe(true); // изоляция: вторая запись выполнилась
    expect(errSpy).toHaveBeenCalled();
    expect(errSpy.mock.calls.some((c) => String(c[0]).includes('[runOutsideEffect]'))).toBe(true);
  });

  it('F7: async-rejection маршрутизируется в обработчик, а не тонет как unhandledRejection', async () => {
    const errSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    runOutsideEffect(async () => {
      throw new Error('async boom');
    });
    await tick();
    await tick(); // дать rejection-микрозадаче и маршрутизации отработать

    expect(errSpy).toHaveBeenCalled();
    expect(errSpy.mock.calls.some((c) => String(c[0]).includes('[runOutsideEffect]'))).toBe(true);
  });

  it('F7 liveness: возвращённый отменитель снимает ещё не выполненную запись', async () => {
    let ran = false;
    const cancel = runOutsideEffect(() => {
      ran = true;
    });
    cancel();
    await tick();
    expect(ran).toBe(false);
  });

  it('отмена одной записи не мешает остальным записям тика', async () => {
    const order: string[] = [];
    runOutsideEffect(() => void order.push('a'));
    const cancel = runOutsideEffect(() => void order.push('b'));
    runOutsideEffect(() => void order.push('c'));
    cancel();
    await tick();
    expect(order).toEqual(['a', 'c']);
  });
});

describe('deferredWritesSettled', () => {
  it('отложенных записей нет — ждать нечего', () => {
    expect(deferredWritesSettled()).toBeUndefined();
  });

  it('дожидается записи, поставленной до вызова', async () => {
    const log: string[] = [];
    runOutsideEffect(() => void log.push('запись'));

    await deferredWritesSettled();

    expect(log).toEqual(['запись']);
    expect(deferredWritesSettled()).toBeUndefined();
  });

  it('дожидается цепочки: запись ставит следующую, та — ещё одну', async () => {
    const log: string[] = [];
    runOutsideEffect(() => {
      log.push('первая');
      runOutsideEffect(() => {
        log.push('вторая');
        runOutsideEffect(() => void log.push('третья'));
      });
    });

    await deferredWritesSettled();

    expect(log).toEqual(['первая', 'вторая', 'третья']);
  });

  it('отменённая запись ожидание не держит', async () => {
    const job = vi.fn();
    const cancel = runOutsideEffect(job);
    const writes = deferredWrites();
    writes.schedule(job);
    cancel();
    writes.cancelAll();

    await deferredWritesSettled();

    expect(job).not.toHaveBeenCalled();
    expect(deferredWritesSettled()).toBeUndefined();
  });

  it('запись после await в async-задании в ожидание не входит — это уже не тот же тик', async () => {
    const log: string[] = [];
    runOutsideEffect(async () => {
      await tick();
      log.push('после запроса');
    });

    await deferredWritesSettled();
    const atSettle = [...log];
    await tick(5);

    expect({ atSettle, later: log }).toEqual({ atSettle: [], later: ['после запроса'] });
  });
});

describe('runAssemblyWrites', () => {
  it('записи, отложенные сборкой, выполнены до возврата — вместе с порождёнными ими', () => {
    const order: string[] = [];
    const result = runAssemblyWrites(() => {
      runOutsideEffect(() => {
        order.push('first');
        runOutsideEffect(() => void order.push('chained'));
      });
      order.push('build');
      return 'form';
    });
    expect(result).toBe('form');
    expect(order).toEqual(['build', 'first', 'chained']);
    expect(deferredWritesSettled()).toBeUndefined();
  });

  it('отменённая запись сборки не выполняется', () => {
    const ran = vi.fn();
    runAssemblyWrites(() => {
      const cancel = runOutsideEffect(ran);
      cancel();
    });
    expect(ran).not.toHaveBeenCalled();
  });

  it('после сборки записи снова откладываются на микротаск', async () => {
    runAssemblyWrites(() => undefined);
    let ran = false;
    runOutsideEffect(() => void (ran = true));
    expect(ran).toBe(false);
    await tick();
    expect(ran).toBe(true);
  });

  it('вложенная сборка свои записи не выполняет — это делает внешняя', () => {
    const order: string[] = [];
    runAssemblyWrites(() => {
      runAssemblyWrites(() => void runOutsideEffect(() => void order.push('inner')));
      order.push('after inner');
    });
    expect(order).toEqual(['after inner', 'inner']);
  });

  it('сборка упала — её записи идут на микротаск, а отменитель продолжает действовать', async () => {
    const kept = vi.fn();
    const dropped = vi.fn();
    let cancel = (): void => undefined;
    expect(() =>
      runAssemblyWrites(() => {
        runOutsideEffect(kept);
        cancel = runOutsideEffect(dropped);
        throw new Error('сбой сборки');
      })
    ).toThrow('сбой сборки');
    expect(kept).not.toHaveBeenCalled();

    cancel();
    await tick();
    expect(kept).toHaveBeenCalledTimes(1);
    expect(dropped).not.toHaveBeenCalled();
  });

  it('сборка упала — запись, отменённая до падения, на микротаск не уходит', async () => {
    const dropped = vi.fn();
    expect(() =>
      runAssemblyWrites(() => {
        runOutsideEffect(dropped)();
        throw new Error('сбой сборки');
      })
    ).toThrow('сбой сборки');

    expect(deferredWritesSettled()).toBeUndefined();
    await tick();
    expect(dropped).not.toHaveBeenCalled();
  });

  it('бесконечная цепочка записей сборку не подвешивает — остаток уходит на микротаски', async () => {
    let runs = 0;
    let stop = false;
    const loop = (): void => {
      runs++;
      if (!stop) runOutsideEffect(loop);
    };
    runAssemblyWrites(() => void runOutsideEffect(loop));
    expect(runs).toBe(1000);

    stop = true;
    await deferredWritesSettled();
    expect(runs).toBe(1001);
  });
});

/** Сообщение ошибки, которую получил `console.error` вторым аргументом (после контекста). */
const loggedMessage = (spy: { mock: { calls: unknown[][] } }, call = 0): string =>
  (spy.mock.calls[call]?.[1] as Error | undefined)?.message ?? '';

describe('предел цепочки отложенных записей', () => {
  it('бесконечная цепочка обрывается на 1000-м раунде: одна ошибка, ожидание завершается', async () => {
    const errSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    let runs = 0;
    const loop = (): void => {
      runs++;
      // Страховка прогона: без предела цепочка кончится здесь, а не повесит воркер.
      if (runs < 5000) runOutsideEffect(loop);
    };
    runOutsideEffect(loop);

    await deferredWritesSettled();

    expect(runs).toBe(1000);
    expect(errSpy).toHaveBeenCalledTimes(1);
    expect(errSpy.mock.calls[0]![0]).toBe('[runOutsideEffect]');
    expect(loggedMessage(errSpy)).toContain('цепочка не затихла за 1000 раундов подряд');
    expect(loggedMessage(errSpy)).toContain('Поля-участники неизвестны');
    expect(deferredWritesSettled()).toBeUndefined();
  });

  it('ширящаяся цепочка обрывается бюджетом записей задолго до 1000-го раунда', async () => {
    const errSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    let runs = 0;
    let deepest = 0;
    // Каждая запись ставит две — цепочка растёт вдвое за раунд, как спор трёх нормализаций.
    const fork = (round: number) => (): void => {
      runs++;
      deepest = Math.max(deepest, round);
      // Страховка прогона: без бюджета цепочка кончится здесь, а не повесит воркер.
      if (runs >= 100_000) return;
      runOutsideEffect(fork(round + 1));
      runOutsideEffect(fork(round + 1));
    };
    runOutsideEffect(fork(1));

    await deferredWritesSettled();

    // Бюджет — записи всей цепочки: поставлено 10 000. Каждая выполненная запись ставит две, и
    // к обрыву выполнены 5000; вторая половина ждала своего микротаска и уже не выполняется.
    expect(runs).toBe(5_000);
    expect(deepest).toBeLessThan(20);
    expect(errSpy).toHaveBeenCalledTimes(1);
    expect(loggedMessage(errSpy)).toContain(
      'цепочка ширится раунд за раундом и поставила уже 10000 записей'
    );
    expect(deferredWritesSettled()).toBeUndefined();
  });

  /**
   * Цепочка с заданной шириной раундов: в раунде `r` выполняется `widths[r - 1]` записей. Первая
   * запись раунда ставит весь следующий раунд, остальные — листья.
   */
  const cascade = (widths: readonly number[]): (() => number) => {
    let runs = 0;
    const leaf = (): void => {
      runs++;
    };
    const spine = (round: number) => (): void => {
      runs++;
      const next = widths[round] ?? 0;
      if (next === 0) return;
      runOutsideEffect(spine(round + 1));
      for (let i = 1; i < next; i++) runOutsideEffect(leaf);
    };
    runOutsideEffect(spine(1));
    return () => runs;
  };

  it('широкая сходящаяся цепочка — не цикл: десятки тысяч записей, раунды не ширятся', async () => {
    const errSpy = vi.spyOn(console, 'error').mockImplementation(() => {});

    // Запись массива на тысячи строк: широкий раунд, за ним — уже, и цепочка затихает.
    const wide = cascade([1, 30_000, 20_000, 1]);
    await deferredWritesSettled();
    expect(wide()).toBe(50_002);

    // Растёт много раундов, но записей мало: каскад небольших правил.
    const deep = cascade(Array.from({ length: 40 }, (_, index) => index + 1));
    await deferredWritesSettled();
    expect(deep()).toBe(820);

    expect(errSpy).not.toHaveBeenCalled();
  });

  it('бюджет обрывает цепочку сверх 10 000 записей, только если она восемь раз становилась шире', async () => {
    const errSpy = vi.spyOn(console, 'error').mockImplementation(() => {});

    // Семь раундов шире всех прежних (1…6 и 20 000) — бюджет цепочку не трогает.
    const seven = cascade([1, 2, 3, 4, 5, 6, 20_000, 1]);
    await deferredWritesSettled();
    expect(seven()).toBe(20_022);
    expect(errSpy).not.toHaveBeenCalled();

    // Восьмой такой раунд: следующий раунд цепочки уже не ставится, а записи восьмого раунда,
    // поставленные до обрыва, не выполняются — выполнены семь раундов (28) и первая запись
    // восьмого.
    const eight = cascade([1, 2, 3, 4, 5, 6, 7, 20_000, 1]);
    await deferredWritesSettled();
    expect(eight()).toBe(29);
    expect(errSpy).toHaveBeenCalledTimes(1);
    expect(loggedMessage(errSpy)).toContain('ширится раунд за раундом');
  });

  it('ветвление 7: цепочку обрывает общий потолок в 200 000 записей, а не раунд на миллионы', async () => {
    const errSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    let runs = 0;
    // Каждая запись ставит семь — как спор восьми нормализаций одного поля. Восьмое расширение, на
    // котором сработал бы бюджет, пришлось бы на раунд в 800 000 записей.
    const fork = (): void => {
      runs++;
      // Страховка прогона: без потолка цепочка кончится здесь, а не повесит воркер.
      if (runs >= 400_000) return;
      for (let i = 0; i < 7; i++) runOutsideEffect(fork);
    };
    runOutsideEffect(fork);

    await deferredWritesSettled();

    // Поставлено 200 000 продолжений, по семь на запись: выполнены 28 572 записи, успевшие до
    // обрыва, остальные отброшены, не выполняясь.
    expect(runs).toBe(28_572);
    expect(errSpy).toHaveBeenCalledTimes(1);
    expect(loggedMessage(errSpy)).toContain(
      'цепочка продолжает записи, когда после последней записи приложения их поставлено уже 200000'
    );
    expect(deferredWritesSettled()).toBeUndefined();
  });

  it('цикл постоянной ширины обрывается общим потолком, не дожидаясь 1000-го раунда', async () => {
    const errSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    let runs = 0;
    // Пятьсот цепочек крутятся по кругу: раунды не ширятся, бюджет их не трогает, а до предела
    // раундов они выполнили бы 500 000 записей.
    const loop = (): void => {
      runs++;
      runOutsideEffect(loop);
    };
    for (let chain = 0; chain < 500; chain++) runOutsideEffect(loop);

    await deferredWritesSettled();

    // Потолок общий для цепочек: 500 первых записей и 200 000 продолжений, дальше — обрыв всех.
    expect(runs).toBe(200_500);
    expect(errSpy).toHaveBeenCalledTimes(1);
    expect(loggedMessage(errSpy)).toContain('продолжает записи');

    // После затишья первой ставится запись приложения — счёт начинается заново.
    const wide = cascade([1, 150_000]);
    await deferredWritesSettled();
    expect(wide()).toBe(150_001);
    expect(errSpy).toHaveBeenCalledTimes(1);
  });

  it('приложение пишет по микротаскам: продолжения не копятся в потолке — ни ошибок, ни потерь', async () => {
    const errSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    let done = 0;
    // Импорт через async-функцию без ввода-вывода: между итерациями отложенные записи не успевают
    // затихнуть, но у каждой записи приложения своя короткая цепочка — запись и её продолжение.
    for (let index = 0; index < 250_000; index++) {
      runOutsideEffect(() => void runOutsideEffect(() => void done++));
      await Promise.resolve();
    }
    await deferredWritesSettled();

    expect(done).toBe(250_000);
    expect(errSpy).not.toHaveBeenCalled();
  });

  it('цикл, идущий вместе с записями приложения, потолок обрывает после последней из них', async () => {
    const errSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    let runs = 0;
    const loop = (): void => {
      runs++;
      runOutsideEffect(loop);
    };
    for (let chain = 0; chain < 500; chain++) runOutsideEffect(loop);
    // Приложение пишет ещё десять раз по микротаскам, пока цикл крутится: каждая запись обнуляет
    // счёт потолка.
    let runsAtLastWrite = 0;
    for (let index = 0; index < 10; index++) {
      await Promise.resolve();
      runsAtLastWrite = runs;
      runOutsideEffect(() => undefined);
    }

    await deferredWritesSettled();

    // После последней записи приложения — 500 ожидавших записей цикла и 200 000 продолжений.
    expect(runsAtLastWrite).toBeGreaterThan(500);
    expect(runs).toBe(runsAtLastWrite + 200_500);
    expect(errSpy).toHaveBeenCalledTimes(1);
    expect(loggedMessage(errSpy)).toContain('продолжает записи');
  });

  it('цепочку, которую продолжают записи приложения, предел раундов не обрывает', async () => {
    const errSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    let value = 0;
    let seen = 0;
    // Звено читает значение при выполнении и продолжает цепочку, пока видит новое, — как
    // нормализация, которой приложение пишет поле в цикле по микротаскам.
    const follow = (): void => {
      if (seen === value) return;
      seen = value;
      runOutsideEffect(follow);
    };
    for (let index = 1; index <= 5000; index++) {
      value = index;
      runOutsideEffect(() => undefined);
      if (index === 1) runOutsideEffect(follow);
      await Promise.resolve();
    }
    await deferredWritesSettled();

    expect(seen).toBe(5000);
    expect(errSpy).not.toHaveBeenCalled();
  });

  it('цикл, идущий вместе с записями приложения, предел раундов обрывает после последней из них', async () => {
    const errSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    let runs = 0;
    const loop = (): void => {
      runs++;
      runOutsideEffect(loop);
    };
    runOutsideEffect(loop);
    let runsAtLastWrite = 0;
    for (let index = 0; index < 1500; index++) {
      await Promise.resolve();
      runsAtLastWrite = runs;
      runOutsideEffect(() => undefined);
    }

    await deferredWritesSettled();

    // Без записей приложения цепочка оборвалась бы на 1000-м раунде, а с ними — после последней:
    // звено, ожидавшее своего микротаска, и ещё 1000 раундов.
    expect(runsAtLastWrite).toBeGreaterThan(1000);
    expect(runs - runsAtLastWrite).toBe(1001);
    expect(errSpy).toHaveBeenCalledTimes(1);
    expect(loggedMessage(errSpy)).toContain('цепочка не затихла за 1000 раундов подряд');
  });

  it('записи оборванной цепочки, поставленные до обрыва, не выполняются', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    let runs = 0;
    let late = 0;
    const loop = (): void => {
      runs++;
      runOutsideEffect(loop);
      // Звено ставит и вторую запись: она ждёт микротаска, пока первая упирается в предел раундов.
      if (runs === 999) runOutsideEffect(() => void late++);
    };
    runOutsideEffect(loop);

    await deferredWritesSettled();

    expect(runs).toBe(1000);
    expect(late).toBe(0);
  });

  it('цепочка ровно в 1000 раундов сходится без ошибки', async () => {
    const errSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    let runs = 0;
    const loop = (): void => {
      runs++;
      if (runs < 1000) runOutsideEffect(loop);
    };
    runOutsideEffect(loop);

    await deferredWritesSettled();

    expect(runs).toBe(1000);
    expect(errSpy).not.toHaveBeenCalled();
  });

  it('запись после await начинает новую цепочку — счёт раундов не переносится', async () => {
    const errSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    let runs = 0;
    // Две цепочки по 600 раундов: вторая поставлена после await в последней записи первой.
    const step = async (): Promise<void> => {
      runs++;
      if (runs === 600) await Promise.resolve();
      if (runs < 1200) runOutsideEffect(step);
    };
    runOutsideEffect(step);

    await tick();

    expect(runs).toBe(1200);
    expect(errSpy).not.toHaveBeenCalled();
  });

  it('ошибка называет поля-участники по ручкам, в которые пишут записи', async () => {
    const errSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const model = createModel({ left: 0, right: 0, other: 0 });
    const toRight = deferredWrites();
    const toLeft = deferredWrites();
    // Пинг-понг: каждое поле догоняет другое на единицу — сходиться нечему.
    const stopLeft = effect(() => {
      const left = model.$.left.value;
      if (left === 0 || left > 5000) return;
      toRight.schedule(() => void (model.right = left + 1), model.$.right);
    });
    const stopRight = effect(() => {
      const right = model.$.right.value;
      if (right === 0 || right > 5000) return;
      toLeft.schedule(() => void (model.left = right + 1), model.$.left);
    });
    model.left = 1;

    await deferredWritesSettled();
    stopLeft();
    stopRight();

    expect(model.left + model.right).toBeLessThan(2100);
    expect(errSpy).toHaveBeenCalledTimes(1);
    const message = loggedMessage(errSpy);
    expect(message).toMatch(/Поля-участники: «(left|right)», «(left|right)»\./);
    expect(message).not.toContain('other');
  });

  it('один цикл в нескольких цепочках — одно сообщение; после затишья — снова сообщение', async () => {
    const errSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const model = createModel({ code: 0 });
    const spin = (): void => {
      let runs = 0;
      const loop = (): void => {
        runs++;
        if (runs < 5000) deferredWrites().schedule(loop, model.$.code);
      };
      deferredWrites().schedule(loop, model.$.code);
    };
    spin();
    spin();
    spin();
    await deferredWritesSettled();
    expect(errSpy).toHaveBeenCalledTimes(1);

    spin();
    await deferredWritesSettled();
    expect(errSpy).toHaveBeenCalledTimes(2);
  });

  it('отменитель записи, отброшенной пределом, ничего не делает', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const cancels: (() => void)[] = [];
    let runs = 0;
    const loop = (): void => {
      runs++;
      if (runs < 5000) cancels.push(runOutsideEffect(loop));
    };
    runOutsideEffect(loop);
    await deferredWritesSettled();

    expect(() => cancels[cancels.length - 1]!()).not.toThrow();
    expect(runs).toBe(1000);
  });

  it('оборванная цепочка молча отбрасывает и остальные записи сверх предела', async () => {
    const errSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    let runs = 0;
    const loop = (): void => {
      runs++;
      if (runs >= 5000) return;
      runOutsideEffect(loop);
      // Последний раунд ставит две записи: первая обрывает цепочку, вторая уже не сообщает.
      if (runs === 1000) runOutsideEffect(loop);
    };
    runOutsideEffect(loop);

    await deferredWritesSettled();

    expect(runs).toBe(1000);
    expect(errSpy).toHaveBeenCalledTimes(1);
  });

  it('сборка, упёршаяся в свой предел, на микротасках обрывается пределом цепочки', async () => {
    const errSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const model = createModel({ code: 0 });
    let runs = 0;
    const loop = (): void => {
      runs++;
      if (runs < 5000) deferredWrites().schedule(loop, model.$.code);
    };
    runAssemblyWrites(() => deferredWrites().schedule(loop, model.$.code));

    await deferredWritesSettled();

    expect(runs).toBe(2000); // 1000 записей сборки и 1000 раундов на микротасках
    expect(loggedMessage(errSpy)).toContain('Поля-участники: «code».');
  });
});

describe('writeSpan — такт записей', () => {
  it('одна метка до микрозадачи; в отложенной записи и её продолжениях — такт начала цепочки', async () => {
    const first = writeSpan();
    expect(writeSpan()).toBe(first);
    expect(inDeferredWrite()).toBe(false);
    const seen: { span: object; deferred: boolean }[] = [];
    runOutsideEffect(() => {
      seen.push({ span: writeSpan(), deferred: inDeferredWrite() });
      runOutsideEffect(() => {
        seen.push({ span: writeSpan(), deferred: inDeferredWrite() });
      });
    });
    await deferredWritesSettled();

    expect(seen).toEqual([
      { span: first, deferred: true },
      { span: first, deferred: true },
    ]);
    expect(seen[1]!.span).toBe(first);
    const next = writeSpan();
    expect(next).not.toBe(first);
    runOutsideEffect(() => {
      seen.push({ span: writeSpan(), deferred: inDeferredWrite() });
    });
    flushDeferredWrites();
    expect(seen[2]!.span).toBe(next);
  });
});

describe('flushDeferredWrites', () => {
  it('выполняет записи по порядку постановки, микротаск их не повторяет', async () => {
    const order: string[] = [];
    runOutsideEffect(() => {
      order.push('первая');
    });
    runOutsideEffect(() => {
      order.push('вторая');
    });

    flushDeferredWrites();
    const synchronously = [...order];
    await deferredWritesSettled();

    expect({ synchronously, after: order }).toEqual({
      synchronously: ['первая', 'вторая'],
      after: ['первая', 'вторая'],
    });
    expect(deferredWritesSettled()).toBeUndefined();
  });

  it('записи, поставленные во время сброса, выполняются тем же сбросом', () => {
    const order: string[] = [];
    runOutsideEffect(() => {
      order.push('первая');
      runOutsideEffect(() => {
        order.push('порождённая');
      });
    });

    flushDeferredWrites();

    expect(order).toEqual(['первая', 'порождённая']);
  });

  it('отменённую запись сброс не выполняет', async () => {
    const write = vi.fn();
    const cancel = runOutsideEffect(write);
    cancel();

    flushDeferredWrites();
    await tick();

    expect(write).not.toHaveBeenCalled();
  });

  it('без записей — ничего не делает', () => {
    expect(() => flushDeferredWrites()).not.toThrow();
  });

  it('бесконечную цепочку сброс обрывает тем же пределом, что и микротаски', async () => {
    const errSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    let runs = 0;
    const loop = (): void => {
      runs++;
      // Страховка прогона: без предела цепочка кончится здесь, а не повесит воркер.
      if (runs < 5000) runOutsideEffect(loop);
    };
    runOutsideEffect(loop);

    flushDeferredWrites();
    const synchronously = runs;
    await deferredWritesSettled();

    expect({ synchronously, after: runs }).toEqual({ synchronously: 1000, after: 1000 });
    expect(errSpy).toHaveBeenCalledTimes(1);
    expect(loggedMessage(errSpy)).toContain('цепочка не затихла за 1000 раундов подряд');
  });

  it('сбой записи уходит в обработчик, следующие записи сброс выполняет', () => {
    const errSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const order: string[] = [];
    runOutsideEffect(() => {
      throw new Error('сбой');
    });
    runOutsideEffect(() => {
      order.push('после сбоя');
    });

    flushDeferredWrites();

    expect(order).toEqual(['после сбоя']);
    expect(loggedMessage(errSpy)).toBe('сбой');
  });
});

describe('onDeferredWriteError', () => {
  it('сбои записи получает обработчик, а не консоль; после отписки — снова консоль', async () => {
    const errSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const received: unknown[] = [];
    const stop = onDeferredWriteError((error) => received.push(error));
    try {
      runOutsideEffect(() => {
        throw new Error('sync');
      });
      runOutsideEffect(async () => {
        throw new Error('async');
      });
      safeDebouncedCallback(
        () => {
          throw new Error('debounced');
        },
        (fn) => fn()
      )();
      await tick();
    } finally {
      stop();
    }

    expect(received.map((error) => (error as Error).message).sort()).toEqual([
      'async',
      'debounced',
      'sync',
    ]);
    expect(errSpy).not.toHaveBeenCalled();

    runOutsideEffect(() => {
      throw new Error('после отписки');
    });
    await tick();
    expect(received).toHaveLength(3);
    expect(loggedMessage(errSpy)).toBe('после отписки');
  });

  it('обрыв цепочки приходит в обработчик', async () => {
    const received: unknown[] = [];
    const stop = onDeferredWriteError((error) => received.push(error));
    try {
      let runs = 0;
      const loop = (): void => {
        runs++;
        if (runs < 5000) runOutsideEffect(loop);
      };
      runOutsideEffect(loop);
      await deferredWritesSettled();
    } finally {
      stop();
    }

    expect(received).toHaveLength(1);
    expect((received[0] as Error).message).toContain('пишут друг другу по кругу');
  });

  it('в production обработчик получает короткую ошибку обрыва — одну на все циклы до затишья', async () => {
    vi.stubEnv('NODE_ENV', 'production');
    const model = createModel({ left: 0, right: 0 });
    const received: unknown[] = [];
    const stop = onDeferredWriteError((error) => received.push(error));
    try {
      // Два разных цикла в одном тике: в разработке это два сообщения с разными полями.
      for (const handle of [model.$.left, model.$.right]) {
        let runs = 0;
        const loop = (): void => {
          runs++;
          if (runs < 5000) deferredWrites().schedule(loop, handle);
        };
        deferredWrites().schedule(loop, handle);
      }
      await deferredWritesSettled();
    } finally {
      stop();
    }

    expect(received).toHaveLength(1);
    expect((received[0] as Error).message).toBe('[@reformer/core] Цикл отложенных записей.');
  });

  it('обработчик упал — в консоль уходят и исходный сбой, и его ошибка', async () => {
    const errSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const original = new Error('сбой записи');
    const broken = new Error('сбой обработчика');
    const stop = onDeferredWriteError(() => {
      throw broken;
    });
    try {
      runOutsideEffect(() => {
        throw original;
      });
      await tick();
    } finally {
      stop();
    }

    expect(errSpy.mock.calls).toEqual([['[runOutsideEffect]', original, broken]]);
  });

  it('отмена загрузки (AbortError) — не сбой: обработчик её не получает', async () => {
    const handler = vi.fn();
    const stop = onDeferredWriteError(handler);
    try {
      runOutsideEffect(async () => {
        throw new DOMException('отменено', 'AbortError');
      });
      await tick();
    } finally {
      stop();
    }

    expect(handler).not.toHaveBeenCalled();
  });
});

describe('safeCallback', () => {
  it('откладывает вызов и форвардит аргументы', async () => {
    const calls: Array<[number, string]> = [];
    const wrapped = safeCallback((a: number, b: string) => {
      calls.push([a, b]);
    });
    wrapped(1, 'x');
    expect(calls).toHaveLength(0); // отложено
    await tick();
    expect(calls).toEqual([[1, 'x']]);
  });
});

describe('safeDebouncedCallback', () => {
  it('F10: нет двойного defer — тайминг делегирован withDebounce (синхронный withDebounce → синхронный вызов)', () => {
    let count = 0;
    // Синхронный withDebounce: со старым кодом callback ещё откладывался queueMicrotask'ом (двойной defer),
    // и count остался бы 0. Теперь лишнего хопа нет — callback вызывается сразу.
    const wrapped = safeDebouncedCallback(
      () => {
        count++;
      },
      (fn) => fn()
    );
    wrapped();
    expect(count).toBe(1);
  });

  it('F10: сбой callback маршрутизируется, а не пробрасывается наружу', () => {
    const errSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const wrapped = safeDebouncedCallback(
      () => {
        throw new Error('deb boom');
      },
      (fn) => fn()
    );
    expect(() => wrapped()).not.toThrow();
    expect(errSpy).toHaveBeenCalled();
    expect(errSpy.mock.calls.some((c) => String(c[0]).includes('[safeDebouncedCallback]'))).toBe(
      true
    );
  });
});
