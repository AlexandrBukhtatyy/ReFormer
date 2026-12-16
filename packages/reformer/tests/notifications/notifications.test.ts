/**
 * Уровень уведомлений: `notificationsLevel` в приложении и `createNotifications` вне его.
 *
 * Лицо целиком: показ с видами, ручка, очередь сверх `max`, дубль по ключу, правка, закрытие,
 * `promise`. Таймеры — подменённые часы окружения: отсчёт с показа, пауза, остановка уровня с
 * сохранением остатка. Перевод ключа — уровнем языка приложения, заново при смене языка. Сервер:
 * таймеров нет, в снимок уведомления не попадают. Команды видит трассировка приложения.
 */

import { afterEach, describe, expect, it, vi } from 'vitest';
import { computed } from '@preact/signals-core';
import { createApp } from '../../src/app/create-app';
import type { AppPlugin } from '../../src/app/types';
import type { FormLocale } from '../../src/i18n/locale';
import { createLocaleLoader } from '../../src/i18n/loader';
import { buildLevel } from '../../src/levels/context';
import { createLevel, defineLevel } from '../../src/levels/define-level';
import { resolveEnv, type AppEnv, type Clock } from '../../src/levels/env';
import { optional } from '../../src/levels/token';
import type { CommandEvent } from '../../src/levels/trace';
import { languageLevel } from '../../src/language/index';
import {
  createNotifications,
  notificationsLevel,
  NotificationsToken,
  type Notice,
  type NotificationsOptions,
} from '../../src/notifications/index';
import { deferred, flushMicrotasks } from '../test-utils/async';

/** Часы под контролем теста: время двигает `advance`, таймеры срабатывают по порядку. */
function fakeClock(start = 1000) {
  let now = start;
  const timers = new Set<{ at: number; fn: () => void }>();
  const clock: Clock = {
    now: () => now,
    setTimeout(fn, ms) {
      const timer = { at: now + ms, fn };
      timers.add(timer);
      return () => void timers.delete(timer);
    },
  };
  return {
    clock,
    /** Сколько таймеров заведено сейчас. */
    get pending() {
      return timers.size;
    },
    advance(ms: number) {
      const end = now + ms;
      for (;;) {
        const next = [...timers].sort((a, b) => a.at - b.at)[0];
        if (!next || next.at > end) break;
        timers.delete(next);
        now = next.at;
        next.fn();
      }
      now = end;
    },
  };
}

/** Уровень вне приложения с подменёнными часами. */
function notifications(options: NotificationsOptions = {}, env: Partial<AppEnv> = {}) {
  const time = fakeClock();
  const level = createLevel(notificationsLevel(options), { env: { clock: time.clock, ...env } });
  return { level, time };
}

const texts = (list: readonly Notice[]) => list.map((notice) => notice.text);

afterEach(() => {
  vi.restoreAllMocks();
});

describe('notificationsLevel — показ и ручка', () => {
  it('show — вид info по умолчанию, ручка с id и dismiss; виды info/success/warning/error', () => {
    const { level } = notifications({ max: 10 });
    const first = level.show('Привет');
    expect(first.id).toBe('1');
    expect(level.items.value).toEqual([
      {
        id: '1',
        kind: 'info',
        text: 'Привет',
        message: 'Привет',
        duration: 5000,
        title: undefined,
        key: undefined,
        action: undefined,
      },
    ]);

    level.info('i');
    level.success('s');
    level.warning('w');
    level.error('e');
    level.show('l', { kind: 'loading' });
    expect(level.items.value.map((notice) => notice.kind)).toEqual([
      'info',
      'info',
      'success',
      'warning',
      'error',
      'loading',
    ]);
    // id выдаются по порядку показа и не повторяются.
    expect(level.items.value.map((notice) => notice.id)).toEqual(['1', '2', '3', '4', '5', '6']);
    // У loading таймера нет.
    expect(level.items.value[5]!.duration).toBeNull();

    first.dismiss();
    expect(texts(level.items.value)).toEqual(['i', 's', 'w', 'e', 'l']);
    // Повторное закрытие и неизвестный id — ничего не делают.
    first.dismiss();
    level.dismiss('missing');
    expect(level.items.value).toHaveLength(5);
    level.dispose();
  });

  it('заголовок, действие и время — из настроек; duration уровня и null', () => {
    const run = vi.fn();
    const { level } = notifications({ duration: 2000 });
    level.success('Сохранено', {
      title: 'Заказ',
      duration: null,
      action: { label: 'Отменить', run },
    });
    level.info('Без времени');
    const [saved, plain] = level.items.value;
    expect(saved).toMatchObject({ title: 'Заказ', duration: null, action: { label: 'Отменить' } });
    saved!.action!.run();
    expect(run).toHaveBeenCalledTimes(1);
    expect(plain!.duration).toBe(2000);
    level.dispose();
  });

  it('ключ без уровня языка — fallback, а без него сам ключ', () => {
    const { level } = notifications();
    level.info({ key: 'orders.saved', fallback: 'Сохранено' }, { title: { key: 'orders.title' } });
    level.info({ key: 'orders.failed', values: { count: 2 } });
    expect(level.items.value[0]).toMatchObject({ text: 'Сохранено', title: 'orders.title' });
    expect(level.items.value[0]!.message).toEqual({ key: 'orders.saved', fallback: 'Сохранено' });
    expect(level.items.value[1]!.text).toBe('orders.failed');
    level.dispose();
  });

  it('max: лишние ждут в queued и выходят на экран по мере закрытия; max не меньше 1', () => {
    const { level } = notifications({ max: 2 });
    const [a, b] = [level.show('a'), level.show('b'), level.show('c'), level.show('d')];
    expect(texts(level.items.value)).toEqual(['a', 'b']);
    expect(texts(level.queued.value)).toEqual(['c', 'd']);
    a!.dismiss();
    expect(texts(level.items.value)).toEqual(['b', 'c']);
    expect(texts(level.queued.value)).toEqual(['d']);
    // Из очереди убирается так же.
    level.dismiss(level.queued.value[0]!.id);
    expect(texts(level.queued.value)).toEqual([]);
    b!.dismiss();
    expect(texts(level.items.value)).toEqual(['c']);
    level.dispose();

    const { level: single } = notifications({ max: 0 });
    single.show('x');
    single.show('y');
    expect(texts(single.items.value)).toEqual(['x']);
    expect(texts(single.queued.value)).toEqual(['y']);
    single.dispose();
  });

  it('уведомление неизменяемо: новое — новым объектом, нетронутые сохраняют объект', () => {
    const { level } = notifications();
    const a = level.show('a');
    const before = level.items.value[0];
    level.show('b');
    expect(level.items.value[0]).toBe(before);
    level.update(a.id, { message: 'a2' });
    const after = level.items.value[0]!;
    expect(after).not.toBe(before);
    expect(after.id).toBe(a.id);
    expect(after.text).toBe('a2');
    expect(before!.text).toBe('a');
    level.dispose();
  });

  it('clear закрывает всё, onDismiss получает последнее состояние уведомления', () => {
    const closed: Notice[] = [];
    const onDismiss = (notice: Notice) => closed.push(notice);
    const { level } = notifications({ max: 1 });
    level.show('a', { onDismiss });
    level.show('b', { onDismiss });
    level.show('c');
    level.clear();
    expect(level.items.value).toEqual([]);
    expect(level.queued.value).toEqual([]);
    expect(texts(closed)).toEqual(['a', 'b']);
    // Пустая очередь: clear ничего не меняет.
    const items = level.items.value;
    level.clear();
    expect(level.items.value).toBe(items);
    level.dispose();
  });

  it('onDismiss может показать новое уведомление', () => {
    const { level } = notifications();
    level.show('a', { onDismiss: () => level.show('после a') });
    level.dismiss('1');
    expect(texts(level.items.value)).toEqual(['после a']);
    level.dispose();
  });
});

describe('notificationsLevel — дубль по ключу и правка', () => {
  it('дубль по key обновляет прежнее, возвращает прежнюю ручку и начинает отсчёт заново', () => {
    const { level, time } = notifications({ duration: 1000 });
    const first = level.error('Нет сети', { key: 'offline' });
    time.advance(600);
    const before = level.items.value[0];
    const second = level.warning('Сеть плохая', { key: 'offline', title: 'Сеть' });
    expect(second).toBe(first);
    expect(level.items.value).toHaveLength(1);
    expect(level.items.value[0]).not.toBe(before);
    expect(level.items.value[0]).toMatchObject({
      id: first.id,
      kind: 'warning',
      text: 'Сеть плохая',
      title: 'Сеть',
      key: 'offline',
    });
    time.advance(600);
    expect(level.items.value).toHaveLength(1);
    time.advance(400);
    expect(level.items.value).toEqual([]);
    // Закрытое уведомление дублем не считается.
    expect(level.error('Нет сети', { key: 'offline' })).not.toBe(first);
    level.dispose();
  });

  it('дубль находится и в очереди', () => {
    const { level } = notifications({ max: 1 });
    level.show('a');
    const queued = level.show('b', { key: 'k' });
    expect(level.show('b2', { key: 'k' })).toBe(queued);
    expect(texts(level.queued.value)).toEqual(['b2']);
    level.dispose();
  });

  it('update: заданные поля меняются, undefined — нет; неизвестный id — ничего', () => {
    const { level } = notifications();
    const handle = level.info('a', { title: 'T' });
    level.update(handle.id, { kind: 'error', message: undefined, title: undefined });
    expect(level.items.value[0]).toMatchObject({ kind: 'error', text: 'a', title: 'T' });
    level.update(handle.id, { message: { key: 'k', fallback: 'K' } });
    expect(level.items.value[0]!.text).toBe('K');
    const items = level.items.value;
    level.update('missing', { message: 'x' });
    expect(level.items.value).toBe(items);
    level.dispose();
  });

  it('update начинает отсчёт заново: новое время, вид loading без таймера, null', () => {
    const { level, time } = notifications({ duration: 1000 });
    const handle = level.info('a');
    time.advance(800);
    level.update(handle.id, { duration: 300 });
    time.advance(299);
    expect(level.items.value).toHaveLength(1);
    level.update(handle.id, { kind: 'loading' });
    expect(level.items.value[0]!.duration).toBeNull();
    time.advance(10_000);
    expect(level.items.value).toHaveLength(1);
    // Из loading — снова с временем уведомления.
    level.update(handle.id, { kind: 'success' });
    expect(level.items.value[0]!.duration).toBe(300);
    time.advance(300);
    expect(level.items.value).toEqual([]);

    const sticky = level.info('b');
    level.update(sticky.id, { duration: null });
    time.advance(10_000);
    expect(texts(level.items.value)).toEqual(['b']);
    level.dispose();
  });
});

describe('notificationsLevel — таймеры по часам окружения', () => {
  it('уведомление закрывается через duration; onDismiss — и от таймера', () => {
    const onDismiss = vi.fn();
    const { level, time } = notifications();
    level.show('a', { onDismiss });
    level.show('b', { duration: 200 });
    time.advance(199);
    expect(texts(level.items.value)).toEqual(['a', 'b']);
    time.advance(1);
    expect(texts(level.items.value)).toEqual(['a']);
    time.advance(4800);
    expect(level.items.value).toEqual([]);
    expect(onDismiss).toHaveBeenCalledWith(expect.objectContaining({ text: 'a' }));
    level.dispose();
  });

  it('отсчёт идёт с показа: уведомление из очереди ждёт без таймера', () => {
    const { level, time } = notifications({ max: 1, duration: 1000 });
    level.show('a');
    level.show('b');
    time.advance(900);
    expect(time.pending).toBe(1);
    time.advance(100);
    expect(texts(level.items.value)).toEqual(['b']);
    time.advance(999);
    expect(texts(level.items.value)).toEqual(['b']);
    time.advance(1);
    expect(level.items.value).toEqual([]);
    level.dispose();
  });

  it('pause останавливает отсчёт и копит остаток, resume продолжает с него', () => {
    const { level, time } = notifications({ duration: 1000 });
    level.show('a');
    time.advance(700);
    level.pause();
    expect(level.paused.value).toBe(true);
    expect(time.pending).toBe(0);
    // Пока пауза, новое уведомление тоже ждёт.
    level.show('b', { duration: 100 });
    time.advance(5000);
    expect(texts(level.items.value)).toEqual(['a', 'b']);
    level.resume();
    expect(level.paused.value).toBe(false);
    time.advance(100);
    expect(texts(level.items.value)).toEqual(['a']);
    time.advance(199);
    expect(texts(level.items.value)).toEqual(['a']);
    time.advance(1);
    expect(level.items.value).toEqual([]);
    expect(() => {
      (level.paused as { value: boolean }).value = true;
    }).toThrow();
    level.dispose();
  });

  it('остановка уровня снимает таймеры и сохраняет остаток; старт продолжает', () => {
    const time = fakeClock();
    const level = buildLevel(notificationsLevel({ duration: 1000 }), {
      env: resolveEnv({ clock: time.clock }),
    });
    level.face.show('a');
    // До старта таймеров нет.
    expect(time.pending).toBe(0);
    let stop = level.start();
    time.advance(600);
    stop();
    expect(time.pending).toBe(0);
    time.advance(5000);
    expect(level.face.items.value).toHaveLength(1);
    stop = level.start();
    time.advance(399);
    expect(level.face.items.value).toHaveLength(1);
    time.advance(1);
    expect(level.face.items.value).toEqual([]);
    stop();
    level.dispose();
  });

  it('снятие уровня снимает таймеры', () => {
    const { level, time } = notifications();
    level.show('a');
    expect(time.pending).toBe(1);
    level.dispose();
    expect(time.pending).toBe(0);
  });

  it('createNotifications — системные часы', () => {
    vi.useFakeTimers();
    try {
      const level = createNotifications({ duration: 50 });
      level.show('a');
      vi.advanceTimersByTime(50);
      expect(level.items.value).toEqual([]);
      level.dispose();
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('notificationsLevel — promise', () => {
  it('loading без таймера, затем успех в том же уведомлении; результат — значение операции', async () => {
    const { level, time } = notifications({ duration: 1000 });
    const task = deferred<number>();
    const result = level.promise(task.promise, {
      loading: 'Сохраняем',
      success: (count) => `Сохранено: ${count}`,
    });
    const [loading] = level.items.value;
    expect(loading).toMatchObject({ kind: 'loading', text: 'Сохраняем', duration: null });
    time.advance(10_000);
    expect(level.items.value).toHaveLength(1);
    task.resolve(3);
    await expect(result).resolves.toBe(3);
    expect(level.items.value[0]).toMatchObject({
      id: loading!.id,
      kind: 'success',
      text: 'Сохранено: 3',
      duration: 1000,
    });
    time.advance(1000);
    expect(level.items.value).toEqual([]);
    level.dispose();
  });

  it('отказ — уведомление error в том же id, промис отклоняется той же ошибкой', async () => {
    const { level } = notifications();
    const failure = new Error('нет сети');
    const result = level.promise(() => Promise.reject(failure), {
      loading: { key: 'saving', fallback: 'Сохраняем' },
      error: (error) => `Ошибка: ${(error as Error).message}`,
    });
    await expect(result).rejects.toBe(failure);
    expect(level.items.value[0]).toMatchObject({ kind: 'error', text: 'Ошибка: нет сети' });
    level.dispose();
  });

  it('без текста итога уведомление закрывается; синхронный отказ функции — отклонение', async () => {
    const { level } = notifications();
    await expect(level.promise(Promise.resolve('ok'), { loading: 'Идёт' })).resolves.toBe('ok');
    expect(level.items.value).toEqual([]);
    const failure = new Error('sync');
    const result = level.promise(
      () => {
        throw failure;
      },
      { loading: 'Идёт', success: 'не будет' }
    );
    await expect(result).rejects.toBe(failure);
    expect(level.items.value).toEqual([]);
    // Текст итога строкой и ключ дубля из настроек.
    const saved = level.promise(
      Promise.resolve(1),
      { loading: 'Идёт', success: 'Готово' },
      {
        key: 'save',
      }
    );
    expect(level.items.value[0]!.key).toBe('save');
    await saved;
    expect(level.items.value[0]).toMatchObject({ kind: 'success', text: 'Готово', key: 'save' });
    level.dispose();
  });

  it('уведомление, закрытое до итога, итог не возвращает', async () => {
    const { level } = notifications();
    const task = deferred<void>();
    const result = level.promise(task.promise, { loading: 'Идёт', success: 'Готово' });
    level.clear();
    task.resolve();
    await result;
    expect(level.items.value).toEqual([]);
    level.dispose();
  });
});

const locale = (code: string, messages: Record<string, string>): FormLocale => ({
  code,
  messages,
});
const RU = locale('ru', {
  'orders.saved': 'Сохранено заказов: {count}',
  'orders.title': 'Заказы',
  'orders.undo': 'Отменить',
});
const EN = locale('en', {
  'orders.saved': 'Orders saved: {count}',
  'orders.title': 'Orders',
  'orders.undo': 'Undo',
});
const load = createLocaleLoader([(code) => ({ ru: RU, en: EN })[code] ?? null]);

describe('notificationsLevel — язык приложения', () => {
  it('ключ переводится языком приложения и заново при смене языка', async () => {
    const time = fakeClock();
    const app = createApp({
      env: { clock: time.clock },
      levels: () => ({
        language: languageLevel({ load, initial: 'ru', detect: null, document: null }),
        notifications: notificationsLevel(),
      }),
    });
    await app.ready;
    app.notifications.success(
      { key: 'orders.saved', values: { count: 2 } },
      { title: { key: 'orders.title' }, action: { label: { key: 'orders.undo' }, run() {} } }
    );
    app.notifications.info('Просто текст');
    const [saved, plain] = app.notifications.items.value;
    expect(saved).toMatchObject({
      text: 'Сохранено заказов: 2',
      title: 'Заказы',
      action: { label: 'Отменить' },
    });

    const seen: string[] = [];
    const text = computed(() => app.notifications.items.value[0]?.text);
    const stop = text.subscribe((value) => seen.push(String(value)));
    await app.language.set('en');
    const [savedEn, plainEn] = app.notifications.items.value;
    expect(savedEn).toMatchObject({
      id: saved!.id,
      text: 'Orders saved: 2',
      title: 'Orders',
      action: { label: 'Undo' },
    });
    expect(savedEn).not.toBe(saved);
    // Строка не зависит от языка — объект тот же.
    expect(plainEn).toBe(plain);
    expect(seen).toEqual(['Сохранено заказов: 2', 'Orders saved: 2']);
    stop();

    // Ключа нет в словаре: fallback уведомления.
    app.notifications.info({ key: 'missing', fallback: 'Запасной' });
    expect(app.notifications.items.value[2]!.text).toBe('Запасной');
    app.dispose();
  });

  it('уровень находится по токену; зависимый уровень показывает уведомление', () => {
    const ordersLevel = defineLevel({
      id: 'test/orders@1',
      deps: { notifications: optional(NotificationsToken) },
      setup: (ctx) => ({
        saved: ctx.command('saved', () => ctx.deps.notifications?.success('Сохранено')),
      }),
    });
    expect(notificationsLevel.id).toBe(NotificationsToken.id);
    const app = createApp({
      levels: () => ({ notifications: notificationsLevel(), orders: ordersLevel() }),
    });
    expect(app.get(NotificationsToken)).toBe(app.notifications);
    app.orders.saved();
    expect(texts(app.notifications.items.value)).toEqual(['Сохранено']);
    app.dispose();
  });
});

describe('notificationsLevel — сервер, снимок и трассировка', () => {
  it('на сервере таймеров нет, а в снимок уведомления не попадают', async () => {
    const time = fakeClock();
    const setTimeout = vi.spyOn(time.clock, 'setTimeout');
    const app = createApp({
      env: { ssr: true, clock: time.clock },
      levels: () => ({ notifications: notificationsLevel() }),
    });
    app.notifications.error('Не загрузилось');
    await app.ready;
    expect(texts(app.notifications.items.value)).toEqual(['Не загрузилось']);
    time.advance(60_000);
    expect(app.notifications.items.value).toHaveLength(1);
    expect(setTimeout).not.toHaveBeenCalled();
    const snapshot = app.snapshot();
    expect(snapshot.levels).toEqual({});
    expect(app.snapshot({ for: 'devtools' }).levels).toEqual({});
    app.dispose();

    // Вне приложения на сервере — так же.
    const level = createLevel(notificationsLevel(), { env: { ssr: true, clock: time.clock } });
    level.show('a');
    time.advance(60_000);
    expect(level.items.value).toHaveLength(1);
    expect(setTimeout).not.toHaveBeenCalled();
    level.dispose();
  });

  it('клиент со снимком: таймеры заводит старт после монтирования', () => {
    const time = fakeClock();
    const app = createApp({
      env: { clock: time.clock },
      initialState: { v: 1, levels: {} },
      levels: () => ({ notifications: notificationsLevel({ duration: 100 }) }),
    });
    app.notifications.show('a');
    time.advance(1000);
    expect(app.notifications.items.value).toHaveLength(1);
    const stop = app.start();
    time.advance(100);
    expect(app.notifications.items.value).toEqual([]);
    stop();
    app.dispose();
  });

  it('методы, кроме promise, — команды; закрытие таймером — команда dismiss', async () => {
    const time = fakeClock();
    const events: string[] = [];
    const log: AppPlugin = {
      name: 'log',
      setup: (_app, on) =>
        on((event) => {
          const command = event as CommandEvent;
          if (command.type === 'command' && command.phase === 'start') {
            events.push(command.name);
          }
        }),
    };
    const app = createApp({
      env: { clock: time.clock },
      plugins: [log],
      levels: () => ({ notifications: notificationsLevel({ duration: 10 }) }),
    });
    const n = app.notifications;
    const handle = n.show('a');
    n.info('b');
    n.success('c');
    n.warning('d');
    n.error('e');
    n.update(handle.id, { message: 'a2' });
    n.pause();
    n.resume();
    handle.dismiss();
    n.clear();
    expect(events).toEqual([
      'show',
      'info',
      'success',
      'warning',
      'error',
      'update',
      'pause',
      'resume',
      'dismiss',
      'clear',
    ]);
    events.length = 0;
    await n.promise(Promise.resolve(1), { loading: 'Идёт', success: 'Готово' });
    expect(events).toEqual(['show', 'update']);
    events.length = 0;
    time.advance(10);
    expect(events).toEqual(['dismiss']);
    await flushMicrotasks();
    app.dispose();
  });
});
