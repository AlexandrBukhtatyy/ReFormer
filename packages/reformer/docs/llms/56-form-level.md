# Форма как уровень приложения — formBundleLevel

## Purpose

`formBundleLevel(config)` из `@reformer/core/app/form` — та же сборка, что `createForm`, но
уровнем приложения: в две фазы и с общим жизненным циклом. Конфиг тот же (`initial` или `model`,
`schema`, `registry`, `behavior`, `validation`, `flow`, `seed`, `setup`), лицо — тот же бандл
формы (`form`, `model`, `render`, `submission`, `flow`, `validate`, `validateStep`, `dispose`).

Зачем две фазы. `createForm` подключает поведение и подписки массивов при сборке. Если фабрику
вызвали дважды, а один результат выбросили (ленивый инициализатор `useState` в `StrictMode`
разработки), выброшенная сборка остаётся подписанной на модель: над своей моделью её унесёт
сборщик мусора, над общей моделью приложения — нет, и «зомби» пишет в модель (`compute`,
`syncFields`), держит пометку «производное» и занимает узлы модели своими нодами. Форма-уровень
строит в `setup` только то, что подписок не создаёт, а живую часть запускает `onStart`. Сборка на
сервере и экземпляр, который собрали, но не зарегистрировали и не запустили, поэтому ничего не
держат.

Кто создаёт форму-уровень:

- **В компоненте** — привязка локального уровня: `useAppLevel` в React (`@reformer/core/react`) и
  Vue (`@reformer/core/vue`), `injectAppLevel` в Angular (`@reformer/core/angular`). В рендере она
  выполняет только первую фазу (`app.prepare`) и в приложении уровень не регистрирует; после
  монтирования подключает его, и приложение запускает живую часть; снимает с компонентом.
  Экземпляр, выброшенный двойным рендером `StrictMode`, собран одной первой фазой и ничего не
  держит.
- **Вне рендера** — обработчик маршрута, тест, сервер: `app.create(formBundleLevel(config))`.
  Уровень сразу подключён к приложению и стартует вместе с ним.

`app.create` в фабрике хука React (`useFormBundle(() => app.create(…))`) так не делает: под
`StrictMode` он регистрирует в приложении оба экземпляра, и приложение запускает оба — см.
«Ограничение StrictMode» ниже.

Вход отдельный: корень пакета и `/app` от него не растут.

## Key Concepts

- **`setup` (чисто, и на сервере).** Модель (своя из `initial` или переданная), `seed`, дерево
  схемы и его компиляция, уровень формы (правила, поток шагов, отправка), ноды формы и строки
  массивов по текущему составу модели. Подписок на модель нет, привязок нод в узлах модели нет,
  пометок «производное» нет. Ноды своей сборки находятся через неё саму
  (`render.nodeOf(handle)`, проверка, поток).
- **`onStart` (только клиент, после монтирования).** Ноды занимают узлы модели (общий
  `getNodeForSignal` отдаёт их), массивы следят за составом строк, подключается поведение — его
  первые записи выполняются до возврата, — армируется живая проверка. Первый старт ещё и:
  - вызывает `config.setup(bundle)` — в области уровня: созданное там снимается с уровнем;
  - снимает точку отсчёта своей модели после первых записей поведения (`form.reset()` их не
    откатывает; правка `seed` входит в точку отсчёта уже в `setup`);
  - в режиме разработки сверяет селекторы поведения со схемой.
- **Остановка** снимает живую часть в обратном порядке: живую проверку, поведение (с откатом его
  правок узлов — `setHidden`, `patchProps`, условия `hideWhen`), синхронизацию строк. Строки и
  значения остаются. Следующий старт подключает всё заново — без повторного `config.setup`.
- **Кто запускает.** Приложение — у подключённого уровня: `useAppLevel` и `injectAppLevel`
  подключают его после монтирования (запущенное приложение стартует его сразу, иначе — при
  `app.start()` провайдера), `app.create` — сразу. `createLevel` стартует уровень сразу. Хук формы
  привязки — `useFormBundle` в React, хуки рендереров Vue (`useFormBundle`, на `onMounted`) и
  Angular (`ownFormBundle`, после первой отрисовки) — с формой-уровнем из своей фабрики запускает
  её живую часть, а не армирует живую проверку сам: запуск из одного места. Запуски считаются —
  живая часть работает, пока её держит хоть один.
- **До старта поведения нет.** Первый кадр и HTML с сервера показывают форму без его правок: без
  скрытия узлов (`hideWhen`), выключения полей (`enableWhen`), расчётов (`compute`). Сервер и
  первый рендер клиента совпадают, гидратация не расходится; правки появляются после старта.
- **Снятие.** `dispose()` лица снимает живую часть, форму и уровень формы (идущие проверки
  получают `cancelled`); значения модели остаются. Привязка локального уровня зовёт его со снятием
  компонента; локальный уровень снимается и вместе с приложением. Повторный `dispose()` ничего не
  делает.
- **`createForm` не меняется.** Одна фаза: поведение подключается при сборке, живую проверку
  армирует хук. Ограничение `StrictMode` у `useFormBundle(() => createForm(…))` остаётся: второй
  вызов фабрики в разработке собирает форму с живым поведением, которую никто не снимает. Над своей
  моделью (`initial`) её уносит сборщик мусора; форму над моделью приложения в компоненте держит
  `useAppLevel(formBundleLevel(…))`.
- **Ограничение StrictMode: `app.create` в фабрике `useFormBundle`.** `StrictMode` разработки
  вызывает фабрику хука дважды и один экземпляр выбрасывает, а `app.create` регистрирует в
  приложении оба. Приложение запускает выброшенный сразу, если оно запущено, иначе — при
  следующем `app.start()` (провайдер приложения вызывает его после монтирования страницы). У
  выброшенного экземпляра:
  - поведение подключено второй раз и пишет в модель приложения, поле остаётся «производным»;
  - узлы модели заняты его нодами: `getNodeForSignal` отдаёт их, а не ноды формы на экране;
  - он следит за строками массивов и после ухода со страницы;
  - снимает его только `app.dispose()`.

  В production фабрика вызывается один раз, и ограничения нет. В компоненте его снимает
  `useAppLevel`: он собирает уровень в рендере без регистрации в приложении, а регистрирует и
  запускает после монтирования. Vue и Angular фабрику дважды не вызывают, но и там форма-уровень
  компонента — `useAppLevel` и `injectAppLevel`: подключение, запуск и снятие — у привязки уровня.

## API Reference

```typescript
import { formBundleLevel } from '@reformer/core/app/form';

formBundleLevel<T>(config: CreateFormConfig<T>): LevelSpec<FormBundle<T>>;
formBundleLevel.with<E, T>(deps: E, config: (faces) => CreateFormConfig<T>): LevelSpec<FormBundle<T>>;
formBundleLevel.id; // 'reformer/form@1'

// Хозяева
useAppLevel(formBundleLevel(config), { key? }): FormBundle<T>; // React и Vue: компонент
injectAppLevel(formBundleLevel(config), { key?, injector? }): FormBundle<T>; // Angular: компонент
app.create(formBundleLevel(config), { key? }): FormBundle<T>; // вне рендера: маршрут, тест, сервер
createLevel(formBundleLevel(config), { env? }): FormBundle<T>; // вне приложения: стартует сразу
```

Форма-уровень своего состояния в снимок приложения (`ctx.state`) не объявляет: значения формы —
в модели. Над моделью приложения они попадают в снимок вместе с ней (`model`); своя модель из
`initial` в снимок не попадает. `key` у формы-уровня — имя уровня в обзоре приложения
(`app.inspect()`, devtools) и защита от повторной сборки при потоковом рендере на сервере.

## Examples

### React: форма над поддеревом модели приложения

```tsx
import { createApp } from '@reformer/core/app';
import { formBundleLevel } from '@reformer/core/app/form';
import { AppProvider, useApp, useAppLevel } from '@reformer/core/react';
import { FormRenderer } from '@reformer/renderer-react';

const app = createApp({ model: { profile: { name: '', email: '' } } });

function ProfilePage() {
  const { model } = useApp<typeof app>();
  // В рендере — первая фаза; подключение и живая часть — после монтирования, снятие — с
  // компонентом. Второй экземпляр StrictMode ничего не держит.
  const profile = useAppLevel(
    formBundleLevel({ model: model.profile, schema: profileSchema, behavior: profileBehavior }),
    { key: 'profile' }
  );
  const save = () => profile.submission.submit(saveProfile);
  return (
    <>
      <FormRenderer form={profile} />
      <button onClick={save}>Сохранить</button>
    </>
  );
}

// <AppProvider app={app}><ProfilePage /></AppProvider>
```

### Vue

```ts
import { defineComponent, h } from 'vue';
import { formBundleLevel } from '@reformer/core/app/form';
import { useApp, useAppLevel } from '@reformer/core/vue';
import { FormRenderer } from '@reformer/renderer-vue';

export const ProfilePage = defineComponent({
  setup() {
    const { model } = useApp<DemoApp>();
    // В setup — первая фаза; подключение в onMounted, снятие в onUnmounted.
    const profile = useAppLevel(formBundleLevel({ model: model.profile, schema: profileSchema }), {
      key: 'profile',
    });
    // Лицо — сама сборка: рендереру как есть, без ref() и reactive().
    return () => h(FormRenderer, { form: profile });
  },
});
```

### Angular

```ts
import { Component } from '@angular/core';
import { formBundleLevel } from '@reformer/core/app/form';
import { injectApp, injectAppLevel } from '@reformer/core/angular';
import { FormRenderer } from '@reformer/renderer-angular';

@Component({
  selector: 'app-profile-page',
  imports: [FormRenderer],
  template: `<reformer-form [form]="profile" />`,
})
export class ProfilePage {
  // При создании компонента — первая фаза; подключение — после первой отрисовки, снятие — с ним.
  protected readonly profile = injectAppLevel(
    formBundleLevel({ model: injectApp<DemoApp>().model.profile, schema: profileSchema }),
    { key: 'profile' }
  );
}
```

### Вне рендера: обработчик маршрута, тест

```typescript
const app = createApp({ model: { profile: { name: '', email: '' } } });

// Обработчик маршрута: форма подключена к приложению сразу и стартует вместе с ним.
const profile = app.create(
  formBundleLevel({ model: app.model.profile, schema: profileSchema, behavior: profileBehavior }),
  { key: 'profile' }
);
const result = await profile.submission.submit(saveProfile);
profile.dispose(); // уход со страницы
```

### Конфиг по зависимостям

```typescript
const order = app.create(
  formBundleLevel.with({ defaults: DefaultsToken }, ({ defaults }) => ({
    initial: { email: defaults.email, items: [] },
    schema: orderSchema,
  }))
);
```

### Тест: фаза сборки без подписок

```typescript
const app = createApp({ model: { order: orderValue() }, start: 'manual' });
const form = app.create(formBundleLevel({ model: app.model.order, schema, behavior }));
// До старта: ноды и строки есть, поведения и подписок нет.
expect(getNodeForSignal(app.model.order.$.email)).toBeUndefined();
const stop = app.start(); // поведение, синхронизация строк, живая проверка
expect(getNodeForSignal(app.model.order.$.email)).toBe(form.form.email);
stop(); // поведение снято с откатом его правок узлов
app.dispose();
```

## Anti-patterns

### Форма над общей моделью в фабрике useFormBundle под StrictMode

```typescript
// ❌ useFormBundle(() => createForm({ model: app.model.profile, behavior })) — второй вызов
//    фабрики в разработке подключает поведение к модели приложения и никем не снимается
// ❌ useFormBundle(() => app.create(formBundleLevel({ model: app.model.profile, behavior }))) —
//    то же: app.create регистрирует оба экземпляра, приложение запускает и выброшенный (сразу
//    или при app.start() провайдера), снимает его только app.dispose()
// ✅ useAppLevel(formBundleLevel({ model: app.model.profile, behavior }), { key: 'profile' }) —
//    в рендере только первая фаза, подключение и запуск после монтирования, снятие с компонентом
// ✅ своя модель (initial): useFormBundle(() => createForm({ initial, behavior })) — выброшенную
//    сборку над своей моделью уносит сборщик мусора
```

### app.create в рендере компонента

```typescript
// ❌ function Page() { const form = app.create(formBundleLevel(config)); … } — новый уровень на
//    каждый рендер, каждый подключён к приложению и снимается только с ним
// ✅ в компоненте — useAppLevel / injectAppLevel; app.create — вне рендера (маршрут, тест, сервер)
```

### Ожидание правок поведения до старта

```typescript
// ❌ const form = app.create(formBundleLevel({ ... })); form.render.node('company').isHidden()
//    в неначатом приложении — поведение ещё не подключено, условие hideWhen не записано
// ✅ правки поведения видны после старта уровня (app.start(), подключение useAppLevel в
//    запущенном приложении); первый кадр без них — сознательная цена чистой первой фазы. Нужен
//    первый кадр с поведением — createForm
```

### Побочные эффекты в seed над общей моделью

```typescript
// ❌ seed: (model) => model.items.push(blank()) над моделью приложения — seed идёт в setup,
//    второй вызов фабрики добавит строку ещё раз
// ✅ seed — только для своей модели (initial); правка общей модели — в config.setup (первый
//    старт) или в команде
```

## See also

- `48-app.md` — приложение: `createApp`, локальные уровни `app.create`, `useAppLevel`, старт и
  снимок.
- `57-vue-angular-bindings.md` — `useAppLevel` во Vue и `injectAppLevel` в Angular.
- `47-custom-level.md` — свой уровень: две фазы `setup` и `onStart`.
- `35-unified-contract.md` — `createForm` и бандл формы; `33-validation-strategy.md` — живая
  проверка; `40-app-state-store.md` — модель приложения.
