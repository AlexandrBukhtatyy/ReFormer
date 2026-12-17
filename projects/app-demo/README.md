# app-demo

Демо приложения ReFormer: одно состояние `createApp` для хостов на React, Vue и Angular. Модуль
собирает модель и уровни над ней, а хост только рисует лица уровней и зовёт сценарии. Поэтому
поведение страницы `/cross/app/` у трёх фреймворков одно, и e2e проходит их одним набором сценариев
по DOM-контракту ([cross-framework-e2e/DOM-CONTRACT.md](../cross-framework-e2e/DOM-CONTRACT.md),
раздел «Приложение»).

Пакет приватный и не собирается: хосты подключают его исходники зависимостью `"app-demo": "*"`.

## Что внутри

`createDemoApp(options)` собирает приложение:

| Ключ            | Уровень                                      | Что делает                                                                              |
| --------------- | -------------------------------------------- | --------------------------------------------------------------------------------------- |
| `theme`         | `themeLevel`                                 | тема по полю `model.settings.theme`, класс `dark` на `<html>`                           |
| `language`      | `languageLevel`                              | `ru` и `en` по полю `model.settings.lang`, словари демо (`DEMO_MESSAGES`)               |
| `auth`          | `authLevel`                                  | вход через поддельный сервер: `admin`/`admin`, `viewer`/`viewer`, задержка ответа       |
| `permissions`   | `permissionsLevel`                           | роль `admin` — всё, `viewer` — только просмотр справочника                              |
| `notifications` | `notificationsLevel`                         | уведомления по ключам словаря: переводятся заново при смене языка                       |
| `router`        | `routerLevel`                                | `/`, `/login`, `/users`, `/users/:id`, `/settings`; защита `meta.auth` и `meta.can`     |
| `users`         | `tableLevel`                                 | клиентская таблица справочника: сортировка коллацией языка, страница и поиск — в адресе |
| `edits`         | свой уровень над `createUndo(model.$.users)` | отмена и возврат правок справочника; шаги — у вошедшего, смена пользователя их забывает |

Модель: `settings` (`theme`, `lang`), `filters` (`page`, `q`, `sorting`), `users` (`arrayOf` с ключом
`id`), `profile` (`nullable`: вошедший). Правила: `persist(model.$.settings)` и `bindQuery` для
`page` (`?page=2` — вторая страница) и `q`. Плагин Redux DevTools — опцией `devtools`. Маршруты
хоста сверх маршрутов демо — опцией `routes`: хост микрофронтенда закрывает ими разделы ремоутов
(`/billing/*` с `meta.auth`).

Поддельный сервер входа помнит сессию ключом хранилища окружения (`app-demo:session`), как
настоящий — cookie: вход переживает перезагрузку, а сервер (SSR) с хранилищем на cookie запроса
знает пользователя до разметки. Выход в одной вкладке разлогинивает другие (канал уровня входа).

## Сценарии

Чистые функции над приложением — хосты зовут их из обработчиков событий:

| Функция                     | Что делает                                                                 |
| --------------------------- | -------------------------------------------------------------------------- |
| `login(app, credentials)`   | вход, приветствие, возврат на `?next=` или к списку; `false` — отказ       |
| `logout(app)`               | выход и прощание; защита маршрута уводит с защищённой страницы сама        |
| `deleteUser(app, id)`       | удаление по праву (наблюдателю — `false`), уведомление; один шаг отмены    |
| `editUser(app, id, patch)`  | правка по праву, уведомление; один шаг отмены; без новых значений — ничего |
| `findUser(app, id)`         | пользователь по номеру (параметр маршрута — строкой)                       |
| `setSearch(app, query)`     | поиск по имени: поле `filters.q`, в адресе — `?q=`                         |
| `setSettings(app, patch)`   | тема и язык формой: поля `settings` модели                                 |
| `userTarget`, `usersTarget` | цели ссылок «Править» и возврата к списку — с той же страницей и поиском   |

## Подключение в хосте

```typescript
import { webStorage } from '@reformer/core/app';
import { browserHistory } from '@reformer/core/router';
import { createDemoApp, exposeApp, pageBase } from 'app-demo';

const app = createDemoApp({
  // база — по адресу страницы: /cross/app у сервера хоста, /<стек>/app у prod-сборки стека
  history: browserHistory({ base: pageBase(location.pathname) }),
  storage: webStorage(),
  devtools: import.meta.env.DEV,
});
exposeApp(app); // window.__app: e2e ждёт await window.__app.settled()
```

Тип приложения для `useApp()` регистрирует сам модуль (`Register` в `@reformer/core/app`).
Регистрация глобальная: она действует во всём TS-проекте хоста, который импортирует модуль. Если в
том же проекте есть страница со своим приложением, её тип задаётся явно — `useApp<OtherApp>()`,
`injectApp<OtherApp>()`: без параметра привязка молча вернёт тип демо.

## Клиент SSR

Клиент со снимком сервера стартует только после монтирования, а уровень языка грузит словарь при
старте. Чтобы первый рендер гидратации совпал с HTML сервера (тексты, порядок строк таблицы),
словарь грузится до сборки приложения — своим загрузчиком `demoLocaleLoader` в опции `load`:

```typescript
const load = demoLocaleLoader();
await load.preload(document.documentElement.lang); // язык, с которым страницу отдал сервер
const app = createDemoApp({ initialState: readSnapshot(), load, storage, history });
```

Полный цикл (сервер на запрос, хранилище на cookie, 302 и 404) —
[ssr-demo](../ssr-demo/README.md).

## Тесты

```bash
npm run test -w app-demo       # сценарии в Node: memoryHistory, хранилище в памяти
npm run typecheck -w app-demo
```
