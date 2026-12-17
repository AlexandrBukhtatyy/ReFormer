## Import Patterns

```typescript
// Модель, форма, уровень формы, типы — из @reformer/core. React здесь нет: корень работает и на сервере
import {
  createModel,
  createForm,
  createFormFromModel,
  disposeForm, // снять форму из createFormFromModel; сборку снимает bundle.dispose()
  createSubmission, // отправка без сборки (визард в разметке без createForm)
  arrayOf, // массив модели с шаблоном новой строки
  compileSchema, // авторское дерево → CompiledSchema (обычно не нужен: createForm компилирует сам)
  createFormFlow, // поток шагов без сборки
  isFormControl,
  isFormGroup,
  isFormArray,
} from '@reformer/core';

// Привязка к React — хуки, контекст сборки, связка поля с контролом, провайдер локали — из /react
import {
  useFormBundle,
  useFormControl,
  useFormControlValue,
  useArrayLength,
  useSignalSnapshot, // значение одного сигнала или computed
  useComputed, // селектор над моделью: перерисовка только при смене результата
  useStore, // стор, которым владеет компонент; снимается после размонтирования
  useFormFlow, // снимок потока шагов для рендера
  FormBundleContext, // сборка в контексте разметки: визард, элементы кита со `selector`
  useNodeHidden, // скрыт ли узел схемы (hideWhen / setHidden) — разметка в JSX следует ему
  useFormValidation, // стратегия без сборки: submit() — попытка отправки, validate() — проверка
  useIssueMessage, // текст замечания: словарь формы → локаль → английский → код
  I18nProvider,
  AppProvider, // приложение createApp в контексте; старт — после монтирования
  useApp, // приложение ближайшего AppProvider
  useLevel, // значения лица уровня: сигнал — значением, команда — как есть
  useAppLevel, // локальный уровень компонента: в рендере setup, подключение после монтирования
} from '@reformer/core/react';
import type { FieldControlState } from '@reformer/core/react';

// Типы
import type {
  FormModel, // реактивная модель данных
  FormBundle, // результат createForm: { model, form, render, flow, validate, validateStep, submission, dispose, … }
  FormNode, // общий контракт ноды
  FormControl, // нода одного поля
  FormGroup, // нода группы — тип формы для props компонентов
  FormArray, // нода массива под-форм
  ModelArray, // реактивный массив модели (push/removeAt/at/map/length)
  ModelSignals, // дерево ручек ($)
  PathAwareSignal, // ручка, знающая свой путь
  ValidationIssue, // { code, params?, severity? } — без текста
  RuleOptions, // { code?, params? } — опции фабрик правил
  FormSchemaNode, // узел схемы: поле | массив под-форм | подформа | контейнер
  CompiledSchema, // скомпилированная схема: bundle.render.tree
  FormValidation, // правила формы как данные: { rules?, extras?, strategy?, debounce? }
  FormFlowConfig, // поток шагов в конфиге: { steps: [{ id, rules? }] }
  FormFlow, // поток шагов сборки: current, next(), previous(), goTo(id)
  FlowTransition, // итог перехода: moved | stayed
  FormSubmission, // отправка сборки (bundle.submission): submit(handler), submitting
  SubmitResult, // итог bundle.submission.submit: submitted | invalid | error | cancelled | failed
} from '@reformer/core';

// Схема валидации: операторы + раннер — из /validation
import {
  defineValidation,
  validate,
  validateAsync,
  validateWhen,
  apply, // правила подформы: apply(model.$.group, rules); композиция: apply(rulesA, rulesB)
  applyEach, // правила строк массива: applyEach(model.$.items, rules)
  validateModel, // раннер без сборки: сбор + разнос, Promise<boolean>
  runValidation, // только сбор: Promise<ValidationResult>
  applyValidationResult, // разнос собранного результата по нодам
} from '@reformer/core/validation';
import type {
  Rule, // (value) => ValidationIssue | null
  AsyncRule, // (value, { signal }) => Promise<ValidationIssue | null>
  ValidationDefinition, // ({ model, cross }) => void — cross берётся из аргумента схемы
  ValidationResult, // { status, issues, failures }
} from '@reformer/core/validation';

// Валидаторы — чистые фабрики из /validators (кладутся в validate(sig, [...]))
import { required, min, max, email, minLength, pattern } from '@reformer/core/validators';

// Тексты замечаний и локаль без React — из /i18n
import { defineIssueMessages, resolveIssueMessage, createI18n } from '@reformer/core/i18n';

// Декларативный DSL behaviors — из /behaviors
import {
  defineFormBehavior,
  compute,
  computeFrom,
  copyFrom,
  onChange,
  enableWhen,
  disableWhen,
  transformValue,
  resetWhen,
  syncFields,
  revalidateWhen,
  apply,
  applyEach,
  aggregateInto,
  exclusiveFlag,
  hideWhen, // операторы узлов схемы — исполняет рендерер
  renderEffect,
} from '@reformer/core/behaviors';

// Примитивы над сигналами (принимают сигналы, возвращают cleanup) — из /model, в корне их нет
import { computeFrom, copyFrom, watchField } from '@reformer/core/model';
// Утилиты значений модели — тоже из /model
import {
  opaque, // значение листом целиком: URL, Error, экземпляр класса — без разбора на поля
  nullable, // поле «группа или null»: в него пишут и null, и объект
  deepEqual, // сравнение значений модели (на нём isDirty)
  deferredWritesSettled, // дождаться отложенных записей поведения тика; undefined — ждать нечего
  onDeferredWriteError, // сбои отложенных записей — обработчику, и в production
} from '@reformer/core/model';

// Стор приложения: область жизни реакций, внешний источник, правило между уровнями — тоже из /model
import {
  createStore, // стор: API из setup + dispose(), снимающий всё созданное в нём
  createScope, // область без стора: run(fn), add(cleanup), effect(fn), dispose()
  onScopeDispose, // своя очистка в текущей области: таймер, подписка
  shallowEqual, // равенство для селекторов useComputed, собирающих новый объект (map, spread)
  signalFrom, // сигнал только для чтения над источником с subscribe/getState
  defineBehavior, // правило между уровнями: attach(ctx) → отписка
} from '@reformer/core/model';

// Загрузка по реактивному ключу — из /resource
import { resource, resourceLevel } from '@reformer/core/resource';

// Уровни UI над моделью приложения — каждый своим входом
import { createTheme, themeLevel } from '@reformer/core/theme';
import { createLanguage, languageLevel } from '@reformer/core/language';
import { createTable, tableLevel } from '@reformer/core/table';
import { createNotifications, notificationsLevel } from '@reformer/core/notifications';
import { createPermissions, permissionsLevel, PermissionsToken } from '@reformer/core/permissions';
import { authLevel, createAuth, httpAuth, AuthToken } from '@reformer/core/auth';
import {
  routerLevel,
  createRouter,
  browserHistory, // история браузера; окно — опцией window или окно страницы
  hashHistory, // адрес в якоре: /#/users
  memoryHistory, // сервер (адрес запроса) и тесты
  codecs, // кодеки параметров адреса для bindQuery
  RouterToken,
} from '@reformer/core/router';
// xxxLevel — определение того же уровня для createLevel и приложения; xxxToken — зависимость по
// токену без кода уровня

// Приложение и свой уровень: контейнер, определение, уровень вне приложения, токены — из /app
import {
  createApp, // приложение: модель, уровни, правила, зависимости, снимок, старт со счётчиком
  type AppState, // тип приложения: модель, лица уровней, управление
  defineLevel, // определение уровня: чистый setup, onLoad, onStart
  createLevel, // уровень вне приложения: собирается и сразу стартует; env: { ssr: true } — сервер
  defineToken, // абстрактный токен лица для зависимостей
  optional, // необязательная зависимость
  persistSignal, // помнить сигнал уровня в хранилище (восстановление — на старте)
  webStorage, // хранилище над localStorage
  serializeSnapshot, // сервер: снимок приложения в <script> для HTML (Date, Map, Set, BigInt — с типами)
  readSnapshot, // клиент: прочитать и удалить <script> со снимком
  encodeSnapshot, // снимок в значение для своего транспорта (JSON)
  decodeSnapshot, // обратно; другая версия формата — undefined
  type AppSnapshot, // { v: 1, model?, levels?, local? }
} from '@reformer/core/app';

// Сигнал или ручка модели в хранилище: версия, миграция, другие вкладки — из /persist
import { persist, webStorage } from '@reformer/core/persist';

// Отмена правок поддерева модели — из /undo
import { createUndo, type Undo } from '@reformer/core/undo';

// Отладка приложения — из /devtools
import {
  reduxDevtools, // плагин Redux DevTools: команды и записи модели в журнале, перемотка app.hydrate
  inspectApp, // обзор: жизненный цикл, уровни с зависимостями и значениями, дети
} from '@reformer/core/devtools';

// Форма как уровень приложения: та же сборка, что createForm, — чистый setup и живая часть в onStart.
// В компоненте — useAppLevel(formBundleLevel(config)) (React, Vue), injectAppLevel (Angular)
import { formBundleLevel } from '@reformer/core/app/form';

// Привязки к Vue и Angular — свои входы; корень и /react их не тянут
import {
  provideApp, // в setup корня: provide и старт в onMounted; reformerPlugin — для всего приложения
  reformerPlugin,
  useApp as useVueApp,
  useLevel as useVueLevel, // лицо уровня ссылками shallowRef
  useAppLevel as useVueAppLevel,
  useSignalValue, // значение из сигналов ядра как shallowRef
  useCoreComputed,
  provideLanguage,
} from '@reformer/core/vue';
import {
  provideReformerApp, // провайдер приложения; старт — после первой отрисовки
  injectApp,
  injectLevel, // лицо уровня сигналами Angular
  injectAppLevel, // локальный уровень компонента
  fromCoreSignal, // сигнал ядра → сигнал Angular
  injectCoreComputed,
  provideReformerLanguage,
} from '@reformer/core/angular';

// Привязка поля для рендереров без React (Vue, Angular, свой рендерер)
import { getFieldAdapter, bindControlledFieldProps, splitFieldProps } from '@reformer/core/render';

// Реактивный рантайм — одна копия на страницу
import { signal, computed, effect, batch, untracked, isSignal } from '@reformer/core/signals';

// Встроенные локали ядра: по чанку на язык; синхронно — '@reformer/core/locale/en'
import { loadCoreLocale } from '@reformer/core/locale';
```

### Форма данных — `interface` или `type`

Оба варианта работают одинаково: `createModel<T>`, `createForm<T>`, `FormGroup<T>` и `FormArray<T>`
принимают и `interface`, и `type`-alias — для корня, вложенных групп и элементов массивов. Группу
от поля сборка отличает по виду значения (обычный объект — группа; массив объектов — массив
под-форм; примитив, массив примитивов, дата, файл — поле), а не по index signature.

```typescript
export interface AddressForm {
  street: string;
  city: string;
}

export interface CoBorrower {
  fullName: string;
  phone: string;
}
```

Оговорка для своих обобщённых хелперов: `interface` не присваивается `Record<string, unknown>`, поэтому
ограничение пиши `T extends object`. См. `30-type-safety-recipes.md`.
