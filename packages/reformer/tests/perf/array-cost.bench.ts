/**
 * Время операций массива модели — замер, а не проверка.
 *
 * Сложность `push`, `insertAt`, `removeAt`, `move` и `swap` проверяет счётом
 * `tests/core/model/array-cost.test.ts`: число пересчётов пути и идентичность массива узлов от машины
 * не зависят. Здесь — время тех же операций на больших массивах, чтобы увидеть возврат квадратичной
 * стоимости глазами: порог времени в тестах под покрытием и на медленном раннере падал бы случайно.
 *
 * Запуск из каталога пакета: `npm run bench` (`vitest bench --run`); `npm test` бенчи не запускает.
 *
 * Замер на рабочей машине в разработке: 50 000 `push` — около 0.18 с (с копией массива на каждый
 * `push` было около 7 с), 1 000 `insertAt` у конца массива из 20 000 строк — около 0.2 с сверх сборки
 * массива, сама сборка — около 0.07 с (с пересчётом путей всех строк было около 4.5 с).
 */

import { bench, describe } from 'vitest';
import { arrayOf, createModel } from '../../src/model/index';

interface Row {
  id: number;
  title: string;
}

const PUSHES = 50_000;
const ROWS = 20_000;
const INSERTS = 1_000;

const blankRow = (): Row => ({ id: 0, title: '' });
const rowsOf = (length: number): Row[] =>
  Array.from({ length }, (_, id) => ({ id, title: `строка ${id}` }));
const arrayModel = (length: number) =>
  createModel<{ items: Row[] }>({ items: arrayOf(blankRow, rowsOf(length)) });

// Несколько прогонов без разогрева по времени: один прогон длится доли секунды.
const options = { iterations: 3, time: 0, warmupIterations: 1, warmupTime: 0 };

describe('массив модели — время операций', () => {
  bench(
    `${PUSHES} push в пустой массив`,
    () => {
      const model = arrayModel(0);
      for (let index = 0; index < PUSHES; index++) model.items.push({ id: index, title: '' });
    },
    options
  );

  bench(
    `сборка массива из ${ROWS} строк — база для insertAt`,
    () => {
      arrayModel(ROWS);
    },
    options
  );

  bench(
    `сборка массива из ${ROWS} строк и ${INSERTS} insertAt у его конца`,
    () => {
      const model = arrayModel(ROWS);
      for (let index = 0; index < INSERTS; index++) {
        model.items.insertAt(model.items.length - 1, { id: ROWS + index, title: '' });
      }
    },
    options
  );
});
