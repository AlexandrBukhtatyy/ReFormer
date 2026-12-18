---
title: Тема
description: Уровень темы @reformer/core/theme — выбор light, dark или system в поле модели, тема системы и действующая тема сигналами, выбор в хранилище, маркер class или data-theme и скрипт против мигания для SSR.
# Приложение (createApp) не опубликовано до утверждения контракта: страница собирается, но
# в продакшене её нет в меню, sitemap и поиске. Публикация — убрать пометку.
unlisted: true
---

# Тема: themeLevel

`themeLevel` из `@reformer/core/theme` — тема интерфейса уровнем [приложения](../app.mdx): выбор
пользователя (`light`, `dark` или `system`), тема системы и действующая тема — сигналами. Каждую
смену действующей темы уровень ставит на `<html>` тем же маркером, что читают стили
`@reformer/ui-kit`. Вне приложения тот же уровень даёт `createTheme(options)`.

## Когда нужно

- Светлая и тёмная тема, а по умолчанию — «как в системе».
- Тему выбирают в форме настроек, и выбор переживает перезагрузку.
- Страницу рисует сервер, и она не должна мигать светлой темой до гидратации.

## Пример

```typescript
import { createApp, webStorage, type AppEnv, type AppSnapshot } from '@reformer/core/app';
import { themeLevel, type ThemePreference } from '@reformer/core/theme';

export const createShopApp = (env?: Partial<AppEnv>, initialState?: AppSnapshot) =>
  createApp({
    model: { settings: { theme: 'system' as ThemePreference } },
    levels: (model) => ({
      // Выбор — поле модели: форма настроек над ним переключает тему без клея.
      theme: themeLevel({ preference: model.$.settings.theme }),
    }),
    env: { storage: webStorage(), ...env }, // выбор помнит хранилище окружения
    storageKey: 'shop', // ключ выбора в хранилище — shop:reformer.theme
    initialState,
  });

app.model.settings.theme = 'dark'; // <html class="dark">
app.theme.toggle(); // действующая тема — на противоположную, выбор становится явным
app.theme.set('system'); // снова как в системе
```

```tsx
import { useApp, useLevel } from '@reformer/core/react';

function ThemeToggle() {
  const { resolved, toggle } = useLevel(useApp().theme);
  return <button onClick={toggle}>{resolved === 'dark' ? 'Светлая тема' : 'Тёмная тема'}</button>;
}
```

| Лицо            | Что это                                                                     |
| --------------- | --------------------------------------------------------------------------- |
| `preference`    | выбор пользователя; непонятное значение в поле модели читается как `system` |
| `system`        | тема системы по `prefers-color-scheme`; до старта и на сервере — `light`    |
| `resolved`      | действующая тема: выбор, а при `system` — тема системы                      |
| `set`, `toggle` | команды: выбрать тему; переключить действующую на противоположную           |
| `inlineScript`  | код скрипта против мигания для `<head>`                                     |

- **Привязка к полю модели** — `preference: model.$.settings.theme`. Уровень читает поле, команды
  пишут в него. Без привязки уровень заводит свой сигнал с выбором `initial` (по умолчанию
  `system`), и этот сигнал уходит в снимок SSR. Привязанное поле в снимок уровня не идёт: его
  источник — модель.
- **Хранилище** — опция `storage`. Не задана — хранилище окружения приложения (`env.storage`), а
  вне приложения его нет, и выбор живёт до перезагрузки. `storage: null` — не помнить. Ключ —
  опция уровня `storageKey`, по умолчанию `reformer.theme`. Хранилище окружения приложения со
  `storageKey: 'shop'` пишет его с префиксом: `shop:reformer.theme`.
- **Маркер** — `attribute`: `'class'` (по умолчанию) ставит класс `dark`, `'data-theme'` — атрибут
  `data-theme="dark"` или `"light"`. `colorScheme: true` (по умолчанию) ставит ещё `color-scheme`:
  полосы прокрутки и системные контролы следуют теме.
- **Цель** — опция `target`. По умолчанию это корень документа окружения. Превью или Shadow DOM —
  `documentTheme({ root, attribute })`, `target: null` — DOM не трогать.
- **Старт.** `setup` чистый: он не читает хранилище и систему и не трогает документ. На старте,
  только в браузере, уровень восстанавливает выбор командой `restore`, подписывается на тему
  системы и ставит маркер. Правка выбора в другой вкладке приходит через хранилище.
- **Тесты** — `system: fixedSystemTheme('dark')`, `target: null`, `storage: null`.

## Без мигания

Уровень ставит маркер на старте — после гидратации. Чтобы страница с сервера не показалась светлой и
не перекрасилась, в `<head>` ставится скрипт `inlineScript()`: до первой отрисовки он делает то же,
что уровень на старте.

```tsx
<head>
  <script nonce={nonce} dangerouslySetInnerHTML={{ __html: app.theme.inlineScript() }} />
</head>
```

- **Скрипт читает выбор там же, где его пишет уровень.** По умолчанию — `localStorage`, если уровень
  помнит выбор; без хранилища — выбор уровня на момент вызова. Ключ, маркер и `color-scheme` — из
  опций уровня; в приложении со `storageKey` скрипт читает ключ с префиксом, как его пишет уровень.
- **Хранилище на cookie** — `inlineScript({ storage: 'cookie' })`: cookie приходит и серверу с
  запросом, а `localStorage` ему не виден.
- **Скрипт не бросает.** Отказ хранилища и среда без `matchMedia` дают выбор уровня и светлую
  систему, `</script>` в ключе экранирован. Тег `<script>` и CSP-`nonce` ставит приложение.

Полный пример с хранилищем на cookie — на странице [SSR](./ssr.mdx#тема-без-мигания).

## Подводные камни

- **Своя подписка на `prefers-color-scheme` и `classList` руками.** Второй источник маркера спорит
  с уровнем. Систему, выбор и маркер ведёт уровень.
- **Рукописный скрипт против мигания.** Зашитые ключ `reformer.theme` и класс `dark` разойдутся с
  уровнем, как только появятся `storageKey` или `data-theme`. Берите `inlineScript()`.
- **Тема из хранилища при сборке.** `model.settings.theme = storage.get(…)` до гидратации — клиент
  расходится с сервером, а форма настроек сразу «грязная». Хранилище — в опциях уровня: выбор
  восстановится на старте.
- **Явная `target` с другим маркером.** Скрипт берёт маркер из опции `attribute`, а не из цели. С
  `target: documentTheme({ attribute: 'data-theme' })` задайте и `attribute: 'data-theme'`.

## См. также

- Рецепт [43-ui-theme](https://github.com/AlexandrBukhtatyy/ReFormer/blob/main/packages/reformer/docs/llms/43-ui-theme.md)
  — тема в сторе без приложения, тесты, сервер.
- [SSR](./ssr.mdx) — тема без мигания, хранилище на cookie.
- [Язык](./language.md) — второй уровень интерфейса над полем настроек.
- [Микрофронтенды: одиночки страницы](./microfrontends.mdx#одиночки-страницы) — тема ремоута в
  Shadow DOM.
- [Справочник API: theme](/docs/api/theme).
