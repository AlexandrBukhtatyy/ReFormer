/**
 * Реестр компонентов формы «Регистрация»: что рендерить под каждый
 * `$component(...)` из layout-схемы. Новый компонент в схеме → регистрация здесь.
 */
import { FormField, Box, Button, Input, InputPassword } from '@reformer/ui-kit';
import { defineRegistry, FIELD_WRAPPER, type ComponentRegistry } from '@reformer/renderer-json';

export function createRegistry(): ComponentRegistry {
  return defineRegistry((reg) => {
    // Системная обёртка листа: label + ошибки. Сборка кладёт её в бандл формы.
    reg.component(FIELD_WRAPPER, FormField);
    reg.component('Box', Box);
    reg.component('Button', Button);
    reg.component('Input', Input);
    reg.component('InputPassword', InputPassword);
  });
}
