/**
 * Модель как общее состояние: форма над её частью и несколько форм над одной моделью.
 *
 * Модель от формы не зависит — в ней держат данные всего приложения, а форма собирается над её
 * частью (`createForm({ model: app.user })`). Над одной моделью бывает и несколько форм. Каждая
 * сборка обязана работать со СВОИМИ нодами: проверка кладёт замечания в них, поведение выключает
 * их, рендерер находит их, — хотя у ручки модели нод несколько, а общий реестр помнит последнюю.
 */

import { describe, it, expect, vi } from 'vitest';
import { batch } from '@preact/signals-core';
import { tick } from '../test-utils/async';
import { collectUntilReleased } from '../test-utils/gc';
import { issueCodes } from '../test-utils/issues';
import { arrayOf, createModel } from '../../src/model';
import type { FormModel } from '../../src/model/types';
import { createForm } from '../../src/form/form-bundle';
import { applyEach, defineFormBehavior, enableWhen } from '../../src/form/behaviors';
import { defineValidation, validate } from '../../src/form/validation';
import { required } from '../../src/form/validators';
import { getNodeForSignal, registerSignalNode } from '../../src/form/signal-node-registry';

interface User {
  name: string;
  email: string;
  nickname: string;
}
interface Phone {
  number: string;
  primary: boolean;
}
interface App {
  user: User;
  phones: Phone[];
  theme: 'light' | 'dark';
}

const blankPhone = (): Phone => ({ number: '', primary: false });

const createApp = () =>
  createModel<App>({
    user: { name: '', email: '', nickname: '' },
    phones: arrayOf(blankPhone, [{ number: '', primary: true }]),
    theme: 'light',
  });

const userRules = defineValidation<User>(({ model }) => {
  validate(model.$.email, [required()]);
});

const appRules = defineValidation<App>(({ model }) => {
  validate(model.$.user.email, [required()]);
});

describe('форма над частью модели приложения', () => {
  it('проверка ставит замечания полям формы, а не отбрасывает их', async () => {
    const app = createApp();
    const profile = createForm<User>({ model: app.user, validation: userRules });

    const result = await profile.validate();

    expect(result.status).toBe('invalid');
    expect(issueCodes(profile.form.email)).toEqual(['required']);
    expect(profile.form.valid.value).toBe(false);
  });

  it('поле, которое выключило поведение формы, в проверке не участвует', async () => {
    const app = createApp();
    const profile = createForm<User>({
      model: app.user,
      validation: userRules,
      behavior: defineFormBehavior<User>(({ model }) => {
        enableWhen(model.$.email, () => model.name !== 'гость');
      }),
    });

    app.user.name = 'гость';
    const result = await profile.validate();

    expect(profile.form.email.disabled.value).toBe(true);
    expect(result.status).toBe('valid');
    expect(profile.form.email.issues.value).toEqual([]);
  });

  it('правило на корень формы ставит замечание самой форме', async () => {
    const app = createApp();
    const sameAsName = defineValidation<User>(({ model }) => {
      validate(model.$ as never, [
        (user: User) => (user.name !== '' && user.name === user.email ? { code: 'same' } : null),
      ]);
    });
    const profile = createForm<User>({ model: app.user, validation: sameAsName });
    app.user.name = 'neo';
    app.user.email = 'neo';

    const result = await profile.validate();

    expect(result.status).toBe('invalid');
    expect(profile.form.ownIssues.value.map((issue) => issue.code)).toEqual(['same']);
  });

  it('правило на поле вне модели формы в её проверке не участвует', async () => {
    const app = createApp();
    // Правило замыкает чужую ручку: у формы над app.user нет ноды, где показать замечание.
    const withTheme = defineValidation<User>(() => {
      validate(app.$.theme, [(theme) => (theme === 'light' ? { code: 'theme' } : null)]);
    });
    const profile = createForm<User>({ model: app.user, validation: withTheme });

    expect((await profile.validate()).status).toBe('valid');
  });

  it('отправка с нарушенным правилом не зовёт обработчик', async () => {
    const app = createApp();
    const profile = createForm<User>({ model: app.user, validation: userRules });
    const handler = vi.fn();

    const outcome = await profile.submission.submit(handler);

    expect(outcome.status).toBe('invalid');
    expect(handler).not.toHaveBeenCalled();
  });

  it('ввод в поле формы виден всем, кто читает модель приложения', async () => {
    const app = createApp();
    const profile = createForm<User>({ model: app.user, validation: userRules });

    profile.form.email.setValue('neo@zion.io');

    expect(app.user.email).toBe('neo@zion.io');
    expect((await profile.validate()).status).toBe('valid');
  });
});

describe('правило на корень модели', () => {
  it('у формы над всей моделью замечание правила на корень ложится на саму форму', async () => {
    const sameAsName = defineValidation<User>(({ model }) => {
      validate(model.$ as never, [
        (user: User) => (user.name !== '' && user.name === user.email ? { code: 'same' } : null),
      ]);
    });
    const bundle = createForm<User>({
      initial: { name: 'neo', email: 'neo', nickname: '' },
      validation: sameAsName,
    });

    expect((await bundle.validate()).status).toBe('invalid');
    expect(bundle.form.ownIssues.value.map((issue) => issue.code)).toEqual(['same']);
  });
});

describe('несколько форм над одной моделью', () => {
  it('проверка каждой формы кладёт замечания в её ноды', async () => {
    const app = createApp();
    const first = createForm<App>({ model: app, validation: appRules });
    const second = createForm<App>({ model: app, validation: appRules });

    expect((await first.validate()).status).toBe('invalid');

    expect(issueCodes(first.form.user.email)).toEqual(['required']);
    expect(second.form.user.email.issues.value).toEqual([]);

    expect((await second.validate()).status).toBe('invalid');
    expect(issueCodes(second.form.user.email)).toEqual(['required']);
  });

  it('одновременные проверки двух форм с одними правилами не отменяют друг друга', async () => {
    const app = createApp();
    const first = createForm<App>({ model: app, validation: appRules });
    const second = createForm<App>({ model: app, validation: appRules });

    const [a, b] = await Promise.all([first.validate(), second.validate()]);

    expect(a.status).toBe('invalid');
    expect(b.status).toBe('invalid');
  });

  it('формы над разными частями модели проверяются независимо', async () => {
    const app = createApp();
    const whole = createForm<App>({ model: app, validation: appRules });
    const profile = createForm<User>({ model: app.user, validation: userRules });

    await profile.validate();

    expect(issueCodes(profile.form.email)).toEqual(['required']);
    expect(whole.form.user.email.issues.value).toEqual([]);
  });

  it('поведение формы выключает её поле, а не поле последней собранной', async () => {
    const app = createApp();
    const first = createForm<App>({
      model: app,
      behavior: defineFormBehavior<App>(({ model }) => {
        enableWhen(model.$.user.nickname, () => model.theme === 'dark');
      }),
    });
    const second = createForm<App>({ model: app });
    expect(first.form.user.nickname.disabled.value).toBe(true);

    // Условие меняется уже после второй сборки: поведение первой ищет ноду заново.
    app.theme = 'dark';
    await tick();
    expect(first.form.user.nickname.disabled.value).toBe(false);

    app.theme = 'light';
    await tick();
    expect(first.form.user.nickname.disabled.value).toBe(true);
    expect(second.form.user.nickname.disabled.value).toBe(false);
  });

  it('поведение строк массива работает с формами строк своей сборки', async () => {
    const app = createApp();
    const rowRules = defineFormBehavior<Phone>(({ model }) => {
      enableWhen(model.$.number, () => model.primary);
    });
    const schema = (model: typeof app) => ({
      children: [{ model: model.$.phones, item: () => ({ children: [] }) }],
    });
    const first = createForm<App>({
      model: app,
      schema,
      behavior: defineFormBehavior<App>(({ model }) => {
        applyEach(model.$.phones, rowRules);
      }),
    });
    const second = createForm<App>({ model: app, schema });

    app.phones.push({ number: '', primary: false });
    await tick(); // доступность после сборки пишется на микротаске
    expect(first.form.phones.at(1)?.number.disabled.value).toBe(true);

    app.phones.at(1)!.primary = true;
    await tick();
    expect(first.form.phones.at(1)?.number.disabled.value).toBe(false);

    app.phones.at(1)!.primary = false;
    await tick();
    expect(first.form.phones.at(1)?.number.disabled.value).toBe(true);
    expect(first.form.phones.at(0)?.number.disabled.value).toBe(false);
    expect(second.form.phones.at(1)?.number.disabled.value).toBe(false);
  });

  it('рендер сборки находит её ноды, общий реестр — ноды последней собранной', () => {
    const app = createApp();
    const first = createForm<App>({ model: app });
    const second = createForm<App>({ model: app });

    expect(first.render.nodeOf(app.$.user.email)).toBe(first.form.user.email);
    expect(second.render.nodeOf(app.$.user.email)).toBe(second.form.user.email);
    expect(getNodeForSignal(app.$.user.email)).toBe(second.form.user.email);
  });

  it('то же для группы и поля строки массива: первая сборка находит свои ноды по пути', () => {
    const app = createApp();
    const schema = (model: typeof app) => ({
      children: [
        {
          model: model.$.phones,
          item: (row: FormModel<Phone>) => ({
            children: [{ model: row.$.number }],
          }),
        },
      ],
    });
    const first = createForm<App>({ model: app, schema });
    const second = createForm<App>({ model: app, schema });
    const number = app.phones.at(0)!.$.number;

    expect(first.render.nodeOf(number)).toBe(first.form.phones.at(0)!.number);
    expect(first.render.nodeOf(app.$.user)).toBe(first.form.user);
    expect(first.render.nodeOf(app.$.phones)).toBe(first.form.phones);
    expect(second.render.nodeOf(number)).toBe(second.form.phones.at(0)!.number);
    expect(getNodeForSignal(number)).toBe(second.form.phones.at(0)!.number);
  });

  it('явная перепривязка ручки после сборки главнее её собственной ноды', async () => {
    const app = createApp();
    const bundle = createForm<App>({ model: app, validation: appRules });
    const elsewhere = createForm<User>({ model: createModel<User>({ ...app.user.get() }) });

    registerSignalNode(app.$.user.email, elsewhere.form.email);
    await bundle.validate();

    expect(issueCodes(elsewhere.form.email)).toEqual(['required']);
    expect(bundle.form.user.email.issues.value).toEqual([]);
  });
});

describe('снятие сборки над общей моделью', () => {
  const rowsSchema = (model: FormModel<App>) => ({
    children: [
      {
        model: model.$.phones,
        item: (row: FormModel<Phone>) => ({ children: [{ model: row.$.number }] }),
      },
    ],
  });

  it('модель приложения не держит снятую сборку: общий реестр её ноды не отдаёт', () => {
    const app = createApp();
    const bundle = createForm<App>({ model: app, schema: rowsSchema });
    const number = app.phones.at(0)!.$.number;

    bundle.dispose();

    expect(getNodeForSignal(app.$.user.email)).toBeUndefined();
    expect(getNodeForSignal(app.$.phones)).toBeUndefined();
    expect(getNodeForSignal(number)).toBeUndefined();
    expect(getNodeForSignal(app.$ as object)).toBeUndefined();
  });

  it('модель приложения переживает снятую сборку и не держит её форму', async () => {
    const app = createApp();
    // Наружу — только слабые ссылки: сильная ссылка в переменной теста держала бы форму сама.
    const assembleAndDispose = (): WeakRef<object>[] => {
      const bundle = createForm<App>({ model: app, schema: rowsSchema });
      const refs = [bundle.form, bundle.form.phones.at(0)].map(
        (target) => new WeakRef(target as object)
      );
      bundle.dispose();
      return refs;
    };
    const refs = assembleAndDispose();

    await collectUntilReleased(refs);

    expect(refs.map((ref) => ref.deref() === undefined)).toEqual([true, true]);
    expect(app.phones.length).toBe(1);
  });

  it('снятие поздней сборки оставляет раннюю при своих нодах, а общий реестр — без мёртвых', () => {
    const app = createApp();
    const first = createForm<App>({ model: app, schema: rowsSchema });
    const second = createForm<App>({ model: app, schema: rowsSchema });
    app.phones.push({ number: '112', primary: false });
    const number = app.phones.at(1)!.$.number;

    second.dispose();

    expect(getNodeForSignal(app.$.user.email)).toBeUndefined();
    expect(getNodeForSignal(number)).toBeUndefined();
    expect(first.render.nodeOf(app.$.user.email)).toBe(first.form.user.email);
    expect(first.render.nodeOf(number)).toBe(first.form.phones.at(1)!.number);
  });

  it('снятие ранней сборки не трогает ручки, которые заняла поздняя', () => {
    const app = createApp();
    const first = createForm<App>({ model: app, schema: rowsSchema });
    const second = createForm<App>({ model: app, schema: rowsSchema });
    const number = app.phones.at(0)!.$.number;

    first.dispose();

    expect(getNodeForSignal(app.$.user.email)).toBe(second.form.user.email);
    expect(getNodeForSignal(number)).toBe(second.form.phones.at(0)!.number);
  });
});

describe('поиск своей ноды по пути при пустых элементах массива', () => {
  it('строка формы находится по индексу модели, а не по индексу строки', () => {
    const app = createModel<App>({
      user: { name: '', email: '', nickname: '' },
      // Пустой элемент (пришёл с сервера) строкой формы не становится: строк две, элементов три.
      phones: arrayOf(blankPhone, [
        null as unknown as Phone,
        { number: '1', primary: true },
        { number: '2', primary: false },
      ]),
      theme: 'light',
    });
    const schema = (model: typeof app) => ({
      children: [
        {
          model: model.$.phones,
          item: (row: FormModel<Phone>) => ({ children: [{ model: row.$.number }] }),
        },
      ],
    });
    const first = createForm<App>({ model: app, schema });
    const second = createForm<App>({ model: app, schema });
    const [firstRow, secondRow] = [app.phones.at(1)!, app.phones.at(2)!];

    expect(first.form.phones.length).toBe(2);
    expect(first.render.nodeOf(firstRow.$ as object)).toBe(first.form.phones.at(0));
    expect(first.render.nodeOf(firstRow.$.number)).toBe(first.form.phones.at(0)!.number);
    expect(first.render.nodeOf(secondRow.$.number)).toBe(first.form.phones.at(1)!.number);
    // У пустого элемента строки формы нет.
    expect(first.render.nodeOf(app.$.phones[0] as object)).toBeUndefined();
    expect(second.render.nodeOf(secondRow.$.number)).toBe(second.form.phones.at(1)!.number);
  });
});

describe('поиск своей ноды по пути внутри открытого batch', () => {
  const rowsSchema = (model: FormModel<App>) => ({
    children: [
      {
        model: model.$.phones,
        item: (row: FormModel<Phone>) => ({ children: [{ model: row.$.number }] }),
      },
    ],
  });

  it('строки формы ещё прежние, а модель уже переставлена: находится строка своего элемента', () => {
    const app = createApp();
    app.phones.push({ number: '2', primary: false });
    const first = createForm<App>({ model: app, schema: rowsSchema });
    // Поздняя сборка занимает узлы модели — ранняя ищет свои ноды по пути.
    createForm<App>({ model: app, schema: rowsSchema });
    const [head, tail] = [app.phones.at(0)!, app.phones.at(1)!];
    const [headRow, tailRow] = [first.form.phones.at(0)!, first.form.phones.at(1)!];

    let found: unknown[] = [];
    batch(() => {
      // Синхронизация строк формы ждёт конца batch: строки формы — в прежнем порядке.
      app.phones.swap(0, 1);
      app.phones.insertAt(0, { number: '0', primary: false });
      found = [first.render.nodeOf(head.$.number), first.render.nodeOf(tail.$.number)];
    });

    expect(found[0]).toBe(headRow.number);
    expect(found[1]).toBe(tailRow.number);
    // После batch строки формы догнали модель, поиск отдаёт те же ноды.
    expect(first.render.nodeOf(head.$.number)).toBe(headRow.number);
    expect(first.render.nodeOf(tail.$.number)).toBe(tailRow.number);
  });
});
