/**
 * Compile-time тест уровня уведомлений. Проверяется `tsc`; vitest его не запускает.
 *
 * - `notificationsLevel` — определение с ключом токена: опции необязательны, лицо — ровно лицо
 *   токена `Notifications`, зависимость — необязательный язык.
 * - `createNotifications` и `createLevel(notificationsLevel(…))` дают одно и то же лицо с `dispose`.
 * - В приложении лицо — поле `app.notifications`, и по токену находится оно же.
 */

import { expectTypeOf } from 'vitest';
import { createApp } from '../../src/app/create-app';
import { createLevel, type LevelSpec } from '../../src/levels/define-level';
import type { FaceOf } from '../../src/levels/token';
import type { Store } from '../../src/model/scope';
import {
  createNotifications,
  notificationsLevel,
  NotificationsToken,
  type NotificationsOptions,
  type Notifications,
} from '../../src/notifications/index';

export function notificationsLevelTypeChecks(): void {
  // Опции необязательны; лицо — лицо токена.
  expectTypeOf(notificationsLevel()).toEqualTypeOf<LevelSpec<Notifications>>();
  expectTypeOf<FaceOf<typeof notificationsLevel>>().toEqualTypeOf<
    FaceOf<typeof NotificationsToken>
  >();
  expectTypeOf(notificationsLevel).parameter(0).toEqualTypeOf<NotificationsOptions | undefined>();
  // @ts-expect-error — время показа — число или null, не строка
  notificationsLevel({ duration: '5s' });

  // Вне приложения — то же лицо с dispose.
  expectTypeOf(createNotifications()).toEqualTypeOf<Store<Notifications>>();
  expectTypeOf(createLevel(notificationsLevel({ max: 2 }))).toEqualTypeOf<Store<Notifications>>();

  // В приложении — поле с лицом токена.
  const app = createApp({ levels: () => ({ notifications: notificationsLevel() }) });
  expectTypeOf(app.notifications).toEqualTypeOf<Notifications>();
  expectTypeOf(app.get(NotificationsToken)).toEqualTypeOf<Notifications | undefined>();
  expectTypeOf(app.notifications.promise(Promise.resolve(1), { loading: '…' })).toEqualTypeOf<
    Promise<number>
  >();
}
