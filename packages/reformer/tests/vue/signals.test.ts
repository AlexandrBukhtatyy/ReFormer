/**
 * Мост сигналов ядра в Vue (`@reformer/core/vue`): `useSignalValue` и `useCoreComputed`.
 *
 * - Значение следует за сигналом ядра и снимается вместе с областью Vue (`effectScope`).
 * - Вызов вне области в разработке — ошибка с подсказкой: подписку снять было бы некому. В
 *   production проверки нет — мост работает, как раньше.
 * - `useCoreComputed` с равенством держит прежнюю ссылку: `shallowRef` не видит смены.
 *
 * Серверный рендер (одно чтение без effect) — в `ssr.test.ts`.
 */

import { afterEach, describe, expect, it, vi } from 'vitest';
import { effectScope, watch } from 'vue';
import { signal } from '@preact/signals-core';
import { useCoreComputed, useSignalValue } from '../../src/platforms/vue/signals';

afterEach(() => {
  vi.restoreAllMocks();
});

describe('useSignalValue — значение из сигналов ядра как shallowRef', () => {
  it('следует за сигналом и снимается вместе с областью', () => {
    const count = signal(1);
    const scope = effectScope();
    const value = scope.run(() => useSignalValue(() => count.value * 2))!;
    expect(value.value).toBe(2);

    count.value = 2;
    expect(value.value).toBe(4);
    scope.stop();
    count.value = 3;
    expect(value.value).toBe(4);
  });

  it('то же значение по ссылке не будит наблюдателей Vue', async () => {
    const count = signal(1);
    const parity = signal('odd');
    const scope = effectScope();
    const seen: string[] = [];
    scope.run(() => {
      const value = useSignalValue(() => (count.value % 2 === 0 ? 'even' : parity.value));
      watch(value, (next) => seen.push(next), { flush: 'sync' });
    });
    count.value = 3; // снова odd — значение то же
    expect(seen).toEqual([]);
    count.value = 4;
    expect(seen).toEqual(['even']);
    scope.stop();
  });

  it('вне области в разработке — ошибка с подсказкой; в production — работает без снятия', () => {
    const count = signal(1);
    expect(() => useSignalValue(() => count.value)).toThrow(
      /^\[@reformer\/core\] useSignalValue вызван вне области Vue/
    );

    vi.stubEnv('NODE_ENV', 'production');
    const value = useSignalValue(() => count.value);
    count.value = 5;
    expect(value.value).toBe(5);
  });
});

describe('useCoreComputed — селектор над сигналами ядра', () => {
  it('без равенства — новое значение на каждый пересчёт', () => {
    const items = signal([1, 2, 3]);
    const scope = effectScope();
    const doubled = scope.run(() => useCoreComputed(() => items.value.map((item) => item * 2)))!;
    const first = doubled.value;
    expect(first).toEqual([2, 4, 6]);

    items.value = [1, 2, 3];
    expect(doubled.value).not.toBe(first);
    scope.stop();
  });

  it('с равенством — прежняя ссылка, пока результат равен; Vue смены не видит', () => {
    const items = signal([1, 2, 3]);
    const scope = effectScope();
    const changes: number[][] = [];
    const sameLength = (previous: number[], next: number[]) => previous.length === next.length;
    const doubled = scope.run(() => {
      const ref = useCoreComputed(() => items.value.map((item) => item * 2), sameLength);
      watch(ref, (next) => changes.push(next), { flush: 'sync' });
      return ref;
    })!;
    const first = doubled.value;

    items.value = [5, 6, 7];
    expect(doubled.value).toBe(first);
    expect(changes).toEqual([]);

    items.value = [1];
    expect(doubled.value).toEqual([2]);
    expect(changes).toEqual([[2]]);
    scope.stop();
  });

  it('вне области в разработке — ошибка, как у useSignalValue', () => {
    expect(() => useCoreComputed(() => 1)).toThrow(/useCoreComputed вызван вне области Vue/);
  });
});
