/**
 * Точка воспроизведения снимка, через которую контейнер включает флаг гидратации.
 *
 * Контракт, на который опирается контейнер: флаг поднят только на время записи (и тогда, когда
 * она бросила), вложенная запись идёт внутри внешней, запись — в одном `batch`, а отложенные
 * записи, поставленные ею, выполняются до возврата и под флагом. Копия значения не делит ссылок
 * со снимком.
 */

import { describe, expect, it } from 'vitest';
import { effect, signal } from '@preact/signals-core';
import { cloneForHydration, isReplaying, runReplaying } from '../../src/app/replay-hook';
import { runOutsideEffect } from '../../src/model/safe-effect';
import { flushMicrotasks } from '../test-utils/async';

describe('runReplaying', () => {
  it('флаг — только на время записи; вложенная запись — внутри внешней', () => {
    const seen: boolean[] = [];
    const result = runReplaying(() => {
      seen.push(isReplaying());
      const inner = runReplaying(() => {
        seen.push(isReplaying());
        return 'inner';
      });
      // Вложенная запись флаг не сняла.
      seen.push(isReplaying());
      return inner;
    });
    expect(result).toBe('inner');
    expect(seen).toEqual([true, true, true]);
    expect(isReplaying()).toBe(false);
  });

  it('флаг снимается и после ошибки записи', () => {
    expect(() =>
      runReplaying(() => {
        throw new Error('запись');
      })
    ).toThrow('запись');
    expect(isReplaying()).toBe(false);
  });

  it('один batch; отложенные записи — до возврата и под флагом', async () => {
    const first = signal(0);
    const second = signal(0);
    const echo = signal(0);
    const runs: number[] = [];
    const flags: boolean[] = [];
    const stop = effect(() => {
      runs.push(first.value + second.value);
      const value = second.value;
      runOutsideEffect(() => {
        echo.value = value;
        flags.push(isReplaying());
      });
    });
    // Запись первого прогона эффекта — до воспроизведения, на своём микротаске.
    await flushMicrotasks();
    runs.length = 0;
    flags.length = 0;
    runReplaying(() => {
      first.value = 1;
      second.value = 2;
    });
    expect(runs).toEqual([3]);
    expect(echo.value).toBe(2);
    expect(flags).toEqual([true]);
    stop();
  });
});

describe('cloneForHydration', () => {
  it('глубокая копия: даты, массивы и объекты снимка не делятся', () => {
    const value = { born: new Date(0), tags: ['a'], nested: { id: 1 } };
    const copy = cloneForHydration(value);
    expect(copy).toEqual(value);
    expect(copy.born).not.toBe(value.born);
    expect(copy.tags).not.toBe(value.tags);
    expect(copy.nested).not.toBe(value.nested);
  });
});
