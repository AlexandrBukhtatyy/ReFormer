# Привязки Vue и Angular — @reformer/core/vue, @reformer/core/angular

## Purpose

Модуль приложения (`createApp`, рецепт `48-app.md`) один для React, Vue и Angular: уровни, снимок
и жизненный цикл фреймворк не знают. Привязка фреймворка — тонкий мост во входе ядра: она кладёт
приложение в контекст, запускает его после монтирования, отдаёт лица уровней реактивными значениями
фреймворка и владеет локальными уровнями компонентов. Привязка React — раздел «React» рецепта
`48-app.md`; здесь — Vue (`@reformer/core/vue`) и Angular (`@reformer/core/angular`).

Общие правила привязок:

- **Старт после монтирования.** Провайдер вызывает `app.start()`, когда дерево смонтировано, и
  останавливает свой запуск при размонтировании. Приложение со снимком сервера (`initialState`)
  стартует только так: первый рендер гидратации видит значения сервера, а восстановление из
  хранилища и подписки на систему (`onStart`) приходят после.
- **Владение.** Провайдер, получивший готовое приложение, его не снимает: снимает тот, кто создал
  (модуль приложения, обработчик запроса на сервере, хост микрофронтенда). `start()` со счётчиком,
  поэтому размонтирование одного ремоута не останавливает `onStart` уровней хоста и других ремоутов.
- **Граница рантайма.** Приложение или лицо уровня другой копии ядра — ошибка `FOREIGN_RUNTIME`.
- **Мост свой, рантайм общий.** Вход привязки берёт рантайм ядра голыми спецификаторами входов
  (`@reformer/core/app`, `/signals`, `/i18n`), поэтому ремоут микрофронтенда вшивает мост к своему
  фреймворку, а рантайм получает общим модулем хоста.
- Фреймворк — необязательная peer-зависимость: `vue ^3.5` нужен только тому, кто импортирует
  `@reformer/core/vue`.

## Vue

### API

| API                             | Что делает                                                                                                                |
| ------------------------------- | ------------------------------------------------------------------------------------------------------------------------- |
| `provideApp(app)`               | в `setup` корня: `provide` приложения, `app.start()` в `onMounted`, остановка в `onUnmounted`; готовое не снимает         |
| `reformerPlugin(app)`           | то же для всего приложения Vue: `createApp(App).use(reformerPlugin(app))`; старт — после `mount()`                        |
| `useApp<A = RegisteredApp>()`   | приложение провайдера в `setup`; тип — из `Register`; вне провайдера — ошибка                                             |
| `useLevel(face)`                | лицо уровня для Vue: сигнал — `shallowRef` (заводится при первом чтении поля), команда — как есть                         |
| `useAppLevel(spec, { key? })`   | локальный уровень компонента: `setup` уровня в `setup`, подключение и `onStart` — в `onMounted`, снятие — в `onUnmounted` |
| `useSignalValue(read)`          | значение из сигналов ядра как `shallowRef`; на сервере — одно чтение без подписки                                         |
| `useCoreComputed(fn, isEqual?)` | селектор: то же, но с равным результатом ссылка не меняется и рендер не просыпается                                       |
| `provideLanguage(language)`     | ручка перевода уровня языка (`app.language`, `createLanguage`) для поддерева — `shallowRef`, следует за сменой языка      |
| `useI18n()`                     | ручка перевода ближайшего `provideLanguage` как `shallowRef`; без провайдера — встроенный английский                      |

### Мост сигналов

Сигналы ядра Vue не видит: чтение `signal.value` в рендер-функции компонент не подписывает. Мост
читает сигналы в effect ядра и кладёт результат в `shallowRef` — на него рендер подписывается как
обычно. Только `shallowRef`: глубокая реактивность Vue обернула бы ноды и ручки модели прокси, а
ядро сопоставляет их по ссылке.

- **Область.** Подписка снимается вместе с областью, где вызван мост: `setup` компонента или
  `effectScope().run()`. Вызов вне области в разработке — ошибка: подписку снять было бы некому.
- **Сервер.** Серверный рендерер Vue (`renderToString`) не останавливает области компонентов, и
  effect из `setup` пережил бы запрос. Поэтому при рендере на сервере мост читает значение один раз
  и effect не заводит — так же ведут себя `useLevel`, `useCoreComputed` и `provideLanguage`.
- Реактивные значения Vue внутри `read` зависимостями не становятся: читайте в ней сигналы ядра.

### useLevel — лицо уровня ссылками

- Сигнал лица — `Readonly<ShallowRef<V>>`, заведённый при первом чтении поля: компонент подписан
  только на прочитанное. Поля можно разобрать в `setup` — `const { code, set } = useLevel(lang)`:
  ссылки реактивность не теряют, а возвращённые из `setup` шаблон разворачивает сам.
- Команды (`ctx.command` и `dispose` лица) — те же функции, что у лица.
- Функция лица без `ctx.command` (`t`, `can`, `row`, `inlineScript`) отдаётся обёрткой: её вызов
  подписывает текущий рендер на все сигналы лица — что она читает внутри, мосту не видно.
- Вид только для чтения: запись в него — `TypeError`. Вложенное лицо (`table.selection`) — своим
  вызовом `useLevel`.

### useAppLevel — локальный уровень компонента

Уровень собирается в `setup` только чистым `setup` (`app.prepare`): приложение о нём не знает до
`onMounted`, где он подключается (обзор, снимок с `key`, события плагинов) и, если приложение
запущено, стартует. Снимается в `onUnmounted`. Провайдер выше по дереву стартует приложение после
потомков, поэтому уровень, подключённый до старта, стартует вместе с приложением. С `key` уровень
попадает в снимок, а при гидратации берёт состояние из `initialState`.

На сервере хуков жизненного цикла нет: уровень подключается сразу, начинает первую загрузку и
снимается вместе с приложением — `app.dispose()` после рендера.

### Язык во время работы

`provideLanguage(language)` кладёт в контекст `shallowRef` с ручкой показанного языка
(`language.i18n`). Смена языка — `language.set('en')` или запись в поле модели, к которому привязан
уровень, — меняет ссылку, когда словарь загрузился, и компоненты, прочитавшие `useI18n().value` в
рендере, перерисовываются. Пока новый язык грузится, на экране прежний; состояние загрузки —
`useLevel(app.language).pending`.

### SSR и гидратация

```ts
// server.ts — на каждый запрос новое приложение: рендер, снимок, снятие
import { createSSRApp } from 'vue';
import { renderToString } from 'vue/server-renderer';
import { serializeSnapshot } from '@reformer/core/app';
import { reformerPlugin } from '@reformer/core/vue';

const app = createDemoApp({ ssr: true, storage: cookieStorage(request) });
await app.settled({ timeout: 2000 }); // висящая загрузка не вешает ответ
// Серверный рендер приложение Vue не монтирует: плагин даёт контекст, старта нет.
const html = await renderToString(createSSRApp(Root).use(reformerPlugin(app)));
const state = serializeSnapshot(app.snapshot({ for: 'ssr' }), { nonce });
app.dispose(); // области компонентов сервер не останавливает — снимает приложение

// client.ts — снимок при загрузке модуля; старт — после mount(), когда дерево гидратировано
import { readSnapshot } from '@reformer/core/app';

const app = createDemoApp(undefined, readSnapshot());
createSSRApp(Root).use(reformerPlugin(app)).mount('#root');
```

Компоненты, которые Vue гидратирует позже корня (асинхронный `setup` в `Suspense`, ленивая
гидратация `defineAsyncComponent`), видят уже клиентские значения: приложение стартовало в
`onMounted` корня. Значения, которые `onStart` меняет (восстановление из хранилища), в таких
границах не читайте — иначе Vue сообщит о расхождении гидратации.

### Микрофронтенд: ремоут на Vue

Ремоут получает приложение хоста и не снимает его; своё состояние — локальным уровнем с ключом:

```ts
import { createApp, defineComponent, h } from 'vue';
import { assertOwnRuntime, type AppState } from '@reformer/core/app';
import { provideApp, useAppLevel, useLevel } from '@reformer/core/vue';

export function mount(element: HTMLElement, { app }: { app: AppState }) {
  assertOwnRuntime(app, 'billing: mount');
  const remote = createApp(
    defineComponent({
      setup() {
        provideApp(app);
        return () => h(BillingPage);
      },
    })
  );
  remote.mount(element);
  return () => remote.unmount(); // свой запуск остановлен, приложение хоста живо
}

const BillingPage = defineComponent({
  setup() {
    const billing = useAppLevel(billingLevel(), { key: 'billing' });
    const { invoices } = useLevel(billing);
    return () =>
      h(
        'ul',
        invoices.value.map((invoice) => h('li', invoice.title))
      );
  },
});
```

Общим модулем ремоут выносит входы, которые импортирует мост Vue: `@reformer/core/app`,
`/signals`, `/i18n` — и `@preact/signals-core`; корень `@reformer/core` (форма целиком) — только
если ремоут сам строит формы.

## Examples

### Приложение, переключатель темы и язык

```ts
// main.ts
import { createApp } from 'vue';
import { reformerPlugin } from '@reformer/core/vue';

createApp(App).use(reformerPlugin(app)).mount('#root');
```

```ts
// App.ts
import { defineComponent, h } from 'vue';
import { provideLanguage, useApp, useI18n, useLevel } from '@reformer/core/vue';

declare module '@reformer/core/app' {
  interface Register {
    app: DemoApp;
  }
}

export const App = defineComponent({
  setup() {
    provideLanguage(useApp().language); // язык переключается во время работы
    return () => [h(ThemeSwitch), h(Title)];
  },
});

const ThemeSwitch = defineComponent({
  setup() {
    const { resolved, toggle } = useLevel(useApp().theme); // toggle — команда, как есть
    return () => h('button', { onClick: toggle }, resolved.value);
  },
});

const Title = defineComponent({
  setup() {
    const i18n = useI18n();
    return () => h('h1', i18n.value.t('app.title'));
  },
});
```

### Селектор над моделью

```ts
import { shallowEqual } from '@reformer/core/model';
import { useCoreComputed } from '@reformer/core/vue';

// в setup: новый массив на каждый пересчёт — с равенством, иначе лишние перерисовки
const titles = useCoreComputed(
  () => cart.model.$.items.value.map((item) => item.title),
  shallowEqual
);
```

## Anti-patterns

### Мост вне setup

```ts
// ❌ подписка без области: снять её некому, в разработке — ошибка
const value = useSignalValue(() => app.theme.resolved.value);

// ✅ в setup компонента или в effectScope, который потом остановлен
const scope = effectScope();
const value = scope.run(() => useSignalValue(() => app.theme.resolved.value))!;
scope.stop();
```

### Сигнал ядра прямо в рендере

```ts
// ❌ Vue не видит сигнал ядра: компонент не перерисуется
return () => h('span', app.theme.resolved.value);

// ✅ через ссылку привязки
const { resolved } = useLevel(app.theme);
return () => h('span', resolved.value);
```

### Старт до монтирования при гидратации

```ts
// ❌ onStart поменял значения до гидратации — Vue сообщит о расхождении
app.start();
createSSRApp(Root).mount('#root');

// ✅ старт — в provideApp или reformerPlugin, после монтирования
createSSRApp(Root).use(reformerPlugin(app)).mount('#root');
```

### Снятие приложения хоста в ремоуте

```ts
// ❌ ремоут получил готовое приложение — снимает его тот, кто создал
return () => {
  remote.unmount();
  app.dispose();
};

// ✅ ремоут только размонтирует своё дерево
return () => remote.unmount();
```

## See also

- `48-app.md` — приложение `createApp`, привязка React, SSR и микрофронтенды.
- `47-custom-level.md` — свой уровень: `defineLevel`, `ctx.command`, снимок.
- `44-ui-language.md` — уровень языка.
- `40-app-state-store.md` — модель и стор.
