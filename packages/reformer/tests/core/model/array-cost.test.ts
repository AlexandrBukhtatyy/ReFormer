/**
 * Стоимость операций массива модели.
 *
 * - `push` дописывает строку в массив узлов на месте: `n` вызовов стоят O(n), а не O(n²) копий
 *   массива.
 * - `insertAt`, `removeAt`, `move`, `swap` и сверка строк по ключу пересчитывают путь только у
 *   сдвинутых строк: вставка в конец длинного массива не обходит все его строки.
 *
 * Сложность проверяется счётом, а не временем: число пересчётов пути и идентичность массива узлов
 * от машины не зависят. Замер времени — грубая страховка с порогом в разы выше ожидаемого, она ловит
 * только возврат квадратичной стоимости.
 */

import { afterEach, describe, expect, it, vi } from 'vitest';
import { arrayOf, createModel, eachLeafSignal } from '../../../src/model/index';
import { containerNodeOf } from '../../../src/model/model-signals-proxy';
import type { ModelArrayNode, ModelGroupNode } from '../../../src/model/model-nodes';

interface Row {
  id: number;
  title: string;
}

const blankRow = (): Row => ({ id: 0, title: '' });
const rowsOf = (length: number): Row[] =>
  Array.from({ length }, (_, id) => ({ id, title: `строка ${id}` }));

function arrayModel(length: number, key?: 'id') {
  const model = createModel<{ items: Row[] }>({
    items: arrayOf(blankRow, rowsOf(length), key ? { key } : undefined),
  });
  const node = containerNodeOf(model.$.items) as ModelArrayNode;
  return { model, node };
}

/** Сколько строк получили новый путь: шпион на `rebase` узла строки-группы. */
function countRebases(node: ModelArrayNode) {
  const row = node.items.peek()[0] as ModelGroupNode;
  return vi.spyOn(Object.getPrototypeOf(row) as ModelGroupNode, 'rebase');
}

/** Пути листьев строк — `items.<i>.<поле>` по их нынешнему месту. */
function expectPathsInPlace(model: ReturnType<typeof arrayModel>['model']): void {
  model.items.forEach((row, index) => {
    const paths: string[] = [];
    eachLeafSignal(row, (signal) => paths.push(signal.__path));
    expect(paths).toEqual([`items.${index}.id`, `items.${index}.title`]);
  });
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe('массив модели — push без копии массива', () => {
  it('push дописывает в тот же массив узлов и путей прежних строк не трогает', () => {
    const { model, node } = arrayModel(5);
    const nodes = node.items.peek();
    const rebase = countRebases(node);

    model.items.push({ id: 5, title: 'новая' });
    model.items.push();

    expect(node.items.peek()).toBe(nodes);
    expect(rebase).not.toHaveBeenCalled();
    expect(model.items.length).toBe(7);
    expectPathsInPlace(model);
  });

  it('подписчик состава узнаёт о каждом push, хотя массив узлов тот же', () => {
    const { model } = arrayModel(1);
    const lengths: number[] = [];
    const stop = model.$.items.subscribe((rows) => lengths.push(rows.length));

    model.items.push();
    model.items.push();
    stop();

    expect(lengths).toEqual([1, 2, 3]);
  });

  it('for…of по массиву: строка, добавленная в теле цикла, в этот обход не попадает', () => {
    const { model } = arrayModel(2);
    const seen: number[] = [];

    for (const row of model.items) {
      seen.push(row.id);
      if (seen.length === 1) model.items.push({ id: 9, title: '' });
    }

    expect(seen).toEqual([0, 1]);
    expect(model.items.length).toBe(3);
  });

  it('обход листьев: строка, добавленная обходчиком, в этот обход не попадает', () => {
    const { model } = arrayModel(2);
    const paths: string[] = [];

    eachLeafSignal(model, (signal) => {
      paths.push(signal.__path);
      if (paths.length === 1) model.items.push({ id: 9, title: '' });
    });

    expect(paths).toEqual(['items.0.id', 'items.0.title', 'items.1.id', 'items.1.title']);
  });
});

describe('массив модели — пути пересчитываются только у сдвинутых строк', () => {
  it('insertAt(k) в массив из n строк — n − k пересчётов', () => {
    const { model, node } = arrayModel(10);
    const rebase = countRebases(node);

    model.items.insertAt(7, { id: 10, title: 'вставка' });

    expect(rebase).toHaveBeenCalledTimes(3);
    expectPathsInPlace(model);
  });

  it('insertAt в конец (length) — ни одного пересчёта', () => {
    const { model, node } = arrayModel(10);
    const rebase = countRebases(node);

    model.items.insertAt(10);

    expect(rebase).not.toHaveBeenCalled();
    expectPathsInPlace(model);
  });

  it('removeAt(k) из n строк — n − k − 1 пересчётов', () => {
    const { model, node } = arrayModel(10);
    const rebase = countRebases(node);

    model.items.removeAt(6);

    expect(rebase).toHaveBeenCalledTimes(3);
    expectPathsInPlace(model);
  });

  it('move(a, b) — строки между a и b включительно', () => {
    const { model, node } = arrayModel(10);
    const rebase = countRebases(node);

    model.items.move(2, 5);
    expect(rebase).toHaveBeenCalledTimes(4);
    model.items.move(8, 6);
    expect(rebase).toHaveBeenCalledTimes(7);

    expect(model.items.map((row) => row.id)).toEqual([0, 1, 3, 4, 5, 2, 8, 6, 7, 9]);
    expectPathsInPlace(model);
  });

  it('swap — две строки', () => {
    const { model, node } = arrayModel(10);
    const rebase = countRebases(node);

    model.items.swap(1, 8);

    expect(rebase).toHaveBeenCalledTimes(2);
    expectPathsInPlace(model);
  });

  it('сверка по ключу — только строки, сменившие место; новые собраны сразу с верным путём', () => {
    const { model, node } = arrayModel(6, 'id');
    const rebase = countRebases(node);
    const rows = rowsOf(6);

    // 0 1 2 3 4 5 → 0 2 1 3 [new] 5: переставлены две строки, строка 4 заменена новой.
    model.$.items.value = [rows[0], rows[2], rows[1], rows[3], { id: 40, title: 'новая' }, rows[5]];

    expect(rebase).toHaveBeenCalledTimes(2);
    expectPathsInPlace(model);
  });
});

describe('массив модели — время операций (страховка от квадратичной стоимости)', () => {
  // Замер на рабочей машине в разработке: 50 000 push — около 0.35 с (с копией массива на каждый
  // push было около 7 с), 1 000 insertAt у конца массива из 20 000 строк — около 0.3 с (с пересчётом
  // путей всех строк — около 4.5 с). Порог — с запасом на медленный раннер под покрытием.
  const PUSHES = 50_000;
  const ROWS = 20_000;
  const INSERTS = 1_000;
  const BUDGET_MS = 2_500;

  const elapsed = (run: () => void): number => {
    const start = performance.now();
    run();
    return performance.now() - start;
  };

  it(`${PUSHES} push укладываются в бюджет`, () => {
    const { model } = arrayModel(0);

    const time = elapsed(() => {
      for (let index = 0; index < PUSHES; index++) model.items.push({ id: index, title: '' });
    });

    expect(model.items.length).toBe(PUSHES);
    expect(time).toBeLessThan(BUDGET_MS);
  });

  it(`${INSERTS} insertAt у конца массива из ${ROWS} строк укладываются в бюджет`, () => {
    const { model } = arrayModel(ROWS);

    const time = elapsed(() => {
      for (let index = 0; index < INSERTS; index++) {
        model.items.insertAt(model.items.length - 1, { id: ROWS + index, title: '' });
      }
    });

    expect(model.items.length).toBe(ROWS + INSERTS);
    expect(time).toBeLessThan(BUDGET_MS);
  });
});
