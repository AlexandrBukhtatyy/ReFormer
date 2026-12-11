// @vitest-environment happy-dom
/**
 * Неуправляемая привязка нативного контрола — без React: ссылка `ref` получает элемент, как его
 * отдаёт React, и следует за значением поля. Сценарии через компонент поля — в
 * field-binding.test.tsx; здесь — ветви самой ссылки: адаптер без преобразований, чужой `ref` из
 * прочих props, отключение вызовом с `null` (React 18) и подписка хука вместо своего effect.
 */

import { afterEach, describe, expect, it, vi } from 'vitest';
import { signal } from '@preact/signals-core';
import { uncontrolledRef } from './uncontrolled';

const source = (initial: unknown) => ({ value: signal(initial) });

const input = (value = ''): HTMLInputElement => {
  const element = document.createElement('input');
  element.value = value;
  return element;
};

afterEach(() => {
  document.body.innerHTML = '';
});

describe('uncontrolledRef: адаптер без преобразований', () => {
  it('без toValue и fromEmit значение поля пишется в элемент как есть и следует за полем', () => {
    const field = source('a');
    const element = input();
    const ref = uncontrolledRef(field, {}, {});

    const detach = ref(element);
    expect(element.value).toBe('a');

    field.value.value = 'b';
    expect(element.value).toBe('b');

    detach?.();
    field.value.value = 'c';
    expect(element.value).toBe('b');
  });

  it('пустое значение поля — пустая строка в элементе', () => {
    const field = source(null);
    const element = input('x');

    uncontrolledRef(field, {}, {})(element);

    expect(element.value).toBe('');
  });

  it('тот же элемент второй раз не подключается заново', () => {
    const field = source('a');
    const element = input();
    const forwarded = vi.fn();
    const ref = uncontrolledRef(field, {}, { ref: forwarded });

    ref(element);
    ref(element);

    expect(forwarded).toHaveBeenCalledTimes(1);
  });
});

describe('uncontrolledRef: чужой ref из прочих props', () => {
  it('ref-функция без очистки получает элемент, при отключении — null', () => {
    const forwarded = vi.fn();
    const element = input();
    const detach = uncontrolledRef(source('a'), {}, { ref: forwarded })(element);

    expect(forwarded).toHaveBeenLastCalledWith(element);
    detach?.();
    expect(forwarded).toHaveBeenLastCalledWith(null);
  });

  it('ref-функция с очисткой: при отключении вызывается её очистка, а не ref(null)', () => {
    const cleanup = vi.fn();
    const forwarded = vi.fn(() => cleanup);
    const element = input();
    const detach = uncontrolledRef(source('a'), {}, { ref: forwarded })(element);

    detach?.();

    expect(cleanup).toHaveBeenCalledTimes(1);
    expect(forwarded).toHaveBeenCalledTimes(1);
  });

  it('объект-ref: элемент в current, при отключении — null, если там всё ещё он', () => {
    const element = input();
    const own: { current: unknown } = { current: null };
    const detach = uncontrolledRef(source('a'), {}, { ref: own })(element);
    expect(own.current).toBe(element);
    detach?.();
    expect(own.current).toBeNull();

    const other = input();
    const replaced: { current: unknown } = { current: null };
    const release = uncontrolledRef(source('a'), {}, { ref: replaced })(other);
    replaced.current = 'чужое';
    release?.();
    expect(replaced.current).toBe('чужое');
  });
});

describe('uncontrolledRef: отключение вызовом с null (React 18)', () => {
  it('после фиксации снимаются только элементы, которых уже нет в документе', async () => {
    const field = source('a');
    const ref = uncontrolledRef(field, {}, {});
    const kept = input();
    const gone = input();
    document.body.append(kept, gone);
    ref(kept);
    ref(gone);
    gone.remove();

    expect(ref(null)).toBeUndefined();
    await Promise.resolve();

    field.value.value = 'b';
    expect(kept.value).toBe('b');
    expect(gone.value).toBe('a');
  });
});

describe('uncontrolledRef: подписка хука вместо своего effect', () => {
  it('значение, отличное от отданного рендером, пишется сразу; дальше — по подписке', () => {
    const field = source('a');
    const listeners: Array<(value: unknown) => void> = [];
    const watch = (listener: (value: unknown) => void) => {
      listeners.push(listener);
      return () => listeners.splice(listeners.indexOf(listener), 1);
    };
    const element = input('старое');

    uncontrolledRef(field, {}, {}, 'старое', watch)(element);
    expect(element.value).toBe('a');

    listeners.forEach((listener) => listener('b'));
    expect(element.value).toBe('b');
  });

  it('значение совпадает с отданным рендером — элемент не трогается', () => {
    const field = source('a');
    const element = input('введено');

    uncontrolledRef(field, {}, {}, 'a', () => () => {})(element);

    expect(element.value).toBe('введено');
  });
});
