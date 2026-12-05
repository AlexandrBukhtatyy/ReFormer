/**
 * Скрыт ли узел схемы — `schema.node(selector).isHidden()` — и один объект узла на селектор.
 *
 * `isHidden()` — публичное чтение видимости узла: так её считают рендерер и поток шагов, а
 * разметка в JSX читает её через `useNodeHidden`. Порядок: принудительное значение (`setHidden`),
 * иначе условия `hideWhen`, иначе узел виден. Чтение реактивно — `computed` над ним следует и смене
 * условия, и принудительному значению, и условию, записанному после первого чтения.
 *
 * Объект узла один на селектор области: React-хук держит его зависимостью, и новый объект на каждый
 * вызов пересоздавал бы подписку на каждом рендере. Ref узла по-прежнему один на селектор.
 */

import { afterEach, describe, expect, it } from 'vitest';
import { computed, effect } from '@preact/signals-core';
import { createForm, type FormBundle } from '../../../src/form/form-bundle';
import { defineFormBehavior, hideWhen, type FormBehavior } from '../../../src/form/behaviors';
import { createSchemaScope, type SchemaNodeControl } from '../../../src/form/schema-controller';
import type { FormModel } from '../../../src/model/types';
import type { FormSchemaNode } from '../../../src/form/types/schema-node';
import { InputStub, SectionStub } from '../../test-utils/stubs';

interface Order {
  customerType: 'person' | 'company';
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

/** Компания нужна только юрлицу. */
const companyOnly = defineFormBehavior<Order>(({ model, schema }) => {
  hideWhen(schema.node('company'), () => model.customerType !== 'company');
});

const bundles: FormBundle<Order>[] = [];

const createOrder = (behavior?: FormBehavior<Order>): FormBundle<Order> => {
  const bundle = createForm<Order>({
    initial: { customerType: 'person', companyName: '' },
    schema: orderSchema,
    ...(behavior ? { behavior } : {}),
  });
  bundles.push(bundle);
  return bundle;
};

afterEach(() => {
  for (const bundle of bundles.splice(0)) bundle.dispose();
});

describe('schema-controller — isHidden: скрыт ли узел', () => {
  it('без правил узел виден', () => {
    const bundle = createOrder();

    expect(bundle.render.node('company').isHidden()).toBe(false);
    expect(createSchemaScope().node('company').isHidden()).toBe(false);
  });

  it('условие hideWhen: узел скрыт, пока условие истинно', () => {
    const bundle = createOrder(companyOnly);
    const company = bundle.render.node('company');

    expect(company.isHidden()).toBe(true);
    bundle.model.customerType = 'company';
    expect(company.isHidden()).toBe(false);
    bundle.model.customerType = 'person';
    expect(company.isHidden()).toBe(true);
  });

  it('принудительное значение главнее условия, resetHidden возвращает условие', () => {
    const bundle = createOrder(companyOnly);
    const company = bundle.render.node('company');

    company.setHidden(false);
    expect(company.isHidden()).toBe(false);

    bundle.model.customerType = 'company';
    company.setHidden(true);
    expect(company.isHidden()).toBe(true);

    company.resetHidden();
    expect(company.isHidden()).toBe(false);
  });

  it('принудительное значение без условия: setHidden скрывает, resetHidden показывает', () => {
    const company = createSchemaScope().node('company');

    company.setHidden(true);
    expect(company.isHidden()).toBe(true);
    company.resetHidden();
    expect(company.isHidden()).toBe(false);
  });

  it('effect над isHidden следует смене условия и не будится тем, чего условие не читает', () => {
    const bundle = createOrder(companyOnly);
    const seen: boolean[] = [];
    const stop = effect(() => {
      seen.push(bundle.render.node('company').isHidden());
    });

    bundle.model.customerType = 'company';
    bundle.model.companyName = 'Ромашка';
    bundle.model.customerType = 'person';
    stop();

    expect(seen).toEqual([true, false, true]);
  });

  it('computed над isHidden следует setHidden и resetHidden', () => {
    const bundle = createOrder(companyOnly);
    const company = bundle.render.node('company');
    const hidden = computed(() => company.isHidden());
    bundle.model.customerType = 'company';
    expect(hidden.value).toBe(false);

    company.setHidden(true);
    expect(hidden.value).toBe(true);
    company.resetHidden();
    expect(hidden.value).toBe(false);
  });

  it('условие, записанное после первого чтения, видно подписчику', () => {
    const bundle = createOrder();
    const company = bundle.render.node('company');
    const hidden = computed(() => company.isHidden());
    expect(hidden.value).toBe(false);

    // Правило пишется позже первого чтения — как у поведения, подключённого после монтирования.
    hideWhen(company, () => bundle.model.customerType !== 'company');
    expect(hidden.value).toBe(true);

    bundle.model.customerType = 'company';
    expect(hidden.value).toBe(false);
  });

  it('снятие сборки снимает условие её поведения: узел снова виден', () => {
    const bundle = createOrder(companyOnly);
    const company = bundle.render.node('company');
    const hidden = computed(() => company.isHidden());
    expect(hidden.value).toBe(true);

    bundle.dispose();

    expect(hidden.value).toBe(false);
  });

  it('узел схемы поведения читает то же, что узел сборки', () => {
    let fromBehavior: SchemaNodeControl | undefined;
    const bundle = createOrder(
      defineFormBehavior<Order>(({ model, schema }) => {
        fromBehavior = schema.node('company');
        hideWhen(fromBehavior, () => model.customerType !== 'company');
      })
    );

    expect(fromBehavior!.isHidden()).toBe(true);
    bundle.render.node('company').setHidden(false);
    expect(fromBehavior!.isHidden()).toBe(false);
  });
});

describe('schema-controller — один объект узла на селектор', () => {
  it('повторный node(selector) отдаёт тот же объект; другой селектор — другой', () => {
    const scope = createSchemaScope();
    const company = scope.node('company');

    expect(scope.node('company')).toBe(company);
    expect(scope.node('person')).not.toBe(company);
    expect(company.__selector).toBe('company');
  });

  it('node, взятый отдельно от области, отдаёт те же объекты', () => {
    const scope = createSchemaScope();
    const { node } = scope;

    expect(node('company')).toBe(scope.node('company'));
  });

  it('у сборки render.node — узел корневой области, один на селектор', () => {
    const bundle = createOrder();
    const root = bundle.render.controller.scopeOf(bundle.model);

    expect(bundle.render.node('company')).toBe(bundle.render.node('company'));
    expect(bundle.render.node('company')).toBe(root.node('company'));
  });

  it('у каждой сборки свой объект узла и свои правила', () => {
    const first = createOrder(companyOnly);
    const second = createOrder(companyOnly);

    expect(first.render.node('company')).not.toBe(second.render.node('company'));
    first.dispose();
    expect(first.render.node('company').isHidden()).toBe(false);
    expect(second.render.node('company').isHidden()).toBe(true);
  });

  it('области над одним хранилищем держат свои объекты, но читают одно хранилище', () => {
    const owner = createSchemaScope();
    const view = createSchemaScope(owner.__overrideMaps);

    view.node('company').setHidden(true);

    expect(view.node('company')).not.toBe(owner.node('company'));
    expect(owner.node('company').isHidden()).toBe(true);
  });

  it('ref узла — по-прежнему один на селектор', () => {
    const scope = createSchemaScope();

    expect(scope.node('company').getRef()).toBe(scope.node('company').getRef());
  });

  it('методы цепочкой отдают тот же объект', () => {
    const company = createSchemaScope().node('company');

    expect(company.setHidden(true).resetHidden().patchProps({ title: 'x' }).resetProps()).toBe(
      company
    );
  });
});
