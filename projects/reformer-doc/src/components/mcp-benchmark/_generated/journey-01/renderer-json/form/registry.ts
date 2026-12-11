/**
 * Реестр компонентов формы «Оформление заказа в интернет-магазине»: что рендерить под каждый
 * `$component(...)` из layout-схемы. Новый компонент в схеме → регистрация здесь.
 */
import {
  FormField,
  Box,
  Button,
  CheckboxWithLabel,
  FieldArray,
  Input,
  InputMask,
  InputNumber,
  RadioGroupOptions,
  Section,
  SelectAsync,
  SelectMulti,
  Slider,
  SwitchWithLabel,
  Textarea,
} from '@reformer/ui-kit';
import { DatePicker } from '@reformer/ui-kit/date-picker';
import { defineRegistry, FIELD_WRAPPER, type ComponentRegistry } from '@reformer/renderer-json';

export function createRegistry(): ComponentRegistry {
  return defineRegistry((reg) => {
    // Системная обёртка листа: label + ошибки. Сборка кладёт её в бандл формы.
    reg.component(FIELD_WRAPPER, FormField);
    reg.component('Box', Box);
    reg.component('Button', Button);
    reg.component('Checkbox', CheckboxWithLabel);
    reg.component('DatePicker', DatePicker);
    reg.component('FieldArray', FieldArray);
    reg.component('Input', Input);
    reg.component('InputMask', InputMask);
    reg.component('InputNumber', InputNumber);
    reg.component('RadioGroup', RadioGroupOptions);
    reg.component('Section', Section);
    reg.component('Select', SelectAsync);
    reg.component('SelectMulti', SelectMulti);
    reg.component('Slider', Slider);
    reg.component('Switch', SwitchWithLabel);
    reg.component('Textarea', Textarea);
  });
}
