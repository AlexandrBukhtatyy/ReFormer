---
title: Уведомления
description: Уровень уведомлений @reformer/core/notifications — очередь сообщений сигналами без отрисовки, ключи перевода, которые переводятся заново при смене языка, дубли по ключу, таймеры только на клиенте.
# Приложение (createApp) не опубликовано до утверждения контракта: страница собирается, но
# в продакшене её нет в меню, sitemap и поиске. Публикация — убрать пометку.
unlisted: true
---

# Уведомления: notificationsLevel

`notificationsLevel` из `@reformer/core/notifications` — очередь сообщений пользователю уровнем
[приложения](../app.mdx): что показать, сколько держать на экране и когда закрыть. Рисует
уведомления приложение — тостами кита, своей панелью, журналом. Вне приложения тот же уровень даёт
`createNotifications(options)`.

## Когда нужно

- Сообщения о результате действий: «Сохранено», «Нет сети», «Заявка отправлена».
- Текст на языке интерфейса, и при смене языка показанные уведомления переводятся.
- Уведомления показывают разные части приложения, в том числе микрофронтенды.

## Пример

```typescript
import { notificationsLevel } from '@reformer/core/notifications';

createApp({
  levels: () => ({
    language: languageLevel({ load }),
    notifications: notificationsLevel({ max: 3, duration: 5000 }),
  }),
});

// Ключ перевода, а не готовая фраза: переводится языком приложения и при смене языка.
app.notifications.success({ key: 'orders.saved', values: { count: 2 } });
// Повтор с тем же key не заполняет экран: прежнее уведомление обновляется.
app.notifications.error({ key: 'network.offline' }, { key: 'offline', duration: null });
// Операция: «Сохраняем…» → «Сохранено» или ошибка.
await app.notifications.promise(saveOrder(), {
  loading: { key: 'orders.saving' },
  success: { key: 'orders.saved' },
  error: (error) => String(error),
});
```

```tsx
function Toasts() {
  const { items, dismiss } = useLevel(useApp().notifications);
  return items.map((notice) => (
    <Toast key={notice.id} kind={notice.kind} onClose={() => dismiss(notice.id)}>
      {notice.text}
    </Toast>
  ));
}
```

- **На экране** (`items`) не больше `max`, остальные ждут в `queued` и выходят по мере закрытия.
- **Показ** — `show`, `info`, `success`, `warning`, `error`, `promise`: строка или ключ
  `{ key, values }`; ответ — ручка `{ id, dismiss }`. Это команды: их видят devtools и журнал.
- **Перевод** — через уровень языка (`optional(LanguageToken)`). Без него текст — `fallback`, а без
  него — сам ключ.
- **Таймеры** идут по часам окружения и только на клиенте: на сервере уведомление висит до
  закрытия. `pause` и `resume` — для курсора над уведомлениями и скрытой вкладки.
- **В снимок SSR уведомления не попадают.** Ошибку загрузки уровень держит в своём `error`, а
  сообщают о ней на клиенте — тогда область уведомлений и на сервере, и в первом рендере пустая.
- **Зависимость других уровней** — `optional(NotificationsToken)`: уровень или микрофронтенд
  показывает уведомления, не вшивая код уровня.

## Подводные камни

- **Готовая фраза вместо ключа.** Строка не переводится при смене языка. Передавайте
  `{ key, values }`.
- **Показ на сервере.** Его не увидит никто: клиент получает снимок без уведомлений.
- **Частые повторы без `key`.** Очередь не ограничена — склеивайте повторы ключом дубля.

## См. также

- Рецепт [49-notifications](https://github.com/AlexandrBukhtatyy/ReFormer/blob/main/packages/reformer/docs/llms/49-notifications.md)
  — действия, `update`, `onDismiss`, тесты.
- [Sonner](../ui-kit/sonner.mdx) — тосты кита.
- [Справочник API: notifications](/docs/api/notifications).
