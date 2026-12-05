// @vitest-environment happy-dom
/**
 * `FormWizard` в разметке JSX внутри `FormBundleContext.Provider` с простым `onSubmit={handler}`.
 *
 * Провайдер сборки разметка ставит ради видимости узлов (`selector`), и визард тогда отправляет
 * через `bundle.submission`: кнопка «Отправить» на последнем шаге сначала проверяет всю форму.
 * Валидная форма — обработчик ровно один раз, со значениями формы; замечания — ни разу, а поля
 * помечены тронутыми, и замечание видно. Двойной клик второго вызова не даёт.
 *
 * Форма и поток — из контекста либо пропсами (как в примерах визарда для JSX): итог один.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { createForm, type FormBundle, type FormGroup } from '@reformer/core';
import { FormBundleContext } from '@reformer/core/react';
import { defineValidation, validate } from '@reformer/core/validation';
import { required } from '@reformer/core/validators';
import { Input } from '@/components/input';
import { FormField } from '@/components/form-field';
import { FormWizard, type FormWizardStep } from './index';

interface Application {
  amount: string;
  phone: string;
}

const loanRules = defineValidation<Application>(({ model }) => {
  validate(model.$.amount, [required()]);
});
const contactsRules = defineValidation<Application>(({ model }) => {
  validate(model.$.phone, [required()]);
});

const bundles: FormBundle<Application>[] = [];

function createApplication(): FormBundle<Application> {
  const bundle = createForm<Application>({
    initial: { amount: '', phone: '' },
    schema: (model) => ({
      children: [
        { model: model.$.amount, component: Input, componentProps: { testId: 'amount' } },
        { model: model.$.phone, component: Input, componentProps: { testId: 'phone' } },
      ],
    }),
    flow: {
      steps: [
        { id: 'loan', rules: loanRules },
        { id: 'contacts', rules: contactsRules },
      ],
    },
  });
  bundles.push(bundle);
  return bundle;
}

const LoanStep = ({ control }: { control: FormGroup<Application> }) => (
  <FormField control={control.amount} />
);
const ContactsStep = ({ control }: { control: FormGroup<Application> }) => (
  <FormField control={control.phone} />
);

const STEPS: FormWizardStep<Application>[] = [
  { number: 1, title: 'Кредит', body: LoanStep },
  { number: 2, title: 'Контакты', body: ContactsStep },
];

afterEach(() => {
  cleanup();
  for (const bundle of bundles.splice(0)) bundle.dispose();
});

/** Визард внутри провайдера: форма и поток — из контекста либо пропсами. */
function renderWizard(
  bundle: FormBundle<Application>,
  handler: (values: Application) => void,
  props: 'context' | 'props'
) {
  render(
    <FormBundleContext.Provider value={bundle}>
      {props === 'context' ? (
        <FormWizard<Application> steps={STEPS} onSubmit={handler} />
      ) : (
        <FormWizard<Application>
          form={bundle.form}
          flow={bundle.flow}
          steps={STEPS}
          onSubmit={handler}
        />
      )}
    </FormBundleContext.Provider>
  );
}

/** Пройти первый шаг: сумма заполнена, «Далее» — на шаге контактов. */
async function toLastStep(bundle: FormBundle<Application>): Promise<void> {
  bundle.model.amount = '100000';
  await act(async () => {
    fireEvent.click(screen.getByTestId('btn-next'));
  });
  await waitFor(() => expect(screen.getByTestId('btn-submit')).toBeTruthy());
}

/** Дать отработать проверке и обработчику: микротаски и один макротаск. */
const settle = () =>
  act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
  });

describe.each(['context', 'props'] as const)(
  'FormWizard в FormBundleContext, форма и поток — %s: отправка через проверку сборки',
  (props) => {
    it('валидная форма — обработчик ровно один раз, со значениями формы', async () => {
      const bundle = createApplication();
      const handler = vi.fn();
      renderWizard(bundle, handler, props);
      await toLastStep(bundle);

      bundle.model.phone = '+7 900 000-00-00';
      await act(async () => {
        fireEvent.click(screen.getByTestId('btn-submit'));
      });
      await waitFor(() => expect(handler).toHaveBeenCalledTimes(1));
      await settle();

      expect(handler).toHaveBeenCalledTimes(1);
      expect(handler).toHaveBeenCalledWith({ amount: '100000', phone: '+7 900 000-00-00' });
    });

    it('замечания — обработчик ни разу; поле тронуто, замечание на экране', async () => {
      const bundle = createApplication();
      const handler = vi.fn();
      renderWizard(bundle, handler, props);
      await toLastStep(bundle);

      await act(async () => {
        fireEvent.click(screen.getByTestId('btn-submit'));
      });
      await waitFor(() => expect(bundle.form.phone.touched.value).toBe(true));
      await settle();

      expect(handler).not.toHaveBeenCalled();
      expect(screen.getByTestId('error-phone').textContent).not.toBe('');
    });

    it('двойной клик по «Отправить» — две отправки, обработчик один раз', async () => {
      const bundle = createApplication();
      const submissions = vi.spyOn(bundle.submission, 'submit');
      const handler = vi.fn();
      renderWizard(bundle, handler, props);
      await toLastStep(bundle);

      bundle.model.phone = '+7 900 000-00-00';
      await act(async () => {
        const submit = screen.getByTestId('btn-submit');
        fireEvent.click(submit);
        fireEvent.click(submit);
      });
      await waitFor(() => expect(handler).toHaveBeenCalled());
      await settle();

      // Обе отправки дошли до сборки: вторая сменила проверку первой (`cancelled`).
      expect(submissions).toHaveBeenCalledTimes(2);
      expect(handler).toHaveBeenCalledTimes(1);
    });

    it('onSubmit, который сам отправляет через сборку (пример визарда без провайдера), — один вызов', async () => {
      const bundle = createApplication();
      const save = vi.fn();
      renderWizard(bundle, () => void bundle.submission.submit(save), props);
      await toLastStep(bundle);

      bundle.model.phone = '+7 900 000-00-00';
      await act(async () => {
        fireEvent.click(screen.getByTestId('btn-submit'));
      });
      await waitFor(() => expect(save).toHaveBeenCalledTimes(1));
      await settle();

      // Проверка прошла дважды (визард и сам обработчик), отправка — одна.
      expect(save).toHaveBeenCalledTimes(1);
    });

    it('отправка идёт через проверку сборки, а не мимо неё', async () => {
      const bundle = createApplication();
      const submissions = vi.spyOn(bundle.submission, 'submit');
      const handler = vi.fn();
      renderWizard(bundle, handler, props);
      await toLastStep(bundle);

      bundle.model.phone = '+7 900 000-00-00';
      await act(async () => {
        fireEvent.click(screen.getByTestId('btn-submit'));
      });
      await waitFor(() => expect(handler).toHaveBeenCalledTimes(1));

      expect(submissions).toHaveBeenCalledTimes(1);
      await expect(submissions.mock.results[0].value).resolves.toMatchObject({
        status: 'submitted',
      });
    });
  }
);
