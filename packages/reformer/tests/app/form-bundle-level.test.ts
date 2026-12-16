/**
 * Форма как уровень приложения (`formBundleLevel`): двухфазная сборка `createForm`.
 *
 * `setup` строит модель, дерево схемы, уровень формы и ноды — без подписок на модель и без
 * привязок нод в её узлах. Живая часть — привязки, синхронизация строк массивов, поведение и
 * живая проверка — работает между стартом и остановкой уровня; первый старт ещё и вызывает
 * `config.setup`. Живую часть запускают и хозяин уровня (`onStart`), и хук формы (по ключу на
 * лице) — со счётчиком запусков.
 */

import { afterEach, describe, expect, it, vi } from 'vitest';
import { arrayOf } from '../../src/model';
import type { FormModel } from '../../src/model/types';
import { createApp } from '../../src/app/create-app';
import { createLevel } from '../../src/levels/define-level';
import { defineToken } from '../../src/levels/token';
import { defineLevel } from '../../src/levels/define-level';
import { formBundleLevel } from '../../src/form/app';
import { createForm, type CreateFormConfig } from '../../src/form/form-bundle';
import { defineFormBehavior, computeFrom, hideWhen } from '../../src/form/behaviors';
import { defineValidation, validate } from '../../src/form/validation';
import { required } from '../../src/form/validators';
import { getNodeForSignal } from '../../src/form/signal-node-registry';
import { isDerived } from '../../src/model/derived-registry';
import { InputStub, SectionStub } from '../test-utils/stubs';
import { liveEffects } from '../test-utils/effect-tracker';

vi.mock('@preact/signals-core', async (importOriginal) =>
  (await import('../test-utils/effect-tracker')).trackEffects(await importOriginal())
);

afterEach(() => {
  vi.restoreAllMocks();
});

interface Tag {
  label: string;
}
interface Line {
  title: string;
  tags: Tag[];
}
interface Order {
  email: string;
  price: number;
  total: number;
  lines: Line[];
}

const orderValue = (): Order => ({
  email: '',
  price: 1,
  total: 0,
  lines: arrayOf(
    (): Line => ({ title: '', tags: arrayOf((): Tag => ({ label: '' }), []) }),
    [{ title: 'первая', tags: [{ label: 'a' }] }]
  ),
});

const schema = (model: FormModel<Order>) => ({
  component: SectionStub,
  selector: 'root',
  children: [
    { model: model.$.email, component: InputStub, selector: 'email' },
    {
      model: model.$.lines,
      item: (line: FormModel<Line>) => ({
        children: [
          { model: line.$.title, component: InputStub },
          {
            model: line.$.tags,
            item: (tag: FormModel<Tag>) => ({ model: tag.$.label, component: InputStub }),
          },
        ],
      }),
    },
  ],
});

const emailRules = defineValidation<Order>(({ model }) => {
  validate(model.$.email, [required()]);
});

/** Поведение со счётчиком подключений: итог по цене и скрытие поля почты без цены. */
function orderBehavior() {
  const runs = { count: 0 };
  const behavior = defineFormBehavior<Order>(({ model, schema: nodes }) => {
    runs.count++;
    computeFrom([model.$.price], model.$.total, (price) => (price as number) * 10);
    hideWhen(nodes.node('email'), () => model.price === 0);
  });
  return { behavior, runs };
}

/** Микрозадачи живой проверки и отложенных записей. */
const settle = async (): Promise<void> => {
  for (let index = 0; index < 5; index++) await Promise.resolve();
};

describe('formBundleLevel — setup без подписок', () => {
  it('до старта: ноды и строки построены, подписок на модель и привязок в узлах нет', () => {
    const app = createApp({ model: { order: orderValue() }, start: 'manual' });
    const order = app.model.order as unknown as FormModel<Order>;
    const { behavior, runs } = orderBehavior();
    const base = liveEffects();

    const form = app.create(
      formBundleLevel<Order>({ model: order, schema, behavior, validation: emailRules })
    );

    expect(liveEffects()).toBe(base);
    expect(runs.count).toBe(0);
    expect(form.form.lines.length).toBe(1);
    expect(form.form.lines.at(0)!.tags.length).toBe(1);
    // Ноды сборки находятся через неё саму; в общей модели привязок ещё нет.
    expect(form.render.nodeOf(order.$.email)).toBe(form.form.email);
    expect(getNodeForSignal(order.$.email)).toBeUndefined();
    expect(isDerived(order.$.total)).toBe(false);

    order.price = 3;
    order.lines.push({ title: 'вторая', tags: [] });
    expect(order.total).toBe(0);
    expect(form.form.lines.length).toBe(1);
    app.dispose();
    expect(liveEffects()).toBe(base);
  });

  it('старт приложения: привязки, синхронизация строк, поведение и живая проверка', async () => {
    const app = createApp({ model: { order: orderValue() }, start: 'manual' });
    const order = app.model.order as unknown as FormModel<Order>;
    const { behavior, runs } = orderBehavior();
    const setup = vi.fn();
    const base = liveEffects();
    const form = app.create(
      formBundleLevel<Order>({
        model: order,
        schema,
        behavior,
        validation: { rules: emailRules, strategy: 'change' },
        setup,
      }),
      { key: 'order' }
    );
    order.lines.push({ title: 'до старта', tags: [] });

    const stop = app.start();
    expect(runs.count).toBe(1);
    expect(setup).toHaveBeenCalledTimes(1);
    expect(setup).toHaveBeenCalledWith(form);
    expect(order.total).toBe(10);
    expect(isDerived(order.$.total)).toBe(true);
    // Строка, добавленная до старта, — уже в форме; новые приходят сразу.
    expect(form.form.lines.length).toBe(2);
    order.lines.push({ title: 'после старта', tags: [{ label: 'b' }] });
    expect(form.form.lines.length).toBe(3);
    order.lines.at(0)!.tags.push({ label: 'c' });
    expect(form.form.lines.at(0)!.tags.length).toBe(2);
    expect(getNodeForSignal(order.$.email)).toBe(form.form.email);

    order.price = 0;
    expect(order.total).toBe(0);
    expect(form.render.node('email').isHidden()).toBe(true);

    order.email = 'a@b.c';
    order.email = '';
    await settle();
    expect(form.form.email.issues.value).not.toEqual([]);

    stop();
    expect(liveEffects()).toBe(base);
    app.dispose();
  });

  it('остановка снимает поведение и синхронизацию; повторный старт подключает их заново', () => {
    const app = createApp({ model: { order: orderValue() }, start: 'manual' });
    const order = app.model.order as unknown as FormModel<Order>;
    const { behavior, runs } = orderBehavior();
    const setup = vi.fn();
    const base = liveEffects();
    const form = app.create(formBundleLevel<Order>({ model: order, schema, behavior, setup }));

    const stop = app.start();
    order.price = 0;
    expect(form.render.node('email').isHidden()).toBe(true);
    stop();
    expect(liveEffects()).toBe(base);
    // Без поведения: расчёт стоит, правка узла откатилась, строки не приходят.
    expect(form.render.node('email').isHidden()).toBe(false);
    expect(isDerived(order.$.total)).toBe(false);
    order.price = 2;
    order.lines.push({ title: 'в паузе', tags: [] });
    expect(order.total).toBe(0);
    expect(form.form.lines.length).toBe(1);

    const again = app.start();
    expect(runs.count).toBe(2);
    expect(setup).toHaveBeenCalledTimes(1);
    expect(order.total).toBe(20);
    expect(form.form.lines.length).toBe(2);
    again();
    app.dispose();
  });

  it('повторный старт занимает узлы модели заново — и после чужой формы над той же моделью', () => {
    const app = createApp({ model: { order: orderValue() }, start: 'manual' });
    const order = app.model.order as unknown as FormModel<Order>;
    const first = app.create(formBundleLevel<Order>({ model: order, schema }));
    const firstLive = (first as unknown as Record<symbol, () => () => void>)[
      Symbol.for('reformer.form.live')
    ];

    let stop = firstLive();
    // Строка, построенная живой синхронизацией, и строка, которую потом снимут.
    order.lines.push({ title: 'вторая', tags: [] });
    order.lines.push({ title: 'снятая', tags: [] });
    const removed = order.lines.at(2)!;
    order.lines.removeAt(2);
    expect(getNodeForSignal(removed.$.title)).toBeUndefined();
    stop();

    // Пока первая стоит, узлы заняла другая форма.
    const other = createForm<Order>({ model: order, schema });
    expect(getNodeForSignal(order.$.email)).toBe(other.form.email);

    stop = firstLive();
    expect(getNodeForSignal(order.$.email)).toBe(first.form.email);
    expect(getNodeForSignal(order.lines.at(1)!.$.title)).toBe(first.form.lines.at(1)!.title);
    // Снятую строку старт не занимает.
    expect(getNodeForSignal(removed.$.title)).toBeUndefined();
    // Снятие чужой формы занятые узлы не освобождает.
    other.dispose();
    expect(getNodeForSignal(order.$.email)).toBe(first.form.email);

    stop();
    app.dispose();
    expect(getNodeForSignal(order.$.email)).toBeUndefined();
  });

  it('снятие лица и приложения снимает форму; dispose идемпотентен', () => {
    const app = createApp({ model: { order: orderValue() } });
    const order = app.model.order as unknown as FormModel<Order>;
    const { behavior } = orderBehavior();
    const base = liveEffects();

    const first = app.create(formBundleLevel<Order>({ model: order, schema, behavior }));
    expect(liveEffects()).toBeGreaterThan(base);
    first.dispose();
    first.dispose();
    expect(liveEffects()).toBe(base);
    expect(getNodeForSignal(order.$.email)).toBeUndefined();
    expect(app.inspect().levels).toEqual([]);

    app.create(formBundleLevel<Order>({ model: order, schema, behavior }));
    expect(liveEffects()).toBeGreaterThan(base);
    app.dispose();
    expect(liveEffects()).toBe(base);
    expect(isDerived(order.$.total)).toBe(false);
  });
});

describe('formBundleLevel — запуск хуком формы', () => {
  const LIVE = Symbol.for('reformer.form.live');
  type Live = () => () => void;

  it('живую часть держат и хозяин, и хук: она идёт, пока её держит хоть один', () => {
    const app = createApp({ model: { order: orderValue() }, start: 'manual' });
    const order = app.model.order as unknown as FormModel<Order>;
    const { behavior, runs } = orderBehavior();
    const base = liveEffects();
    const form = app.create(formBundleLevel<Order>({ model: order, schema, behavior }));
    const live = (form as unknown as Record<symbol, Live>)[LIVE];
    expect(Object.keys(form)).not.toContain(LIVE.toString());

    const byHook = live();
    const stopApp = app.start();
    expect(runs.count).toBe(1);
    byHook();
    byHook();
    order.price = 4;
    expect(order.total).toBe(40);
    stopApp();
    expect(liveEffects()).toBe(base);

    form.dispose();
    // После снятия запуск ничего не делает.
    live()();
    expect(liveEffects()).toBe(base);
    expect(runs.count).toBe(1);
    app.dispose();
  });

  it('снятие во время запуска останавливает живую часть; остановка после снятия — пустая', () => {
    const app = createApp({ model: { order: orderValue() }, start: 'manual' });
    const order = app.model.order as unknown as FormModel<Order>;
    const base = liveEffects();
    const form = app.create(formBundleLevel<Order>({ model: order, schema }));
    const stop = (form as unknown as Record<symbol, Live>)[LIVE]();
    expect(liveEffects()).toBeGreaterThan(base);
    form.dispose();
    expect(liveEffects()).toBe(base);
    stop();
    expect(liveEffects()).toBe(base);
    app.dispose();
  });
});

describe('formBundleLevel — своя модель, сбои и окружение', () => {
  it('своя модель: точка отсчёта — seed и первые записи поведения на первом старте', () => {
    const { behavior } = orderBehavior();
    const form = createLevel(
      formBundleLevel<Order>({
        initial: orderValue(),
        schema,
        behavior,
        seed: (model) => {
          model.price = 2;
        },
      })
    );
    expect(form.model.total).toBe(20);
    expect(form.model.isDirty()).toBe(false);
    form.form.reset();
    expect(form.model.price).toBe(2);
    form.dispose();
  });

  it('до старта сброс своей модели сохраняет правку seed', () => {
    const app = createApp({ start: 'manual' });
    const form = app.create(
      formBundleLevel<Order>({
        initial: orderValue(),
        schema,
        seed: (model) => {
          model.email = 'seed@x';
        },
      })
    );
    expect(form.model.isDirty()).toBe(false);
    form.model.email = 'other';
    form.form.reset();
    expect(form.model.email).toBe('seed@x');
    app.dispose();
  });

  it('на сервере — только сборка: поведения и подписок нет', () => {
    const { behavior, runs } = orderBehavior();
    const base = liveEffects();
    const form = createLevel(formBundleLevel<Order>({ initial: orderValue(), schema, behavior }), {
      env: { ssr: true },
    });
    expect(runs.count).toBe(0);
    expect(liveEffects()).toBe(base);
    expect(form.form.lines.length).toBe(1);
    form.dispose();
  });

  it('сбой поведения на старте: старт бросает, синхронизация строк снята', () => {
    const app = createApp({ model: { order: orderValue() }, start: 'manual' });
    const order = app.model.order as unknown as FormModel<Order>;
    const broken = defineFormBehavior<Order>(() => {
      throw new Error('поведение сломано');
    });
    const base = liveEffects();
    app.create(formBundleLevel<Order>({ model: order, schema, behavior: broken }));
    expect(() => app.start()).toThrow('поведение сломано');
    expect(liveEffects()).toBe(base);
    app.dispose();
  });

  it('сбой setup на старте: живая часть остановлена, следующий старт вызывает setup снова', () => {
    const app = createApp({ model: { order: orderValue() }, start: 'manual' });
    const order = app.model.order as unknown as FormModel<Order>;
    const { behavior } = orderBehavior();
    let fail = true;
    const setup = vi.fn(() => {
      if (fail) throw new Error('setup сломан');
    });
    const base = liveEffects();
    app.create(
      formBundleLevel<Order>({
        model: order,
        schema,
        behavior,
        validation: { rules: emailRules, strategy: 'change' },
        setup,
      })
    );
    expect(() => app.start()).toThrow('setup сломан');
    expect(liveEffects()).toBe(base);
    expect(isDerived(order.$.total)).toBe(false);

    fail = false;
    const stop = app.start();
    expect(setup).toHaveBeenCalledTimes(2);
    stop();
    app.dispose();
  });

  it('конфиг по зависимостям: with берёт лицо уровня приложения', () => {
    const DefaultsToken = defineToken<{ readonly email: string }>('test/defaults@1');
    const defaultsLevel = defineLevel({
      id: 'test/defaults-impl@1',
      provides: DefaultsToken,
      setup: () => ({ email: 'default@x' }),
    });
    const app = createApp({ levels: () => ({ defaults: defaultsLevel() }) });
    const form = app.create(
      formBundleLevel.with({ defaults: DefaultsToken }, ({ defaults }) => ({
        initial: { email: defaults.email },
      }))
    );
    expect(form.form.email.value.value).toBe('default@x');
    app.dispose();
  });

  it('в разработке на первом старте сверяет селекторы схемы', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const behavior = defineFormBehavior<Order>(({ schema: nodes }) => {
      hideWhen(nodes.node('missing'), () => true);
    });
    const app = createApp({ start: 'manual' });
    app.create(formBundleLevel<Order>({ initial: orderValue(), schema, behavior }));
    expect(warn).not.toHaveBeenCalled();
    const stop = app.start();
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('"missing"'));
    stop();
    warn.mockClear();
    app.start();
    expect(warn).not.toHaveBeenCalled();
    app.dispose();
  });

  it('в production селекторы схемы на старте не сверяются', () => {
    vi.stubEnv('NODE_ENV', 'production');
    try {
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
      const behavior = defineFormBehavior<Order>(({ schema: nodes }) => {
        hideWhen(nodes.node('missing'), () => true);
      });
      const form = createLevel(formBundleLevel<Order>({ initial: orderValue(), schema, behavior }));
      expect(warn).not.toHaveBeenCalled();
      form.dispose();
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it('лицо — бандл createForm: тот же набор полей', () => {
    const config: CreateFormConfig<Order> = { initial: orderValue(), schema };
    const plain = createForm<Order>(config);
    const level = createLevel(formBundleLevel<Order>({ initial: orderValue(), schema }));
    expect(Object.keys(level).sort()).toEqual(Object.keys(plain).sort());
    plain.dispose();
    level.dispose();
  });
});
