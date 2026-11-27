// @reformer-form-build 113785942a1149b7 собран сервером ReFormer из form.intent.json: форму меняют через сервер (form_build; в guided — form_start, затем form_edit), а не этот файл — правка руками отсоединит его от сборки, guided её отменит
/**
 * Валидация формы «Регистрация» — правила над МОДЕЛЬЮ, не в схеме разметки.
 * Подключение: createForm({ …, validation: formValidation }).
 */
import { defineValidation, validate, validateAsync } from '@reformer/core/validation';
import type { AsyncRule } from '@reformer/core/validation';
import { email, maxLength, minLength, pattern, required } from '@reformer/core/validators';
import type { FormShape } from './model';

/** Асинхронная проверка поля `captcha`. Константа модуля: ядро помнит ответ по ссылке на правило. */
const captchaAsyncRule: AsyncRule<FormShape['captcha']> = async (value) => {
  if (!value) return null;
  await new Promise((resolve) => setTimeout(resolve, 300));
  return String(value).toUpperCase() === 'ABC123' ? null : { code: 'captcha.async' };
};

export const formValidation = defineValidation<FormShape>(({ model, cross }) => {
  validate(model.$.login, [
    required({ code: 'login.required' }),
    minLength(3, { code: 'login.minLength' }),
    maxLength(20, { code: 'login.maxLength' }),
    pattern(/^[A-Za-z0-9_]+$/, { code: 'login.pattern' }),
  ]);
  validate(model.$.email, [required({ code: 'email.required' }), email({ code: 'email.email' })]);
  validate(model.$.password, [
    required({ code: 'password.required' }),
    minLength(8, { code: 'password.minLength' }),
  ]);
  validate(model.$.confirmPassword, [required({ code: 'confirmPassword.required' })]);
  cross(model.$.confirmPassword, (values) =>
    values.confirmPassword === values.password ? null : { code: 'confirmPassword.cross' }
  );
  validate(model.$.captcha, [
    required({ code: 'captcha.required' }),
    minLength(6, { code: 'captcha.minLength' }),
    maxLength(6, { code: 'captcha.maxLength' }),
  ]);
  validateAsync(model.$.captcha, [captchaAsyncRule]);
});
