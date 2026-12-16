/**
 * Отмена в приложении: шаги по командам уровней, окно по часам приложения, гидратация.
 *
 * `coalesce: 'command'` складывает записи синхронной части одной внешней команды уровня в один шаг:
 * две команды одного тика — два шага, вложенная команда — часть внешней, запись вне команд — как
 * `'tick'`, запись после `await` внутри асинхронной команды — свой шаг, отложенная нормализация
 * правила после команды — в шаге команды. Приложение отмена получает опцией `app` либо находит
 * сама: в `setup` и `onStart` уровня, в правилах и плагине. Запись снимка при гидратации
 * (`initialState`, `app.hydrate`) в стек не попадает.
 */

import { afterEach, describe, expect, it, vi } from 'vitest';
import { batch } from '@preact/signals-core';
import { createApp } from '../../src/app/create-app';
import type { AppPlugin } from '../../src/app/types';
import type { Clock } from '../../src/levels/env';
import { defineLevel } from '../../src/levels/define-level';
import { transformValue } from '../../src/model/behaviors-value';
import { createModel } from '../../src/model/create-model';
import { modelOf } from '../../src/model/model-value-proxy';
import type { ModelGroupSignals } from '../../src/model/types';
import { createUndo, type Undo } from '../../src/undo/create-undo';
import { deferred, flushMicrotasks } from '../test-utils/async';

afterEach(() => {
  vi.restoreAllMocks();
});

interface Doc {
  title: string;
  body: string;
}

const initialModel = () => ({ doc: { title: 'Черновик', body: '' }, theme: 'light' });

/** Уровень документа: команды пишут в поддерево, отмена — над ним, создана в `setup`. */
const docLevel = defineLevel({
  id: 'test/doc@1',
  setup(ctx, options: { doc: ModelGroupSignals<Doc> }) {
    const doc = modelOf(options.doc);
    const history = createUndo(options.doc, { coalesce: 'command' });
    const rename = ctx.command('rename', (title: string) => {
      doc.title = title;
    });
    return {
      history,
      rename,
      edit: ctx.command('edit', (title: string, body: string) => {
        rename(title); // вложенная — часть внешней
        doc.body = body;
      }),
      replace: ctx.command(
        'replace',
        (title: string, body: string) => {
          doc.title = title;
          doc.body = body;
        },
        { batch: true }
      ),
      load: ctx.command('load', async (gate: Promise<string>) => {
        doc.title = 'Загрузка';
        doc.body = await gate;
      }),
      fail: ctx.command('fail', () => {
        doc.title = 'Сбой';
        throw new Error('команда');
      }),
    };
  },
});

const docApp = () =>
  createApp({
    model: initialModel(),
    levels: (model) => ({ doc: docLevel({ doc: model.$.doc }) }),
  });

describe("coalesce: 'command' — шаг на команду", () => {
  it('отмена из setup уровня находит приложение сама: две команды одного тика — два шага', () => {
    const warn = vi.spyOn(console, 'warn');
    const app = docApp();
    app.doc.rename('Отчёт');
    app.doc.edit('Итог', 'Текст');

    expect(warn).not.toHaveBeenCalled();
    expect(app.doc.history.depth.value).toBe(2);
    app.doc.history.undo();
    expect(app.model.get().doc).toEqual({ title: 'Отчёт', body: '' });
    app.doc.history.undo();
    expect(app.model.get().doc).toEqual({ title: 'Черновик', body: '' });
    app.dispose();
  });

  it('внутри внешнего batch шаги — тоже по командам, с batch: true и без', () => {
    const app = docApp();
    batch(() => {
      app.model.doc.body = 'Руками';
      app.doc.rename('Отчёт');
      app.doc.replace('Итог', 'Текст');
      app.model.doc.title = 'После';
    });

    expect(app.doc.history.depth.value).toBe(4);
    app.doc.history.undo();
    expect(app.model.get().doc).toEqual({ title: 'Итог', body: 'Текст' });
    app.doc.history.undo();
    expect(app.model.get().doc).toEqual({ title: 'Отчёт', body: 'Руками' });
    app.doc.history.undo();
    expect(app.model.get().doc).toEqual({ title: 'Черновик', body: 'Руками' });
    app.doc.history.undo();
    expect(app.model.get().doc).toEqual({ title: 'Черновик', body: '' });
    app.dispose();
  });

  it("запись вне команд того же тика — свой шаг; с 'tick' всё было бы одним", () => {
    const app = docApp();
    const byTick = createUndo(app.model.$.doc, { app });
    app.doc.rename('Отчёт');
    app.model.doc.body = 'Руками';

    expect(app.doc.history.depth.value).toBe(2);
    expect(byTick.depth.value).toBe(1);
    app.dispose();
  });

  it('асинхронная команда: синхронная часть — шаг, запись после await — свой шаг', async () => {
    const app = docApp();
    const gate = deferred<string>();
    const loading = app.doc.load(gate.promise);
    await flushMicrotasks();
    gate.resolve('С сервера');
    await loading;

    expect(app.doc.history.depth.value).toBe(2);
    app.doc.history.undo();
    expect(app.model.get().doc).toEqual({ title: 'Загрузка', body: '' });
    app.dispose();
  });

  it('запись сразу после вызова асинхронной команды, в том же такте, — уже не её шаг', async () => {
    const app = docApp();
    const gate = deferred<string>();
    const loading = app.doc.load(gate.promise);
    app.model.doc.body = 'Руками';
    app.doc.rename('Отчёт'); // и следующая команда того же такта — свой шаг

    expect(app.doc.history.depth.value).toBe(3);
    gate.resolve('С сервера');
    await loading;
    expect(app.doc.history.depth.value).toBe(4);
    app.doc.history.undo();
    app.doc.history.undo();
    expect(app.model.get().doc).toEqual({ title: 'Загрузка', body: 'Руками' });
    app.doc.history.undo();
    expect(app.model.get().doc).toEqual({ title: 'Загрузка', body: '' });
    app.dispose();
  });

  it('команда, бросившая исключение, закрывает свой шаг', () => {
    const app = docApp();
    expect(() => app.doc.fail()).toThrow('команда');
    app.model.doc.body = 'После';

    expect(app.doc.history.depth.value).toBe(2);
    app.dispose();
  });

  it('опция app: отмена вне уровня видит команды приложения', () => {
    const app = docApp();
    const history = createUndo(app.model.$.doc, { app, coalesce: 'command' });
    app.doc.rename('Раз');
    app.doc.rename('Два');

    expect(history.depth.value).toBe(2);
    history.dispose();
    app.dispose();
  });

  it('в onStart уровня, в правилах и в плагине приложение тоже находится само', () => {
    const warn = vi.spyOn(console, 'warn');
    const found: Undo[] = [];
    const watcher = defineLevel({
      id: 'test/watcher@1',
      setup(ctx, options: { doc: ModelGroupSignals<Doc> }) {
        ctx.onStart(() => {
          const history = createUndo(options.doc, { coalesce: 'command' });
          found.push(history);
          return history.dispose;
        });
        return {};
      },
    });
    const plugin: AppPlugin = {
      name: 'undo',
      setup: (app) => {
        found.push(createUndo((app.model as { $: { doc: never } }).$.doc, { coalesce: 'command' }));
      },
    };
    const app = createApp({
      model: initialModel(),
      levels: (model) => ({
        doc: docLevel({ doc: model.$.doc }),
        watcher: watcher({ doc: model.$.doc }),
      }),
      rules: (faces) => {
        found.push(createUndo(faces.model.$.doc, { coalesce: 'command' }));
      },
      plugins: [plugin],
    });
    app.doc.rename('Раз');
    app.doc.rename('Два');

    expect(warn).not.toHaveBeenCalled();
    expect(found.map((history) => history.depth.value)).toEqual([2, 2, 2]);
    app.dispose();
  });

  it('локальный уровень запущенного приложения стартует с его связью', () => {
    const warn = vi.spyOn(console, 'warn');
    let history: Undo | undefined;
    const local = defineLevel({
      id: 'test/local@1',
      setup(ctx, options: { doc: ModelGroupSignals<Doc> }) {
        ctx.onStart(() => {
          history = createUndo(options.doc, { coalesce: 'command' });
        });
        return {};
      },
    });
    const app = docApp();
    app.create(local({ doc: app.model.$.doc }));
    app.doc.rename('Раз');
    app.doc.rename('Два');

    expect(warn).not.toHaveBeenCalled();
    expect(history?.depth.value).toBe(2);
    app.dispose();
  });

  it('после сборки приложения текущей связи нет: без app — предупреждение', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const app = docApp();
    createUndo(app.model.$.doc, { coalesce: 'command' });
    expect(warn).toHaveBeenCalledTimes(1);
    app.dispose();
  });

  it('отложенная запись правила после команды — часть шага команды', async () => {
    const codeLevel = defineLevel({
      id: 'test/code@1',
      setup(ctx, options: { form: ModelGroupSignals<{ code: string }> }) {
        const form = modelOf(options.form);
        const history = createUndo(options.form, { coalesce: 'command' });
        transformValue(options.form.code, (code: string) => code.toUpperCase());
        return {
          history,
          setCode: ctx.command('setCode', (code: string) => {
            form.code = code;
          }),
        };
      },
    });
    const app = createApp({
      model: { form: { code: 'ab' } },
      levels: (model) => ({ code: codeLevel({ form: model.$.form }) }),
    });
    await flushMicrotasks();
    expect(app.model.form.code).toBe('AB'); // нормализация при создании правила — не шаг
    expect(app.code.history.depth.value).toBe(0);

    app.code.setCode('cd');
    await flushMicrotasks();
    expect(app.model.form.code).toBe('CD');
    expect(app.code.history.depth.value).toBe(1);
    app.code.history.undo();
    expect(app.model.form.code).toBe('AB');
    app.code.history.redo();
    expect(app.model.form.code).toBe('CD');
    app.dispose();
  });

  it('снятие приложения снимает отмену из setup уровня', () => {
    const app = docApp();
    app.doc.rename('Отчёт');
    const { history } = app.doc;
    app.dispose();
    expect(history.depth.value).toBe(0);
  });
});

describe('окно в мс — по часам окружения приложения', () => {
  it('запись в пределах окна сливается, за окном — новый шаг', () => {
    let time = 1_000;
    const clock: Clock = { now: () => time, setTimeout: () => () => {} };
    const app = createApp({ model: initialModel(), env: { clock } });
    const history = createUndo(app.model.$.doc, { app, coalesce: 500 });
    const doc = modelOf(app.model.$.doc);

    doc.title = 'О';
    time += 400;
    doc.title = 'От';
    time += 600;
    doc.title = 'Отчёт';

    expect(history.depth.value).toBe(2);
    history.undo();
    expect(doc.title).toBe('От');
    app.dispose();
  });
});

describe('гидратация в стек не пишет', () => {
  it('initialState: запись снимка при сборке — не шаг', () => {
    const model = createModel(initialModel());
    const history = createUndo(model.$.doc);
    const app = createApp({
      model,
      initialState: { v: 1, model: { doc: { title: 'С сервера', body: 'Текст' } } },
    });

    expect(app.model.doc.title).toBe('С сервера');
    expect(history.depth.value).toBe(0);
    app.dispose();
  });

  it('app.hydrate: перемотка — не шаг, а следующая правка отменяется к гидрированному', () => {
    const app = docApp();
    app.doc.rename('Отчёт');
    const { history } = app.doc;
    app.hydrate({ v: 1, model: { doc: { title: 'Перемотка', body: 'Снимок' } } });

    expect(history.depth.value).toBe(1);
    app.doc.rename('После');
    history.undo();
    expect(app.model.get().doc).toEqual({ title: 'Перемотка', body: 'Снимок' });
    app.dispose();
  });

  it('app.hydrate стек не трогает: отмена ведёт к состоянию до прошлого шага, снимок — в возврат', () => {
    const app = docApp();
    const { history } = app.doc;
    app.doc.rename('Отчёт');
    app.hydrate({ v: 1, model: { doc: { title: 'Перемотка', body: 'Снимок' } } });

    history.undo();
    expect(app.model.get().doc).toEqual({ title: 'Черновик', body: '' });
    history.redo();
    expect(app.model.get().doc).toEqual({ title: 'Перемотка', body: 'Снимок' });
    app.dispose();
  });

  it('плагин чистит стек по событию hydrate: шаги до перемотки к снимку не относятся', () => {
    let history: Undo | undefined;
    const undoPlugin: AppPlugin = {
      name: 'undo',
      setup(app, on) {
        const undo = createUndo((app.model as { $: { doc: never } }).$.doc);
        history = undo;
        const off = on((event) => {
          if (event.type === 'hydrate') undo.clear();
        });
        return () => {
          off();
          undo.dispose();
        };
      },
    };
    const app = createApp({ model: initialModel(), plugins: [undoPlugin] });
    app.model.doc.title = 'Отчёт';
    expect(history?.canUndo.value).toBe(true);
    app.hydrate({ v: 1, model: { doc: { title: 'Перемотка', body: 'Снимок' } } });

    expect(history?.canUndo.value).toBe(false);
    expect(history?.canRedo.value).toBe(false);
    app.dispose();
  });
});
