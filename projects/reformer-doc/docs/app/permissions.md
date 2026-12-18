---
title: Права
description: Уровень прав @reformer/core/permissions — правила как данные в стиле CASL, реактивные проверки can, cannot и explain, пользователь из уровня входа, правила с сервера в снимке SSR.
# Приложение (createApp) не опубликовано до утверждения контракта: страница собирается, но
# в продакшене её нет в меню, sitemap и поиске. Публикация — убрать пометку.
unlisted: true
---

# Права: permissionsLevel

`permissionsLevel` из `@reformer/core/permissions` — права пользователя уровнем
[приложения](../app.mdx). Правило говорит, какое действие (`action`) над каким типом объектов
(`subject`) разрешено или запрещено (`inverted`) — целиком или для полей (`fields`), всегда или по
условию над объектом (`when`). Проверка `can` внутри `computed` реактивна: кнопка «Удалить»
пропадает, когда сменились правила или пользователь.

Права на клиенте — это интерфейс: скрыть кнопку, не пустить на страницу, объяснить запрет. Защита —
на сервере: он проверяет каждое действие сам.

## Когда нужно

- Интерфейс зависит от роли: `viewer` не видит удаления, `editor` правит только свои статьи.
- Маршрутизатор не пускает на страницу без права (`meta.can`).
- Правила приходят с сервера данными и должны пережить SSR.

## Пример

```typescript
import { computed } from '@reformer/core/signals';
import { permissionsLevel, type PermissionRule } from '@reformer/core/permissions';

// Правила по роли — функцией от пользователя: пересчитываются при входе и выходе.
const rules = (user: User | null): PermissionRule[] =>
  user?.role === 'admin'
    ? [{ action: 'manage', subject: 'all' }]
    : [
        { action: 'read', subject: 'Article' },
        {
          action: 'update',
          subject: 'Article',
          when: (article, me) => article.authorId === me?.id,
        },
        { action: 'delete', subject: 'Article', inverted: true, reason: 'Удаляет администратор' },
      ];

createApp({
  levels: () => ({
    auth: authLevel({ transport }),
    permissions: permissionsLevel({ rules }), // пользователь — из уровня входа
  }),
});

const canDelete = computed(() => app.permissions.can('delete', 'Article'));
app.permissions.can('update', { type: 'Article', value: article }); // проверка конкретной статьи
app.permissions.explain('delete', 'Article').reason; // 'Удаляет администратор'
```

- **Последнее совпадение решает.** Общее разрешение — в начале списка, исключения — после него. Ни
  одно правило не совпало — запрещено.
- **`manage` и `all`** — любое действие и любой тип.
- **Объект с типом** — `{ type: 'Article', value }`: тип задаётся явно, значения модели — простые
  объекты. Без объекта (`can('update', 'Article')`) разрешающее правило с `when` разрешает: так
  кнопка «Править» в списке видна, а проверка конкретной статьи строже.
- **Пользователь** — `auth.user` уровня входа через `optional(AuthToken)`; без уровня входа — опция
  `user`.
- **Код и данные.** Опция `rules` — код: условия `when` и функция от пользователя. Команда
  `set(rules)` — данные, например правила с сервера. В снимок SSR идут только правила `set`, поэтому
  условия держите в опции `rules`, а в `set` — данные.
- **Зависимость других уровней** — `optional(PermissionsToken)`: маршрутизатор проверяет `meta.can`,
  уровни интерфейса прячут действия.

## Подводные камни

- **Роль в `when`.** Проверка без объекта такое правило не проверяет и разрешает. Правила по роли —
  функцией от пользователя в опции `rules`.
- **Правило с `when` в `set`.** Функцию не перенести в HTML: в снимке вместо таких правил —
  `null`, и клиент остаётся без них (в режиме разработки — предупреждение).
- **Права на клиенте — не защита.** Сервер проверяет каждое действие сам.

## См. также

- Рецепт [50-permissions](https://github.com/AlexandrBukhtatyy/ReFormer/blob/main/packages/reformer/docs/llms/50-permissions.md)
  — поля, `explain`, тесты, адаптер для реестра форм.
- [Микрофронтенды: реестр форм](./microfrontends.mdx#реестр-форм) — права и язык для
  `FormRegistryProvider`.
- [Вход](./auth.md), [Маршрутизатор](./router.md).
- [Справочник API: permissions](/docs/api/permissions).
