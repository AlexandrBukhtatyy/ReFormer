/**
 * Модель формы «Регистрация» — источник истины для всех остальных файлов.
 * Валидация, поведение и схема ссылаются на ЭТИ пути; менять их надо здесь.
 */
import { createModel } from '@reformer/core';

export type FormShape = {
  /** Логин */
  login: string;
  /** Email */
  email: string;
  /** Пароль */
  password: string;
  /** Повтор пароля */
  confirmPassword: string;
  /** Капча */
  captcha: string;
};

/** Модель формы — по одной на сборку: `createForm({ model: createFormModel(), … })`. */
export const createFormModel = () =>
  createModel<FormShape>({
    login: '',
    email: '',
    password: '',
    confirmPassword: '',
    captcha: '',
  });
