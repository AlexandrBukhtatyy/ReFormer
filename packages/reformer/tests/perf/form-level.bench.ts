/**
 * Сборка формы одним вызовом (`createForm`) против формы-уровня (`formBundleLevel`) — замер, а не
 * проверка.
 *
 * Форма-уровень собирает ноды без подписок, а синхронизацию строк, поведение и живую проверку
 * запускает отдельно: строки массивов при старте сверяются второй раз. Замер показывает цену этой
 * сверки и запуска на форме с массивом строк и поведением: сборка, сборка со стартом, отдельно
 * фаза сборки (её платит и выброшенный экземпляр в `StrictMode`).
 *
 * Запуск из каталога пакета: `npm run bench` (`vitest bench --run`); `npm test` бенчи не запускает.
 * Горячий путь формы в браузере меряет A/B-замер бенча форм (`npm run bench:ab` из корня).
 */

import { bench, describe } from 'vitest';
import { arrayOf } from '../../src/model/index';
import type { FormModel } from '../../src/model/types';
import { createApp } from '../../src/app/create-app';
import { createLevel } from '../../src/levels/define-level';
import { formBundleLevel } from '../../src/form/app';
import { createForm, type CreateFormConfig } from '../../src/form/form-bundle';
import { computeFrom, defineFormBehavior, hideWhen } from '../../src/form/behaviors';
import { defineValidation, validate } from '../../src/form/validation';
import { required } from '../../src/form/validators';
import { InputStub, SectionStub } from '../test-utils/stubs';

interface Line {
  title: string;
  qty: number;
}
interface Order {
  customer: { name: string; email: string; phone: string };
  price: number;
  total: number;
  lines: Line[];
}

const LINES = 50;

const orderValue = (): Order => ({
  customer: { name: '', email: '', phone: '' },
  price: 1,
  total: 0,
  lines: arrayOf(
    (): Line => ({ title: '', qty: 0 }),
    Array.from({ length: LINES }, (_, index) => ({ title: `строка ${index}`, qty: index }))
  ),
});

const rules = defineValidation<Order>(({ model }) => {
  validate(model.$.customer.email, [required()]);
});

const behavior = defineFormBehavior<Order>(({ model, schema }) => {
  computeFrom([model.$.price], model.$.total, (price) => (price as number) * 2);
  hideWhen(schema.node('phone'), () => model.price === 0);
});

const config = (): CreateFormConfig<Order> => ({
  initial: orderValue(),
  schema: (model: FormModel<Order>) => ({
    component: SectionStub,
    children: [
      { model: model.$.customer.name, component: InputStub },
      { model: model.$.customer.email, component: InputStub },
      { model: model.$.customer.phone, component: InputStub, selector: 'phone' },
      { model: model.$.price, component: InputStub },
      {
        model: model.$.lines,
        item: (line: FormModel<Line>) => ({
          children: [
            { model: line.$.title, component: InputStub },
            { model: line.$.qty, component: InputStub },
          ],
        }),
      },
    ],
  }),
  behavior,
  validation: { rules, strategy: 'change' },
});

const options = { iterations: 200, time: 0, warmupIterations: 20, warmupTime: 0 };

describe(`форма с массивом из ${LINES} строк и поведением — сборка и снятие`, () => {
  bench(
    'createForm + живая проверка',
    () => {
      const bundle = createForm(config());
      const stop = bundle.validation!.controller.start();
      stop();
      bundle.dispose();
    },
    options
  );

  bench(
    'formBundleLevel вне приложения (сборка и старт)',
    () => {
      createLevel(formBundleLevel(config())).dispose();
    },
    options
  );

  bench(
    'formBundleLevel — только фаза сборки (выброшенный экземпляр)',
    () => {
      const app = createApp({ start: 'manual' });
      app.create(formBundleLevel(config()));
      app.dispose();
    },
    options
  );
});
