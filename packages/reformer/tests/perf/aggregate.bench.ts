/**
 * Время записи листа модели, на агрегат которой подписан читатель, — замер, а не проверка.
 *
 * Агрегат `model.$` (и `model.$.<группа>`, `model.$.<массив>`) — значение поддерева одним
 * объектом. Подписчик агрегата (сохранение, отмена, devtools, селектор) после каждой записи листа
 * читает его заново. Здесь — время такой записи на модели из 2 000 строк по 6 полей: сколько стоит
 * пересборка агрегата после правки одного поля и сколько — запись листа, на агрегат которого никто
 * не подписан (горячий путь ввода в форме).
 *
 * Что считается без времени — число пересобранных уровней и идентичность нетронутых поддеревьев, —
 * проверяет `tests/core/model/aggregate-sharing.test.ts`.
 *
 * Запуск из каталога пакета: `npm run bench` (`vitest bench --run`); `npm test` бенчи не запускает.
 */

import { bench, describe } from 'vitest';
import { effect } from '@preact/signals-core';
import { arrayOf, createModel } from '../../src/model/index';

interface Row {
  id: number;
  title: string;
  qty: number;
  price: number;
  note: string;
  meta: { tag: string; done: boolean };
}

const ROWS = 2_000;
const WRITES = 1_000;

const blankRow = (): Row => ({
  id: 0,
  title: '',
  qty: 0,
  price: 0,
  note: '',
  meta: { tag: '', done: false },
});
const rowsOf = (length: number): Row[] =>
  Array.from({ length }, (_, id) => ({
    id,
    title: `строка ${id}`,
    qty: id % 7,
    price: id * 3,
    note: '',
    meta: { tag: 't', done: false },
  }));
const tableModel = () =>
  createModel({
    profile: { name: 'Анна', address: { city: 'Казань', zip: '420000' } },
    items: arrayOf(blankRow, rowsOf(ROWS), { key: 'id' }),
  });

// Несколько прогонов без разогрева по времени: один прогон длится доли секунды.
const options = { iterations: 5, time: 0, warmupIterations: 1, warmupTime: 0 };

describe('агрегат модели — запись листа', () => {
  bench(
    `${WRITES} записей поля строки, подписчик на model.$ (${ROWS} строк)`,
    () => {
      const model = tableModel();
      let seen: unknown;
      const stop = effect(() => {
        seen = model.$.value;
      });
      for (let index = 0; index < WRITES; index++) {
        model.items.at(index % ROWS).qty = index;
      }
      stop();
      void seen;
    },
    options
  );

  bench(
    `${WRITES} записей поля группы, подписчик на model.$ (${ROWS} строк)`,
    () => {
      const model = tableModel();
      let seen: unknown;
      const stop = effect(() => {
        seen = model.$.value;
      });
      for (let index = 0; index < WRITES; index++) model.profile.address.city = `город ${index}`;
      stop();
      void seen;
    },
    options
  );

  bench(
    `${WRITES} записей поля строки без подписчика агрегата (${ROWS} строк)`,
    () => {
      const model = tableModel();
      for (let index = 0; index < WRITES; index++) {
        model.items.at(index % ROWS).qty = index;
      }
    },
    options
  );

  bench(
    `сборка модели из ${ROWS} строк и первое чтение model.$`,
    () => {
      void tableModel().$.value;
    },
    options
  );
});
