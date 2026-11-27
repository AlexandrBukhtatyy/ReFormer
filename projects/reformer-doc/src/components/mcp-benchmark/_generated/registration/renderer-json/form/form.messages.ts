// @reformer-form-build 39b6de18db8908fb собран сервером ReFormer из form.intent.json: форму меняют через сервер (form_build; в guided — form_start, затем form_edit), а не этот файл — правка руками отсоединит его от сборки, guided её отменит
/**
 * Тексты замечаний формы «Регистрация»: правило несёт код, строку по коду даёт словарь.
 * Подключение: `<ValidationMessagesProvider messages={formMessages}>` (`@reformer/cdk`) над формой.
 */
import { defineIssueMessages } from '@reformer/core/i18n';

export const formMessages = defineIssueMessages({
  'login.required': 'Введите логин',
  'login.minLength': 'Минимум 3 символа',
  'login.maxLength': 'Максимум 20 символов',
  'login.pattern': 'Только латиница, цифры и _',
  'email.required': 'Введите email',
  'email.email': 'Неверный формат email',
  'password.required': 'Введите пароль',
  'password.minLength': 'Минимум 8 символов',
  'confirmPassword.required': 'Повторите пароль',
  'confirmPassword.cross': 'Пароли не совпадают',
  'captcha.required': 'Введите код',
  'captcha.minLength': '6 символов',
  'captcha.maxLength': '6 символов',
  'captcha.async': 'Символы не совпадают',
});
