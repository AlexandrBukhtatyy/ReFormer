// @vitest-environment happy-dom
/**
 * Форма-уровень (`formBundleLevel`) в React: кто запускает её живую часть и что остаётся от
 * второго вызова фабрики в `StrictMode`.
 *
 * - `useFormBundle` с формой-уровнем запускает её живую часть — поведение, синхронизацию строк,
 *   живую проверку — в эффекте, а не армирует проверку сам.
 * - `useAppLevel` собирает форму-уровень в рендере одной первой фазой, без регистрации в
 *   приложении, а подключает и запускает после монтирования: экземпляр, выброшенный двойным
 *   рендером `StrictMode`, подписок на модель приложения не оставляет.
 * - Ограничение: `app.create` в фабрике `useFormBundle` регистрирует в приложении оба экземпляра,
 *   а приложение запускает и выброшенный — сразу, если оно запущено, или при следующем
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
import type { LevelSpec } from '../../src/levels/define-level';
import { formBundleLevel } from '../../src/form/app';
import type { CreateFormConfig, FormBundle } from '../../src/form/form-bundle';
import { computeFrom, defineFormBehavior } from '../../src/form/behaviors';
import { defineValidation, validate } from '../../src/form/validation';
import type { ValidationIssue } from '../../src/form/types/index';
import { getNodeForSignal } from '../../src/form/signal-node-registry';
import { isDerived } from '../../src/model/derived-registry';
import { useFormBundle } from '../../src/platforms/react/hooks/use-form-bundle';
import { AppProvider } from '../../src/platforms/react/app/app-provider';
import { useAppLevel } from '../../src/platforms/react/app/use-app-level';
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
 * Спецификация, которая запоминает лицо каждой сборки: так тест видит и экземпляр, который
 * `StrictMode` выбросил.
 */
function recorded<F extends object>(spec: LevelSpec<F>, built: F[]): LevelSpec<F> {
  const setup = (context: never, options: never): F => {
    const face = spec.def.setup(context, options) as F;
    built.push(face);
    return face;
  };
  return { ...spec, def: Object.create(spec.def, { setup: { value: setup } }) as typeof spec.def };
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

/** Страница, которая владеет формой-уровнем через `useAppLevel`. */
function LevelPage(props: {
  spec: LevelSpec<FormBundle<Order>>;
  onForm: (form: FormBundle<Order>) => void;
}): ReactNode {
  props.onForm(useAppLevel(props.spec, { key: 'order' }));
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
  for (const [name, start] of Object.entries(STARTS)) {
    it(`useAppLevel: выброшенный экземпляр не оставляет подписок (${name})`, async () => {
      /** Страница под провайдером приложения; `strict` — двойной рендер и эффекты разработки. */
      const mount = (strict: boolean) => {
        const context = setup(start);
        const built: FormBundle<Order>[] = [];
        const spec = recorded(formBundleLevel<Order>(context.config), built);
        const shown: FormBundle<Order>[] = [];
        const page = (visible: boolean) => {
          const tree = (
            <AppProvider app={context.app as AppApi}>
              {visible ? <LevelPage spec={spec} onForm={(form) => shown.push(form)} /> : null}
            </AppProvider>
          );
          return strict ? <StrictMode>{tree}</StrictMode> : tree;
        };
        const base = liveEffects();
        const view = render(page(true));
        return { ...context, built, kept: shown.at(-1)!, base, view, page };
      };

      // Образец: одна сборка без StrictMode — столько эффектов держит живая форма.
      const single = mount(false);
      expect(single.built).toHaveLength(1);
      const live = liveEffects() - single.base;
      expect(live).toBeGreaterThan(0);
      single.view.unmount();
      await settle();
      single.app.dispose();

      const { app, order, built, kept, base, view, page } = mount(true);
      // Уровень собран дважды — только первой фазой; подключён и запущен один экземпляр.
      expect(built).toHaveLength(2);
      const discarded = built.find((face) => face !== kept)!;
      expect(discarded).toBeDefined();
      expect(app.inspect().levels.filter((level) => level.local)).toHaveLength(1);
      // Подписок столько же, сколько у одной живой формы: выброшенный не держит ни одной.
      expect(liveEffects() - base).toBe(live);
      expect(order.total).toBe(2);
      // Узлы общей модели знают ноды оставленного экземпляра, а не выброшенного.
      expect(getNodeForSignal(order.$.email)).toBe(kept.form.email);
      act(() => {
        order.items.push({ name: 'вторая' });
      });
      expect(kept.form.items.length).toBe(2);
      expect(discarded.form.items.length).toBe(1);

      // Страницу сняли, приложение работает дальше: форма снята вместе со страницей.
      view.rerender(page(false));
      await settle();
      expect(liveEffects()).toBe(base);
      expect(app.inspect().levels).toEqual([]);
      expect(isDerived(order.$.total)).toBe(false);
      expect(getNodeForSignal(order.$.email)).toBeUndefined();
      order.price = 5;
      expect(order.total).toBe(2);
      act(() => {
        order.items.push({ name: 'после' });
      });
      expect(kept.form.items.length).toBe(2);
      expect(discarded.form.items.length).toBe(1);
      view.unmount();
      app.dispose();
    });
  }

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
