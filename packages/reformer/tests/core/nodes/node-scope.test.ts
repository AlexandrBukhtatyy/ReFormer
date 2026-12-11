/**
 * Область нод сборки (`createNodeScope`): по ручке модели — нода именно этой сборки. Сценарии через
 * сборку формы — в nested-scopes и create-form-compiled; здесь — сама область: ручки не из модели и
 * их явная перепривязка, ручка чужой сборки у области без корня, область над подмоделью.
 */
import { describe, expect, it } from 'vitest';
import { createModel } from '../../../src/model/index';
import { modelNodeOf } from '../../../src/model/model-signals-proxy';
import { createFormFromModel } from '../../../src/form/create-form';
import {
  createNodeScope,
  getNodeForSignal,
  registerSignalNode,
} from '../../../src/form/signal-node-registry';
import type { FormNode } from '../../../src/form/types/nodes';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const node = (name: string): FormNode<any> => ({ name }) as unknown as FormNode<any>;

interface Profile {
  email: string;
  address: { city: string };
}

const createProfile = () => {
  const model = createModel<Profile>({ email: 'a@b.c', address: { city: 'Казань' } });
  const form = createFormFromModel<Profile>({ model });
  return { model, form };
};

describe('область нод сборки: ручки не из модели', () => {
  it('своя запись главнее более ранней перепривязки, а более поздняя перепривязка — главнее своей', () => {
    const scope = createNodeScope();
    const handle = {};
    const own = node('своя');
    const redirected = node('перепривязка');

    registerSignalNode(handle, redirected);
    scope.register(handle, own);
    expect(scope.get(handle)).toBe(own);

    registerSignalNode(handle, redirected);
    expect(scope.get(handle)).toBe(redirected);
  });

  it('без перепривязки — своя запись; чужая ручка — как в общем реестре', () => {
    const scope = createNodeScope();
    const handle = {};
    const own = node('своя');

    scope.register(handle, own);

    expect(scope.get(handle)).toBe(own);
    expect(scope.get({})).toBeUndefined();
  });
});

describe('область нод сборки: ручки модели', () => {
  it('ручку привязала другая сборка, корня у области нет — нода общего реестра', () => {
    const { model, form } = createProfile();
    const scope = createNodeScope();

    expect(scope.get(model.$.email)).toBe(form.email);
    expect(getNodeForSignal(model.$.email)).toBe(form.email);
  });

  it('область над подмоделью находит свою ноду по пути от своего корня', () => {
    const { model, form } = createProfile();
    const scope = createNodeScope();
    scope.attachRoot(form.address as never, modelNodeOf(model.$.address)!);

    expect(scope.get(model.$.address.city)).toBe(form.address.city);
    expect(scope.get(model.$.address)).toBe(form.address);
    // Поле вне подмодели — не нода этой области: как в общем реестре.
    expect(scope.get(model.$.email)).toBe(form.email);
  });
});
