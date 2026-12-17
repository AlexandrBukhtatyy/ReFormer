# Overview — карта @reformer/core

Обзор пакета для первого знакомства: из чего состоит форма, какой вход пакета за что отвечает и
какой рецепт читать дальше. Точные сигнатуры — `01-api-reference.md` и `03-api-signatures.md`,
полный набор импортов — `07-complete-import.md`.

## Package map

`@reformer/core` — состояние формы и приложения на сигналах. Корень пакета от фреймворков не зависит
и работает на сервере и в тестах; привязки — отдельные входы `@reformer/core/react`,
`@reformer/core/vue` и `@reformer/core/angular` (`57-vue-angular-bindings.md`).

Форма собирается из четырёх частей, и все они привязываются к ручкам модели (`model.$.<поле>`),
а не к строковым путям:

| Часть     | Что это                                                     | Чем объявляется                                  |
| --------- | ----------------------------------------------------------- | ------------------------------------------------ |
| модель    | значения формы — источник истины                            | `initial` в `createForm` или `createModel(initial)` |
| схема     | дерево узлов: поле, массив под-форм, подформа, контейнер    | билдер `(model) => FormSchemaNode`               |
| правила   | валидация над моделью, отдельно от схемы                    | `defineValidation` из `@reformer/core/validation` |
| поведение | вычисления, связи полей, условная доступность               | `defineFormBehavior` из `@reformer/core/behaviors` |

`createForm({ initial, schema, validation, behavior, flow })` собирает всё одним вызовом и отдаёт
сборку формы: `model`, `form` (ноды полей), `render` (часть для рендерера), `validate()`,
`validateStep(id)`, `submission.submit(handler)`, `flow` (поток шагов) и `dispose()`. В React
сборку создают один раз — `useFormBundle(фабрика)`.

Модель живёт и без формы. В ней держат состояние приложения: стор с реакциями и их снятием —
`createStore` (`40-app-state-store.md`). Над той же моделью стоят готовые уровни UI: загрузка
`resource` (`41-resource.md`), тема, язык, таблица и уведомления (`43-ui-theme.md`,
`44-ui-language.md`, `45-data-table.md`, `49-notifications.md`), права (`50-permissions.md`),
вход (`51-auth.md`), маршрутизатор (`52-router.md`), правила между ними — `defineBehavior`
(`46-cross-level-rules.md`). Свой уровень — `defineLevel` из `@reformer/core/app`
(`47-custom-level.md`), приложение из модели и уровней с зависимостями, стартом и снимком SSR —
`createApp` (`48-app.md`), отмена правок поддерева модели — `createUndo` (`54-undo.md`). Настройки
и черновики помнит `persist` из `@reformer/core/persist` (`53-persist.md`). Форма собирается над
частью этой модели: `createForm({ model: app.user })`; форма как локальный уровень приложения —
`formBundleLevel` из `@reformer/core/app/form` (`56-form-level.md`): чистая сборка нод и живая часть
(поведение, живая проверка) после монтирования, в компоненте — `useAppLevel` и `injectAppLevel`.
Отладка приложения — плагин Redux DevTools и обзор из `@reformer/core/devtools` (`55-devtools.md`).

## Installation

```bash
npm install @reformer/core
```

`react` и `react-dom` — необязательные peer-зависимости: нужны только входу `@reformer/core/react`;
так же `vue` — входу `@reformer/core/vue`, `@angular/core` — входу `@reformer/core/angular`.

## Package entries

| Вход                                               | Что внутри                                                                                                          |
| -------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------- |
| `@reformer/core`                                   | `createForm`, `createModel`, `arrayOf`, `opaque`, `nullable`, `compileSchema`, `createFormFlow`, `createSubmission`; типы `FormModel`, `FormGroup`, `FormControl`, `FormArray`, `FormSchemaNode`, `ValidationIssue` |
| `@reformer/core/react`                             | `useFormBundle`, `useFormControl`, `useFormControlValue`, `useArrayLength`, `useSignalSnapshot`, `useComputed`, `useStore`, `useFormFlow`, `useFormValidation`, `FormBundleContext`, `useNodeHidden`, `I18nProvider`, `useIssueMessage`, `bindFieldProps`; приложение: `AppProvider` (старт после монтирования), `useApp`, `useLevel` (значения лица уровня), `useAppLevel` (локальный уровень компонента) |
| `@reformer/core/vue`                               | привязка к Vue: `provideApp` и `reformerPlugin`, `useApp`, `useLevel` (лицо ссылками `shallowRef`), `useAppLevel`, `useSignalValue`, `useCoreComputed`, `provideLanguage`, `useI18n` |
| `@reformer/core/angular`                           | привязка к Angular без компонентов: `provideReformerApp` (старт после первой отрисовки, `TransferState`), `injectApp`, `injectLevel`, `injectAppLevel`, `fromCoreSignal`, `injectCoreComputed`, `provideReformerLanguage` |
| `@reformer/core/render`                            | привязка поля для рендереров без React: `getFieldAdapter`, `bindControlledFieldProps`, `splitFieldProps`, `mergeNodeProps`, `stableKey`, `withComponentEvents`, `primaryIssue` |
| `@reformer/core/validation`                        | `defineValidation`, `validate`, `validateAsync`, `validateWhen`, `apply`, `applyEach`, `validateModel`, `createFormValidation` |
| `@reformer/core/validators`                        | фабрики правил: `required`, `min`, `max`, `minLength`, `maxLength`, `email`, `pattern`, `url`, `phone`, числа, даты, файлы |
| `@reformer/core/validators/<имя>`                  | одно правило на вход: `required`, `email`, `min-length`, `is-date`, `min-age` и другие (правил для файлов здесь нет — только в `validators`) |
| `@reformer/core/behaviors`                         | `defineFormBehavior`, `compute`, `computeFrom`, `copyFrom`, `onChange`, `enableWhen`, `disableWhen`, `resetWhen`, `syncFields`, `transformValue`, `revalidateWhen`, `applyEach`, `apply`, `hideWhen`, `onComponentEvent` |
| `@reformer/core/model`                             | модель без форм: `createModel`, `arrayOf`, `opaque`, `nullable`, `modelOf`, value-операции, `deepEqual`; стор приложения: `createStore`, `createScope`, `onScopeDispose`, `shallowEqual`, `signalFrom`, `defineBehavior` |
| `@reformer/core/signals`                           | `signal`, `computed`, `effect`, `batch`, `untracked`, `isSignal` — единственная копия реактивного рантайма          |
| `@reformer/core/app`                               | `createApp` — приложение: модель, уровни по зависимостям, старт со счётчиком, снимок и гидратация, плагины; `defineLevel`, `createLevel`, `defineToken`, `optional`, `persistSignal`, `webStorage` — набор для своих уровней: чистый `setup`, первая загрузка в `onLoad`, клиентская часть в `onStart`; `serializeSnapshot` и `readSnapshot` — снимок SSR с сервера на клиент |
| `@reformer/core/app/form`                          | `formBundleLevel` — форма как уровень приложения: ноды в чистом `setup`, поведение, синхронизация строк и живая проверка — в `onStart`; в компоненте — `useAppLevel` и `injectAppLevel` |
| `@reformer/core/resource`                          | `resource`, `resourceLevel` — загрузка по реактивному ключу, устаревший запрос отменяется                           |
| `@reformer/core/theme`                             | `createTheme`, `themeLevel` — тема `light`, `dark`, `system` над полем модели, `inlineScript()` против мигания      |
| `@reformer/core/language`                          | `createLanguage` и `languageLevel` — уровень языка: загрузка словаря, `<html lang>`, направление текста; `LanguageToken` |
| `@reformer/core/table`                             | `createTable` — уровень таблицы: сортировка, фильтры, страницы, выбор строк; клиентский и серверный режим; `tableLevel` — то же определение для приложения и `createLevel` |
| `@reformer/core/notifications`                     | `createNotifications`, `notificationsLevel` — очередь уведомлений без отрисовки: `max` на экране, остальные ждут; текст или ключ перевода, перевод заново при смене языка; таймеры по часам окружения; `NotificationsToken` — зависимость по токену |
| `@reformer/core/permissions`                       | `createPermissions`, `permissionsLevel` — права: правила как данные в стиле CASL (`action`, `subject`, `fields`, `when`, `inverted`), `can` реактивен внутри `computed`; `PermissionsToken` — зависимость по токену |
| `@reformer/core/auth`                              | `authLevel`, `createAuth`, `httpAuth` — вход: статус, пользователь, сессия только в памяти; `fetch` с общим обновлением сессии и повтором после 401; `AuthToken` — зависимость по токену |
| `@reformer/core/router`                            | `routerLevel`, `createRouter` — маршрутизатор: адрес сигналами, `navigate` с итогом, защита `meta.auth` и `meta.can`, `bindQuery` (параметр адреса ↔ поле модели), `scope(base)` для микрофронтенда; `browserHistory`, `hashHistory`, `memoryHistory`, `codecs`; `RouterToken` — зависимость по токену |
| `@reformer/core/persist`                           | `persist` — помнить сигнал или ручку модели в хранилище: конверт с версией и миграцией, асинхронное восстановление, запись с задержкой, другие вкладки; `webStorage` |
| `@reformer/core/undo`                              | `createUndo` — отмена и возврат правок поддерева модели: шаги-снимки, шаг на тик, команду уровня или окно времени; `transaction`, `pause` |
| `@reformer/core/devtools`                          | `reduxDevtools` — плагин приложения для Redux DevTools: команды уровней и записи модели в журнале, перемотка живой гидратацией, секреты и поля по маске не отправляются; `inspectApp` — обзор приложения со значениями |
| `@reformer/core/i18n`                              | локализация без React: `defineIssueMessages`, `createLocaleLoader`, `createI18n`, `extendLocale`, `msg`             |
| `@reformer/core/locale`                            | `loadCoreLocale` — загрузчик встроенных локалей (`en`, `ru`) по чанку на язык                                       |
| `@reformer/core/locale/en`, `/locale/ru`           | синхронные модули локали — для SSR и тестов                                                                         |
| `@reformer/core/locale/en.json`, `/locale/ru.json` | словари JSON — выложить на свой сервер                                                                              |

Импорт правил: весь набор — `@reformer/core/validators`; точечный вход
(`@reformer/core/validators/required`) нужен, только если сборщик приложения не вычищает
неиспользуемый код.

## Minimal form

Форма без UI-кита: поле рисует свой компонент на `useFormControl`.

```tsx
import { createForm, type FormControl, type FormModel, type FormSchemaNode } from '@reformer/core';
import { useFormBundle, useFormControl } from '@reformer/core/react';
import { defineValidation, validate } from '@reformer/core/validation';
import { required, email } from '@reformer/core/validators';

type Contact = { email: string };

const schema = (model: FormModel<Contact>): FormSchemaNode => ({
  children: [{ model: model.$.email }],
});

const rules = defineValidation<Contact>(({ model }) => {
  validate(model.$.email, [required(), email()]);
});

const createContact = () => createForm<Contact>({ initial: { email: '' }, schema, validation: rules });

function EmailInput({ control }: { control: FormControl<string> }) {
  const { value, shouldShowError, issues } = useFormControl(control);
  return (
    <label>
      Email
      <input
        value={value}
        onChange={(e) => control.setValue(e.target.value)}
        onBlur={() => control.markAsTouched()}
      />
      {shouldShowError && <span role="alert">{issues[0]?.code}</span>}
    </label>
  );
}

export function ContactForm() {
  const bundle = useFormBundle(createContact);
  const send = async (event: React.FormEvent) => {
    event.preventDefault();
    await bundle.submission.submit((values) => console.log(values));
  };
  return (
    <form onSubmit={send}>
      <EmailInput control={bundle.form.email} />
      <button type="submit">Отправить</button>
    </form>
  );
}
```

Замечание правила несёт код (`required`, `email`), а не текст. Текст по коду даёт локаль
(`I18nProvider`) и словарь формы (`defineIssueMessages`, хук `useIssueMessage`) — рецепт
`issue-messages`. Готовые поля с подписью и ошибкой — `FormField` из `@reformer/ui-kit`, рецепт
`quick-start`.

## Where to read next

| Задача                                         | Рецепт (`find_recipe`)                  |
| ---------------------------------------------- | --------------------------------------- |
| Первая форма с UI-китом                        | `quick-start`                           |
| Схема: поле, контейнер, подформа               | `formschema`, `unified-contract`        |
| Массив под-форм                                | `arrays`, `array-operations`            |
| Правила, условные и межполевые                 | `api-signatures`, `common-patterns`, `conditional-fields` |
| Асинхронная проверка                           | `async-validator-debounce`              |
| Когда показывать ошибки                        | `validation-strategy`                   |
| Тексты замечаний и язык                        | `issue-messages`, `i18n`                |
| Вычисляемые и связанные поля                   | `compute-vs-watch`, `copy-from`, `sync-fields`, `reset-when` |
| Отправка, сброс, загрузка начальных значений   | `submit-and-reset`, `async-preload`     |
| Многошаговая форма                             | `form-flow`, `multi-step`               |
| Свой контрол поля, ввод без перерисовки        | `ui-components`                         |
| Состояние приложения в модели, стор, селекторы | `app-state-store`                       |
| Загрузка данных по ключу из модели             | `resource`                              |
| Тема, язык, таблица над моделью приложения     | `ui-theme`, `ui-language`, `data-table`, `cross-level-rules` |
| Уведомления, права, вход                       | `notifications`, `permissions`, `auth` |
| Маршруты, защита, параметры адреса ↔ модель    | `router`                                |
| Настройки и черновики в хранилище              | `persist`                               |
| Отмена и возврат правок                        | `undo`                                  |
| Свой уровень: чистый setup, хранилище, SSR     | `custom-level`                          |
| Приложение: уровни, зависимости, старт, снимок | `app`                                   |
| Отладка приложения: Redux DevTools, обзор      | `devtools`                              |
| Форма как уровень приложения, StrictMode       | `form-level`                            |
| Привязки к Vue и Angular                       | `vue-angular-bindings`                  |
| Частые ошибки                                  | `common-mistakes`, `troubleshooting`    |
