# Уровень уведомлений — createNotifications, notificationsLevel

## Purpose

`createNotifications` из `@reformer/core/notifications` — очередь сообщений пользователю
сигналами, без отрисовки: что показать, сколько держать на экране и когда закрыть. Рисует
уведомления приложение — тостами кита, своей панелью, журналом.

- Показ — `show`, `info`, `success`, `warning`, `error`: строка или ключ перевода
  `{ key, values }`, ответ — ручка `{ id, dismiss }`. `promise` — уведомление об операции.
- На экране (`items`) не больше `max` уведомлений, остальные ждут в очереди (`queued`).
- Ключ переводится языком приложения и переводится заново при смене языка: показанное до
  переключения не остаётся на прежнем языке.
- Таймеры автоскрытия идут по часам окружения и только на клиенте; `pause` и `resume` — для
  курсора над уведомлениями и скрытой вкладки.
- `notificationsLevel(options)` — тот же уровень определением (`@reformer/core/app`, рецепт
  `47-custom-level.md`): для приложения и зависимостей других уровней.
  `createNotifications(options)` — это `createLevel(notificationsLevel(options))`.
- `NotificationsToken` — токен уровня с тем же ключом (`reformer/notifications@1`): другие уровни
  и микрофронтенды берут уведомления зависимостью `optional(NotificationsToken)`, не вшивая код
  уровня.

## Key Concepts

- **Сообщение — ключ, а не готовая фраза.** `{ key: 'orders.saved', values: { count: 2 } }`
  переводится уровнем языка приложения (`optional(LanguageToken)`) внутри `computed`. Без уровня
  языка текст — `fallback`, а без него — сам ключ. Заголовок (`title`) и подпись действия
  (`action.label`) — тоже строка или ключ.
- **Уведомление неизменяемо.** Правка (`update`), дубль по ключу и смена языка дают новый объект с
  тем же `id`; нетронутые уведомления сохраняют свой объект. `id` — ключ элемента списка в
  отрисовке, `message` — исходный текст для журнала и тестов.
- **Дубль по `key`.** Пока уведомление с этим ключом на экране или в очереди, новое с тем же
  ключом не добавляется: прежнее получает новый текст и настройки, его отсчёт начинается заново, а
  возвращается прежняя ручка. Повторяющаяся ошибка («нет сети») не заполняет экран.
- **Очередь.** Сверх `max` уведомления ждут в `queued` без таймера и выходят на экран по мере
  закрытия показанных. Отсчёт `duration` начинается с показа. Очередь не ограничена: частые
  повторы склеивайте ключом.
- **Время показа.** `duration` уведомления, иначе `duration` уровня (5000 мс); `null` — до
  закрытия. У вида `loading` таймера нет. Новое время в `update` начинает отсчёт заново.
- **Команды.** `show`, `info`, `success`, `warning`, `error`, `update`, `dismiss`, `clear`,
  `pause`, `resume` — команды уровня: их видит трассировка приложения (devtools, журнал). Закрытие
  таймером — команда `dismiss`. `promise` — не команда: её показ и итог идут командами `show`,
  `update` и `dismiss`.
- **Действие не закрывает уведомление.** Отрисовка решает сама: обычно `action.run()`, затем
  `dismiss(id)`. `onDismiss` получает последнее состояние уведомления при любом закрытии —
  пользователем, таймером, `dismiss` или `clear`.

## API Reference

```typescript
createNotifications({
  max?: number, // на экране одновременно; по умолчанию 3, не меньше 1
  duration?: number | null, // время показа по умолчанию, мс; 5000; null — до закрытия
}): Notifications & { dispose(): void };

notificationsLevel(options?): LevelSpec<Notifications>; // id 'reformer/notifications@1'
NotificationsToken; // токен уровня: ключ 'reformer/notifications@1', лицо — Notifications

interface Notifications {
  items: ReadonlySignal<readonly Notice[]>; // на экране, старые первыми
  queued: ReadonlySignal<readonly Notice[]>; // ждут места
  paused: ReadonlySignal<boolean>;
  show(message: NoticeMessage, options?: NoticeOptions): NoticeHandle; // вид по умолчанию info
  info | success | warning | error(message, options?: Omit<NoticeOptions, 'kind'>): NoticeHandle;
  promise<T>(task: PromiseLike<T> | (() => PromiseLike<T>), messages: {
    loading: NoticeMessage;
    success?: NoticeMessage | ((value: T) => NoticeMessage); // нет — уведомление закрывается
    error?: NoticeMessage | ((error: unknown) => NoticeMessage);
  }, options?): Promise<T>; // исход операции: её значение или её ошибка
  update(id: string, patch: NoticeUpdate): void; // заданные поля; undefined — не меняется
  dismiss(id: string): void; // закрытое или неизвестное — ничего
  clear(): void; // и экран, и очередь
  pause(): void; // остаток времени копится
  resume(): void;
}

type NoticeMessage = string | { key: string; values?: MessageValues; fallback?: string };
type NoticeKind = 'info' | 'success' | 'warning' | 'error' | 'loading';
interface NoticeOptions {
  kind?: NoticeKind;
  title?: NoticeMessage;
  duration?: number | null;
  key?: string; // ключ дубля
  action?: { label: NoticeMessage; run(): void };
  onDismiss?(notice: Notice): void;
}
interface Notice {
  id: string; // по порядку показа, не повторяется
  kind: NoticeKind;
  text: string; // на языке приложения
  title?: string;
  message: NoticeMessage; // исходный текст
  key?: string;
  duration: number | null;
  action?: { label: string; run(): void };
}
```

## Жизненный цикл: сервер и клиент

| Где                  | Что происходит                                                                                     |
| -------------------- | -------------------------------------------------------------------------------------------------- |
| сервер (`ssr`)       | показ работает, таймеров нет: уведомление висит до закрытия; в снимок SSR уведомления не попадают |
| клиент до старта     | показ работает, отсчёт не идёт: таймеры заводит `onStart` после монтирования                       |
| клиент, старт        | таймеры показанных уведомлений по `env.clock`; остановка уровня сохраняет остаток времени          |
| клиент, смена языка  | уведомления с ключом получают новый `text`, `title` и подпись действия                             |

Уведомления живут одну сессию страницы, а действие и `onDismiss` — функции, поэтому в снимок они
не идут. Показанное на сервере клиент не получает, поэтому на сервере уведомления не показывают:
ошибку загрузки держат в `error` уровня, а сообщают о ней на клиенте (`ctx.onStart` правила или
уровня). Тогда область уведомлений и на сервере, и в первом рендере клиента пустая — гидратация
совпадает.

## Examples

### Уведомления в приложении

```typescript
import { createApp } from '@reformer/core/app';
import { languageLevel } from '@reformer/core/language';
import { notificationsLevel } from '@reformer/core/notifications';

export const createDemoApp = () =>
  createApp({
    levels: () => ({
      language: languageLevel({ load, supported: ['ru', 'en'] }),
      notifications: notificationsLevel({ max: 3, duration: 4000 }),
    }),
  });

const app = createDemoApp();
app.notifications.success({ key: 'orders.saved', values: { count: 2 } });
app.notifications.error({ key: 'errors.offline' }, { key: 'offline', duration: null });
await app.language.set('en'); // оба уведомления переведены заново
```

### Отрисовка в React

```tsx
import { useSignalSnapshot } from '@reformer/core/react';
import type { Notifications } from '@reformer/core/notifications';

function Toasts({ notifications }: { notifications: Notifications }) {
  const items = useSignalSnapshot(notifications.items);
  return (
    <ol
      aria-live="polite"
      onMouseEnter={() => notifications.pause()}
      onMouseLeave={() => notifications.resume()}
    >
      {items.map((notice) => (
        <li key={notice.id} data-kind={notice.kind}>
          {notice.title && <strong>{notice.title}</strong>} {notice.text}
          {notice.action && (
            <button
              onClick={() => {
                notice.action!.run();
                notifications.dismiss(notice.id);
              }}
            >
              {notice.action.label}
            </button>
          )}
          <button onClick={() => notifications.dismiss(notice.id)}>×</button>
        </li>
      ))}
    </ol>
  );
}
```

### Операция

```typescript
const order = await app.notifications.promise(() => api.saveOrder(draft), {
  loading: { key: 'orders.saving' },
  success: (saved) => ({ key: 'orders.saved', values: { id: saved.id } }),
  error: (error) => ({ key: 'orders.failed', values: { reason: String(error) } }),
});
// пока идёт — вид loading без таймера; итог — в том же уведомлении со временем по умолчанию
```

### Другой уровень или микрофронтенд показывает уведомление

```typescript
import { defineLevel, optional } from '@reformer/core/app';
import { NotificationsToken } from '@reformer/core/notifications';

// Зависимость — токен: код уровня уведомлений в бандл не попадает, а в ремоуте с родителем
// (createApp({ parent: hostApp })) уведомление показывает и переводит хост.
const ordersLevel = defineLevel({
  id: 'acme/orders@1',
  deps: { notifications: optional(NotificationsToken) },
  setup: (ctx) => ({
    saved: ctx.command('saved', () => {
      ctx.deps.notifications?.success({ key: 'orders.saved', fallback: 'Saved' });
    }),
  }),
});
```

### Тест с часами окружения

```typescript
import { createLevel, type Clock } from '@reformer/core/app';
import { notificationsLevel } from '@reformer/core/notifications';

let now = 0;
const timers = new Set<{ at: number; run: () => void }>();
const clock: Clock = {
  now: () => now,
  setTimeout: (run, ms) => {
    const timer = { at: now + ms, run };
    timers.add(timer);
    return () => void timers.delete(timer);
  },
};
const notifications = createLevel(notificationsLevel({ duration: 1000 }), { env: { clock } });
notifications.info('Сохранено');
now = 1000;
for (const timer of [...timers]) if (timer.at <= now) timer.run();
expect(notifications.items.value).toEqual([]);
```

Уровень языка вне приложения передаётся зависимостью:
`createLevel(notificationsLevel(), { deps: { language } })`.

## Anti-patterns

### Готовая строка вместо ключа

```typescript
// ❌ notifications.success(t('orders.saved')) — текст на языке момента показа, смена его не тронет
// ✅ notifications.success({ key: 'orders.saved' }) — переводится заново при смене языка
```

### Свой таймер закрытия

```typescript
// ❌ const { id } = notifications.info('…'); setTimeout(() => notifications.dismiss(id), 3000);
//    таймер мимо часов окружения: работает на сервере, не стоит на паузе, не подменяется в тестах
// ✅ notifications.info('…', { duration: 3000 })
```

### Новое уведомление на каждый повтор

```typescript
// ❌ socket.onclose = () => notifications.error('Нет сети') — каждый обрыв добавляет уведомление
// ✅ socket.onclose = () => notifications.error('Нет сети', { key: 'offline', duration: null })
//    socket.onopen = () => notifications.success('Сеть есть', { key: 'offline' })
```

### Уровень уведомлений импортом в чужом уровне

```typescript
// ❌ createNotifications() внутри своего уровня — вторая очередь, мимо области уведомлений
// ✅ deps: { notifications: optional(NotificationsToken) } — уведомления приложения или хоста
```

## See also

- `47-custom-level.md` — свой уровень: команды, `onStart`, токены; `48-app.md` — приложение.
- `44-ui-language.md` — уровень языка и `LanguageToken`; `34-i18n.md` — сообщения ICU.
