/**
 * Отмена на поддереве из 1 000 листьев — замер, а не проверка.
 *
 * Шаг отмены — ссылка на прежний агрегат поддерева: запись листа пересобирает только уровни на
 * пути к нему (структурный шаринг), поэтому снимок стоит O(глубины), а не O(листьев). Отмена и
 * возврат записывают снимок обратно в поддерево: массив с ключом сверяет строки по ключу и пишет
 * только отличающиеся листья, но обходит все строки — O(листьев). Порог, после которого отмену
 * советуют только для поддеревьев, — 2 мс на снимок или восстановление 1 000 листьев.
 *
 * Здесь: модель из 100 строк по 10 полей с ключом строки и отмена над массивом строк.
 * - запись листа с отменой (снимок и шаг) — против записи без отмены;
 * - отмена и возврат шага, который правил один лист;
 * - отмена и возврат шага, который заменил все строки (загрузка с сервера).
 *
 * Запуск из каталога пакета: `npm run bench` (`vitest bench --run`); `npm test` бенчи не запускает.
 */

import { bench, describe } from 'vitest';
import { arrayOf, createModel } from '../../src/model/index';
import { createUndo } from '../../src/undo/index';

interface Row {
  id: number;
  a: string;
  b: string;
  c: string;
  d: number;
  e: number;
  f: number;
  g: boolean;
  h: boolean;
  note: string;
}

const ROWS = 100;
const OPERATIONS = 100;

const blankRow = (): Row => ({
  id: 0,
  a: '',
  b: '',
  c: '',
  d: 0,
  e: 0,
  f: 0,
  g: false,
  h: false,
  note: '',
});
const rowsOf = (salt: string): Row[] =>
  Array.from({ length: ROWS }, (_, id) => ({
    id,
    a: `a${id}${salt}`,
    b: `b${id}`,
    c: `c${id}`,
    d: id,
    e: id * 2,
    f: id * 3,
    g: id % 2 === 0,
    h: false,
    note: salt,
  }));
const tableModel = () => createModel({ rows: arrayOf(blankRow, rowsOf(''), { key: 'id' }) });

const options = { iterations: 20, time: 0, warmupIterations: 2, warmupTime: 0 };

describe(`отмена — ${ROWS} строк по 10 полей (1 000 листьев), ${OPERATIONS} операций на прогон`, () => {
  const plain = tableModel();
  bench(
    'запись листа без отмены',
    () => {
      for (let index = 0; index < OPERATIONS; index++) plain.rows.at(index % ROWS).d = index;
    },
    options
  );

  const tracked = tableModel();
  const trackedHistory = createUndo(tracked.$.rows, { limit: 100 });
  bench(
    'запись листа с отменой: снимок и шаг',
    () => {
      for (let index = 0; index < OPERATIONS; index++) {
        tracked.rows.at(index % ROWS).d = index;
        trackedHistory.breakMerge();
      }
    },
    options
  );

  const leafModel = tableModel();
  const leafHistory = createUndo(leafModel.$.rows);
  leafModel.rows.at(50).note = 'правка';
  bench(
    'отмена и возврат шага с одним листом',
    () => {
      for (let index = 0; index < OPERATIONS; index++) {
        leafHistory.undo();
        leafHistory.redo();
      }
    },
    options
  );

  const reloadModel = tableModel();
  const reloadHistory = createUndo(reloadModel.$.rows);
  reloadModel.$.rows.value = rowsOf('-сервер');
  bench(
    'отмена и возврат шага, заменившего все строки',
    () => {
      for (let index = 0; index < OPERATIONS; index++) {
        reloadHistory.undo();
        reloadHistory.redo();
      }
    },
    options
  );
});
