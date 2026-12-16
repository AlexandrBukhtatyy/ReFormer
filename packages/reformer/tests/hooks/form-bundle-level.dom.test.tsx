// @vitest-environment happy-dom
/**
 * `useFormBundle` с формой-уровнем (`formBundleLevel`) в React.
 *
 * Хук запускает живую часть формы-уровня — поведение, синхронизацию строк, живую проверку — в
 * эффекте, а не армирует проверку сам. `StrictMode` вызывает фабрику дважды; второй экземпляр
 * собран только первой фазой и подписок не оставляет: поведение не подключено, узлы общей модели
 * его нод не знают, пометок «производное» нет. Без формы-уровня хук ведёт себя по-прежнему (его
 * файл тестов — use-form-bundle.test.tsx).
 */

import { afterEach, describe, expect, it, vi } from 'vitest';
import { arrayOf } from '../../src/model';
import type { FormModel } from '../../src/model/types';
import { createApp } from '../../src/app/create-app';
import { formBundleLevel } from '../../src/form/app';
import type { FormBundle } from '../../src/form/form-bundle';
import { computeFrom, defineFormBehavior } from '../../src/form/behaviors';
import { defineValidation, validate } from '../../src/form/validation';
import type { ValidationIssue } from '../../src/form/types/index';
import { getNodeForSignal } from '../../src/form/signal-node-registry';
import { isDerived } from '../../src/model/derived-registry';
import { useFormBundle } from '../../src/platforms/react/hooks/use-form-bundle';
import { act, cleanup, renderHookCounting } from '../test-utils/react';
import { liveEffects } from '../test-utils/effect-tracker';
import { settle } from '../test-utils/async';
import { InputStub } from '../test-utils/stubs';

vi.mock('@preact/signals-core', async (importOriginal) =>
  (await import('../test-utils/effect-tracker')).trackEffects(await importOriginal())
);

afterEach(cleanup);

interface Item {
  name: string;
}
interface Order {
  price: number;
  total: number;
  email: string;
  items: Item[];
}

const orderValue = (): Order => ({
  price: 1,
  total: 0,
  email: '',
  items: arrayOf((): Item => ({ name: '' }), [{ name: 'первая' }]),
});

/** Приложение с моделью заказа и фабрика формы-уровня над ней со счётчиками. */
function setup() {
  const app = createApp({ model: { order: orderValue() }, start: 'manual' });
  const order = app.model.order as unknown as FormModel<Order>;
  const runs = { behavior: 0 };
  const rule = vi.fn((value: string): ValidationIssue | null =>
    value ? null : { code: 'required' }
  );
  const rules = defineValidation<Order>(({ model }) => {
    validate(model.$.email, [rule]);
  });
  const behavior = defineFormBehavior<Order>(({ model }) => {
    runs.behavior++;
    computeFrom([model.$.price], model.$.total, (price) => (price as number) * 2);
  });
  const factory = vi.fn(
    (): FormBundle<Order> =>
      app.create(
        formBundleLevel<Order>({
          model: order,
          schema: (model) => ({
            children: [
              { model: model.$.email, component: InputStub },
              {
                model: model.$.items,
                item: (item: FormModel<Item>) => ({ model: item.$.name, component: InputStub }),
              },
            ],
          }),
          behavior,
          validation: { rules, strategy: 'change' },
        })
      )
  );
  return { app, order, runs, rule, factory };
}

const renderForm = (factory: () => FormBundle<Order>, strict: boolean) =>
  renderHookCounting(() => useFormBundle(factory), { strict });

describe('useFormBundle — форма-уровень', () => {
  it('эффект запускает живую часть: поведение, синхронизация строк и живая проверка', async () => {
    const { app, order, runs, rule, factory } = setup();
    const base = liveEffects();
    const hook = renderForm(factory, false);
    const form = hook.result.current;
    expect(runs.behavior).toBe(1);
    expect(order.total).toBe(2);

    act(() => {
      order.items.push({ name: 'вторая' });
    });
    expect(form.form.items.length).toBe(2);
    await act(async () => {
      order.email = 'a@b.c';
      await settle();
    });
    expect(rule).toHaveBeenCalled();

    hook.unmount();
    // Живая часть остановлена в очистке эффекта, сборка снимается микрозадачей.
    expect(liveEffects()).toBe(base);
    await settle();
    expect(app.inspect().levels).toEqual([]);
    app.dispose();
  });

  it('StrictMode: вторая фабрика не оставляет подписок', async () => {
    const { app, order, runs, factory } = setup();
    const base = liveEffects();
    const hook = renderForm(factory, true);
    expect(factory).toHaveBeenCalledTimes(2);
    const kept = hook.result.current;
    const discarded = factory.mock.results.find((result) => result.value !== kept)!
      .value as FormBundle<Order>;

    // Поведение подключено один раз — у оставленного экземпляра.
    expect(runs.behavior).toBe(1);
    // Узлы общей модели знают ноды оставленного экземпляра, а не выброшенного.
    expect(getNodeForSignal(order.$.email)).toBe(kept.form.email);
    expect(getNodeForSignal(order.$.email)).not.toBe(discarded.form.email);

    const live = liveEffects() - base;
    hook.unmount();
    expect(liveEffects()).toBe(base);
    // Выброшенный экземпляр без подписок: правки модели его не будят.
    act(() => {
      order.items.push({ name: 'после' });
    });
    expect(discarded.form.items.length).toBe(1);
    expect(live).toBeGreaterThan(0);

    // Снятие приложения снимает и выброшенный экземпляр, которым никто не владел.
    await settle();
    app.dispose();
    expect(isDerived(order.$.total)).toBe(false);
    expect(liveEffects()).toBe(base);
  });

  it('уровень, запущенный приложением, хук не запускает второй раз', async () => {
    const { app, order, runs, factory } = setup();
    const stopApp = app.start();
    const base = liveEffects();
    const hook = renderForm(factory, false);
    expect(runs.behavior).toBe(1);
    const mounted = liveEffects() - base;

    hook.unmount();
    await settle();
    expect(liveEffects()).toBe(base);
    expect(mounted).toBeGreaterThan(0);
    order.price = 5;
    expect(order.total).toBe(2);
    stopApp();
    app.dispose();
  });
});
