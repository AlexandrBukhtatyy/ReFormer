// @reformer-form-build af43a9ccc0361c6f собран сервером ReFormer из form.intent.json: форму меняют через сервер (form_build; в guided — form_start, затем form_edit), а не этот файл — правка руками отсоединит его от сборки, guided её отменит
/**
 * Поток шагов формы «Оформление заказа»: идентификатор шага — `selector` узла шага в схеме,
 * `next()` потока проверяет правила текущего шага.
 * Подключение: createForm({ …, flow: formFlow }).
 */
import type { FormFlowConfig } from '@reformer/core';
import {
  step1Rules,
  companyRules,
  step3Rules,
  step4Rules,
  step5Rules,
  step6Rules,
} from './form.validation';
import type { Order } from './model';

export const formFlow: FormFlowConfig<Order> = {
  steps: [
    { id: 'step1', rules: step1Rules },
    { id: 'company', rules: companyRules },
    { id: 'step3', rules: step3Rules },
    { id: 'step4', rules: step4Rules },
    { id: 'step5', rules: step5Rules },
    { id: 'step6', rules: step6Rules },
  ],
};
