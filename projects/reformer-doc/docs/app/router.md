---
title: Маршрутизатор
description: Уровень маршрутизатора @reformer/core/router — адрес страницы сигналами, навигация с итогом, защита маршрутов через вход и права, связь параметров адреса с полями модели, 302 и 404 на сервере, вид с базовым путём для микрофронтенда.
# Приложение (createApp) не опубликовано до утверждения контракта: страница собирается, но
# в продакшене её нет в меню, sitemap и поиске. Публикация — убрать пометку.
unlisted: true
---

# Маршрутизатор: routerLevel

`routerLevel` из `@reformer/core/router` — адрес страницы уровнем [приложения](../app.mdx): адрес
сигналами, навигация с итогом, защита маршрутов через уровни входа и прав, связь параметров адреса
с полями модели и вид с базовым путём для микрофронтенда. Вид маршрутов ядро не рисует: страницу
выбирает приложение по `match`.

## Когда нужно

- Страница приложения зависит от адреса, а фильтры и страница таблицы должны жить в адресе.
- Защищённые страницы не пускают без входа или права — и в браузере, и на сервере (302).
- Микрофронтенд рисует свои страницы под базовым путём хоста.

## Пример

```typescript
import { browserHistory, codecs, memoryHistory, routerLevel } from '@reformer/core/router';

export const routes = [
  { name: 'home', path: '/' },
  { name: 'login', path: '/login' },
  { name: 'users', path: '/users', meta: { auth: true } },
  { name: 'user', path: '/users/:id', meta: { auth: true } },
  { name: 'settings', path: '/settings', meta: { auth: true, can: ['manage', 'Settings'] } },
] as const;

createApp({
  model: { filters: { page: 0 } },
  levels: () => ({
    auth: authLevel({ transport }),
    permissions: permissionsLevel({ rules }),
    // Сервер — адрес запроса: memoryHistory(request.url).
    router: routerLevel({ routes, history: url ? memoryHistory(url) : browserHistory() }),
  }),
  rules: (app) => {
    // Адрес ↔ поле модели: ?page=2 переживает перезагрузку и кнопку «назад».
    app.router.bindQuery('page', app.model.$.filters.page, codecs.int, { default: 0 });
  },
});

// Вход и возврат на страницу, с которой увела защита.
await app.auth.login(credentials);
await app.router.navigate(app.router.query.value.next ?? '/', { replace: true });
```

```tsx
function Root() {
  const { match } = useLevel(useApp().router);
  if (!match) return <NotFound />;
  switch (match.name) {
    case 'users':
      return <UsersPage />;
    case 'user':
      return <UserPage id={match.params.id} />;
    // …
  }
}
```

| Лицо                            | Что это                                                                 |
| ------------------------------- | ----------------------------------------------------------------------- |
| `location`, `pathname`, `query` | адрес сигналами                                                         |
| `match`                         | совпавший маршрут: `{ name, params, route }` или `null`                 |
| `navigate(to)`                  | переход; итог — `'ok'`, `'blocked'`, `'redirected'` или `'superseded'`  |
| `href(to)`, `isActive(to)`      | адрес для `<a href>` и признак активной ссылки (реактивен в `computed`) |
| `block(blocker)`                | блокировка ухода — несохранённая форма                                  |
| `bindQuery(name, field, codec)` | параметр адреса ↔ поле модели                                           |
| `redirect`, `notFound`          | сервер: ответ 302 и 404                                                 |
| `scope(base)`                   | вид с базовым путём для микрофронтенда                                  |

- **Защита** — `meta.auth` (нужен вход) и `meta.can: [action, subject]` (нужно право). Навигация к
  защищённому маршруту ждёт `auth.ready`; без входа уводит на `login` с `?next=`.
- **На сервере** защита не переходит, а выставляет `redirect`: обработчик запроса отвечает 302.
  Адрес без маршрута — `notFound`, ответ 404. Подробно — [SSR](./ssr.mdx).
- **История** — адаптер: `browserHistory()`, `hashHistory()`, `memoryHistory(url)` для сервера и
  тестов. Приложение под базовым путём сайта — `browserHistory({ base: '/app' })` на клиенте и
  `memoryHistory(request.url, { base: '/app' })` на сервере, ответ 302 —
  `Location: router.href(router.redirect.value)`. Владелец у истории один, поэтому маршрутизатор — одиночка страницы.
- **Кодеки** `bindQuery` — `codecs.int`, `string`, `bool`, `list`, `json`. Восстановление из адреса
  идёт на старте и не сбрасывает страницу таблицы.
- **Микрофронтенд** получает вид `router.scope('/billing')`: `href` и `navigate` относительно базы,
  `bindQuery` с префиксом параметров. См. [Микрофронтенды](./microfrontends.mdx).

## Подводные камни

- **Свой эффект «адрес ↔ поле».** Он пишет в адрес при гидратации и спорит с кнопкой «назад». Берите
  `bindQuery`.
- **`navigate` внутри эффекта или `computed`.** Навигация — команда: вызывайте её из обработчика
  события или правила.
- **Сервер без `memoryHistory`.** `browserHistory` на сервере адреса запроса не знает.
- **Свой маршрутизатор в микрофронтенде.** Второй владелец истории спорит с хостом за адрес.

## См. также

- Рецепт [52-router](https://github.com/AlexandrBukhtatyy/ReFormer/blob/main/packages/reformer/docs/llms/52-router.md)
  — маршруты с рангом, ссылки, блокировка, тесты.
- [Вход](./auth.md), [Права](./permissions.md).
- [Справочник API: router](/docs/api/router).
