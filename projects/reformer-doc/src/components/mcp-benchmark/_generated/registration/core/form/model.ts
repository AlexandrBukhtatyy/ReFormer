// @reformer-form-build 4d63fa1965ffedca собран сервером ReFormer из form.intent.json: форму меняют через сервер (form_build; в guided — form_start, затем form_edit), а не этот файл — правка руками отсоединит его от сборки, guided её отменит
/**
 * Модель формы «Форма регистрации» — источник истины для всех остальных файлов.
 * Валидация, поведение и схема ссылаются на ЭТИ пути; менять их надо здесь.
 */
import { createModel } from '@reformer/core';

export type FormShape = {
  /** Логин */
  login: string;
  /** Email */
  email: string;
  /** Код с картинки */
  captcha: string;
  /** Пароль */
  password: string;
  /** Повтор пароля */
  confirmPassword: string;
};

/** Модель формы — по одной на сборку: `createForm({ model: createFormModel(), … })`. */
export const createFormModel = () =>
  createModel<FormShape>({
    login: '',
    email: '',
    captcha: '',
    password: '',
    confirmPassword: '',
  });
