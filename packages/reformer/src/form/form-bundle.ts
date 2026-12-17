/**
 * `createForm` — единая сборка формы: модель, форма, валидация и дерево для рендера одним вызовом.
 *
 * Три способа реализации формы — React-руками, рендерер по TS-схеме, рендерер по JSON — берут
 * одну и ту же сборку и отличаются только видом схемы (билдер или документ) и тем, кто рисует
 * результат. Стабильность между рендерами даёт {@link useFormBundle}.
 *
 * Порядок сборки: модель → `seed` → дерево схемы → компиляция → уровень формы (правила, поток) →
 * ноды формы → поведение и его первые записи → точка отсчёта модели → `setup`. Дерево строится и компилируется один раз: ноды формы и
 * рендерер читают одну и ту же {@link CompiledSchema}.
 *
 * @group Utilities
 * @module form/form-bundle
 */

import { createModel } from '../model/create-model';
import { captureModelInitial, rootByFacade } from '../model/model-value-proxy';
import { runAssemblyWrites } from '../model/safe-effect';
import { getCurrentScope } from '../model/scope';
import type { FormModel } from '../model/types';
import {
  createFormFromCompiled,
  disposeForm,
  type CreateFormFromCompiledArgs,
} from './create-form';
import type { FormBehavior } from './behaviors';
import {
  createSchemaController,
  isNodeHidden,
  type SchemaController,
  type SchemaNodeControl,
  type SchemaOverrideMaps,
  unknownSchemaSelectors,
} from './schema-controller';
import { compileSchema } from './schema/compile';
import type { CompiledSchema, SchemaNodeId } from './schema/compiled';
import type { FormSchemaNode } from './types/schema-node';
import type { FormGroup } from './types/index';
import type { FormNode } from './types/nodes';
import { createNodeScope, type NodeScope } from './signal-node-registry';
import {
  createFormLevel,
  type FormFlowConfig,
  type FormLevel,
  type FormValidation,
} from './form-level';
import type { ValidationDefinition } from './validation';
import { canReadNodeEnvironment } from '../runtime-environment';

/**
 * Дерево, собранное реестром из документа схемы (JSON), и то, что реестр хочет донести до
 * рендерера вместе с ним.
 *
 * @group Utilities
 */
export interface ResolvedSchema {
  /** Корневой узел дерева. */
  tree: FormSchemaNode;
  /** Обёртка поля — компонент, которым рендерер оборачивает каждое поле. */
  fieldWrapper?: unknown;
  /** Граница ошибок — компонент, которым рендерер оборачивает дерево. */
  errorBoundary?: unknown;
}

/**
 * Реестр, умеющий превратить документ схемы в дерево. Метод необязателен: у интерфейса реестра
 * есть сторонние реализации, и ядро документ само не разбирает.
 *
 * @group Utilities
 */
export interface SchemaResolver {
  resolveSchema?(document: unknown, model: FormModel<never>): ResolvedSchema;
}

/**
 * Часть бандла для рендерера: скомпилированная схема и схема-контроллер сборки.
 *
 * @group Utilities
 */
export interface FormRender {
  /** Скомпилированная схема корневой области; `undefined`, если схема не задана. */
  readonly tree: CompiledSchema | undefined;
  /** Схема-контроллер сборки: области корня, строк массивов и подформ. */
  readonly controller: SchemaController;
  /** Управление узлом КОРНЕВОЙ области по его `selector`. */
  node(selector: string): SchemaNodeControl;
  /**
   * Нода формы ЭТОЙ сборки по ручке модели (`model.$.email`, `model.$.items`). Рендерер находит
   * через неё ноду узла схемы: над одной моделью может быть собрано несколько форм, и общий
   * `getNodeForSignal` отдал бы ноду последней из них.
   */
  nodeOf(handle: object): FormNode<unknown> | undefined;
  /** Обёртка поля из реестра (JSON-вариант). */
  readonly fieldWrapper?: unknown;
  /** Граница ошибок из реестра (JSON-вариант). */
  readonly errorBoundary?: unknown;
}

/**
 * Результат {@link createForm}: модель, форма, часть для рендерера и уровень формы
 * ({@link FormLevel}) — `validate()`, `validateStep(id)`, поток шагов и отправка
 * `submission.submit(handler)`.
 *
 * @typeParam T - Форма данных модели.
 * @group Utilities
 */
export interface FormBundle<T> extends FormLevel<T> {
  readonly model: FormModel<T>;
  /**
   * Форма — ноды полей. Её `reset()` — сброс для пользователя: значения к точке отсчёта модели,
   * чистые ноды и живая проверка в исходной фазе (`afterFirstSubmit` снова молчит до отправки).
   */
  readonly form: FormGroup<T>;
  readonly render: FormRender;
  /**
   * Снять сборку: поведение формы, подписки нод, живую проверку; идущие проверки — полная, шага,
   * отправки — получают `cancelled`. Значения модели остаются. Идемпотентно.
   *
   * Владелец сборки — тот, кто вызвал `createForm`: вне React (тесты, сервер, своя оболочка)
   * снимайте её этим вызовом, когда форма больше не нужна. Сборка, созданная внутри области
   * (`setup` у `createStore`, `scope.run`), принадлежит ей и снимается вместе с ней; снятая раньше
   * области сборка убирает себя из неё.
   */
  dispose(): void;
}

/**
 * Конфиг {@link createForm}.
 *
 * @typeParam T - Форма данных модели.
 * @group Utilities
 */
export interface CreateFormConfig<T> {
  /** Начальные значения — из них создаётся модель. Взаимоисключимо с `model`. */
  initial?: T;
  /** Готовая модель (если создана отдельной фабрикой). Приоритетнее `initial`. */
  model?: FormModel<T>;
  /**
   * Схема формы: билдер дерева `(model) => узел` либо документ (JSON) — тогда нужен `registry`.
   * Билдер, а не готовое дерево: узлы держат ручки модели (`model: model.$.email`), и построить
   * дерево до модели нечем.
   */
  schema?: ((model: FormModel<T>) => FormSchemaNode) | object;
  /** Реестр JSON-варианта: превращает документ схемы в дерево. */
  registry?: SchemaResolver;
  /** Поведение формы: значения, состояние нод и правила узлов схемы. */
  behavior?: FormBehavior<T>;
  /**
   * Правила валидации: готовый набор либо {@link FormValidation} — полный набор `rules`, правила
   * вне шагов `extras` и стратегия живой проверки. Без `rules` полный набор собирается из правил
   * шагов потока и `extras`.
   */
  validation?: FormValidation<T> | ValidationDefinition<T>;
  /**
   * Поток шагов: `{ steps: [{ id, rules }] }`. Идентификатор шага — `selector` узла шага в схеме;
   * `next()` потока проверяет правила текущего шага. `onInvalidSubmit: 'firstInvalidStep'` —
   * отказ отправки переводит поток на первый шаг с ошибкой (по умолчанию поток остаётся).
   *
   * Условный шаг — скрытый узел шага: пока `hideWhen(schema.node('<id шага>'), условие)` в
   * поведении скрывает узел, поток шаг пропускает, а его правила не исполняются.
   *
   * @example Шаг «Компания» — только юрлицу
   * ```typescript
   * const orderBehavior = defineFormBehavior<Order>(({ model, schema }) => {
   *   hideWhen(schema.node('company'), () => model.customerType !== 'company');
   * });
   *
   * createForm<Order>({
   *   initial,
   *   schema: orderSchema,
   *   behavior: orderBehavior,
   *   flow: { steps: [{ id: 'buyer', rules: buyerRules }, { id: 'company', rules: companyRules }] },
   * });
   * ```
   */
  flow?: FormFlowConfig<T>;
  /**
   * Правка модели ДО сборки формы. Нужна там, где значение обязано существовать к моменту
   * построения нод — например, массив, наполняемый из вычислений (реактивные `onChange` на
   * инициализации не срабатывают). Модель, созданная из `initial`, снимает точку отсчёта после
   * `seed` — сброс его правки не откатывает; точкой отсчёта переданной `model` управляет владелец.
   */
  seed?: (model: FormModel<T>) => void;
  /** Донастройка ПОСЛЕ сборки: получает готовый бандл. */
  setup?: (bundle: FormBundle<T>) => void;
}

const AT = '[@reformer/core] createForm';

/** Имена в кавычках через запятую — для текста предупреждения. */
const quoted = (names: readonly string[]): string => names.map((name) => `"${name}"`).join(', ');

/**
 * Dev-проверки селекторов корневой области: правила поведения без узла и шаги потока без узла
 * шага. Повтор `selector` здесь не проверяется — на нём падает компиляция.
 *
 * @internal
 */
export function checkSelectors<T>(
  compiled: CompiledSchema | undefined,
  maps: SchemaOverrideMaps,
  flow: CreateFormConfig<T>['flow']
): void {
  if (compiled === undefined) return;
  // Узел шага потока адресуется и без узла в дереве (визард собран в JSX): правило скрытия такого
  // узла работает — поток пропускает шаг.
  const stepIds = new Set((flow?.steps ?? []).map((step) => step.id));
  const unknown = unknownSchemaSelectors(maps, compiled).filter(
    (selector) => !stepIds.has(selector)
  );
  if (unknown.length > 0) {
    console.warn(
      `${AT}: поведение обращается к узлам схемы, которых нет в корневом дереве: ` +
        `${quoted(unknown)}. Правило ничего не сделает. ` +
        'Узлы строки массива и подформы адресуются из их поведения — через `applyEach` / `apply`.'
    );
  }

  if (flow) {
    const keys = flow.steps.map((step) => step.id);
    const missing = keys.filter((key) => compiled.nodes.get(key as SchemaNodeId)?.selector !== key);
    // Если ни один ключ не совпал с узлом, шаги дерево не описывает вовсе (визард собран в JSX) —
    // сверять не с чем. Частичное совпадение — опечатка в ключе либо в `selector` шага.
    if (missing.length > 0 && missing.length < keys.length) {
      console.warn(
        `${AT}: в \`flow.steps\` есть шаги, для которых в дереве схемы нет узла с таким ` +
          `\`selector\`: ${quoted(missing)}. Визард не свяжет их с разметкой шага.`
      );
    }
  }
}

/** Дерево схемы и то, что реестр передал вместе с ним. */
function resolveTree<T>(config: CreateFormConfig<T>, model: FormModel<T>): Partial<ResolvedSchema> {
  const { schema, registry } = config;
  if (schema == null) return {};
  if (typeof schema === 'function') {
    return { tree: (schema as (model: FormModel<T>) => FormSchemaNode)(model) };
  }
  if (registry == null) {
    throw new Error(
      `${AT}: \`schema\` — готовое дерево, а не билдер \`(model) => узел\`. Передайте билдер; ` +
        'документу схемы (JSON) нужен `registry`. Форму из модели и готового дерева без сборки ' +
        'собирает `createFormFromModel({ model, schema })`.'
    );
  }
  if (typeof registry.resolveSchema !== 'function') {
    throw new Error(
      `${AT}: \`registry\` не умеет собирать дерево из документа схемы — у него нет метода ` +
        '`resolveSchema`. Возьмите реестр `@reformer/renderer-json` (`createComponentRegistry`).'
    );
  }
  return registry.resolveSchema(schema, model as FormModel<never>);
}

/**
 * Собрать модель, форму, уровень формы (проверка, отправка, поток шагов) и дерево для рендера за
 * один проход.
 *
 * Внутри области (`setup` у `createStore`, `scope.run`) сборка принадлежит ей: снятие области
 * снимает и форму. Поведение формы подключается вне области — его снимает сама форма, поэтому
 * сборка, снятая раньше области, не оставляет в ней своих операторов.
 *
 * @typeParam T - Форма данных модели.
 * @param config - {@link CreateFormConfig}: (`initial` | `model`) + опц. `schema`, `registry`,
 *   `behavior`, `validation`, `flow`, `seed`, `setup`.
 * @returns {@link FormBundle} — `{ model, form, render, flow, validate, validateStep, submission, … }`.
 *
 * @example Рендерер по TS-схеме
 * ```tsx
 * const credit = useFormBundle(() =>
 *   createForm<CreditForm>({
 *     model: createCreditModel(),
 *     schema: creditSchema, // (model) => узел
 *     behavior: creditBehavior,
 *     validation: { extras: crossRules },
 *     flow: { steps: [{ id: 'loan', rules: loanRules }, { id: 'confirm' }] },
 *   })
 * );
 * return <FormRenderer form={credit} settings={{ fieldWrapper: FormField }} />;
 * ```
 *
 * @example React-руками — та же сборка, разметка в JSX
 * ```tsx
 * const credit = useFormBundle(() => createForm<CreditForm>({ initial, schema: creditSchema }));
 * const send = async () => {
 *   const result = await credit.submission.submit(api.send);
 *   if (result.status === 'invalid') showHint('Проверьте форму');
 * };
 * return <FormField control={credit.form.loanType} />;
 * ```
 *
 * @example JSON — документ схемы и реестр
 * ```tsx
 * const credit = useFormBundle(() =>
 *   createForm<CreditForm>({ model: createCreditModel(), schema: creditJson, registry })
 * );
 * return <FormRenderer form={credit} />;
 * ```
 */
export function createForm<T extends object>(config: CreateFormConfig<T>): FormBundle<T> {
  return assembleForm(config);
}

/**
 * Двухфазная сборка (форма как уровень приложения): область нод, которая откладывает привязки
 * узлов модели до запуска.
 *
 * @internal
 */
export interface FormStaging {
  readonly nodes: NodeScope;
}

/**
 * Сборка формы — общая для `createForm` и формы как уровня.
 *
 * Без `staging` — `createForm`: поведение подключается при сборке, сборка принадлежит активной
 * области, `setup` вызывается в конце. Со `staging` — первая фаза двухфазной сборки: ноды и строки
 * массивов без подписок на модель, без поведения, без области и без `setup` — их подключает тот,
 * кто сборку запускает (`form/app/stage-form`).
 *
 * @param config - Конфиг {@link createForm}.
 * @param staging - Двухфазная сборка: её область нод.
 * @returns Бандл.
 * @internal
 */
export function assembleForm<T extends object>(
  config: CreateFormConfig<T>,
  staging?: FormStaging
): FormBundle<T> {
  const given = config?.model as { signalAt?: unknown } | undefined;
  // Модель узнаётся по узлу за фасадом, а не только по методу: поле `signalAt` затеняет метод.
  if (
    !rootByFacade.has(given as object) &&
    typeof given?.signalAt !== 'function' &&
    config?.initial === undefined
  ) {
    throw new Error(
      `${AT}: нужна модель — \`model\` либо \`initial\`. Значения формы принадлежат модели: ` +
        "`createForm({ initial: { email: '' }, schema })`."
    );
  }
  const model = config.model ?? createModel<T>(config.initial as T);
  config.seed?.(model);

  const { tree, fieldWrapper, errorBoundary } = resolveTree(config, model);
  const compiled = tree !== undefined ? compileSchema(tree, model as object) : undefined;
  const controller = createSchemaController();
  const root = controller.scopeOf(model);
  // Ноды этой сборки: проверка, поведение и рендерер находят по ручке модели именно их, даже если
  // над моделью собрана ещё одна форма. Уровень получает область до нод — заполнит её сборка нод.
  const nodes = staging?.nodes ?? createNodeScope();

  // Уровень формы — до нод: поведение получает поток шагов.
  const level = createFormLevel<T>(model, {
    validation: config.validation,
    flow: config.flow,
    nodes,
    // Условный шаг: скрытый узел шага (`hideWhen`, `setHidden`) поток пропускает. Условие
    // читается лениво — поведение записывает его позже, при сборке нод.
    stepActive: (stepId) => !isNodeHidden(root.__overrideMaps, stepId),
  });
  const { validation } = level;
  const args: CreateFormFromCompiledArgs<T> = {
    model,
    nodes,
    ...(compiled !== undefined ? { compiled } : {}),
    ...(config.behavior && !staging
      ? { behavior: config.behavior, schemaController: controller }
      : {}),
    ...(level.flow !== undefined ? { flow: level.flow } : {}),
    // Сброс формы для пользователя возвращает и живую проверку: `afterFirstSubmit` снова молчит
    // до следующей попытки отправки, как форма, которую ещё не отправляли.
    ...(validation !== undefined ? { onReset: () => validation.controller.resetPhase() } : {}),
    ...(staging ? { staged: true } : {}),
  };
  // Первые записи поведения (копия `syncFields`, нормализация, сброс выключенного поля) выполняются
  // до возврата, а не на микротаске: собранная форма уже согласована.
  const form = staging
    ? createFormFromCompiled<T>(args)
    : runAssemblyWrites(() => createFormFromCompiled<T>(args));
  // Точка отсчёта своей модели — собранная форма: правки `seed` и первые записи поведения. Сброс
  // (`form.reset()`, `model.reset()`) их не откатывает, а пара `syncFields` попадает в неё
  // согласованной. Точкой отсчёта переданной модели управляет её владелец.
  if (config.model === undefined) captureModelInitial(model);

  if (
    !staging &&
    /* @__PURE__ */ canReadNodeEnvironment() &&
    process.env.NODE_ENV !== 'production'
  ) {
    checkSelectors(compiled, root.__overrideMaps, config.flow);
  }

  // Убрать снятие сборки из области, в которой её собрали; вне области — `undefined`.
  let leaveScope: (() => void) | undefined;
  const bundle: FormBundle<T> = {
    ...level,
    model,
    form,
    render: {
      tree: compiled,
      controller,
      node: (selector) => root.node(selector),
      nodeOf: (handle) => nodes.get(handle),
      ...(fieldWrapper !== undefined ? { fieldWrapper } : {}),
      ...(errorBoundary !== undefined ? { errorBoundary } : {}),
    },
    // После `...level`: уровень снимает только себя, сборка — ещё и форму.
    dispose() {
      // Снятая раньше области сборка уходит из неё: долгоживущий стор не копит ссылки на неё.
      leaveScope?.();
      leaveScope = undefined;
      disposeForm(form);
      level.dispose();
    },
  };
  if (staging) return bundle;
  // Сборка принадлежит области, в которой её собрали (`createStore`, `scope.run`): снятие области
  // снимает и форму. Регистрация — до `setup`: то, что `setup` создаст в области, зависит от
  // сборки и снимается раньше неё (область снимает очистки в обратном порядке).
  leaveScope = getCurrentScope()?.add(() => bundle.dispose());
  try {
    config.setup?.(bundle);
  } catch (error) {
    // Сбой setup: бандл вызывающему не достанется — снять его больше некому.
    bundle.dispose();
    throw error;
  }
  return bundle;
}
