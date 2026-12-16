/**
 * Пометка `opaque(value)` — значение листом целиком.
 *
 * Без пометки модель разбирает объект с прототипом-классом в группу собственных полей: у `URL`,
 * `Error` и `Headers` их нет, и значение пропадает, а у экземпляра класса теряются методы. С
 * пометкой поле — лист: сигнал хранит сам объект, `get()` и агрегат отдают его по ссылке, снимок
 * `captureInitial` и `reset` его не копируют, сравнение — по ссылке. Пометка — свойство места:
 * лист остаётся листом `opaque`, что бы в него ни записали, а пометка в шаблоне массива делает
 * листом то же поле у строк из обычных данных. Поведение без пометки прежнее.
 */

import { describe, expect, it, vi } from 'vitest';
import { effect } from '@preact/signals-core';
import {
  arrayOf,
  createModel,
  deepEqual,
  isModelContainerSignal,
  isValueSignal,
  opaque,
} from '../../../src/model/index';
import type { Opaque } from '../../../src/model/index';

class Money {
  constructor(
    readonly amount: number,
    readonly currency: string
  ) {}
  format(): string {
    return `${this.amount} ${this.currency}`;
  }
}

const endpoint = () => new URL('https://api.example.com/v1');

describe('opaque — значение листом', () => {
  it('URL: поле — лист с самим объектом, get() и агрегат отдают его по ссылке', () => {
    const url = endpoint();
    const model = createModel({ endpoint: opaque(url), retries: 3 });

    expect(model.endpoint).toBe(url);
    expect(model.endpoint.href).toBe('https://api.example.com/v1');
    expect(isValueSignal(model.$.endpoint)).toBe(true);
    expect(isModelContainerSignal(model.$.endpoint)).toBe(false);
    expect(model.get().endpoint).toBe(url);
    expect(model.$.value.endpoint).toBe(url);
  });

  it('без пометки URL — пустая группа, значение потеряно (поведение по умолчанию прежнее)', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const model = createModel({ endpoint: endpoint() as unknown as Record<string, never> });

    expect(model.get().endpoint).toEqual({});
    expect(warn.mock.calls[0][0]).toMatch(/экземпляр класса URL разобран в группу/);
    expect(warn.mock.calls[0][0]).toMatch(/opaque/);
    warn.mockRestore();
  });

  it('экземпляр класса: методы на месте, запись нового экземпляра — запись листа', () => {
    const model = createModel({ price: opaque(new Money(10, 'RUB')) });
    let runs = 0;
    const stop = effect(() => {
      void model.price;
      runs++;
    });

    model.price = new Money(20, 'RUB');
    stop();

    expect(model.price.format()).toBe('20 RUB');
    expect(model.price).toBeInstanceOf(Money);
    expect(runs).toBe(2);
  });

  it('Error и Headers хранятся целиком', () => {
    const error = new Error('сбой');
    const headers = new Headers({ accept: 'application/json' });
    const model = createModel({ error: opaque(error), headers: opaque(headers) });

    expect(model.error).toBe(error);
    expect(model.error.message).toBe('сбой');
    expect(model.headers.get('accept')).toBe('application/json');
  });

  it('isDirty и reset — по ссылке: равный, но новый объект — изменение', () => {
    const url = endpoint();
    const model = createModel({ endpoint: opaque(url) });

    model.endpoint = url;
    expect(model.isDirty()).toBe(false);
    model.endpoint = endpoint();
    expect(model.isDirty()).toBe(true);

    model.reset();
    expect(model.endpoint).toBe(url); // снимок не копировался
    expect(model.isDirty()).toBe(false);
  });

  it('captureInitial берёт значение по ссылке', () => {
    const model = createModel({ price: opaque(new Money(1, 'RUB')) });
    const next = new Money(2, 'RUB');

    model.price = next;
    model.captureInitial();
    model.price = new Money(3, 'RUB');
    model.reset();

    expect(model.price).toBe(next);
  });

  it('Date с пометкой — по ссылке; без пометки — копия и сравнение по времени', () => {
    const marked = new Date(0);
    const plain = new Date(0);
    const model = createModel({ marked: opaque(marked), plain });

    model.marked = new Date(0);
    model.plain = new Date(0);
    expect(model.isDirty()).toBe(true); // marked: новый объект — изменение
    model.reset();

    expect(model.marked).toBe(marked);
    expect(model.plain).not.toBe(plain); // копия снимка
    expect(model.plain.getTime()).toBe(0);
  });

  it('Map с пометкой — без копии в снимке', () => {
    const map = new Map([['a', 1]]);
    const model = createModel({ index: opaque(map) });

    model.index = new Map([['a', 1]]);
    expect(model.isDirty()).toBe(true);
    model.reset();
    expect(model.index).toBe(map);
  });

  it('объект настроек с пометкой не разбирается на поля', () => {
    const config = { mode: 'fast', limits: { rps: 10 } };
    const model = createModel({ config: opaque(config) });

    expect(model.config).toBe(config);
    expect(isModelContainerSignal(model.$.config)).toBe(false);
    expect(model.signalAt('config.mode')).toBeUndefined();
  });

  it('агрегат не замораживает значение листа opaque', () => {
    const config = { mode: 'fast' };
    const model = createModel({ group: { config: opaque(config) } });

    expect(Object.isFrozen(model.$.value.group)).toBe(true);
    expect(Object.isFrozen(config)).toBe(false);
    expect(model.$.value.group.config).toBe(config);
  });

  it('поле из null: значение, записанное через opaque, — по ссылке в снимке и сравнении', () => {
    const model = createModel<{ lastError: Opaque<Error> | null }>({ lastError: null });
    const error = opaque(new Error('timeout'));

    model.lastError = error;
    model.captureInitial();
    model.lastError = new Error('timeout');
    expect(model.isDirty()).toBe(true);
    model.reset();

    expect(model.lastError).toBe(error);
    expect(model.isDirty()).toBe(false);
  });

  it('opaque возвращает само значение', () => {
    const url = endpoint();

    expect(opaque(url)).toBe(url);
  });

  it('deepEqual сравнивает значения opaque по ссылке', () => {
    const a = opaque({ x: 1 });
    const b = { x: 1 };

    expect(deepEqual(a, a)).toBe(true);
    expect(deepEqual(a, b)).toBe(false);
    expect(deepEqual(b, a)).toBe(false);
    expect(deepEqual({ x: 1 }, b)).toBe(true);
  });
});

describe('opaque — в шаблоне массива', () => {
  interface Link {
    id: number;
    target: Opaque<URL>;
  }
  const blankLink = () => ({ id: 0, target: opaque(new URL('about:blank')) });

  it('строки из обычных данных получают лист opaque по образцу шаблона', () => {
    const model = createModel({ links: arrayOf<Link>(blankLink) });
    const target = endpoint();

    model.$.links.value = [{ id: 1, target }];

    expect(model.links.at(0).target).toBe(target);
    expect(isModelContainerSignal(model.$.links[0].target)).toBe(false);
    expect(model.get().links[0].target).toBe(target);
  });

  it('push со значением и без: поле — лист', () => {
    const model = createModel({ links: arrayOf<Link>(blankLink) });
    const target = endpoint();

    model.links.push({ id: 1, target });
    model.links.push();

    expect(model.links.at(0).target).toBe(target);
    expect(model.links.at(1).target.href).toBe('about:blank');
  });

  it('строки начального значения получают лист по образцу', () => {
    const target = endpoint();
    const model = createModel({ links: arrayOf<Link>(blankLink, [{ id: 1, target }]) });

    expect(model.links.at(0).target).toBe(target);
  });

  it('запись массива без ключа сравнивает значения opaque по ссылке', () => {
    const model = createModel({ links: arrayOf<Link>(blankLink) });
    const target = endpoint();
    model.$.links.value = [{ id: 1, target }];
    const row = model.links.at(0);

    model.$.links.value = [{ id: 1, target }];
    expect(model.links.at(0)).toBe(row); // тот же состав — запись пропущена

    const other = endpoint();
    model.$.links.value = [{ id: 1, target: other }];
    expect(model.links.at(0).target).toBe(other);
  });

  it('запись массива с ключом пишет новую ссылку в прежнюю строку', () => {
    const model = createModel({ links: arrayOf<Link>(blankLink, [], { key: 'id' }) });
    model.$.links.value = [{ id: 1, target: endpoint() }];
    const row = model.links.at(0);
    const next = endpoint();

    model.$.links.value = [{ id: 1, target: next }];

    expect(model.links.at(0)).toBe(row);
    expect(row.target).toBe(next);
  });

  it('снимок и сброс массива берут значения opaque по ссылке', () => {
    const first = endpoint();
    const model = createModel({ links: arrayOf<Link>(blankLink, [{ id: 1, target: first }]) });
    const written = endpoint();

    model.links.at(0).target = written;
    expect(model.isDirty()).toBe(true);
    model.captureInitial();
    expect(model.isDirty()).toBe(false);
    model.links.at(0).target = endpoint();
    model.reset();

    expect(model.links.at(0).target).toBe(written);
  });

  it('значение null в поле opaque — лист', () => {
    const model = createModel({ links: arrayOf<Link | { id: number; target: null }>(blankLink) });

    model.$.links.value = [{ id: 1, target: null }];
    model.links.at(0).target = endpoint() as never;

    expect(model.links.at(0).target).toBeInstanceOf(URL);
  });

  it('массив целиком с пометкой — лист, а не массив модели', () => {
    const coordinates = opaque([55.75, 37.61]);
    const model = createModel({ point: coordinates });

    expect(model.point).toBe(coordinates);
    expect(isValueSignal(model.$.point)).toBe(true);
    expect(isModelContainerSignal(model.$.point)).toBe(false);
  });
});
