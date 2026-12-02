/**
 * Поток шагов формы «Быстрый заказ»: идентификатор шага — `selector` узла шага в схеме,
 * `next()` потока проверяет правила текущего шага.
 * Подключение: createForm({ …, flow: formFlow }).
 */
import type { FormFlowConfig } from '@reformer/core';
import {
  step1Rules,
  step3Rules,
  step4Rules,
  giftWrapStepRules,
  step5Rules,
  step6Rules,
} from './form.validation';
import type { FormShape } from './model';

export const formFlow: FormFlowConfig<FormShape> = {
  steps: [
    { id: 'step1', rules: step1Rules },
    { id: 'step3', rules: step3Rules },
    { id: 'step4', rules: step4Rules },
    { id: 'giftWrapStep', rules: giftWrapStepRules },
    { id: 'step5', rules: step5Rules },
    { id: 'step6', rules: step6Rules },
  ],
};
