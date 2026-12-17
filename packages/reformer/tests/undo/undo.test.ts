/**
 * Отмена правок поддерева модели — стек снимков без приложения.
 *
 * Шаг хранит значение агрегата поддерева до правки; отмена записывает его обратно, возврат —
 * значение после. Здесь: шаги, возврат и его обрезка новой записью, глубина, транзакция, граница
 * схлопывания, пауза, схлопывание по тику и по окну времени, восстановление массива с ключом строки
 * (узлы строк те же), производные поля, отложенные реакции правил в шаге правки, запись внутри
 * `batch`, снятие и ошибки опций. Команды и гидратация приложения — в `undo-app.test.ts`.
 */

import { afterEach, describe, expect, it, vi } from 'vitest';
import { batch, effect, signal } from '@preact/signals-core';
import {
  computeFrom,
  resetWhen,
  syncFields,
  transformValue,
  watchField,
} from '../../src/model/behaviors-value';
import { createModel } from '../../src/model/create-model';
import { arrayOf, nullable } from '../../src/model/model-nodes';
import { modelOf } from '../../src/model/model-value-proxy';
import { createScope } from '../../src/model/scope';
import { createUndo } from '../../src/undo/create-undo';
import { flushMicrotasks, useFakeClock } from '../test-utils/async';

afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
});

interface Row {
  id: string;
  text: string;
}
const blankRow = (): Row => ({ id: '', text: '' });

const documentModel = () =>
  createModel({
    doc: { title: 'Черновик', body: '' },
    theme: 'light',
  });

describe('createUndo — шаги, возврат, глубина', () => {
  it('каждый тик с записью — шаг; отмена возвращает поддерево шаг за шагом', async () => {
    const model = documentModel();
    const history = createUndo(model.$.doc);
    expect(history.canUndo.value).toBe(false);
    expect(history.depth.value).toBe(0);

    model.doc.title = 'Отчёт';
    await flushMicrotasks();
    model.doc.body = 'Текст';
    await flushMicrotasks();

    expect(history.depth.value).toBe(2);
    expect(history.canUndo.value).toBe(true);
    expect(history.undo()).toBe(true);
    expect(model.get().doc).toEqual({ title: 'Отчёт', body: '' });
    expect(history.undo()).toBe(true);
    expect(model.get().doc).toEqual({ title: 'Черновик', body: '' });
    expect(history.undo()).toBe(false);
    expect(history.canUndo.value).toBe(false);
  });

  it('правки вне поддерева шагов не дают', async () => {
    const model = documentModel();
    const history = createUndo(model.$.doc);
    model.theme = 'dark';
    await flushMicrotasks();
    expect(history.depth.value).toBe(0);
  });

  it('возврат после отмены — и снова отмена; без отменённого возврата нет', async () => {
    const model = documentModel();
    const history = createUndo(model.$.doc);
    expect(history.redo()).toBe(false);

    model.doc.title = 'Отчёт';
    await flushMicrotasks();
    history.undo();
    expect(history.canRedo.value).toBe(true);
    expect(history.redo()).toBe(true);
    expect(model.doc.title).toBe('Отчёт');
    expect(history.canRedo.value).toBe(false);
    expect(history.depth.value).toBe(1);

    history.undo();
    expect(model.doc.title).toBe('Черновик');
  });

  it('новая запись после отмены обрезает возврат', async () => {
    const model = documentModel();
    const history = createUndo(model.$.doc);
    model.doc.title = 'Отчёт';
    await flushMicrotasks();
    history.undo();
    expect(history.canRedo.value).toBe(true);

    model.doc.body = 'Другое';
    await flushMicrotasks();
    expect(history.canRedo.value).toBe(false);
    expect(history.redo()).toBe(false);
    expect(history.depth.value).toBe(1);
  });

  it('limit: самые старые шаги вытесняются', async () => {
    const model = documentModel();
    const history = createUndo(model.$.doc, { limit: 2 });
    for (const title of ['один', 'два', 'три']) {
      model.doc.title = title;
      await flushMicrotasks();
    }
    expect(history.depth.value).toBe(2);
    history.undo();
    history.undo();
    expect(model.doc.title).toBe('один');
    expect(history.undo()).toBe(false);
  });

  it('clear — отменять и возвращать нечего', async () => {
    const model = documentModel();
    const history = createUndo(model.$.doc);
    model.doc.title = 'Отчёт';
    await flushMicrotasks();
    model.doc.title = 'Итог';
    await flushMicrotasks();
    history.undo();
    history.clear();
    expect(history.depth.value).toBe(0);
    expect(history.canUndo.value).toBe(false);
    expect(history.canRedo.value).toBe(false);
    expect(history.undo()).toBe(false);
    expect(history.redo()).toBe(false);
  });

  it('canUndo, canRedo и depth — только для чтения', () => {
    const history = createUndo(documentModel().$.doc);
    expect(() => ((history.depth as { value: number }).value = 5)).toThrow(TypeError);
    expect(() => ((history.canRedo as { value: boolean }).value = true)).toThrow(TypeError);
    expect(() => ((history.canUndo as { value: boolean }).value = true)).toThrow();
  });
});

describe('createUndo — схлопывание', () => {
  it("'tick' (по умолчанию): записи одного тика — один шаг", async () => {
    const model = documentModel();
    const history = createUndo(model.$.doc);
    model.doc.title = 'Отчёт';
    model.doc.body = 'Текст';
    await flushMicrotasks();
    model.doc.body = 'Текст 2';
    await flushMicrotasks();

    expect(history.depth.value).toBe(2);
    history.undo();
    expect(model.get().doc).toEqual({ title: 'Отчёт', body: 'Текст' });
    history.undo();
    expect(model.get().doc).toEqual({ title: 'Черновик', body: '' });
  });

  it('breakMerge: следующая запись того же тика — новый шаг', () => {
    const model = documentModel();
    const history = createUndo(model.$.doc);
    history.breakMerge(); // пустой стек — ничего не делает
    model.doc.title = 'Отчёт';
    history.breakMerge();
    model.doc.body = 'Текст';
    model.doc.body = 'Текст 2';

    expect(history.depth.value).toBe(2);
    history.undo();
    expect(model.get().doc).toEqual({ title: 'Отчёт', body: '' });
  });

  it('breakMerge внутри внешнего batch — тоже граница шага', () => {
    const model = documentModel();
    const history = createUndo(model.$.doc);
    batch(() => {
      model.doc.title = 'Отчёт';
      history.breakMerge();
      model.doc.body = 'Текст';
    });

    expect(history.depth.value).toBe(2);
    history.undo();
    expect(model.get().doc).toEqual({ title: 'Отчёт', body: '' });
  });

  it('после отмены запись того же тика не сливается с прежним шагом', () => {
    const model = documentModel();
    const history = createUndo(model.$.doc);
    model.doc.title = 'Отчёт';
    history.breakMerge();
    model.doc.body = 'Текст';
    history.undo();
    model.doc.body = 'Другое';

    expect(history.depth.value).toBe(2);
    history.undo();
    expect(model.get().doc).toEqual({ title: 'Отчёт', body: '' });
  });

  it('окно в мс: запись ближе окна к предыдущей сливается с ней, окно скользит', () => {
    useFakeClock(0);
    const model = documentModel();
    const history = createUndo(model.$.doc, { coalesce: 300 });
    model.doc.title = 'О';
    vi.advanceTimersByTime(200);
    model.doc.title = 'От';
    vi.advanceTimersByTime(200);
    model.doc.title = 'Отч'; // 200 мс после предыдущей — тот же шаг, хотя от первой 400
    vi.advanceTimersByTime(300);
    model.doc.title = 'Отчёт'; // ровно окно — новый шаг

    expect(history.depth.value).toBe(2);
    history.undo();
    expect(model.doc.title).toBe('Отч');
    history.undo();
    expect(model.doc.title).toBe('Черновик');
  });

  it('транзакция — один шаг, не сливается с соседними записями того же тика', () => {
    const model = documentModel();
    const history = createUndo(model.$.doc);
    model.doc.title = 'До';
    const result = history.transaction(() => {
      model.doc.title = 'Внутри';
      history.transaction(() => {
        model.doc.body = 'Вложенная';
      });
      return 42;
    });
    model.doc.body = 'После';

    expect(result).toBe(42);
    expect(history.depth.value).toBe(3);
    history.undo();
    expect(model.get().doc).toEqual({ title: 'Внутри', body: 'Вложенная' });
    history.undo();
    expect(model.get().doc).toEqual({ title: 'До', body: '' });
  });

  it('транзакция внутри внешнего batch — свой шаг, не слитый с записями batch до и после', () => {
    const model = documentModel();
    const history = createUndo(model.$.doc);
    batch(() => {
      model.doc.title = 'До';
      history.transaction(() => {
        model.doc.body = 'Внутри';
      });
      model.doc.body = 'После';
    });

    expect(history.depth.value).toBe(3);
    history.undo();
    expect(model.get().doc).toEqual({ title: 'До', body: 'Внутри' });
    history.undo();
    expect(model.get().doc).toEqual({ title: 'До', body: '' });
    history.undo();
    expect(model.get().doc).toEqual({ title: 'Черновик', body: '' });
  });

  it('транзакция с окном по времени — тоже один шаг, а исключение проходит наружу', () => {
    useFakeClock(0);
    const model = documentModel();
    const history = createUndo(model.$.doc, { coalesce: 1000 });
    model.doc.title = 'До';
    expect(() =>
      history.transaction(() => {
        model.doc.title = 'Внутри';
        throw new Error('сбой');
      })
    ).toThrow('сбой');
    model.doc.body = 'После'; // окно открыто, но шаг транзакции закрыт

    expect(history.depth.value).toBe(3);
  });
});

describe('createUndo — пауза', () => {
  it('правки на паузе не записываются; следующий шаг вернёт к состоянию возобновления', async () => {
    const model = documentModel();
    const history = createUndo(model.$.doc);
    history.pause();
    history.pause();
    model.doc.title = 'Загружено';
    history.resume();
    model.doc.body = 'Всё ещё пауза';
    history.resume();
    history.resume(); // лишний — ничего не делает
    await flushMicrotasks();
    expect(history.depth.value).toBe(0);

    model.doc.body = 'Правка';
    history.undo();
    expect(model.get().doc).toEqual({ title: 'Загружено', body: 'Всё ещё пауза' });
  });

  it('пауза внутри batch: правки до возобновления в шаг не попадают, правки до паузы — шаг', () => {
    const model = documentModel();
    const history = createUndo(model.$.doc);
    batch(() => {
      history.pause();
      model.doc.title = 'Служебное';
      history.resume();
    });
    expect(history.depth.value).toBe(0);

    batch(() => {
      model.doc.body = 'Правка';
      history.pause();
      model.doc.title = 'Служебное 2';
      history.resume();
    });
    expect(history.depth.value).toBe(1);
  });

  it('отмена и возврат работают и на паузе', async () => {
    const model = documentModel();
    const history = createUndo(model.$.doc);
    model.doc.title = 'Отчёт';
    await flushMicrotasks();
    history.pause();
    expect(history.undo()).toBe(true);
    expect(history.redo()).toBe(true);
    expect(model.doc.title).toBe('Отчёт');
  });
});

describe('createUndo — восстановление', () => {
  it('массив с ключом: строки, которые шаг не трогал, — прежние узлы', async () => {
    const model = createModel({
      rows: arrayOf(
        blankRow,
        [
          { id: 'a', text: 'A' },
          { id: 'b', text: 'B' },
        ],
        { key: 'id' }
      ),
    });
    const history = createUndo(model.$.rows);
    const rowA = model.rows.at(0);
    const rowB = model.rows.at(1);
    const textB = model.$.rows[1]!.text;

    model.rows.at(0).text = 'A2';
    await flushMicrotasks();
    model.rows.removeAt(0);
    await flushMicrotasks();
    model.rows.push({ id: 'c', text: 'C' });
    await flushMicrotasks();

    history.undo(); // убрать c
    history.undo(); // вернуть a
    expect(model.get().rows).toEqual([
      { id: 'a', text: 'A2' },
      { id: 'b', text: 'B' },
    ]);
    expect(model.rows.at(1)).toBe(rowB);
    expect(model.$.rows[1]!.text).toBe(textB);

    history.undo(); // текст a
    expect(model.rows.at(0).text).toBe('A');
    expect(model.rows.at(1)).toBe(rowB);

    history.redo();
    const restoredA = model.rows.at(0);
    history.undo();
    expect(model.rows.at(0)).toBe(restoredA); // правка поля строки — тот же узел
    expect(rowA).not.toBe(restoredA); // снятая строка собрана заново
  });

  it('производное поле не пишется, а пересчитывается', async () => {
    const model = createModel({ order: { price: 10, qty: 2, total: 0 } });
    const stop = computeFrom(
      [model.$.order.price, model.$.order.qty],
      model.$.order.total,
      (price: number, qty: number) => price * qty
    );
    const history = createUndo(model.$.order);
    await flushMicrotasks();
    history.clear();

    model.order.qty = 5;
    await flushMicrotasks();
    expect(model.order.total).toBe(50);
    history.undo();
    expect(model.order.qty).toBe(2);
    expect(model.order.total).toBe(20);
    stop();
  });

  it('вся модель, лист, поле nullable и обычный сигнал', async () => {
    const model = createModel({
      user: nullable(() => ({ name: '' })),
      title: 'А',
    });
    const whole = createUndo(model.$);
    const leaf = createUndo(model.$.title);
    const user = createUndo(model.$.user);
    const own = signal(1);
    const plain = createUndo(own);

    model.user = { name: 'Анна' };
    model.title = 'Б';
    own.value = 2;
    await flushMicrotasks();

    user.undo();
    expect(model.user).toBeNull();
    leaf.undo();
    expect(model.title).toBe('А');
    plain.undo();
    expect(own.value).toBe(1);
    user.redo();
    expect(modelOf(model.$.user).name).toBe('Анна');
    // Отмены соседей — правки модели одного тика: для отмены всей модели это один шаг.
    expect(whole.depth.value).toBe(2);
    whole.undo();
    expect(model.get()).toEqual({ user: { name: 'Анна' }, title: 'Б' });
    whole.undo();
    expect(model.get()).toEqual({ user: null, title: 'А' });
  });

  it('отложенные записи правил модели: до отмены входят в шаг, от восстановления — в него же', async () => {
    const model = createModel({ form: { code: 'ab', copy: 'ab' } });
    // Отложенная реакция: нормализация на микротаске.
    const stop = transformValue(model.$.form.code, (code: string) => code.toUpperCase());
    await flushMicrotasks();
    const history = createUndo(model.$.form);
    history.clear();

    model.form.code = 'cd'; // нормализация ещё не выполнена — восстановление выполнит её сразу
    expect(history.undo()).toBe(true);
    expect(model.form.code).toBe('AB');
    expect(history.canRedo.value).toBe(true);
    await flushMicrotasks();
    expect(history.canRedo.value).toBe(true); // новых шагов микротаск не принёс
    stop(); // правила нет — возврат пишет снимок, и нормализация в нём уже есть
    history.redo();
    expect(model.form.code).toBe('CD');
  });

  it('отложенная запись правила после правки — часть её шага, кто бы ни был создан первым', async () => {
    const upper = (code: string): string => code.toUpperCase();
    for (const undoFirst of [true, false]) {
      const model = createModel({ form: { code: 'AB' } });
      const stopBefore = undoFirst ? undefined : transformValue(model.$.form.code, upper);
      const history = createUndo(model.$.form);
      const stop = stopBefore ?? transformValue(model.$.form.code, upper);
      await flushMicrotasks();

      model.form.code = 'cd';
      await flushMicrotasks();
      expect(model.form.code).toBe('CD');
      expect(history.depth.value).toBe(1);
      history.undo(); // первая же отмена видна
      expect(model.form.code).toBe('AB');
      expect(history.canUndo.value).toBe(false);
      history.redo();
      expect(model.form.code).toBe('CD');
      stop();
    }
  });

  it('восстановление, которое правило нормализует, нормализовано до возврата из undo; возврат цел', async () => {
    const model = createModel({ form: { code: 'ab' } });
    let upper = false;
    const stop = transformValue(model.$.form.code, (code: string) =>
      upper ? code.toUpperCase() : code
    );
    const history = createUndo(model.$.form);
    model.form.code = 'cd';
    await flushMicrotasks();
    upper = true; // настройка сменилась: значения из стека правило теперь нормализует

    expect(history.undo()).toBe(true);
    expect(model.form.code).toBe('AB'); // уже нормализовано — не на микрозадаче
    await flushMicrotasks();
    expect(history.depth.value).toBe(0);
    expect(history.canRedo.value).toBe(true); // нормализация восстановления — не новый шаг
    history.redo();
    expect(model.form.code).toBe('CD');
    stop();
  });

  it('цепочка правил (копия и нормализация копии) — тоже часть шага правки', async () => {
    const model = createModel({ form: { source: '', copy: '' } });
    const history = createUndo(model.$.form);
    const stopSync = syncFields(model.$.form.source, model.$.form.copy);
    const stopUpper = transformValue(model.$.form.copy, (copy: string) => copy.toUpperCase());
    await flushMicrotasks();

    model.form.source = 'ab';
    await flushMicrotasks(10);
    expect(model.get().form).toEqual({ source: 'AB', copy: 'AB' });
    expect(history.depth.value).toBe(1);
    history.undo();
    expect(model.get().form).toEqual({ source: '', copy: '' });
    stopSync();
    stopUpper();
  });

  it('нормализация правила, созданного в тике отмены, и реакция на правку на паузе — не шаги', async () => {
    const model = createModel({ form: { code: 'ab' } });
    const history = createUndo(model.$.form);
    const stop = transformValue(model.$.form.code, (code: string) => code.toUpperCase());
    await flushMicrotasks();
    expect(model.form.code).toBe('AB');
    expect(history.depth.value).toBe(0);

    history.pause();
    model.form.code = 'загрузка';
    history.resume();
    await flushMicrotasks();
    expect(model.form.code).toBe('ЗАГРУЗКА');
    expect(history.depth.value).toBe(0);
    stop();
  });

  it('правило-реакция на восстановление срабатывает, как на любую запись, и шагом не становится', async () => {
    const model = createModel({ address: { country: 'RU', city: 'Казань' } });
    const stop = watchField(model.$.address.country, () => {
      model.address.city = '';
    });
    const history = createUndo(model.$.address);
    model.address.country = 'KZ';
    await flushMicrotasks();
    expect(model.address.city).toBe('');

    history.undo();
    expect(model.address.country).toBe('RU');
    expect(model.address.city).toBe(''); // сброс сработал и на отмену
    expect(history.canRedo.value).toBe(true);
    stop();
  });

  it('отмена внутри batch: незамеченная запись становится шагом и отменяется', () => {
    const model = documentModel();
    const history = createUndo(model.$.doc);
    batch(() => {
      model.doc.title = 'В batch';
      expect(history.undo()).toBe(true);
      expect(model.doc.title).toBe('Черновик');
      model.doc.body = 'После отмены';
    });
    expect(history.canRedo.value).toBe(false);
    expect(history.depth.value).toBe(1);
    history.undo();
    expect(model.get().doc).toEqual({ title: 'Черновик', body: '' });
  });
});

describe('createUndo — снятие', () => {
  it('dispose: правки больше не записываются, стек пуст', async () => {
    const model = documentModel();
    const history = createUndo(model.$.doc);
    model.doc.title = 'Отчёт';
    await flushMicrotasks();
    history.dispose();
    expect(history.depth.value).toBe(0);
    model.doc.title = 'Итог';
    await flushMicrotasks();
    expect(history.depth.value).toBe(0);
    expect(history.undo()).toBe(false); // правку после снятия не отменяет
    expect(model.doc.title).toBe('Итог');
    batch(() => {
      model.doc.body = 'В batch';
      history.transaction(() => (model.doc.title = 'В транзакции'));
      history.breakMerge();
    });
    expect(history.depth.value).toBe(0); // границы шагов снятой отмены ничего не записывают
    history.dispose();
  });

  it('создана в области — снимается вместе с ней', async () => {
    const model = documentModel();
    const scope = createScope();
    const history = scope.run(() => createUndo(model.$.doc));
    model.doc.title = 'Отчёт';
    await flushMicrotasks();
    scope.dispose();
    expect(history.depth.value).toBe(0);
    model.doc.title = 'Итог';
    expect(history.depth.value).toBe(0);
  });

  it('создана в снятой области — снята сразу', () => {
    const model = documentModel();
    const scope = createScope();
    scope.dispose();
    const history = scope.run(() => createUndo(model.$.doc));
    model.doc.title = 'Отчёт';
    expect(history.depth.value).toBe(0);
  });
});

describe('createUndo — ошибки опций', () => {
  it('target — не ручка и не сигнал: TypeError с подсказкой, в production — коротко', () => {
    const model = documentModel();
    expect(() => createUndo(model.doc as never)).toThrow(/model\.\$\.<группа>/);
    vi.stubEnv('NODE_ENV', 'production');
    expect(() => createUndo({} as never)).toThrow(/^\[@reformer\/core\] createUndo: target$/);
  });

  it('app — не приложение: TypeError, в production — коротко', () => {
    const model = documentModel();
    expect(() => createUndo(model.$.doc, { app: {} })).toThrow(/не приложение createApp/);
    vi.stubEnv('NODE_ENV', 'production');
    expect(() => createUndo(model.$.doc, { app: {} })).toThrow(
      /^\[@reformer\/core\] createUndo: app$/
    );
  });

  it('limit меньше 1 или не число: RangeError, в production — коротко; Infinity — без предела', () => {
    const model = documentModel();
    for (const limit of [Number.NaN, -1, 0]) {
      expect(() => createUndo(model.$.doc, { limit })).toThrow(RangeError);
    }
    expect(() => createUndo(model.$.doc, { limit: -1 })).toThrow(/-1: нужно число шагов/);
    expect(createUndo(model.$.doc, { limit: Infinity }).depth.value).toBe(0);
    vi.stubEnv('NODE_ENV', 'production');
    expect(() => createUndo(model.$.doc, { limit: Number.NaN })).toThrow(
      /^\[@reformer\/core\] createUndo: limit$/
    );
  });

  it('undo внутри effect: предупреждение в разработке; записи правил эффект не подписывают', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const model = documentModel();
    const history = createUndo(model.$.doc);
    // Отложенная запись правила читает title через .value — в чужом эффекте она бы его подписала.
    const stopReset = resetWhen(model.$.doc.body, () => model.doc.title === 'Сброс', {
      resetValue: '',
    });
    await flushMicrotasks();
    model.doc.title = 'Отчёт';
    const trigger = signal(0);
    let runs = 0;
    const stop = effect(() => {
      void trigger.value;
      if (++runs > 1) history.undo();
    });
    trigger.value = 1;

    expect(model.doc.title).toBe('Черновик');
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('внутри effect или computed'));
    model.doc.title = 'Ещё';
    expect(runs).toBe(2); // эффект на поддерево не подписан

    warn.mockClear();
    history.undo(); // вне эффекта — без предупреждения
    expect(warn).not.toHaveBeenCalled();
    vi.stubEnv('NODE_ENV', 'production');
    trigger.value = 2; // снова внутри эффекта, но в production — молча
    expect(runs).toBe(3);
    expect(warn).not.toHaveBeenCalled();
    stop();
    stopReset();
  });

  it("'command' без приложения: предупреждение в разработке, шаги — как 'tick'", () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const model = documentModel();
    const history = createUndo(model.$.doc, { coalesce: 'command' });
    expect(warn).toHaveBeenCalledWith(expect.stringContaining("coalesce 'command' без приложения"));
    model.doc.title = 'Отчёт';
    model.doc.body = 'Текст';
    expect(history.depth.value).toBe(1);

    warn.mockClear();
    vi.stubEnv('NODE_ENV', 'production');
    createUndo(model.$.doc, { coalesce: 'command' });
    expect(warn).not.toHaveBeenCalled();
  });
});
