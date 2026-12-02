/**
 * Поток шагов формы «Оформление заказа»: идентификатор шага — `selector` узла шага в схеме,
 * `next()` потока проверяет правила текущего шага.
 * Подключение: createForm({ …, flow: formFlow }).
 */
import type { FormFlowConfig } from '@reformer/core';
import {
  step1Rules,
  companyRules,
  deliveryMethodStepRules,
  step3Rules,
  step4Rules,
  step5Rules,
} from './form.validation';
import type { FormShape } from './model';

export const formFlow: FormFlowConfig<FormShape> = {
  steps: [
    { id: 'step1', rules: step1Rules },
    { id: 'company', rules: companyRules },
    { id: 'deliveryMethodStep', rules: deliveryMethodStepRules },
    { id: 'step3', rules: step3Rules },
    { id: 'step4', rules: step4Rules },
    { id: 'step5', rules: step5Rules },
  ],
};
