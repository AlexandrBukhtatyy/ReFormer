/**
 * `@reformer/core/notifications` — уровень уведомлений: очередь сообщений пользователю сигналами,
 * без отрисовки.
 *
 * - `createNotifications({ max?, duration? })` — уведомления на экране (`items`) и в очереди
 *   (`queued`), пауза таймеров (`paused`); команды `show`/`info`/`success`/`warning`/`error`
 *   (строка или ключ перевода `{ key, values }`) с ручкой `{ id, dismiss }`, `update`, `dismiss`,
 *   `clear`, `pause`, `resume`; `promise` — уведомление об операции.
 * - `notificationsLevel(options)` — то же определением уровня (`@reformer/core/app`): для
 *   приложения и зависимостей других уровней; `createNotifications` — оно же вне приложения.
 * - `NotificationsToken` — токен уровня (ключ `reformer/notifications@1`): зависимость других
 *   уровней и микрофронтендов (`optional(NotificationsToken)`) без кода уровня.
 *
 * Ключ перевода переводится уровнем языка приложения и переводится заново при смене языка.
 * Таймеры автоскрытия — часы окружения, только на клиенте. Отрисовка — дело приложения: в React
 * `useSignalSnapshot(notifications.items)` из `@reformer/core/react`.
 *
 * @group Notifications
 * @module notifications
 */

export { createNotifications, notificationsLevel } from './create-notifications';
export type { NotificationsOptions } from './create-notifications';
export { NotificationsToken } from './token';
export type {
  Notice,
  NoticeAction,
  NoticeHandle,
  NoticeKey,
  NoticeKind,
  NoticeMessage,
  NoticeOptions,
  NoticePromiseMessages,
  NoticeUpdate,
  Notifications,
} from './token';
