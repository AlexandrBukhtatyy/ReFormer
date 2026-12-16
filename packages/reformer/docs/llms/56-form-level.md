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
строит в `setup` только то, что подписок не создаёт, а живую часть запускает после монтирования.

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
- **Кто запускает.** Хозяин уровня (`app.create` в запущенном приложении — сразу, иначе
  `app.start()`; `createLevel` — сразу) и хук формы привязки — `useFormBundle` в React, хуки
  рендереров Vue (`useFormBundle`, на `onMounted`) и Angular (`ownFormBundle`, после первой
  отрисовки). Хук с формой-уровнем запускает её живую часть, а не армирует живую проверку сам:
  запуск из одного места. Запуски считаются — живая часть работает, пока её держит хоть один.
- **До старта поведения нет.** Первый кадр и HTML с сервера показывают форму без его правок: без
  скрытия узлов (`hideWhen`), выключения полей (`enableWhen`), расчётов (`compute`). Сервер и
  первый рендер клиента совпадают, гидратация не расходится; правки появляются после старта.
- **Снятие.** `dispose()` лица снимает живую часть, форму и уровень формы (идущие проверки
  получают `cancelled`); значения модели остаются. Локальный уровень снимается и вместе с
  приложением. Повторный `dispose()` ничего не делает.
- **`createForm` не меняется.** Одна фаза: поведение подключается при сборке, живую проверку
  армирует хук. Ограничение `StrictMode` у `useFormBundle(() => createForm(…))` остаётся: второй
  вызов фабрики в разработке собирает форму с живым поведением, которую никто не снимает. Над
  общей моделью приложения берите форму-уровень.

## API Reference

```typescript
import { formBundleLevel } from '@reformer/core/app/form';

formBundleLevel<T>(config: CreateFormConfig<T>): LevelSpec<FormBundle<T>>;
formBundleLevel.with<E, T>(deps: E, config: (faces) => CreateFormConfig<T>): LevelSpec<FormBundle<T>>;
formBundleLevel.id; // 'reformer/form@1'

// Хозяева
app.create(formBundleLevel(config), { key? }): FormBundle<T>; // локальный уровень приложения
createLevel(formBundleLevel(config), { env? }): FormBundle<T>; // вне приложения: стартует сразу
useFormBundle(() => app.create(formBundleLevel(config)));     // React: живая часть — в эффекте
```

Форма-уровень своего состояния в снимок приложения (`ctx.state`) не объявляет: значения формы —
в модели. Над моделью приложения они попадают в снимок вместе с ней (`model`); своя модель из
`initial` в снимок не попадает.

## Examples

### Форма над поддеревом модели приложения

```typescript
import { createApp } from '@reformer/core/app';
import { formBundleLevel } from '@reformer/core/app/form';

const app = createApp({ model: { profile: { name: '', email: '' } } });

// Страница профиля: форма над app.model.profile, снимается вместе со страницей.
const profile = app.create(
  formBundleLevel({ model: app.model.profile, schema: profileSchema, behavior: profileBehavior }),
  { key: 'profile' }
);
const result = await profile.submission.submit(saveProfile);
profile.dispose();
```

### React: хук формы запускает живую часть

```tsx
import { useFormBundle } from '@reformer/core/react';
import { formBundleLevel } from '@reformer/core/app/form';

function ProfilePage() {
  // В StrictMode фабрика вызывается дважды; второй экземпляр собран только первой фазой —
  // ни подписок, ни привязок в узлах модели, ни пометок «производное».
  const profile = useFormBundle(() =>
    app.create(formBundleLevel({ model: app.model.profile, schema: profileSchema }))
  );
  return <FormRenderer form={profile} />;
}
```

Хук привязки, который сам владеет локальным уровнем, собирает его в рендере и запускает после
монтирования (`ctx.onStart`), — форма-уровень подходит ему так же, как любой уровень: выброшенный
экземпляр собран только первой фазой.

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

### createForm над общей моделью в хуке под StrictMode

```typescript
// ❌ useFormBundle(() => createForm({ model: app.model.profile, behavior })) — второй вызов
//    фабрики в разработке подключает поведение к модели приложения и никем не снимается
// ✅ useFormBundle(() => app.create(formBundleLevel({ model: app.model.profile, behavior })))
```

### Уровень, созданный в рендере запущенного приложения

```typescript
// ⚠️ app.create(...) в фабрике useFormBundle при уже запущенном приложении стартует уровень сразу:
//    второй экземпляр StrictMode получает живую часть и снимается только с приложением
// ✅ хук привязки, который собирает локальный уровень в рендере и стартует его после монтирования,
//    либо создание формы в обработчике маршрута/страницы, а не в рендере
```

### Ожидание правок поведения до старта

```typescript
// ❌ const form = app.create(formBundleLevel({ ... })); form.render.node('company').isHidden()
//    в неначатом приложении — поведение ещё не подключено, условие hideWhen не записано
// ✅ правки поведения видны после старта уровня (app.start(), эффект хука); первый кадр без
//    них — сознательная цена чистой первой фазы. Нужен первый кадр с поведением — createForm
```

### Побочные эффекты в seed над общей моделью

```typescript
// ❌ seed: (model) => model.items.push(blank()) над моделью приложения — seed идёт в setup,
//    второй вызов фабрики добавит строку ещё раз
// ✅ seed — только для своей модели (initial); правка общей модели — в config.setup (первый
//    старт) или в команде
```

## See also

- `48-app.md` — приложение: `createApp`, локальные уровни `app.create`, старт и снимок.
- `47-custom-level.md` — свой уровень: две фазы `setup` и `onStart`.
- `35-unified-contract.md` — `createForm` и бандл формы; `33-validation-strategy.md` — живая
  проверка; `40-app-state-store.md` — модель приложения.
