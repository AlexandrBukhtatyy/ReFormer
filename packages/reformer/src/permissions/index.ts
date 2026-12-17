/**
 * `@reformer/core/permissions` — уровень прав над приложением: правила как данные в стиле CASL.
 *
 * - `createPermissions({ rules?, user? })` — правила (`action`, `subject`, `fields`, `when`,
 *   `inverted`, `reason`) и проверки `can`, `cannot`, `explain`. Правила опций — код, команда `set`
 *   заменяет правила-данные: они идут после правил опций и одни уходят в снимок SSR. Решает
 *   последнее совпавшее правило, ни одно не совпало — запрещено. Внутри `computed` проверки
 *   реактивны: следят за правилами и пользователем.
 * - `permissionsLevel(options)` — тот же уровень определением (`@reformer/core/app`): для
 *   приложения и зависимостей других уровней; пользователь для условий — `auth.user` уровня входа
 *   (`optional(AuthToken)`).
 * - `PermissionsToken` — токен уровня прав (ключ `reformer/permissions@1`): зависимость других
 *   уровней (маршрутизатор: `meta.can`) и микрофронтендов без кода уровня.
 *
 * Права на клиенте — интерфейс (скрыть кнопку, не пустить на страницу), а не защита: сервер
 * проверяет каждое действие сам.
 *
 * @group Permissions
 * @module permissions
 */

export { createPermissions, permissionsLevel } from './create-permissions';
export type { PermissionRules, PermissionsLevel, PermissionsOptions } from './create-permissions';
export { PermissionsToken } from './token';
export type {
  PermissionObject,
  PermissionRule,
  PermissionSet,
  PermissionSubject,
  PermissionVerdict,
} from './token';
