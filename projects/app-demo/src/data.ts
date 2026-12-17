/**
 * Данные демо: учётные записи для входа и справочник пользователей, над которым стоит таблица.
 *
 * Учётная запись — тот, кто вошёл (`admin` или `viewer`): его роль решает, что можно делать.
 * Пользователь справочника — строка таблицы: её правят и удаляют.
 */
import type { ThemePreference } from '@reformer/core/theme';

/** Роль учётной записи: администратор правит и удаляет, наблюдатель только смотрит. */
export type DemoRole = 'admin' | 'viewer';

/** Учётная запись — профиль вошедшего (`model.profile`, `auth.user`). */
export interface DemoAccount {
  /** Имя для входа. */
  readonly login: string;
  /** Имя для приветствия. */
  readonly name: string;
  readonly role: DemoRole;
}

/** Данные входа. */
export interface DemoCredentials {
  readonly login: string;
  readonly password: string;
}

/** Пользователь справочника — строка таблицы. */
export interface DemoUser {
  id: number;
  name: string;
  email: string;
  city: string;
}

/** Языки демо. */
export type DemoLanguage = 'ru' | 'en';

/** Настройки пользователя: тема и язык. Помнятся в хранилище (`persist`). */
export interface DemoSettings {
  theme: ThemePreference;
  lang: DemoLanguage;
}

/** Учётные записи поддельного сервера: имя для входа → пароль и профиль. */
export const DEMO_ACCOUNTS: Readonly<
  Record<string, { readonly password: string; readonly account: DemoAccount }>
> = {
  admin: { password: 'admin', account: { login: 'admin', name: 'Ada', role: 'admin' } },
  viewer: { password: 'viewer', account: { login: 'viewer', name: 'Victor', role: 'viewer' } },
};

/**
 * Справочник на старте: кириллица и латиница вперемешку, часть имён со строчной. Сортировка по
 * имени идёт коллацией языка приложения: у русского кириллица стоит раньше латиницы, у
 * английского — позже, а регистр порядок не ломает.
 */
export const DEMO_USERS: readonly DemoUser[] = [
  { id: 1, name: 'Иван Петров', email: 'ivan@example.com', city: 'Москва' },
  { id: 2, name: 'анна Смирнова', email: 'anna@example.com', city: 'Казань' },
  { id: 3, name: 'Борис Орлов', email: 'boris@example.com', city: 'Пермь' },
  { id: 4, name: 'Alice Brown', email: 'alice@example.com', city: 'London' },
  { id: 5, name: 'Zoe Adams', email: 'zoe@example.com', city: 'Berlin' },
  { id: 6, name: 'вера Козлова', email: 'vera@example.com', city: 'Москва' },
  { id: 7, name: 'Глеб Морозов', email: 'gleb@example.com', city: 'Тверь' },
  { id: 8, name: 'Ärla Lind', email: 'arla@example.com', city: 'Stockholm' },
  { id: 9, name: 'Bob Stone', email: 'bob@example.com', city: 'Dublin' },
  { id: 10, name: 'Дарья Волкова', email: 'darya@example.com', city: 'Самара' },
  { id: 11, name: 'Emma Klein', email: 'emma@example.com', city: 'Vienna' },
  { id: 12, name: 'Юрий Зайцев', email: 'yuri@example.com', city: 'Омск' },
  { id: 13, name: 'Carl Jensen', email: 'carl@example.com', city: 'Oslo' },
];

/** Строк таблицы на странице. */
export const PAGE_SIZE = 5;
