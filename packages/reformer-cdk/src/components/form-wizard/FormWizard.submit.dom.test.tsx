// @vitest-environment happy-dom
/**
 * FormWizard — отправка кнопкой `FormWizard.Submit` (compound-режим `FormWizard.Actions`) внутри
 * `FormBundleContext.Provider`, обработчик — простой `onSubmit={handler}`.
 *
 * В сборке визард отправляет через `bundle.submission`: клик на последнем шаге сначала проверяет
 * всю форму. Валидная форма — обработчик ровно один раз; замечания — ни разу, а поле помечено
 * тронутым. Render-props-режим `FormWizard.Actions` проверен в `FormWizard.test.tsx`; здесь —
 * живой клик по кнопке compound-режима.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { createForm, type FormBundle } from '@reformer/core';
import { FormBundleContext } from '@reformer/core/react';
import { defineValidation, validate } from '@reformer/core/validation';
import { required } from '@reformer/core/validators';
import { FormWizard } from './FormWizard';

interface Shape {
  amount: string;
  phone: string;
}

const amountRules = defineValidation<Shape>(({ model }) => {
  validate(model.$.amount, [required()]);
});
const phoneRules = defineValidation<Shape>(({ model }) => {
  validate(model.$.phone, [required()]);
});

const bundles: FormBundle<Shape>[] = [];

function createBundle(): FormBundle<Shape> {
  const bundle = createForm<Shape>({
    initial: { amount: '', phone: '' },
    flow: {
      steps: [
        { id: 'loan', rules: amountRules },
        { id: 'contacts', rules: phoneRules },
      ],
    },
  });
  bundles.push(bundle);
  return bundle;
}

beforeEach(() => {
  vi.spyOn(window, 'scrollTo').mockImplementation(() => {});
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  for (const bundle of bundles.splice(0)) bundle.dispose();
});

/** Визард на два шага с кнопками compound-режима; сумма заполнена, поток — на последнем шаге. */
async function renderOnLastStep(bundle: FormBundle<Shape>, handler: () => void): Promise<void> {
  render(
    <FormBundleContext.Provider value={bundle}>
      <FormWizard>
        <FormWizard.Step>
          <h2>Loan</h2>
        </FormWizard.Step>
        <FormWizard.Step>
          <h2>Contacts</h2>
        </FormWizard.Step>
        <FormWizard.Actions onSubmit={handler}>
          <FormWizard.Next>Next</FormWizard.Next>
          <FormWizard.Submit>Send</FormWizard.Submit>
        </FormWizard.Actions>
      </FormWizard>
    </FormBundleContext.Provider>
  );
  bundle.model.amount = '100000';
  await act(async () => {
    fireEvent.click(screen.getByText('Next'));
  });
  await waitFor(() => expect(screen.getByText('Contacts')).toBeTruthy());
}

/** Дать отработать проверке и обработчику: микротаски и один макротаск. */
const settle = () =>
  act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
  });

describe('FormWizard.Submit в сборке — отправка через проверку', () => {
  it('валидная форма — обработчик ровно один раз', async () => {
    const bundle = createBundle();
    const handler = vi.fn();
    await renderOnLastStep(bundle, handler);

    bundle.model.phone = '+7 900 000-00-00';
    await act(async () => {
      fireEvent.click(screen.getByText('Send'));
    });
    await waitFor(() => expect(handler).toHaveBeenCalledTimes(1));
    await settle();

    expect(handler).toHaveBeenCalledTimes(1);
  });

  it('замечания — обработчик ни разу, поле тронуто', async () => {
    const bundle = createBundle();
    const handler = vi.fn();
    await renderOnLastStep(bundle, handler);

    await act(async () => {
      fireEvent.click(screen.getByText('Send'));
    });
    await waitFor(() => expect(bundle.form.phone.touched.value).toBe(true));
    await settle();

    expect(handler).not.toHaveBeenCalled();
  });
});
