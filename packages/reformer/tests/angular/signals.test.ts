/**
 * Мост сигналов ядра в сигналы Angular (`@reformer/core/angular`): `fromCoreSignal` и
 * `injectCoreComputed`.
 *
 * - **Один долгоживущий эффект ядра.** Смена сигнала ядра пересчитывает значение внутри того же
 *   эффекта: `read` исполняется один раз на смену, эффект не пересоздаётся.
 * - **Смешанные зависимости.** Смена сигнала Angular (вход компонента) переводит подписку на новые
 *   сигналы ядра — эффект перечитывает зависимости в ближайшей микрозадаче.
 * - **Ошибка `read`** доходит до читателя сигнала, а не до кода, записавшего сигнал ядра.
 * - **Снятие** владельца (`DestroyRef`) снимает эффект — в том числе до микрозадачи перечитывания.
 */

import { DestroyRef, computed as angularComputed, signal as angularSignal } from '@angular/core';
import { describe, expect, it, vi } from 'vitest';
import { effect, signal } from '../../src/signals';
import { fromCoreSignal, injectCoreComputed } from '../../src/platforms/angular/signals';
import { environment, within } from './support';

describe('fromCoreSignal — один долгоживущий эффект ядра', () => {
  it('смена сигнала ядра пересчитывает значение без пересоздания эффекта', () => {
    const injector = environment();
    const count = signal(1);
    const read = vi.fn(() => count.value * 10);
    const value = within(injector, () => fromCoreSignal(read));

    // Мост ленивый: до первого чтения `read` не исполняется.
    expect(read).not.toHaveBeenCalled();
    expect(value()).toBe(10);
    count.value = 2;
    expect(value()).toBe(20);
    count.value = 3;
    expect(value()).toBe(30);
    // Одно вычисление на смену: первое чтение и две смены.
    expect(read).toHaveBeenCalledTimes(3);

    injector.destroy();
    count.value = 4;
    expect(read).toHaveBeenCalledTimes(3);
  });

  it('вычисление Angular над мостом пересчитывается на смену сигнала ядра', () => {
    const injector = environment();
    const count = signal(1);
    const value = within(injector, () => fromCoreSignal(() => count.value));
    const label = angularComputed(() => `count: ${value()}`);
    expect(label()).toBe('count: 1');
    count.value = 2;
    expect(label()).toBe('count: 2');
    injector.destroy();
  });

  it('смешанные зависимости: смена сигнала Angular переводит подписку на новые сигналы ядра', async () => {
    const injector = environment();
    const first = signal('a');
    const second = signal('x');
    const source = angularSignal(first);
    const value = within(injector, () => fromCoreSignal(() => source().value));

    expect(value()).toBe('a');
    source.set(second);
    expect(value()).toBe('x');
    // Эффект ядра перечитывает зависимости в микрозадаче.
    await Promise.resolve();
    second.value = 'y';
    expect(value()).toBe('y');
    // Прежний сигнал ядра больше не зависимость.
    first.value = 'b';
    expect(value()).toBe('y');
    injector.destroy();
  });

  it('несколько смен сигнала Angular до микрозадачи — одно перечитывание', async () => {
    const injector = environment();
    const cores = [signal(0), signal(10), signal(20)];
    const index = angularSignal(0);
    const read = vi.fn(() => cores[index()]!.value);
    const value = within(injector, () => fromCoreSignal(read));
    expect(value()).toBe(0);
    index.set(1);
    expect(value()).toBe(10);
    index.set(2);
    expect(value()).toBe(20);
    await Promise.resolve();
    // Перечитывание одно: оно пересчитывает значение внутри эффекта ядра.
    expect(read).toHaveBeenCalledTimes(4);
    cores[2]!.value = 21;
    expect(value()).toBe(21);
    injector.destroy();
  });

  it('значение видят и эффекты ядра снаружи', () => {
    const injector = environment();
    const count = signal(0);
    const value = within(injector, () => fromCoreSignal(() => count.value));
    const seen: number[] = [];
    const stop = effect(() => {
      seen.push(count.value);
    });
    expect(value()).toBe(0);
    count.value = 1;
    expect(value()).toBe(1);
    expect(seen).toEqual([0, 1]);
    stop();
    injector.destroy();
  });

  it('ошибка read: запись сигнала ядра не бросает, ошибку получает читатель', () => {
    const injector = environment();
    const count = signal(1);
    const value = within(injector, () =>
      fromCoreSignal(() => {
        if (count.value < 0) throw new Error('отрицательное');
        return count.value;
      })
    );
    expect(value()).toBe(1);
    expect(() => {
      count.value = -1;
    }).not.toThrow();
    expect(() => value()).toThrow('отрицательное');
    // Эффект жив: следующая смена снова даёт значение.
    count.value = 5;
    expect(value()).toBe(5);
    injector.destroy();
  });

  it('ошибка на первом чтении — у читателя; эффект заведён, смена сигнала лечит значение', () => {
    const injector = environment();
    const count = signal(-1);
    const value = within(injector, () =>
      fromCoreSignal(() => {
        if (count.value < 0) throw new Error('отрицательное');
        return count.value;
      })
    );
    expect(() => value()).toThrow('отрицательное');
    count.value = 2;
    expect(value()).toBe(2);
    injector.destroy();
  });

  it('снятие до микрозадачи перечитывания: эффект ядра не перезапускается', async () => {
    const injector = environment();
    const first = signal('a');
    const source = angularSignal(first);
    const read = vi.fn(() => source().value);
    const value = within(injector, () => fromCoreSignal(read));
    expect(value()).toBe('a');
    source.set(signal('b'));
    expect(value()).toBe('b');
    injector.destroy();
    await Promise.resolve();
    expect(read).toHaveBeenCalledTimes(2);
  });

  it('после снятия чтение считает значение без подписки', () => {
    const injector = environment();
    const count = signal(1);
    const read = vi.fn(() => count.value);
    const value = within(injector, () => fromCoreSignal(read));
    injector.destroy();
    expect(value()).toBe(1);
    count.value = 2;
    expect(read).toHaveBeenCalledTimes(1);
  });

  it('владелец вне контекста внедрения — явным DestroyRef; без него — ошибка Angular', () => {
    const injector = environment();
    const count = signal(3);
    const value = fromCoreSignal(() => count.value, injector.get(DestroyRef));
    expect(value()).toBe(3);
    injector.destroy();
    expect(() => fromCoreSignal(() => count.value)).toThrow(/NG0203/);
  });
});

describe('injectCoreComputed — селектор с равенством', () => {
  it('равный результат не меняет сигнал: вычисление Angular над ним не пересчитывается', () => {
    const injector = environment();
    const items = signal([{ title: 'a' }, { title: 'b' }]);
    const titles = within(injector, () =>
      injectCoreComputed(() => items.value.map((item) => item.title), {
        equal: (previous, next) =>
          previous.length === next.length &&
          previous.every((title, index) => title === next[index]),
      })
    );
    const renders = vi.fn(() => titles().join(','));
    const view = angularComputed(renders);
    expect(view()).toBe('a,b');
    const before = titles();
    items.value = [{ title: 'a' }, { title: 'b' }];
    expect(titles()).toBe(before);
    expect(view()).toBe('a,b');
    expect(renders).toHaveBeenCalledTimes(1);
    items.value = [{ title: 'c' }];
    expect(view()).toBe('c');
    injector.destroy();
  });

  it('владелец — options.injector вне контекста внедрения', () => {
    const injector = environment();
    const count = signal(1);
    const read = vi.fn(() => count.value);
    const value = injectCoreComputed(read, { injector });
    expect(value()).toBe(1);
    injector.destroy();
    count.value = 2;
    expect(read).toHaveBeenCalledTimes(1);
  });
});
