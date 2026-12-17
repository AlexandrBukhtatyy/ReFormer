/**
 * Маршруты демо и права ролей.
 *
 * Защита — в `meta` маршрутов: `auth` пускает только вошедших (без входа — на `/login?next=…`),
 * `can` — только с правом уровня прав (без права — на список пользователей). Права ролей — функция
 * от пользователя уровня входа: при входе и выходе они пересчитываются сами.
 */
import type { PermissionRule } from '@reformer/core/permissions';
import type { Codec, RouteDef } from '@reformer/core/router';
import type { DemoAccount } from './data';

/** Маршруты демо: имена — цели навигации `{ name }` и `match.name`. */
export const DEMO_ROUTES = [
  { name: 'home', path: '/' },
  { name: 'login', path: '/login' },
  { name: 'users', path: '/users', meta: { auth: true } },
  { name: 'user', path: '/users/:id', meta: { auth: true, can: ['update', 'User'] } },
  { name: 'settings', path: '/settings', meta: { auth: true } },
] as const satisfies readonly RouteDef[];

/** Имя маршрута демо. */
export type DemoRouteName = (typeof DEMO_ROUTES)[number]['name'];

/** Тип объектов справочника в правилах прав. */
export const USER_SUBJECT = 'User';

/**
 * Права роли: администратор — всё, наблюдатель — только просмотр справочника. Без входа прав нет.
 *
 * @param account - Вошедший или `null`.
 * @returns Правила уровня прав.
 */
export function demoRules(account: DemoAccount | null): readonly PermissionRule[] {
  if (account?.role === 'admin') return [{ action: 'manage', subject: 'all' }];
  if (account?.role === 'viewer') return [{ action: 'read', subject: USER_SUBJECT }];
  return [];
}

/**
 * Кодек номера страницы в адресе: `?page=2` — вторая страница, а в модели — индекс с нуля (`1`).
 * Первая страница параметра не пишет: это значение по умолчанию `bindQuery`.
 */
export const pageCodec: Codec<number> = {
  parse: (raw) => (/^[1-9]\d{0,8}$/.test(raw) ? Number(raw) - 1 : undefined),
  format: (index) => String(index + 1),
};
