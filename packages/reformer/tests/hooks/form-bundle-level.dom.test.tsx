// @vitest-environment happy-dom
/**
 * Форма-уровень (`formBundleLevel`) в React: кто запускает её живую часть и что остаётся от
 * второго вызова фабрики в `StrictMode`.
 *
 * - `useFormBundle` с формой-уровнем запускает её живую часть — поведение, синхронизацию строк,
 *   живую проверку — в эффекте, а не армирует проверку сам.
 * - Первая фаза формы-уровня чистая: экземпляр, который собрали, но не зарегистрировали и не
 *   запускали, подписок не оставляет. Так её соберёт хук привязки, который строит локальный
 *   уровень в рендере, а запускает после монтирования (здесь он собран на внутреннем строителе
 *   уровня) — второй вызов фабрики в `StrictMode` ничего не держит.
 * - Ограничение: `app.create` в фабрике хука регистрирует в приложении оба экземпляра, а
 *   приложение запускает и выброшенный — сразу, если оно запущено, или при следующем
 *   `app.start()`. Тест фиксирует это поведение, чтобы снятие ограничения не прошло незаметно.
 *
 * Без формы-уровня хук ведёт себя по-прежнему (его файл тестов — use-form-bundle.test.tsx).
 */

import { afterEach, describe, expect, it, vi } from 'vitest';
import { StrictMode, useEffect, type ReactNode } from 'react';
import { arrayOf } from '../../src/model';
import type { FormModel } from '../../src/model/types';
import { createApp } from '../../src/app/create-app';
import type { AppApi } from '../../src/app/types';
import { buildLevel } from '../../src/levels/context';
import type { LevelSpec } from '../../src/levels/define-level';
import { resolveEnv } from '../../src/levels/env';
import { formBundleLevel } from '../../src/form/app';
import type { CreateFormConfig, FormBundle } from '../../src/form/form-bundle';
import { computeFrom, defineFormBehavior } from '../../src/form/behaviors';
import { defineValidation, validate } from '../../src/form/validation';
import type { ValidationIssue } from '../../src/form/types/index';
import { getNodeForSignal } from '../../src/form/signal-node-registry';
import { isDerived } from '../../src/model/derived-registry';
import { useFormBundle } from '../../src/platforms/react/hooks/use-form-bundle';
import { useOwned } from '../../src/platforms/react/hooks/use-owned';
import { act, cleanup, render, renderHookCounting } from '../test-utils/react';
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

/** Приложение с моделью заказа и конфиг формы над ней со счётчиками. */
function setup(start: 'auto' | 'manual' = 'manual') {
  const app = createApp({ model: { order: orderValue() }, start });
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
  const config: CreateFormConfig<Order> = {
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
  };
  /** Фабрика хука: форма-уровень — локальный уровень приложения. */
  const factory = vi.fn((): FormBundle<Order> => app.create(formBundleLevel<Order>(config)));
  return { app, order, runs, rule, config, factory };
}

const renderForm = (factory: () => FormBundle<Order>, strict: boolean) =>
  renderHookCounting(() => useFormBundle(factory), { strict });

/**
 * Хук привязки в две фазы: в рендере — только сборка уровня, без регистрации и запуска; после
 * монтирования — старт (`onStart`), при размонтировании — остановка и снятие. Собран на
 * внутреннем строителе уровня; `built` получает лицо каждой сборки.
 */
function useStagedLevel<F extends object>(spec: () => LevelSpec<F>, built: F[]): F {
  return useOwned(
    () => {
      const level = buildLevel(spec(), { env: resolveEnv() });
      built.push(level.face);
      return { face: level.face, level, dispose: level.dispose };
    },
    ({ level }) => level.start()
  ).face;
}

/**
 * Корень с провайдером приложения и страницей. Провайдер (`startApp`) запускает приложение после
 * монтирования — его эффект идёт после эффектов страницы; страницу снимают, а провайдер остаётся.
 */
function Host(props: { app: AppApi; startApp: boolean; children?: ReactNode }): ReactNode {
  const { app, startApp } = props;
  useEffect(() => (startApp ? app.start() : undefined), [app, startApp]);
  return props.children;
}

/** Страница, которая берёт форму из фабрики `useFormBundle`. */
function HookPage(props: {
  factory: () => FormBundle<Order>;
  onForm: (form: FormBundle<Order>) => void;
}): ReactNode {
  props.onForm(useFormBundle(props.factory));
  return null;
}

/** Два способа запустить приложение: оно уже работает либо его запускает провайдер. */
const STARTS = {
  'приложение уже запущено': 'auto',
  'провайдер запускает приложение после монтирования': 'manual',
} as const;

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

describe('форма-уровень в StrictMode', () => {
  it('вторая фабрика не оставляет подписок: уровень собран без регистрации, запущен в эффекте', async () => {
    const { app, order, runs, config } = setup('auto');
    const built: FormBundle<Order>[] = [];
    const base = liveEffects();
    const hook = renderHookCounting(
      () => useStagedLevel(() => formBundleLevel<Order>(config), built),
      { strict: true }
    );
    expect(built).toHaveLength(2);
    const kept = hook.result.current;
    const discarded = built.find((face) => face !== kept)!;

    // Поведение подключено один раз — у оставленного экземпляра.
    expect(runs.behavior).toBe(1);
    expect(order.total).toBe(2);
    // Узлы общей модели знают ноды оставленного экземпляра, а не выброшенного.
    expect(getNodeForSignal(order.$.email)).toBe(kept.form.email);
    act(() => {
      order.items.push({ name: 'вторая' });
    });
    expect(kept.form.items.length).toBe(2);
    expect(discarded.form.items.length).toBe(1);
    // Приложение о локальных уровнях не знает: их собрал и снимет хук.
    expect(app.inspect().levels).toEqual([]);

    hook.unmount();
    await settle();
    expect(liveEffects()).toBe(base);
    expect(isDerived(order.$.total)).toBe(false);
    expect(getNodeForSignal(order.$.email)).toBeUndefined();
    act(() => {
      order.items.push({ name: 'после' });
    });
    expect(discarded.form.items.length).toBe(1);
    expect(runs.behavior).toBe(1);
    app.dispose();
  });

  for (const [name, start] of Object.entries(STARTS)) {
    // Ограничение: app.create регистрирует в приложении оба экземпляра двойного вызова фабрики, и
    // приложение запускает выброшенный — сразу, если оно запущено, или при следующем app.start().
    it(`ограничение: app.create в фабрике useFormBundle — выброшенный экземпляр живёт (${name})`, async () => {
      const { app, order, factory } = setup(start);
      const base = liveEffects();
      let kept: FormBundle<Order> | undefined;
      const page = (shown: boolean) => (
        <StrictMode>
          <Host app={app as AppApi} startApp={start === 'manual'}>
            {shown ? (
              <HookPage
                factory={factory}
                onForm={(form) => {
                  kept = form;
                }}
              />
            ) : null}
          </Host>
        </StrictMode>
      );
      const view = render(page(true));
      expect(factory).toHaveBeenCalledTimes(2);
      const discarded = factory.mock.results.find((result) => result.value !== kept)!
        .value as FormBundle<Order>;

      // Узлы общей модели заняты нодами выброшенного экземпляра.
      expect(getNodeForSignal(order.$.email)).toBe(discarded.form.email);

      // Страницу сняли, приложение работает дальше.
      view.rerender(page(false));
      await settle();
      // Выброшенный экземпляр остаётся уровнем приложения и следит за моделью.
      expect(app.inspect().levels).toHaveLength(1);
      expect(isDerived(order.$.total)).toBe(true);
      act(() => {
        order.items.push({ name: 'после' });
      });
      expect(discarded.form.items.length).toBe(2);
      // Его поведение по-прежнему пишет в модель приложения.
      order.price = 5;
      expect(order.total).toBe(10);

      // Снимает его только снятие приложения.
      view.unmount();
      app.dispose();
      expect(liveEffects()).toBe(base);
      expect(isDerived(order.$.total)).toBe(false);
      expect(app.inspect().levels).toEqual([]);
    });
  }
});
