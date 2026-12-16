/**
 * Токен и лицо уровня уведомлений: очередь сообщений пользователю, без отрисовки.
 *
 * Уровень хранит, что показать, и сколько держать на экране; рисует уведомления приложение тем,
 * чем хочет (тосты ui-kit, своя панель, журнал). Текст — строка или ключ перевода: ключ
 * переводится языком приложения и переводится заново при смене языка, поэтому уведомление,
 * показанное до переключения, не остаётся на прежнем языке.
 *
 * Здесь только контракт — лицо, типы и токен; другие уровни и микрофронтенды берут уведомления
 * зависимостью по {@link NotificationsToken}, не вшивая код уровня.
 *
 * @module notifications/token
 */

import type { ReadonlySignal } from '@preact/signals-core';
import type { MessageValues } from '../i18n/message-format';
import { defineToken, type Token } from '../levels/token';

/**
 * Вид уведомления: оформление и озвучка для скринридера, а не поведение очереди.
 *
 * `loading` — идёт операция (`promise`): у такого уведомления нет таймера, пока оно не сменит
 * вид.
 *
 * @group Notifications
 */
export type NoticeKind = 'info' | 'success' | 'warning' | 'error' | 'loading';

/**
 * Ключ перевода с параметрами: текст на языке приложения.
 *
 * @group Notifications
 */
export interface NoticeKey {
  /** Ключ словаря: `'orders.saved'`. */
  readonly key: string;
  /** Параметры сообщения ICU: `{ count: 3 }`. */
  readonly values?: MessageValues;
  /** Текст, если ключа нет в словаре или уровня языка в приложении нет. Без него — сам ключ. */
  readonly fallback?: string;
}

/**
 * Текст уведомления: готовая строка или {@link NoticeKey} — ключ перевода с параметрами.
 *
 * @group Notifications
 */
export type NoticeMessage = string | NoticeKey;

/**
 * Действие уведомления: одна кнопка.
 *
 * Действие уведомление не закрывает: отрисовка решает сама (обычно `run()`, затем `dismiss`).
 *
 * @group Notifications
 */
export interface NoticeAction {
  /** Подпись кнопки: строка или ключ перевода. */
  readonly label: NoticeMessage;
  /** Что сделать по нажатию. */
  run(): void;
}

/**
 * Настройки уведомления.
 *
 * @group Notifications
 */
export interface NoticeOptions {
  /** Вид. У `show` по умолчанию `info`; `info`, `success`, `warning` и `error` задают свой. */
  readonly kind?: NoticeKind;
  /** Заголовок: строка или ключ перевода. */
  readonly title?: NoticeMessage;
  /**
   * Сколько держать на экране, мс; `null` — до закрытия. По умолчанию — `duration` уровня; у
   * `loading` таймера нет. Отсчёт идёт с момента показа (уведомление из очереди ждёт без
   * таймера) и стоит, пока очередь на паузе (`pause`).
   */
  readonly duration?: number | null;
  /**
   * Ключ дубля: пока уведомление с этим ключом на экране или в очереди, новое с тем же ключом не
   * добавляется — прежнее получает новый текст и настройки, его таймер начинается заново, а
   * возвращается ручка прежнего. Так повторяющаяся ошибка («нет сети») не заполняет экран.
   */
  readonly key?: string;
  /** Кнопка действия. */
  readonly action?: NoticeAction;
  /** Уведомление закрыто: пользователем, таймером, `dismiss` или `clear`. */
  readonly onDismiss?: (notice: Notice) => void;
}

/**
 * Правка показанного уведомления ({@link Notifications.update}): новый текст и настройки, кроме
 * ключа дубля.
 *
 * @group Notifications
 */
export interface NoticeUpdate extends Omit<NoticeOptions, 'key'> {
  /** Новый текст. */
  readonly message?: NoticeMessage;
}

/**
 * Тексты уведомления об операции ({@link Notifications.promise}).
 *
 * @typeParam T - Результат операции.
 * @group Notifications
 */
export interface NoticePromiseMessages<T> {
  /** Пока операция идёт (вид `loading`, без таймера). */
  readonly loading: NoticeMessage;
  /** Успех: текст или текст по результату. Без него уведомление закрывается. */
  readonly success?: NoticeMessage | ((value: T) => NoticeMessage);
  /** Отказ: текст или текст по ошибке. Без него уведомление закрывается. */
  readonly error?: NoticeMessage | ((error: unknown) => NoticeMessage);
}

/**
 * Уведомление в очереди: текст уже на языке приложения.
 *
 * Объект неизменяем: правка (`update`), смена языка и дубль по ключу дают новый объект с тем же
 * `id`, поэтому `id` — ключ элемента списка в отрисовке.
 *
 * @group Notifications
 */
export interface Notice {
  /** Идентификатор: выдаётся по порядку показа, не повторяется в пределах уровня. */
  readonly id: string;
  /** Вид. */
  readonly kind: NoticeKind;
  /** Текст на языке приложения: ключ переведён, при смене языка — переведён заново. */
  readonly text: string;
  /** Заголовок на языке приложения. */
  readonly title?: string;
  /** Исходный текст — строка или ключ: для журнала, тестов и своей отрисовки. */
  readonly message: NoticeMessage;
  /** Ключ дубля, если задан. */
  readonly key?: string;
  /** Сколько держать на экране, мс; `null` — до закрытия. */
  readonly duration: number | null;
  /** Кнопка действия с подписью на языке приложения. */
  readonly action?: { readonly label: string; run(): void };
}

/**
 * Ручка показанного уведомления.
 *
 * @group Notifications
 */
export interface NoticeHandle {
  /** Идентификатор уведомления ({@link Notice.id}). */
  readonly id: string;
  /** Закрыть уведомление; закрытое или неизвестное — ничего не делает. */
  dismiss(): void;
}

/**
 * Лицо уровня уведомлений.
 *
 * На экране одновременно не больше `max` уведомлений уровня (`items`), остальные ждут в очереди
 * (`queued`) и выходят на экран по мере закрытия показанных. Таймеры автоскрытия идут по часам
 * окружения (`env.clock`) и только на клиенте: на сервере уведомление ждёт до закрытия. Методы,
 * кроме `promise`, — команды уровня (их видит трассировка приложения).
 *
 * @group Notifications
 */
export interface Notifications {
  /** Уведомления на экране, в порядке показа: старые первыми. */
  readonly items: ReadonlySignal<readonly Notice[]>;
  /** Уведомления в очереди, сверх `max`, в порядке поступления. */
  readonly queued: ReadonlySignal<readonly Notice[]>;
  /** Таймеры остановлены ({@link Notifications.pause}). */
  readonly paused: ReadonlySignal<boolean>;
  /**
   * Показать уведомление.
   *
   * @param message - Текст: строка или ключ перевода `{ key, values }`.
   * @param options - Вид (по умолчанию `info`), заголовок, время, ключ дубля, действие.
   * @returns Ручка уведомления: `id` и `dismiss`.
   */
  show(message: NoticeMessage, options?: NoticeOptions): NoticeHandle;
  /** Показать уведомление вида `info`. Параметры — как у {@link Notifications.show}. */
  info(message: NoticeMessage, options?: Omit<NoticeOptions, 'kind'>): NoticeHandle;
  /** Показать уведомление вида `success`. Параметры — как у {@link Notifications.show}. */
  success(message: NoticeMessage, options?: Omit<NoticeOptions, 'kind'>): NoticeHandle;
  /** Показать уведомление вида `warning`. Параметры — как у {@link Notifications.show}. */
  warning(message: NoticeMessage, options?: Omit<NoticeOptions, 'kind'>): NoticeHandle;
  /** Показать уведомление вида `error`. Параметры — как у {@link Notifications.show}. */
  error(message: NoticeMessage, options?: Omit<NoticeOptions, 'kind'>): NoticeHandle;
  /**
   * Уведомление об операции: `loading`, пока она идёт, затем — успех или отказ в том же
   * уведомлении (тот же `id`) со временем показа по умолчанию.
   *
   * @typeParam T - Результат операции.
   * @param task - Операция: промис или функция, которая его вернёт.
   * @param messages - Тексты: `loading`, `success`, `error`.
   * @param options - Настройки уведомления, кроме вида.
   * @returns Промис с исходом операции: выполняется её значением, отклоняется её ошибкой.
   */
  promise<T>(
    task: PromiseLike<T> | (() => PromiseLike<T>),
    messages: NoticePromiseMessages<T>,
    options?: Omit<NoticeOptions, 'kind'>
  ): Promise<T>;
  /**
   * Изменить уведомление на экране или в очереди: текст, вид, время. Новое время начинает
   * отсчёт заново. Закрытое или неизвестное — ничего не делает.
   *
   * @param id - Идентификатор уведомления.
   * @param patch - Что изменить.
   */
  update(id: string, patch: NoticeUpdate): void;
  /**
   * Закрыть уведомление на экране или убрать из очереди; на освободившееся место выходит
   * следующее из очереди. Закрытое или неизвестное — ничего не делает.
   *
   * @param id - Идентификатор уведомления.
   */
  dismiss(id: string): void;
  /** Закрыть все уведомления: и на экране, и в очереди. */
  clear(): void;
  /** Остановить таймеры (курсор над уведомлениями, вкладка скрыта): оставшееся время копится. */
  pause(): void;
  /** Продолжить таймеры с оставшегося времени. */
  resume(): void;
}

/**
 * Токен уровня уведомлений: ключ `reformer/notifications@1`, лицо — {@link Notifications}.
 *
 * Зависимость по токену находит уровень уведомлений приложения (или родительского приложения
 * микрофронтенда), не вшивая его код: уведомление из ремоута показывается в хосте.
 *
 * @example
 * ```typescript
 * import { defineLevel, optional } from '@reformer/core/app';
 * import { NotificationsToken } from '@reformer/core/notifications';
 *
 * const ordersLevel = defineLevel({
 *   id: 'acme/orders@1',
 *   deps: { notifications: optional(NotificationsToken) },
 *   setup: (ctx) => ({
 *     saved: ctx.command('saved', () => {
 *       ctx.deps.notifications?.success({ key: 'orders.saved' });
 *     }),
 *   }),
 * });
 * ```
 *
 * @group Notifications
 */
export const NotificationsToken: Token<Notifications> = /* @__PURE__ */ defineToken<Notifications>(
  'reformer/notifications@1'
);
