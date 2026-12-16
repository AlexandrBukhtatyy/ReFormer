/**
 * Уровень уведомлений: очередь сообщений пользователю сигналами, без отрисовки.
 *
 * Уровень решает, что показать, сколько уведомлений держать на экране и когда закрыть; рисует их
 * приложение (тосты ui-kit, своя панель). Текст — строка или ключ перевода: ключ переводится
 * языком приложения (`optional(LanguageToken)`) внутри `computed` и переводится заново при смене
 * языка. Таймеры автоскрытия идут по часам окружения (`env.clock`) и заводятся только в
 * `onStart`: на сервере их нет.
 *
 * @module notifications/create-notifications
 */

import { computed, effect, signal, type ReadonlySignal, type Signal } from '@preact/signals-core';
import type { Store } from '../model/scope';
import { createLevel, defineLevel } from '../levels/define-level';
import { optional } from '../levels/token';
import { LanguageToken } from '../language/token';
import {
  NotificationsToken,
  type Notice,
  type NoticeHandle,
  type NoticeKind,
  type NoticeMessage,
  type NoticeOptions,
  type NoticePromiseMessages,
  type NoticeUpdate,
  type Notifications,
} from './token';

/**
 * Настройки уровня уведомлений.
 *
 * @group Notifications
 */
export interface NotificationsOptions {
  /** Сколько уведомлений на экране одновременно; остальные ждут в очереди. По умолчанию 3, не меньше 1. */
  readonly max?: number;
  /** Время показа по умолчанию, мс; `null` — до закрытия. По умолчанию 5000. */
  readonly duration?: number | null;
}

/** Уведомление как его передали: исходный текст и настройки, без перевода. */
interface Spec extends NoticeOptions {
  readonly kind: NoticeKind;
  readonly message: NoticeMessage;
  readonly duration: number | null;
}

/** Уведомление в очереди уровня. */
interface Entry {
  readonly id: string;
  readonly spec: Signal<Spec>;
  /** Уведомление на языке приложения: новый объект на правку и смену языка. */
  readonly notice: ReadonlySignal<Notice>;
  readonly handle: NoticeHandle;
  /** Сколько ещё показывать, мс; `null` — без таймера. */
  left: number | null;
  /** Когда пошёл отсчёт или началась правка — по часам окружения. */
  since: number;
}

/** Время до автоскрытия: у `loading` таймера нет. */
const timeOf = (spec: Spec): number | null => (spec.kind === 'loading' ? null : spec.duration);

/**
 * Определение уровня уведомлений для приложения и зависимостей других уровней. Вне приложения —
 * {@link createNotifications}, это то же самое.
 *
 * - На экране (`items`) не больше `max` уведомлений, остальные ждут в очереди (`queued`) и
 *   выходят на экран по мере закрытия показанных.
 * - Уведомление неизменяемо: правка, дубль по ключу и смена языка дают новый объект с тем же
 *   `id`, нетронутые уведомления сохраняют свой объект.
 * - Ключ перевода переводится языком приложения (`language.t(key, values, fallback)`); без
 *   уровня языка — `fallback` или сам ключ.
 * - Дубль по `key` (на экране или в очереди) обновляет прежнее уведомление, начинает его отсчёт
 *   заново и возвращает прежнюю ручку.
 * - Таймеры — часы окружения и только на клиенте (`onStart`): отсчёт начинается с показа, стоит,
 *   пока очередь на паузе, а остановка уровня (размонтирование) сохраняет оставшееся время. На
 *   сервере таймеров нет.
 * - В снимок уведомления не попадают: они живут одну сессию страницы, а действие и `onDismiss`
 *   — функции. Показанное на сервере клиент не получает — область уведомлений рисуют только на
 *   клиенте.
 * - Команды: `show`, `info`, `success`, `warning`, `error`, `update`, `dismiss` (её зовёт и таймер),
 *   `clear`, `pause`, `resume`. `promise` — не команда: её показ и итог идут командами `show`,
 *   `update` и `dismiss`.
 * - Ключ — ключ {@link NotificationsToken}: зависимость по токену находит этот уровень.
 *
 * @example
 * ```typescript
 * import { createApp } from '@reformer/core/app';
 * import { languageLevel } from '@reformer/core/language';
 * import { notificationsLevel } from '@reformer/core/notifications';
 *
 * const app = createApp({
 *   levels: () => ({
 *     language: languageLevel({ load, supported: ['ru', 'en'] }),
 *     notifications: notificationsLevel({ max: 3, duration: 4000 }),
 *   }),
 * });
 *
 * app.notifications.success({ key: 'orders.saved', values: { count: 2 } });
 * app.notifications.error('Нет сети', { key: 'offline', duration: null });
 * ```
 *
 * @group Notifications
 */
export const notificationsLevel = defineLevel({
  id: NotificationsToken.id,
  deps: { language: optional(LanguageToken) },
  setup(ctx, options: NotificationsOptions): Notifications {
    const { clock } = ctx.env;
    const { language } = ctx.deps;
    const max = Math.max(options.max ?? 3, 1);
    const fallback = options.duration === undefined ? 5000 : options.duration;
    const entries = signal<readonly Entry[]>([]);
    const visible = computed(() => entries.value.slice(0, max));
    const paused = ctx.owned(false);
    let count = 0;

    const say = (message: NoticeMessage): string =>
      typeof message === 'string'
        ? message
        : language
          ? language.t(message.key, message.values, message.fallback)
          : (message.fallback ?? message.key);
    const toNotice = (id: string, spec: Spec): Notice => {
      const { action } = spec;
      return {
        id,
        kind: spec.kind,
        text: say(spec.message),
        title: spec.title && say(spec.title),
        message: spec.message,
        key: spec.key,
        duration: timeOf(spec),
        action: action && { label: say(action.label), run: () => action.run() },
      };
    };
    /** Новое состояние уведомления: отсчёт начинается заново. */
    const change = (entry: Entry, spec: Spec): void => {
      // До записи: эффект таймеров перезапускается записью и вычитает прошедшее с `since`.
      entry.left = timeOf(spec);
      entry.since = clock.now();
      entry.spec.value = spec;
    };
    /** Убрать уведомления из очереди и сообщить их `onDismiss`. */
    const close = (closed: readonly Entry[]): void => {
      if (closed.length === 0) return;
      entries.value = entries.peek().filter((entry) => !closed.includes(entry));
      for (const entry of closed) entry.spec.peek().onDismiss?.(entry.notice.peek());
    };
    const show = (message: NoticeMessage, options: NoticeOptions = {}): NoticeHandle => {
      const spec: Spec = {
        ...options,
        kind: options.kind ?? 'info',
        message,
        duration: options.duration === undefined ? fallback : options.duration,
      };
      const same =
        spec.key === undefined
          ? undefined
          : entries.peek().find((entry) => entry.spec.peek().key === spec.key);
      if (same) {
        change(same, spec);
        return same.handle;
      }
      const id = String(++count);
      const state = signal(spec);
      const entry: Entry = {
        id,
        spec: state,
        notice: computed(() => toNotice(id, state.value)),
        handle: { id, dismiss: () => face.dismiss(id) },
        left: timeOf(spec),
        since: 0,
      };
      entries.value = [...entries.peek(), entry];
      return entry.handle;
    };
    const showAs = (kind: NoticeKind) =>
      ctx.command(kind, (message: NoticeMessage, options?: Omit<NoticeOptions, 'kind'>) =>
        show(message, { ...options, kind })
      );

    // Таймеры показанных уведомлений. Эффект перезапускается на любую смену экрана, паузы и
    // правку показанного уведомления: очистка прошлого запуска снимает таймеры и копит оставшееся
    // время, новый запуск заводит их заново с остатка.
    ctx.onStart(() =>
      effect(() => {
        if (paused.view.value) return;
        const stops: Array<() => void> = [];
        for (const entry of visible.value) {
          // Чтение подписывает эффект на правку: `change` начинает отсчёт заново.
          void entry.spec.value;
          const { left } = entry;
          if (left === null) continue;
          entry.since = clock.now();
          const cancel = clock.setTimeout(() => face.dismiss(entry.id), Math.max(left, 0));
          stops.push(() => {
            cancel();
            entry.left &&= entry.left - (clock.now() - entry.since);
          });
        }
        return () => stops.forEach((stop) => stop());
      })
    );

    const face: Notifications = {
      items: computed(() => visible.value.map((entry) => entry.notice.value)),
      queued: computed(() => entries.value.slice(max).map((entry) => entry.notice.value)),
      paused: paused.view,
      show: ctx.command('show', show),
      info: showAs('info'),
      success: showAs('success'),
      warning: showAs('warning'),
      error: showAs('error'),
      promise<T>(
        task: PromiseLike<T> | (() => PromiseLike<T>),
        messages: NoticePromiseMessages<T>,
        options?: Omit<NoticeOptions, 'kind'>
      ): Promise<T> {
        const { id } = face.show(messages.loading, { ...options, kind: 'loading' });
        const finish = (
          kind: NoticeKind,
          message: NoticeMessage | ((result: never) => NoticeMessage) | undefined,
          result: unknown
        ): void => {
          const text = typeof message === 'function' ? message(result as never) : message;
          if (text === undefined) face.dismiss(id);
          else face.update(id, { kind, message: text });
        };
        return new Promise<T>((resolve) =>
          resolve(typeof task === 'function' ? task() : task)
        ).then(
          (value) => {
            finish('success', messages.success, value);
            return value;
          },
          (error: unknown) => {
            finish('error', messages.error, error);
            throw error;
          }
        );
      },
      update: ctx.command('update', (id: string, patch: NoticeUpdate): void => {
        const entry = entries.peek().find((item) => item.id === id);
        if (!entry) return;
        // Поле со значением undefined не меняется: правка — это то, что задано.
        const next: Record<string, unknown> = { ...entry.spec.peek() };
        for (const name in patch) {
          const value = patch[name as keyof NoticeUpdate];
          if (value !== undefined) next[name] = value;
        }
        change(entry, next as unknown as Spec);
      }),
      dismiss: ctx.command('dismiss', (id: string): void =>
        close(entries.peek().filter((entry) => entry.id === id))
      ),
      clear: ctx.command('clear', (): void => close(entries.peek())),
      pause: ctx.command('pause', (): void => paused.set(true)),
      resume: ctx.command('resume', (): void => paused.set(false)),
    };
    return face;
  },
});

/**
 * Создать уровень уведомлений.
 *
 * Это {@link notificationsLevel} вне приложения: уровень собирается и сразу стартует (таймеры
 * идут по системным часам). Он принадлежит текущей области (`createStore`) и снимается вместе с
 * ней. Уровень языка вне приложения передаётся зависимостью:
 * `createLevel(notificationsLevel(options), { deps: { language } })`.
 *
 * @param options - См. {@link NotificationsOptions}.
 * @returns Уровень уведомлений с `dispose()`.
 *
 * @example
 * ```typescript
 * import { createNotifications } from '@reformer/core/notifications';
 *
 * const notifications = createNotifications({ max: 3 });
 * const saved = notifications.success('Сохранено');
 * notifications.items.value; // [{ id: '1', kind: 'success', text: 'Сохранено', … }]
 * saved.dismiss();
 *
 * await notifications.promise(save(), {
 *   loading: 'Сохраняем…',
 *   success: 'Сохранено',
 *   error: (error) => `Не сохранилось: ${String(error)}`,
 * });
 * ```
 *
 * @group Notifications
 */
export function createNotifications(options: NotificationsOptions = {}): Store<Notifications> {
  return createLevel(notificationsLevel(options));
}
