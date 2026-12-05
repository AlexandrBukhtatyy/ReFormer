// @vitest-environment happy-dom
/**
 * `useNodeHidden` — видимость узла схемы в разметке JSX.
 *
 * Хук читает `node.isHidden()` через `computed`: компонент перерисовывается, когда узел скрывается
 * или показывается — по условию `hideWhen` поведения формы и по `setHidden` / `resetHidden`, — а не
 * от каждой правки того, что читает условие. Узел берётся у сборки (`bundle.render.node(selector)`)
 * на каждом рендере: объект узла один на селектор, и подписка не пересоздаётся.
 *
 * Путь без узла (`null`) — обёртка поля без `selector`, то есть каждое поле в рендерере: хук
 * возвращает `false` и не заводит ни `computed`, ни effect. Порядок хуков от наличия узла не
 * зависит: узел может появиться и пропасть между рендерами.
 */

import { afterEach, describe, expect, it, vi } from 'vitest';
import type * as Signals from '@preact/signals-core';
import { createForm, type FormBundle } from '../../src/form/form-bundle';
import { defineFormBehavior, hideWhen } from '../../src/form/behaviors';
import type { FormModel } from '../../src/model/types';
import type { FormSchemaNode } from '../../src/form/types/schema-node';
import type { SchemaNodeControl } from '../../src/form/schema-controller';
import { useNodeHidden } from '../../src/platforms/react/hooks/use-node-hidden';
import { act, cleanup, render, renderHookCounting, screen } from '../test-utils/react';
import { createdEffects, liveEffects } from '../test-utils/effect-tracker';
import { InputStub, SectionStub } from '../test-utils/stubs';

/** Сколько `computed` создано — путь без узла не должен заводить ни одного. */
const created = vi.hoisted(() => ({ computed: 0 }));

vi.mock('@preact/signals-core', async (importOriginal) => {
  const actual = await importOriginal<typeof Signals>();
  const { trackEffects } = await import('../test-utils/effect-tracker');
  const computed: typeof actual.computed = (compute, options) => {
    created.computed++;
    return actual.computed(compute, options);
  };
  return { ...trackEffects(actual), computed };
});

interface Order {
  customerType: 'person' | 'sole' | 'company';
  companyName: string;
}

const orderSchema = (model: FormModel<Order>): FormSchemaNode => ({
  selector: 'order',
  component: SectionStub,
  children: [
    { model: model.$.customerType, component: InputStub },
    {
      selector: 'company',
      component: SectionStub,
      children: [{ model: model.$.companyName, component: InputStub }],
    },
  ],
});

const bundles: FormBundle<Order>[] = [];

/** Заказ: блок «Компания» скрыт, пока покупатель не юрлицо. */
const createOrder = (): FormBundle<Order> => {
  const bundle = createForm<Order>({
    initial: { customerType: 'person', companyName: '' },
    schema: orderSchema,
    behavior: defineFormBehavior<Order>(({ model, schema }) => {
      hideWhen(schema.node('company'), () => model.customerType !== 'company');
    }),
  });
  bundles.push(bundle);
  return bundle;
};

afterEach(() => {
  cleanup();
  for (const bundle of bundles.splice(0)) bundle.dispose();
});

/** Блок, который следует видимости узла `company` сборки. */
function CompanyBlock({ bundle }: { bundle: FormBundle<Order> }) {
  const hidden = useNodeHidden(bundle.render.node('company'));
  return hidden ? null : <section data-testid="company">Компания</section>;
}

describe('useNodeHidden — узел сборки', () => {
  it('перерисовка на смену условия hideWhen', () => {
    const bundle = createOrder();
    render(<CompanyBlock bundle={bundle} />);
    expect(screen.queryByTestId('company')).toBeNull();

    act(() => {
      bundle.model.customerType = 'company';
    });
    expect(screen.getByTestId('company').textContent).toBe('Компания');

    act(() => {
      bundle.model.customerType = 'person';
    });
    expect(screen.queryByTestId('company')).toBeNull();
  });

  it('перерисовка на setHidden и resetHidden', () => {
    const bundle = createOrder();
    render(<CompanyBlock bundle={bundle} />);

    act(() => {
      bundle.render.node('company').setHidden(false);
    });
    expect(screen.getByTestId('company')).toBeTruthy();

    act(() => {
      bundle.render.node('company').resetHidden();
    });
    expect(screen.queryByTestId('company')).toBeNull();
  });

  it('правка, которая итог не меняет, компонент не будит', () => {
    const bundle = createOrder();
    const hook = renderHookCounting(() => useNodeHidden(bundle.render.node('company')));
    const before = hook.renders();

    act(() => {
      bundle.model.customerType = 'sole'; // по-прежнему не юрлицо — скрыт
      bundle.model.companyName = 'Ромашка'; // условие это поле не читает
    });

    expect(hook.result.current).toBe(true);
    expect(hook.renders()).toBe(before);
  });

  it('узел берётся на каждом рендере — подписка одна на всё время жизни, размонтирование её снимает', () => {
    const bundle = createOrder();
    const liveBefore = liveEffects();
    const createdBefore = createdEffects();

    const hook = renderHookCounting(() => useNodeHidden(bundle.render.node('company')));
    for (let index = 0; index < 20; index++) hook.rerender();

    expect(createdEffects() - createdBefore).toBe(1);
    expect(liveEffects() - liveBefore).toBe(1);
    hook.unmount();
    expect(liveEffects()).toBe(liveBefore);
  });
});

describe('useNodeHidden — без узла', () => {
  it('null: false, без computed и без effect', () => {
    const computedBefore = created.computed;
    const effectsBefore = createdEffects();

    const hook = renderHookCounting(() => useNodeHidden(null));
    hook.rerender();

    expect(hook.result.current).toBe(false);
    expect(created.computed - computedBefore).toBe(0);
    expect(createdEffects() - effectsBefore).toBe(0);
    hook.unmount();
  });

  it('узел появляется и пропадает между рендерами: порядок хуков стабилен, подписка переносится', () => {
    const bundle = createOrder();
    const liveBefore = liveEffects();
    const hook = renderHookCounting<boolean, { node: SchemaNodeControl | null }>(
      ({ node }) => useNodeHidden(node),
      { initialProps: { node: null } }
    );
    expect(hook.result.current).toBe(false);

    hook.rerender({ node: bundle.render.node('company') });
    expect(hook.result.current).toBe(true);
    expect(liveEffects() - liveBefore).toBe(1);

    hook.rerender({ node: null });
    expect(hook.result.current).toBe(false);
    expect(liveEffects()).toBe(liveBefore);

    // Узла больше нет — его правки компонент не будят.
    const renders = hook.renders();
    act(() => {
      bundle.model.customerType = 'company';
    });
    expect(hook.renders()).toBe(renders);
  });
});
