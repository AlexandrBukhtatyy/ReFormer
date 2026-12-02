/**
 * Тексты замечаний формы «Form»: правило несёт код, строку по коду даёт словарь.
 * Подключение: `<ValidationMessagesProvider messages={formMessages}>` (`@reformer/cdk`) над формой.
 */
import { defineIssueMessages } from '@reformer/core/i18n';

export const formMessages = defineIssueMessages({
  'captcha.async': 'Символы не совпадают',
  'login.required': 'Только латиница, цифры и _',
  'login.minLength': 'Только латиница, цифры и _',
  'login.maxLength': 'Только латиница, цифры и _',
  'login.pattern': 'Только латиница, цифры и _',
});
