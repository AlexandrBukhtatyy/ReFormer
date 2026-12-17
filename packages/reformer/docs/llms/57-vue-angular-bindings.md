# Привязки Vue и Angular — @reformer/core/vue, @reformer/core/angular

## Purpose

Модуль приложения (`createApp`, рецепт `48-app.md`) один для React, Vue и Angular: уровни, снимок
и жизненный цикл фреймворк не знают. Привязка фреймворка — тонкий мост во входе ядра: она кладёт
приложение в дерево компонентов или в DI, запускает его после монтирования, отдаёт лица уровней
реактивными значениями фреймворка и владеет локальными уровнями компонентов. Привязка React — раздел
«React» рецепта `48-app.md`; здесь — Vue (`@reformer/core/vue`) и Angular (`@reformer/core/angular`).

Привязки — входы ядра без компонентов. Фреймворк — необязательная peer-зависимость: `vue ^3.5` нужен
только тому, кто импортирует `@reformer/core/vue`, `@angular/core` — только тому, кто импортирует
`@reformer/core/angular`.

## Key Concepts

- **Старт после монтирования.** Провайдер вызывает `app.start()`, когда дерево смонтировано, и
  останавливает свой запуск при размонтировании. Приложение со снимком сервера (`initialState`)
  стартует только так: первый рендер гидратации видит значения сервера, а восстановление из
  хранилища и подписки на систему (`onStart`) приходят после.
- **Владение экземпляром.** Привязка, получившая готовое приложение, его не снимает — снимает тот,
  кто создал (модуль приложения, обработчик запроса на сервере, хост микрофронтенда). Фабрику
  (`provideReformerApp` в Angular) привязка вызывает сама и снимает результат вместе с собой.
  `start()` со счётчиком, поэтому размонтирование одного ремоута не останавливает `onStart`
  уровней хоста и других ремоутов.
- **Лицо уровня в шаблоне.** Сигналы лица — в реактивность фреймворка, команды (`ctx.command`,
  `dispose` лица) — как есть, функция лица без `ctx.command` (`t`, `can`, `row`) подписывает
  читателя на все сигналы лица: что она читает внутри, привязке не видно. Вложенное лицо — своим
  вызовом.
- **Локальный уровень компонента** — в две фазы (`app.prepare`): при создании компонента только
  чистый `setup`, подключение к приложению и `onStart` — после первой отрисовки, снятие — с
  компонентом. С `key` уровень попадает в снимок и гидратируется по нему.
- **Граница рантайма.** Приложение или лицо уровня другой копии ядра — ошибка `FOREIGN_RUNTIME`.
- **Мост свой, рантайм общий.** Вход привязки берёт рантайм ядра голыми спецификаторами входов
  (`@reformer/core/app`, `/signals`, `/i18n`), поэтому ремоут микрофронтенда вшивает мост к своему
  фреймворку, а рантайм получает общим модулем хоста.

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

## Angular

Вход `@reformer/core/angular` — только функции рантайма, без компонентов и директив: его собирает
Vite ядра, ng-packagr и метаданные Ivy не нужны, AOT-сборка Angular CLI (`@angular/build`) берёт его
из `dist`. Peer — `@angular/core` 19, 20 или 21. Мост рассчитан на приложения без зоны
(`provideZonelessChangeDetection`): сигналы ядра доходят до шаблонов через сигналы Angular. С
`zone.js` он тоже работает, но ремоуту микрофронтенда зона запрещена.

| API                                               | Что делает                                                                                                           |
| ------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------- |
| `provideReformerApp(appOrFactory, options?)`      | провайдеры окружения: приложение в DI, старт на клиенте после первой отрисовки, SSR через `TransferState`            |
| `injectApp<A = RegisteredApp>({ injector? })`     | приложение провайдера; тип — из `Register`; без провайдера — ошибка                                                  |
| `injectLevel(face, { injector? })`                | вид лица: сигнал ядра — сигналом Angular, команда — как есть, функция чтения — подписка на всё лицо                  |
| `injectAppLevel(spec, { key?, injector? })`       | локальный уровень компонента: `setup` при создании, подключение и `onStart` — после первой отрисовки, снятие — с ним |
| `injectCoreComputed(read, { equal?, injector? })` | селектор над сигналами и моделями ядра сигналом Angular; `equal` — равенство результатов                             |
| `fromCoreSignal(read, destroyRef?)`               | мост: значение `read` сигналом Angular (тот же, что реэкспортирует `@reformer/renderer-angular`)                     |
| `provideReformerLanguage(language)`               | перевод уровня языка в `REFORMER_LANGUAGE` — язык переключается во время работы                                      |
| `REFORMER_LANGUAGE`                               | токен: перевод показанного языка `Signal<I18nHandle>`; без провайдера — встроенный английский                        |

- **`provideReformerApp`.** Готовый экземпляр провайдер не снимает; фабрику вызывает сам (на клиенте
  один раз, на сервере — на каждый запрос: у запроса свой инжектор) и снимает приложение вместе с
  инжектором окружения. Фабрика получает `{ ssr, request, initialState }`: `ssr` — платформа
  `server`, `request` — токен `REQUEST` серверного движка Angular, `initialState` — снимок сервера
  из `TransferState`.
- **Старт.** Инициализатор приложения (`provideAppInitializer`) ставит `app.start()` на после
  первой отрисовки (`afterNextRender`); остановка — в `DestroyRef`. На сервере старта нет.
- **SSR.** На сервере стабильность Angular (`PendingTasks`) ждёт `app.settled({ timeout })`, поэтому
  разметка и снимок уходят с загруженными данными; уровень `injectAppLevel` на сервере тоже держит
  стабильность до своей загрузки. Снимок пишется при сериализации `TransferState` (ключ
  `'reformer-app'`, свой — `transferState: 'billing'`), клиент читает его и удаляет ключ.
  `transferState: false` — снимок не переносить (ремоут: снимок — забота хоста). `timeout` —
  предел ожидания на сервере, мс: без него висящая загрузка держит ответ.
- **`injectLevel`.** Мост поля заводит эффект ядра при первом чтении — непрочитанное поле ничего не
  стоит. Владелец мостов — компонент (контекст внедрения) или `options.injector`. Шаблон читает
  сигнал вызовом: `theme.resolved()`.
- **Мост `fromCoreSignal`** держит один эффект ядра на всё время жизни: смена сигнала ядра
  пересчитывает значение внутри него, `read` исполняется один раз на смену. Если пересчёт запустил
  сигнал Angular (новый вход компонента), новые зависимости ядра эффект перечитывает в ближайшей
  микрозадаче — до перерисовки, шаблон этого не видит. Ошибка `read` доходит до читателя сигнала,
  а не до кода, записавшего сигнал ядра.
- **Язык.** `provideReformerLanguage(app.language)` годится и для провайдеров приложения, и для
  `providers` компонента — тогда язык только у его поддерева. Рендерер форм
  `@reformer/renderer-angular` пока берёт локаль своим `provideReformerI18n` и читает её при
  создании компонента.
- **Ремоут микрофронтенда.** Монтирование — `createApplication` с провайдерами ремоута, затем
  `createComponent(page, { environmentInjector, hostElement })` и `appRef.attachView`;
  размонтирование — `ref.destroy()` и `appRef.destroy()`. Angular Router в ремоуте не используется:
  у истории был бы второй владелец. В `externalDependencies` сборки ремоута — входы рантайма ядра
  (мост Angular берёт `@reformer/core/app`, `/signals`, `/i18n`) и `@preact/signals-core`, но не
  `@reformer/core` целиком: `external` пакета в esbuild захватывает и его входы, и мост ушёл бы в
  import map вместе со своим голым `@angular/core`.
- **Тесты без TestBed.** Провайдеры и `inject*` проверяются на инжекторе окружения:
  `createEnvironmentInjector(providers, Injector.NULL)`, код — в `runInInjectionContext`,
  инициализаторы — вручную (`injector.get(APP_INITIALIZER)`). У такого инжектора нет приложения
  Angular, и «после первой отрисовки» исполняется сразу.

## Examples

### Vue: приложение, переключатель темы и язык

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

### Vue: селектор над моделью

```ts
import { shallowEqual } from '@reformer/core/model';
import { useCoreComputed } from '@reformer/core/vue';

// в setup: новый массив на каждый пересчёт — с равенством, иначе лишние перерисовки
const titles = useCoreComputed(
  () => cart.model.$.items.value.map((item) => item.title),
  shallowEqual
);
```

### Angular: приложение с SSR

```typescript
// app.config.ts — общий для клиента и сервера
import { ApplicationConfig, provideZonelessChangeDetection } from '@angular/core';
import { provideClientHydration } from '@angular/platform-browser';
import { provideReformerApp } from '@reformer/core/angular';
import { createDemoApp, cookieStorage } from './state';

export const appConfig: ApplicationConfig = {
  providers: [
    provideZonelessChangeDetection(),
    provideClientHydration(),
    // На сервере фабрика вызывается на каждый запрос; на клиенте получает снимок сервера.
    provideReformerApp(
      ({ ssr, request, initialState }) =>
        createDemoApp({ ssr, storage: cookieStorage(request) }, initialState),
      { timeout: 2000 }
    ),
  ],
};
```

### Angular: компонент

```typescript
import { Component } from '@angular/core';
import { injectApp, injectAppLevel, injectLevel } from '@reformer/core/angular';

declare module '@reformer/core/app' {
  interface Register {
    app: DemoApp;
  }
}

@Component({
  selector: 'app-users-page',
  template: `
    <button (click)="theme.toggle()">{{ theme.resolved() }}</button>
    <input [value]="filters.query()" (input)="filters.setQuery($any($event.target).value)" />
  `,
})
export class UsersPage {
  // Лицо уровня приложения: сигналы — сигналами Angular, toggle — команда, как есть.
  protected readonly theme = injectLevel(injectApp().theme);
  // Локальный уровень страницы: подключается после первой отрисовки, снимается со страницей.
  protected readonly filters = injectLevel(
    injectAppLevel(filtersLevel({ pageSize: 20 }), { key: 'users-filters' })
  );
}
```

### Angular: ремоут микрофронтенда на приложении хоста

```typescript
import { createComponent, provideZonelessChangeDetection } from '@angular/core';
import { createApplication } from '@angular/platform-browser';
import type { AppState } from '@reformer/core/app';
import { provideReformerApp, provideReformerLanguage } from '@reformer/core/angular';

export async function mount(element: HTMLElement, { app }: { app: HostApp & AppState }) {
  const appRef = await createApplication({
    providers: [
      provideZonelessChangeDetection(), // ремоуту зона запрещена
      provideReformerApp(app, { transferState: false }), // готовый экземпляр — не снимается
      provideReformerLanguage(app.language),
    ],
  });
  const page = createComponent(ReportsPage, {
    environmentInjector: appRef.injector,
    hostElement: element,
  });
  appRef.attachView(page.hostView);
  return () => {
    page.destroy();
    appRef.destroy(); // свой запуск остановлен, приложение хоста живо
  };
}
```

## Anti-patterns

### Vue: мост вне setup

```ts
// ❌ подписка без области: снять её некому, в разработке — ошибка
const value = useSignalValue(() => app.theme.resolved.value);

// ✅ в setup компонента или в effectScope, который потом остановлен
const scope = effectScope();
const value = scope.run(() => useSignalValue(() => app.theme.resolved.value))!;
scope.stop();
```

### Vue: сигнал ядра прямо в рендере

```ts
// ❌ Vue не видит сигнал ядра: компонент не перерисуется
return () => h('span', app.theme.resolved.value);

// ✅ через ссылку привязки
const { resolved } = useLevel(app.theme);
return () => h('span', resolved.value);
```

### Vue: старт до монтирования при гидратации

```ts
// ❌ onStart поменял значения до гидратации — Vue сообщит о расхождении
app.start();
createSSRApp(Root).mount('#root');

// ✅ старт — в provideApp или reformerPlugin, после монтирования
createSSRApp(Root).use(reformerPlugin(app)).mount('#root');
```

### Vue: снятие приложения хоста в ремоуте

```ts
// ❌ ремоут получил готовое приложение — снимает его тот, кто создал
return () => {
  remote.unmount();
  app.dispose();
};

// ✅ ремоут только размонтирует своё дерево
return () => remote.unmount();
```

### Angular: чтение сигнала ядра прямо в шаблоне

```typescript
// ❌ шаблон не подписан на сигнал ядра: смена темы не перерисует кнопку
template: `{{ app.theme.resolved.value }}`;
// ✅ сигнал ядра — через мост
protected readonly theme = injectLevel(injectApp().theme); // `{{ theme.resolved() }}`
```

### Angular: один экземпляр приложения на все запросы сервера

`provideReformerApp(app)` с экземпляром из модуля на сервере делит состояние между запросами.
На сервере — фабрика: `provideReformerApp(({ request }) => createDemoApp(...))`.

### Angular: зона в ремоуте микрофронтенда

`zone.js` ремоута патчит `Promise` и таймеры всей страницы, включая хост. Ремоут — только с
`provideZonelessChangeDetection()`: сигналы ядра доходят до шаблонов через мост, зона не нужна.

### Angular: `@reformer/core` целиком во внешних зависимостях ремоута

`"externalDependencies": ["@preact/signals-core", "@reformer/core"]` выносит вместе с рантаймом и
мост — со своим голым `@angular/core`, которого в import map хоста нет. Выносятся только входы
рантайма:

```json
{
  "externalDependencies": [
    "@preact/signals-core",
    "@reformer/core/app",
    "@reformer/core/signals",
    "@reformer/core/i18n",
    "@reformer/core/model"
  ]
}
```

## See also

- `48-app.md` — приложение `createApp`, привязка React, SSR и микрофронтенды.
- `58-ssr.md` — SSR целиком для React, Vue и Angular: ответ 302 и 404, cookie, тема без мигания.
- `47-custom-level.md` — свой уровень: `defineLevel`, `onLoad`, `onStart`, `ctx.command`, снимок.
- `44-ui-language.md` — уровень языка.
- `40-app-state-store.md` — модель и стор.
