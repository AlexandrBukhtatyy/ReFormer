/**
 * Поведение формы «Form» — реактивные связи над моделью.
 */
import { defineFormBehavior } from '@reformer/core/behaviors';
import type { FormShape } from './model';

export const formBehavior = defineFormBehavior<FormShape>(({ model }) => {
  // Поведения в intent не было — добавьте его здесь.
});
