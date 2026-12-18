---
title: Язык
description: Уровень языка @reformer/core/language — запрошенный и показанный язык, загрузка словарей с прежним языком на экране, атрибуты lang и dir документа, выбор в хранилище, провайдеры React, Vue и Angular, язык для других уровней.
# Приложение (createApp) не опубликовано до утверждения контракта: страница собирается, но
# в продакшене её нет в меню, sitemap и поиске. Публикация — убрать пометку.
unlisted: true
---

# Язык: languageLevel

`languageLevel` из `@reformer/core/language` — язык интерфейса уровнем [приложения](../app.mdx):
запрошенный и показанный язык, локаль, перевод, загрузка словарей и направление письма — сигналами.
Язык меняют полем модели, командой `set` или из другой вкладки, а дерево компонентов сверху не
перерисовывается. Вне приложения тот же уровень даёт `createLanguage(options)`.

## Когда нужно

- Переключатель языка, и выбор переживает перезагрузку.
- Словари грузятся по запросу, а пока грузится новый язык, на экране остаётся прежний.
- Языком говорят и компоненты, и другие уровни: уведомления, таблица, микрофронтенды.

## Пример

```typescript
import { createApp } from '@reformer/core/app';
import { createLocaleLoader, fetchMessages } from '@reformer/core/i18n';
import { languageLevel } from '@reformer/core/language';
import { computed } from '@reformer/core/signals';
import { loadKitLocale } from '@reformer/ui-kit/locale';

// Константа модуля: в загрузчике кэш загруженных языков.
export const load = createLocaleLoader([
  loadKitLocale, // ядро, cdk и кит
  fetchMessages((code) => `/locales/${code}.json`), // тексты приложения
]);

createApp({
  model: { settings: { lang: 'ru' } },
  levels: (model) => ({
    language: languageLevel({ lang: model.$.settings.lang, load, supported: ['ru', 'en'] }),
  }),
});

await app.language.set('en'); // промис выполнится, когда словарь загружен и язык показан
const title = computed(() => app.language.t('app.title')); // пересчитается при смене языка
```

```tsx
import { AppProvider, I18nProvider } from '@reformer/core/react';

createRoot(root).render(
  <AppProvider app={app}>
    <I18nProvider language={app.language} fallback={<Spinner />}>
      <Root />
    </I18nProvider>
  </AppProvider>
);
```

| Лицо                     | Что это                                                            |
| ------------------------ | ------------------------------------------------------------------ |
| `lang`                   | запрошенный язык; пока он грузится, на экране прежний              |
| `code`, `dir`            | язык на экране и направление письма: `ltr` или `rtl`               |
| `locale`, `i18n`, `t`    | показанная локаль, перевод и форматирование; `t` реактивен         |
| `status`                 | `loading` — первой локали нет, `ready` — локаль на экране, `error` |
| `pending`, `error`       | идёт загрузка; ошибка последней загрузки или `undefined`           |
| `set`, `retry`, `extend` | команды: запросить язык, повторить загрузку, добавить словари      |

- **Загрузка** — `load`, загрузчик `createLocaleLoader` из `@reformer/core/i18n`. Применяется
  только последний запрос. Упала загрузка — язык на экране не меняется, ошибка — в `error`, повтор
  — `retry()`.
- **Начальный язык** выбирается на старте: хранилище, затем поле модели или снимок сервера,
  `initial`, язык браузера (`detect`), `fallback` (по умолчанию `en`). `supported` ограничивает и
  выбор, и смену: `set` языка вне списка отклоняется `RangeError`.
- **`<html lang dir>`** уровень ставит, только когда пришёл словарь. До этого на корне остаётся
  язык, с которым страницу отдал сервер: `lang="ar" dir="rtl"` не сбивается на `en`.
- **Хранилище** — опция `storage`, по умолчанию хранилище окружения приложения; `null` — не
  помнить. Ключ — опция уровня `storageKey`, по умолчанию `reformer.lang`; в хранилище окружения
  приложения со своим `storageKey` — с префиксом. Сохраняется показанный язык: язык, загрузка
  которого упала, перезагрузку не переживёт.
- **На сервере** уровень грузит язык из поля модели, `initial` или `fallback` и не трогает
  хранилище, язык браузера и документ. Чтобы первый рендер клиента совпал с HTML, загрузите словарь
  до гидратации — `await load.preload(code)`: локаль из кэша загрузчика показывается сразу.
- **Провайдеры.** В React — `<I18nProvider language={app.language}>` из `@reformer/core/react`:
  компоненты cdk и кита говорят языком уровня. Во Vue — `provideLanguage(app.language)` и
  `useI18n()` из `@reformer/core/vue`, в Angular — `provideReformerLanguage(app.language)` из
  `@reformer/core/angular`. Подробно — [привязки](../app.mdx#привязки).
- **Зависимость других уровней** — `LanguageToken` или `optional(LanguageToken)`: уведомления
  переводят ключи, таблица сортирует по языку, а код уровня языка в их бандлы не попадает.
- **Словари микрофронтенда** — `language.extend({ ru, en })` поверх общего языка, без своего
  загрузчика и провайдера. Возвращает функцию снятия для размонтирования.

Словари ядра, cdk и кита, свои тексты, подписи полей и тексты замечаний — на странице
[Локализация](../forms/localization.mdx).

## Подводные камни

- **Язык в `useState` корня.** Смена языка перерисовывает всё дерево. Язык — в уровне, а провайдер
  получает `language={app.language}`.
- **Загрузчик внутри компонента.** Новый загрузчик — новый кэш, и словарь грузится заново.
  `createLocaleLoader` — константа модуля.
- **Свой провайдер с загрузчиком в микрофронтенде.** Второй язык на странице: тексты хоста и кита
  грузятся ещё раз, а `pending` и ошибки расходятся с хостом. Берите `language.extend(…)`.
- **Поле модели с готовым языком.** Язык из `supported` в поле — уже выбор: язык браузера его не
  перебивает. Чтобы язык определялся по браузеру, начните поле с пустой строки.

## См. также

- Рецепт [44-ui-language](https://github.com/AlexandrBukhtatyy/ReFormer/blob/main/packages/reformer/docs/llms/44-ui-language.md)
  — жизненный цикл на сервере и клиенте, `extend`, язык для своего уровня.
- [Локализация](../forms/localization.mdx) — словари,
  [провайдер](../forms/localization.mdx#провайдер) и
  [тексты замечаний](../forms/localization.mdx#тексты-замечаний).
- [SSR](./ssr.mdx) — `<html lang dir>` с сервера.
- [Уведомления](./notifications.md) — тексты по ключам, которые переводятся при смене языка.
- [Справочник API: language](/docs/api/language).
