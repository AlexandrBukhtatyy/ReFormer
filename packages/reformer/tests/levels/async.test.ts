/**
 * Гонки асинхронных операций уровней: `latestOnly` и `singleFlight`.
 *
 * `latestOnly` — загрузка по ключу, смена языка, навигация: действует последний запуск, прежний
 * отменяется сигналом, а его ответ — ни значение, ни ошибка — до вызывающего не доходит.
 * `singleFlight` — обновление сессии, загрузка словаря: одновременные вызовы делят один запуск.
 */

import { describe, expect, it, vi } from 'vitest';
import { latestOnly, singleFlight } from '../../src/levels/async';
import { deferred } from '../test-utils/async';

describe('latestOnly — действует последний запуск', () => {
  it('значение последнего запуска; прежний вытеснен и отменён', async () => {
    const answers = [deferred<string>(), deferred<string>()];
    const signals: AbortSignal[] = [];
    const load = latestOnly((signal, index: number) => {
      signals.push(signal);
      return answers[index].promise;
    });
    const first = load(0);
    const second = load(1);
    expect(signals[0].aborted).toBe(true);
    expect(signals[1].aborted).toBe(false);
    answers[1].resolve('новый');
    answers[0].resolve('старый');
    await expect(second).resolves.toEqual({ superseded: false, value: 'новый' });
    await expect(first).resolves.toEqual({ superseded: true });
  });

  it('ошибка последнего — отклонение; ошибка вытесненного — вытеснен', async () => {
    const answers = [deferred<string>(), deferred<string>()];
    const load = latestOnly((_signal, index: number) => answers[index].promise);
    const first = load(0);
    const second = load(1);
    answers[0].reject(new Error('старая'));
    answers[1].reject(new Error('новая'));
    await expect(first).resolves.toEqual({ superseded: true });
    await expect(second).rejects.toThrow('новая');
  });

  it('синхронная задача и синхронная ошибка задачи', async () => {
    const load = latestOnly((_signal, value: number) => {
      if (value < 0) throw new RangeError('отрицательное');
      return value * 2;
    });
    await expect(load(2)).resolves.toEqual({ superseded: false, value: 4 });
    await expect(load(-1)).rejects.toThrow(RangeError);
  });

  it('abort — идущий запуск вытеснен и отменён; без запуска ничего не делает', async () => {
    const answer = deferred<number>();
    let seen: AbortSignal | undefined;
    const load = latestOnly((signal) => {
      seen = signal;
      return answer.promise;
    });
    load.abort();
    const run = load();
    load.abort();
    expect(seen?.aborted).toBe(true);
    answer.resolve(1);
    await expect(run).resolves.toEqual({ superseded: true });
  });
});

describe('singleFlight — один запуск на всех', () => {
  it('одновременные вызовы делят запуск; после завершения — новый запуск', async () => {
    const answer = deferred<string>();
    const task = vi.fn(() => answer.promise);
    const refresh = singleFlight(task);
    const a = refresh();
    const b = refresh();
    expect(a).toBe(b);
    expect(task).toHaveBeenCalledTimes(1);
    answer.resolve('сессия');
    await expect(a).resolves.toBe('сессия');
    void refresh();
    expect(task).toHaveBeenCalledTimes(2);
  });

  it('ключ: запуск на ключ; отказ освобождает ключ', async () => {
    const task = vi.fn(async (_signal: AbortSignal, lang: string) => {
      if (lang === 'xx') throw new Error('нет словаря');
      return `dict:${lang}`;
    });
    const load = singleFlight(task, (lang) => lang);
    const [ru, ruAgain, en] = [load('ru'), load('ru'), load('en')];
    expect(ru).toBe(ruAgain);
    expect(en).not.toBe(ru);
    await expect(en).resolves.toBe('dict:en');
    await expect(load('xx')).rejects.toThrow('нет словаря');
    await expect(load('xx')).rejects.toThrow('нет словаря');
    expect(task).toHaveBeenCalledTimes(4);
  });

  it('abort — сигналы идущих запусков отменены, следующий вызов запускает заново', async () => {
    const signals: AbortSignal[] = [];
    const task = vi.fn((signal: AbortSignal) => {
      signals.push(signal);
      return new Promise<string>((resolve, reject) => {
        signal.addEventListener('abort', () => reject(signal.reason));
        void resolve;
      });
    });
    const refresh = singleFlight(task);
    const first = refresh();
    refresh.abort();
    expect(signals[0].aborted).toBe(true);
    await expect(first).rejects.toBeDefined();
    void refresh().catch(() => {});
    expect(task).toHaveBeenCalledTimes(2);
    refresh.abort();
  });

  it('старый запуск после abort не снимает с ключа новый', async () => {
    const answers = [deferred<string>(), deferred<string>()];
    let index = 0;
    const refresh = singleFlight(() => answers[index++].promise);
    const first = refresh();
    refresh.abort();
    const second = refresh();
    answers[0].resolve('старый');
    await first;
    expect(refresh()).toBe(second);
    answers[1].resolve('новый');
    await expect(second).resolves.toBe('новый');
  });
});
