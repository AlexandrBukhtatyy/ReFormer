## 1. API Reference

### Imports (CRITICALLY IMPORTANT)

Значения живут в **модели** (`createModel`), а форма (`createForm`) строит ноды поверх сигналов модели. Схема, правила и поведение привязываются к ручкам модели (`model.$.field`), а не к строковым путям.

| What                                                                                                   | Where                                            |
| ------------------------------------------------------------------------------------------------------ | ------------------------------------------------ |
| `createModel`, `createForm`, `createFormFromModel`, `disposeForm`, `arrayOf`, `opaque`, `nullable`, `modelOf` | `@reformer/core`                                 |
| `compileSchema`, `createFormFlow`, `createFormLevel`, `createSubmission`, `getNodeForSignal`           | `@reformer/core`                                 |
| `isFormNode`, `isFormControl`, `isFormGroup`, `isFormArray` (гарды нод)                                | `@reformer/core`                                 |
| `FormModel`, `FormBundle`, `FormNode`, `FormControl`, `FormGroup`, `FormArray`, `FormFields`           | `@reformer/core`                                 |
| `ModelSignals`, `ModelArray`, `ModelValue`, `ModelObject`, `PathAwareSignal`                           | `@reformer/core`                                 |
| `ValidationIssue`, `RuleOptions`, `FormSchemaNode`, `ComponentRef`, `CompiledSchema`                   | `@reformer/core`                                 |
| `FormValidation`, `FormFlowConfig`, `FormFlow`, `FlowTransition`, `SubmitResult`                       | `@reformer/core`                                 |
| `FormSubmission`, `SubmissionDependencies`, `ActionCheck` (отправка)                                   | `@reformer/core`                                 |
| `defineValidation`, `validate`, `validateAsync`, `validateWhen`, `apply`, `applyEach`                  | `@reformer/core/validation`                      |
| `validateModel`, `runValidation`, `applyValidationResult` (раннер), `createFormValidation`             | `@reformer/core/validation`                      |
| `Rule`, `AsyncRule`, `ValidationDefinition`, `ValidationScope`, `ValidationResult` (типы)              | `@reformer/core/validation`                      |
| `FormValidationController`, `FormValidationRunOptions`, `ValidationStrategyKind` (типы стратегии)      | `@reformer/core/validation`                      |
| `useFormBundle`, `useFormControl`, `useFormControlValue`, `useArrayLength`, `useSignalSnapshot`, `useFormValidation` | `@reformer/core/react`                           |
| `useFormFlow`, `FormBundleContext`, `useFormBundleContext`, `useNodeHidden`                            | `@reformer/core/react`                           |
| `useComputed` (селектор над моделью), `useStore` (стор, которым владеет компонент)                     | `@reformer/core/react`                           |
| `bindFieldProps`, `getFieldAdapter`, `FieldAdapter`, `FieldHandle`, `FieldControlState` (связка поля)  | `@reformer/core/react`                           |
| `watchValueOf`, `FieldValueSource`, `FieldSeam` (неуправляемая привязка `uncontrolled: true`)          | `@reformer/core/react`                           |
| `I18nProvider`, `useI18n`, `useMessages`, `useIssueMessage`                                            | `@reformer/core/react`                           |
| `AppProvider`, `useApp`, `useLevel`, `useAppLevel`, `LevelValues` (приложение `createApp` в React)     | `@reformer/core/react`                           |
| `provideApp`, `reformerPlugin`, `useApp`, `useLevel`, `useAppLevel`, `LevelRefs` (приложение во Vue)   | `@reformer/core/vue`                             |
| `useSignalValue`, `useCoreComputed`, `provideLanguage`, `useI18n` (сигналы и язык во Vue)              | `@reformer/core/vue`                             |
| `provideReformerApp`, `injectApp`, `injectLevel`, `injectAppLevel`, `LevelSignals` (приложение в Angular) | `@reformer/core/angular`                         |
| `fromCoreSignal`, `injectCoreComputed`, `provideReformerLanguage`, `REFORMER_LANGUAGE` (сигналы и язык в Angular) | `@reformer/core/angular`                         |
| `getFieldAdapter`, `bindControlledFieldProps`, `splitFieldProps`, `mergeNodeProps`, `stableKey` (поле для рендереров без React) | `@reformer/core/render`                          |
| `defineIssueMessages`, `resolveIssueMessage`, `createI18n`, `extendLocale`, `createLocaleLoader`       | `@reformer/core/i18n`                            |
| `loadCoreLocale`, `CORE_LOCALES` (встроенные локали `en`, `ru` по чанку на язык; синхронно — `/locale/en`, `/locale/ru`) | `@reformer/core/locale`                          |
| `computeFrom`, `copyFrom`, `watchField`, `transformValue`, `resetWhen`, `syncFields`, `revalidateWhen` | `@reformer/core/model` (примитивы над сигналами) |
| `deepEqual`, `deferredWritesSettled` (сравнение значений, ожидание отложенных записей поведения)       | `@reformer/core/model`                           |
| `onDeferredWriteError` (сбои отложенных записей — обработчику, и в production)                        | `@reformer/core/model`                           |
| `createStore`, `createScope`, `onScopeDispose`, `getCurrentScope`, `shallowEqual`, `Store`, `Scope`    | `@reformer/core/model` (стор приложения)         |
| `signalFrom` (сигнал над событийным источником), `defineBehavior` (правило между уровнями)             | `@reformer/core/model`                           |
| `signal`, `computed`, `effect`, `batch`, `untracked`, `isSignal` (единственная копия рантайма сигналов) | `@reformer/core/signals`                         |
| `resource`, `resourceLevel`, `Resource`, `ResourceOptions`, `AsyncResourceState`, `AsyncStatus`        | `@reformer/core/resource`                        |
| `createTheme`, `themeLevel`, `Theme`, `ThemePreference`, `documentTheme`, `mediaQuerySystemTheme`      | `@reformer/core/theme`                           |
| `createLanguage`, `languageLevel`, `LanguageToken`, `Language`, `browserLanguage`, `documentLang`, `textDirection`, `webStorage` | `@reformer/core/language`                        |
| `createTable`, `tableLevel`, `Table`, `ColumnDef`, `TableOptions`, `TableQuery`, `TableRow`, `TableSelection` | `@reformer/core/table`                           |
| `createNotifications`, `notificationsLevel`, `NotificationsToken`, `Notifications`, `Notice`, `NoticeOptions` | `@reformer/core/notifications`                   |
| `createPermissions`, `permissionsLevel`, `PermissionsToken`, `PermissionRule`, `PermissionSet` (права) | `@reformer/core/permissions`                     |
| `authLevel`, `createAuth`, `httpAuth`, `AuthToken`, `AuthState`, `AuthTransport` (вход и сессия)       | `@reformer/core/auth`                            |
| `routerLevel`, `createRouter`, `RouterToken`, `RouterState`, `RouteDef`, `NavigateResult` (маршрутизатор) | `@reformer/core/router`                          |
| `browserHistory`, `hashHistory`, `memoryHistory`, `HistoryAdapter`, `codecs`, `Codec` (история и параметры адреса) | `@reformer/core/router`                          |
| `createApp`, `AppState`, `AppSnapshot`, `AppPlugin`, `AppEvent`, `Register` (приложение над моделью) | `@reformer/core/app`                             |
| `defineLevel`, `createLevel`, `defineToken`, `optional`, `persistSignal`, `webStorage`, `LevelContext`, `AppEnv` | `@reformer/core/app`                             |
| `serializeSnapshot`, `readSnapshot`, `encodeSnapshot`, `decodeSnapshot`, `AppSnapshot` (снимок SSR)   | `@reformer/core/app`                             |
| `persist`, `Persistence`, `PersistOptions`, `webStorage`, `StorageAdapter` (сигнал или ручка модели в хранилище) | `@reformer/core/persist`                         |
| `createUndo`, `Undo`, `UndoOptions`, `UndoCoalesce` (отмена правок поддерева модели)            | `@reformer/core/undo`                            |
| `reduxDevtools` (плагин Redux DevTools: журнал, перемотка), `inspectApp` (обзор приложения)          | `@reformer/core/devtools`                        |
| `formBundleLevel`, `FormBundleLevel` (форма как уровень: `useAppLevel(formBundleLevel(config))`, вне рендера — `app.create`) | `@reformer/core/app/form`                        |
| `required`, `min`, `max`, `minLength`, `maxLength`, `email`, `pattern`, `url`, `phone`                 | `@reformer/core/validators`                      |
| `isNumber`, `integer`, `multipleOf`, `nonNegative`, `nonZero`                                          | `@reformer/core/validators`                      |
| `isDate`, `minDate`, `maxDate`, `pastDate`, `futureDate`, `minAge`, `maxAge`                           | `@reformer/core/validators`                      |
| `defineFormBehavior`, `compute`, `computeFrom`, `copyFrom`, `onChange`, `enableWhen`, `disableWhen`    | `@reformer/core/behaviors`                       |
| `transformValue`, `resetWhen`, `syncFields`, `revalidateWhen`, `apply`, `applyEach`, `aggregateInto`   | `@reformer/core/behaviors`                       |
| `exclusiveFlag`, `onDispose`, `getScope`, `effect`, `defer`                                            | `@reformer/core/behaviors`                       |
| `hideWhen`, `onComponentEvent`, `renderEffect`, `onInit`, `onMount`, `onUnmount` (узлы схемы)          | `@reformer/core/behaviors`                       |

> **Корень `@reformer/core` без фреймворков.** Хуки React, контекст сборки, связка поля с
> контролом и провайдер локали — только из `@reformer/core/react`; привязки к Vue и Angular — из
> `@reformer/core/vue` и `@reformer/core/angular`. Корень работает на сервере и с любым слоем
> представления.

> **Поведение формы — `@reformer/core/behaviors`.** Декларативный DSL (`defineFormBehavior` +
> операторы) регистрирует cleanup сам и передаётся в `createForm({ behavior })`. Примитивы над
> сигналами (`computeFrom`, `copyFrom`, `watchField`, …) в корень `@reformer/core` не входят: они
> лежат в сабпате `@reformer/core/model`, принимают **сигналы** (`model.$.x`), возвращают
> **cleanup-функцию** и нужны вне формы. `enableWhen` / `disableWhen` существуют только как
> операторы поведения. См. `20-compute-vs-watch.md`.

> **Валидация — отдельный слой.** Схема формы правил НЕ несёт. Правила живут в
> `defineValidation<T>(({ model, cross }) => { validate(model.$.x, [required(), min(50000)]); ... })`
> из `@reformer/core/validation`; фабрики `required()`, `min(50000)`, `email()` возвращают
> `Rule<T> = (value: T) => ValidationIssue | null` и передаются массивом в `validate(sig, [...])`.
> Правила отдают сборке: `createForm({ validation, flow })`. Запуск — уровнем формы:
> `bundle.validate()` (`ValidationResult` со статусом `valid` / `invalid` / `error` / `cancelled`),
> `bundle.validateStep(id)`, отправка `bundle.submission.submit(handler)` (`SubmitResult`). Без
> сборки — раннер `validateModel(model, rules)` (`Promise<boolean>`) либо `runValidation` (полный
> результат). Снять сборку — `bundle.dispose()`. См. `38-form-flow.md`.

> **Текста у замечания нет.** `ValidationIssue = { code, params?, severity? }`; строку по коду
> даёт словарь формы (`defineIssueMessages`) поверх словаря локали. Опции правил —
> `RuleOptions = { code?, params? }`. См. `36-issue-messages.md`.

### Type Values

- Опциональные числа: `number | null` (конвенция «пользователь очистил поле»)
- Опциональные строки: `string` (по умолчанию пустая строка) или `string | null`
- Форму данных объявляй через `interface` или `type` — оба варианта работают, см.
  `30-type-safety-recipes.md`

### React Hooks Comparison (CRITICALLY IMPORTANT)

| Hook | Return Type | Subscribes To | Use Case |
|------|-------------|---------------|----------|
| `useFormControl(field)` | `{ value, issues, disabled, touched, dirty, valid, invalid, pending, shouldShowError, shouldShowIssues, componentProps, path }` | Поле — прочитанные в рендере члены (деструктуризация — тоже чтение); массив — все | Полное состояние поля, инпуты |
| `useFormControlValue(field)` | `T` (значение напрямую) | Только сигнал value | Условный рендеринг |
| `useArrayLength(array)` | `number` | Только длина массива | Реактивная длина массива |
| `useSignalSnapshot(signal)` | `T` (значение сигнала) | Один сигнал или `computed` | `bundle.validating`, `bundle.submission.submitting`, группа модели |
| `useComputed(fn, deps?, isEqual?)` | `T` (результат селектора) | Прочитанные в `fn` сигналы; будит только при смене результата | Часть модели приложения; новый объект — с `shallowEqual` |
| `useStore(factory)` | стор (`Store<T>`) | — (держит стор, снимает после размонтирования) | Стор экрана или виджета, `resource` в компоненте |
| `useLevel(face)` | значения лица уровня: сигнал — значением, команда — как есть | Прочитанные в рендере сигналы лица | Тема, язык, таблица, свой уровень в компоненте |
| `useAppLevel(spec, { key? })` | лицо уровня с `dispose()` | — (в рендере только `setup`; подключает после монтирования, снимает после размонтирования) | Состояние страницы, форма-уровень над моделью приложения |
| `useFormFlow(bundle.flow)` | `{ current, index, completed, isFirst, isLast, validating }` | Сигналы потока шагов | Свои кнопки и индикатор шагов |
| `useNodeHidden(node)` | `boolean` (скрыт ли узел схемы) | `hideWhen` и `setHidden` узла; будит только смена итога; `null` — без подписки | Разметка в JSX следует видимости узла: `bundle.render.node(sel)` |
| `useIssueMessage(messages?)` | `(issue) => string` | Локаль | Текст замечания в своём компоненте |

**CRITICAL**: Не деструктурируй `useFormControlValue`! Он возвращает `T` напрямую, НЕ `{ value: T }`.

```typescript
// WRONG - will always be undefined!
const { value: loanType } = useFormControlValue(control.loanType);

// CORRECT
const loanType = useFormControlValue(control.loanType);

// CORRECT - useFormControl returns object, destructuring OK
const { value, issues, disabled } = useFormControl(control.loanType);
```
