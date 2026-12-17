/**
 * Сценарии демо — чистые функции над приложением. Хосты на React, Vue и Angular зовут их из
 * обработчиков событий и только рисуют результат: поведение у трёх фреймворков одно.
 */
import { modelOf } from '@reformer/core/model';
import type { RouteTarget } from '@reformer/core/router';
import type { DemoApp } from './app';
import type { DemoCredentials, DemoSettings, DemoUser } from './data';
import { USER_SUBJECT, type DemoRouteName } from './routes';

/** Что можно поменять в пользователе формой правки. */
export type DemoUserPatch = Partial<Omit<DemoUser, 'id'>>;

/** Номер пользователя: из параметра маршрута — строкой. */
const idOf = (id: number | string): number => Number(id);

/**
 * Пользователь справочника по номеру. Внутри `computed` и эффектов — реактивно.
 *
 * @param app - Приложение демо.
 * @param id - Номер пользователя: число или параметр маршрута.
 * @returns Пользователь или `undefined`.
 */
export function findUser(app: DemoApp, id: number | string): DemoUser | undefined {
  const key = idOf(id);
  return app.model.$.users.value.find((user) => user.id === key);
}

/**
 * Войти и вернуться туда, откуда защита увела на вход (`?next=`), иначе — к списку пользователей.
 * Отказ входа текст ошибки не показывает: его держит `app.auth.error`, форма входа рисует его сама.
 *
 * @param app - Приложение демо.
 * @param credentials - Имя и пароль.
 * @returns `true` — вошли; `false` — отказ или вход прерван выходом.
 */
export async function login(app: DemoApp, credentials: DemoCredentials): Promise<boolean> {
  try {
    await app.auth.login(credentials);
  } catch {
    return false;
  }
  const account = app.auth.user.peek();
  // Вход прервал выход или новый вход: состояние уже задала прервавшая операция.
  if (!account) return false;
  app.notifications.success({ key: 'notice.welcome', values: { name: account.name } });
  // next — путь приложения: адрес другого сайта navigate превращает в путь.
  await app.router.navigate(app.router.query.peek().next ?? '/users', { replace: true });
  return true;
}

/**
 * Выйти. Шаги отмены прежнего пользователя забывает уровень отмены (смена вошедшего); с
 * защищённой страницы защита маршрута уводит на вход сама, другие вкладки выходят через канал
 * уровня входа.
 *
 * @param app - Приложение демо.
 */
export async function logout(app: DemoApp): Promise<void> {
  await app.auth.logout();
  app.notifications.info({ key: 'notice.bye' });
}

/**
 * Удалить пользователя — если права позволяют (наблюдателю — нет). Один шаг отмены.
 *
 * @param app - Приложение демо.
 * @param id - Номер пользователя.
 * @returns `true` — удалён; `false` — нет такого или нет права.
 */
export function deleteUser(app: DemoApp, id: number | string): boolean {
  const users = app.model.users;
  const key = idOf(id);
  const index = users.toArray().findIndex((user) => user.id === key);
  if (index < 0) return false;
  const user = users.toArray()[index]!;
  if (!app.permissions.can('delete', { type: USER_SUBJECT, value: user })) return false;
  users.removeAt(index);
  app.notifications.success({ key: 'notice.deleted', values: { name: user.name } });
  return true;
}

/**
 * Сохранить правку пользователя — если права позволяют. Все поля — один шаг отмены. Правка без
 * новых значений ничего не пишет: ни шага отмены, ни уведомления.
 *
 * @param app - Приложение демо.
 * @param id - Номер пользователя.
 * @param patch - Новые значения полей.
 * @returns `true` — сохранено или менять нечего; `false` — нет такого или нет права.
 */
export function editUser(app: DemoApp, id: number | string, patch: DemoUserPatch): boolean {
  const key = idOf(id);
  const users = app.model.$.users;
  const index = users.peek().findIndex((user) => user.id === key);
  if (index < 0) return false;
  const user = users.peek()[index]!;
  if (!app.permissions.can('update', { type: USER_SUBJECT, value: user })) return false;
  const changes: DemoUserPatch = Object.fromEntries(
    Object.entries(patch).filter(
      ([field, value]) => value !== undefined && value !== user[field as keyof DemoUserPatch]
    )
  );
  if (Object.keys(changes).length === 0) return true;
  // patch группы строки — одна запись: шаг отмены один, строка — тот же узел.
  modelOf(users[index]!).patch(changes);
  app.notifications.success({ key: 'notice.saved', values: { name: changes.name ?? user.name } });
  return true;
}

/**
 * Поиск по имени: пишет поле модели `filters.q`. Таблица фильтрует строки и возвращается на
 * первую страницу, адрес получает `?q=` заменой записи истории.
 *
 * @param app - Приложение демо.
 * @param query - Строка поиска; пустая — без фильтра.
 */
export function setSearch(app: DemoApp, query: string): void {
  app.model.filters.q = query;
}

/**
 * Настройки формой: пишет поля модели `settings` — тема и язык следуют за ними сами, а
 * хранилище запоминает их.
 *
 * @param app - Приложение демо.
 * @param patch - Тема и (или) язык.
 */
export function setSettings(app: DemoApp, patch: Partial<DemoSettings>): void {
  modelOf(app.model.$.settings).patch(patch);
}

/** Строка запроса списка — страница и поиск, чтобы вернуться на ту же страницу. */
function listQuery(app: DemoApp): Readonly<Record<string, string | undefined>> {
  const { page, q } = app.router.query.value;
  return { page, q };
}

/**
 * Цель ссылки «Править»: страница пользователя со строкой запроса списка — после сохранения
 * список откроется на той же странице. Внутри `computed` — реактивно.
 *
 * @param app - Приложение демо.
 * @param id - Номер пользователя.
 * @returns Цель для `app.router.href` и `navigate`.
 */
export function userTarget(app: DemoApp, id: number | string): RouteTarget<DemoRouteName> {
  return { name: 'user', params: { id: idOf(id) }, query: listQuery(app) };
}

/**
 * Цель возврата к списку с той же страницей и поиском. Внутри `computed` — реактивно.
 *
 * @param app - Приложение демо.
 * @returns Цель для `app.router.href` и `navigate`.
 */
export function usersTarget(app: DemoApp): RouteTarget<DemoRouteName> {
  return { name: 'users', query: listQuery(app) };
}
