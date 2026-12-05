// @vitest-environment happy-dom
/**
 * Проп `selector` у `FormField`, `Section` и `FieldArraySection` — разметка в JSX следует видимости
 * узлов схемы, которую задаёт поведение формы (`hideWhen`, `setHidden`).
 *
 * Внутри `FormBundleContext` элемент со `selector` рисуется, только пока узел корневой области
 * сборки виден. Вне контекста узла не найти: элемент виден, в dev одно предупреждение на элемент.
 * Без `selector` поведение прежнее: элемент виден всегда и правки узлов его не перерисовывают —
 * `FormField` оборачивает каждое поле рендерера, и путь без `selector` ничего не стоит.
 */
import { Profiler, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from 'vitest';
import { act, cleanup, render, screen } from '@testing-library/react';
import {
  arrayOf,
  createForm,
  createModel,
  type FormBundle,
  type FormGroup,
  type FormModel,
  type FormSchemaNode,
} from '@reformer/core';
import { defineFormBehavior, hideWhen } from '@reformer/core/behaviors';
import { FormBundleContext } from '@reformer/core/react';
import { Input } from '@/components/input';
import { FormField } from '@/components/form-field';
import { Section } from '@/components/section';
import { FieldArraySection } from '@/components/field-array';

interface Property {
  title: string;
}

interface Order {
  customerType: 'person' | 'company';
  companyName: string;
  hasProperty: boolean;
  properties: Property[];
}

const orderSchema = (model: FormModel<Order>): FormSchemaNode => ({
  selector: 'order',
  children: [
    {
      model: model.$.customerType,
      component: Input,
      componentProps: { label: 'Покупатель', testId: 'customerType' },
    },
    {
      selector: 'company',
      children: [
        {
          selector: 'companyName',
          model: model.$.companyName,
          component: Input,
          componentProps: { label: 'Компания', testId: 'companyName' },
        },
      ],
    },
    {
      selector: 'properties',
      model: model.$.properties,
      item: (row: FormModel<Property>): FormSchemaNode => ({
        children: [{ model: row.$.title, component: Input }],
      }),
    },
  ],
});

/** Компания — только у юрлица; имущество — только с флажком. */
const orderBehavior = defineFormBehavior<Order>(({ model, schema }) => {
  const isPerson = () => model.customerType !== 'company';
  hideWhen(schema.node('company'), isPerson);
  hideWhen(schema.node('companyName'), isPerson);
  hideWhen(schema.node('properties'), () => !model.hasProperty);
});

const bundles: FormBundle<Order>[] = [];
let warn: MockInstance<typeof console.warn>;

beforeEach(() => {
  warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
});

afterEach(() => {
  cleanup();
  for (const bundle of bundles.splice(0)) bundle.dispose();
  warn.mockRestore();
});

function createOrder(): FormBundle<Order> {
  const bundle = createForm<Order>({
    model: createModel<Order>({
      customerType: 'person',
      companyName: '',
      hasProperty: false,
      properties: arrayOf((): Property => ({ title: '' }), [{ title: 'Квартира' }]),
    }),
    schema: orderSchema,
    behavior: orderBehavior,
  });
  bundles.push(bundle);
  return bundle;
}

const PropertyRow = ({ control }: { control: FormGroup<Property> }) => (
  <FormField control={control.title} testId="property-title" />
);

/** Разметка заказа: поле, секция и массив со `selector` их узлов. */
function OrderMarkup({
  bundle,
  selectors = true,
}: {
  bundle: FormBundle<Order>;
  selectors?: boolean;
}) {
  const { form } = bundle;
  return (
    <>
      <FormField control={form.companyName} selector={selectors ? 'companyName' : undefined} />
      <Section title="Компания" selector={selectors ? 'company' : undefined} data-testid="company">
        <span>реквизиты</span>
      </Section>
      <FieldArraySection<Property>
        control={form.properties}
        itemComponent={PropertyRow}
        title="Имущество"
        selector={selectors ? 'properties' : undefined}
      />
    </>
  );
}

const withBundle = (bundle: FormBundle<Order>, children: ReactNode) => (
  <FormBundleContext.Provider value={bundle}>{children}</FormBundleContext.Provider>
);

/** Что из трёх элементов сейчас на экране. */
function shown() {
  return {
    field: screen.queryByTestId('field-companyName') !== null,
    section: screen.queryByTestId('company') !== null,
    array: document.querySelector('[data-slot="field-array-section"]') !== null,
  };
}

describe('selector внутри FormBundleContext — элемент следует видимости узла', () => {
  it('скрыт узел — элемент не рисуется; условие сменилось — рисуется', () => {
    const bundle = createOrder();
    render(withBundle(bundle, <OrderMarkup bundle={bundle} />));
    expect(shown()).toEqual({ field: false, section: false, array: false });

    act(() => {
      bundle.model.customerType = 'company';
      bundle.model.hasProperty = true;
    });
    expect(shown()).toEqual({ field: true, section: true, array: true });
    expect(screen.getByTestId('company').textContent).toContain('реквизиты');
    expect(screen.getByTestId('array-item-0')).toBeTruthy();

    act(() => {
      bundle.model.customerType = 'person';
    });
    expect(shown()).toEqual({ field: false, section: false, array: true });
  });

  it('setHidden главнее условия, resetHidden возвращает условие', () => {
    const bundle = createOrder();
    render(withBundle(bundle, <OrderMarkup bundle={bundle} />));

    act(() => {
      bundle.render.node('company').setHidden(false);
      bundle.render.node('companyName').setHidden(false);
      bundle.render.node('properties').setHidden(false);
    });
    expect(shown()).toEqual({ field: true, section: true, array: true });

    act(() => {
      bundle.render.node('company').resetHidden();
      bundle.render.node('companyName').resetHidden();
      bundle.render.node('properties').resetHidden();
    });
    expect(shown()).toEqual({ field: false, section: false, array: false });
  });

  it('selector в DOM не попадает', () => {
    const bundle = createOrder();
    act(() => {
      bundle.model.customerType = 'company';
      bundle.model.hasProperty = true;
    });
    render(withBundle(bundle, <OrderMarkup bundle={bundle} />));

    expect(document.querySelector('[selector]')).toBeNull();
    expect(warn).not.toHaveBeenCalled();
  });

  it('смена selector у FormField перерисовывает поле, несмотря на memo', () => {
    const bundle = createOrder();
    const { rerender } = render(
      withBundle(bundle, <FormField control={bundle.form.companyName} selector="companyName" />)
    );
    expect(screen.queryByTestId('field-companyName')).toBeNull();

    rerender(withBundle(bundle, <FormField control={bundle.form.companyName} />));
    expect(screen.getByTestId('field-companyName')).toBeTruthy();

    rerender(
      withBundle(bundle, <FormField control={bundle.form.companyName} selector="companyName" />)
    );
    expect(screen.queryByTestId('field-companyName')).toBeNull();
  });
});

describe('selector без FormBundleContext', () => {
  it('элементы видны; предупреждение — одно на элемент, перерисовки его не повторяют', () => {
    const bundle = createOrder();
    const { rerender } = render(<OrderMarkup bundle={bundle} />);
    rerender(<OrderMarkup bundle={bundle} />);
    act(() => {
      bundle.model.customerType = 'company';
    });

    expect(shown()).toEqual({ field: true, section: true, array: true });
    expect(warn).toHaveBeenCalledTimes(3);
    for (const [component, selector] of [
      ['FormField', 'companyName'],
      ['Section', 'company'],
      ['FieldArraySection', 'properties'],
    ]) {
      expect(warn).toHaveBeenCalledWith(
        expect.stringContaining(`[ui-kit] ${component} selector="${selector}"`)
      );
    }
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('FormBundleContext.Provider'));
  });

  it('в production предупреждения нет', () => {
    vi.stubEnv('NODE_ENV', 'production');
    try {
      const bundle = createOrder();
      render(<FormField control={bundle.form.companyName} selector="companyName-production" />);

      expect(screen.getByTestId('field-companyName')).toBeTruthy();
      expect(warn).not.toHaveBeenCalled();
    } finally {
      vi.unstubAllEnvs();
    }
  });
});

describe('без selector — поведение прежнее', () => {
  it('в контексте элементы видны при скрытых узлах и без предупреждений', () => {
    const bundle = createOrder();
    render(withBundle(bundle, <OrderMarkup bundle={bundle} selectors={false} />));

    expect(shown()).toEqual({ field: true, section: true, array: true });
    expect(warn).not.toHaveBeenCalled();
  });

  it('правки узлов поле без selector не перерисовывают', () => {
    const bundle = createOrder();
    const commits = { count: 0 };
    render(
      withBundle(
        bundle,
        <Profiler id="field" onRender={() => commits.count++}>
          <FormField control={bundle.form.companyName} />
        </Profiler>
      )
    );
    const before = commits.count;

    act(() => {
      bundle.render.node('companyName').setHidden(true);
      bundle.model.customerType = 'company';
    });

    expect(commits.count).toBe(before);
    expect(screen.getByTestId('field-companyName')).toBeTruthy();
  });
});
