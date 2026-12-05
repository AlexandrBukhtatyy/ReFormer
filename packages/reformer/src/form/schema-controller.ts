/**
 * Схема-контроллер — программное управление узлами схемы: видимость, пропсы, обработчики событий,
 * жизненный цикл, ref. От React не зависит: поведение формы записывает сюда правила, а исполняет
 * их рендерер.
 *
 * ## Области
 *
 * Узлы адресуются по `selector` внутри ОБЛАСТИ. Область — дерево одной под-модели: корень сборки,
 * строка массива (`item`) или подформа (`part`). Области изолированы строго: корень не видит
 * узлы строк и частей, часть — только своё поддерево. Поэтому два монтирования одной части не
 * конфликтуют, а селектор в ней пишется без оглядки на место, где она стоит.
 *
 * Хранилища принадлежат сборке ({@link createSchemaController}), а не модулю: две сборки на одной
 * модели записей не делят.
 *
 * @group Schema
 * @module form/schema-controller
 */

import { signal, type Signal } from '@preact/signals-core';
import type { CompiledSchema, SchemaNodeId } from './schema/compiled';

/* eslint-disable @typescript-eslint/no-explicit-any */

/**
 * Хуки жизненного цикла узла схемы. Каждый хук опционален; повторная регистрация перезаписывает
 * предыдущее значение.
 *
 * @group Schema
 */
export interface NodeLifecycleHooks {
  /** Срабатывает один раз при mount узла. Может вернуть cleanup-функцию. */
  onMount?: () => void | (() => void);
  /** Срабатывает один раз при unmount узла. */
  onUnmount?: () => void;
}

/**
 * Хранилище переопределений одной области схемы. Ключ каждой карты — `selector` узла: он же
 * идентификатор узла в скомпилированной схеме области ({@link SchemaNodeId}).
 *
 * @group Schema
 */
export interface SchemaOverrideMaps {
  hiddenOverrides: Map<string, boolean | null>;
  propsOverrides: Map<string, Record<string, unknown> | null>;
  refRegistry: Map<string, { current: any }>;
  /** Условия скрытия узлов: selector → реактивное условие. */
  conditionRegistry: Map<string, () => boolean>;
  /** Реактивные эффекты, живущие, пока область смонтирована (`renderEffect`). */
  effectRegistry: Array<() => void | (() => void)>;
  /** Обработчики событий компонентов: selector → { имя пропа → обработчик }. */
  callbackRegistry: Map<string, Map<string, (...args: any[]) => any>>;
  /** Хуки жизненного цикла узла: selector → { onMount, onUnmount }. */
  lifecycleRegistry: Map<string, NodeLifecycleHooks>;
  /** Общий счётчик изменений области. Узлы на него не подписываются — см. `versionFor`. */
  version: Signal<number>;
  /**
   * Версия-сигнал одного селектора (создаётся лениво). Узел подписывается только на сигнал СВОЕГО
   * селектора, поэтому `setHidden` / `patchProps` уведомляют один узел, а не всё дерево.
   */
  versionFor(selector: string): Signal<number>;
}

/**
 * Управление одним узлом схемы. Получается через `schema.node(selector)`.
 *
 * @group Schema
 */
export interface SchemaNodeControl {
  /**
   * Принудительно скрыть или показать узел, минуя условие `hideWhen`.
   *
   * Только видимость: поля скрытого узла остаются включёнными, правила их проверяют, и шаг с
   * незаполненным скрытым полем не пройдёт — а замечаний на экране не будет. Скрываешь узел с
   * полями — выключи их тем же условием (`enableWhen`).
   *
   * Исключение — узел шага потока (`selector` — идентификатор шага в `flow.steps`): скрытый шаг
   * поток пропускает, и правила шага не исполняются, пока он скрыт.
   */
  setHidden(value: boolean): this;
  /** Убрать принудительное значение — снова действует условие `hideWhen`. */
  resetHidden(): this;
  /**
   * Скрыт ли узел сейчас: принудительное значение (`setHidden`), иначе условия `hideWhen`, иначе
   * виден. Так же видимость узла считает рендерер, а узел шага — поток шагов.
   *
   * Чтение реактивно: внутри `computed` / `effect` оно подписывается на условия узла, на
   * принудительное значение и на появление условия у узла. В React — хук `useNodeHidden` из
   * `@reformer/core/react`.
   *
   * Учитываются только правила самого узла: скрытый предок итог не меняет — поддерево предка
   * прячет тот, кто его рисует.
   *
   * @example
   * ```typescript
   * hideWhen(schema.node('company'), () => model.customerType !== 'company');
   *
   * bundle.render.node('company').isHidden(); // true — у физлица
   * ```
   */
  isHidden(): boolean;
  /** Подмешать объект в `componentProps` узла. */
  patchProps(partial: Record<string, unknown>): this;
  /** Убрать подмешанные пропсы. */
  resetProps(): this;
  /**
   * Ref на компонент узла. Создаётся один раз на селектор; рендерер вешает его на компонент.
   * Компонент обязан принимать `ref`.
   */
  getRef<H>(): { current: H | null };
  /**
   * @internal Записать условие скрытия узла (`hideWhen`). Возвращает снятие: оно убирает условие,
   * только если его не сменило более позднее.
   */
  addHideCondition(condition: () => boolean): () => void;
  /**
   * @internal Записать обработчик проп-события компонента узла (`onComponentEvent`). Возвращает
   * снятие: оно убирает обработчик, только если его не сменил более поздний.
   */
  addEventHandler(event: string, handler: (...args: any[]) => any): () => void;
  /**
   * @internal Записать хук жизненного цикла узла (`onMount`, `onUnmount`). Возвращает снятие: оно
   * убирает хук, только если его не сменил более поздний.
   */
  addLifecycleHook<K extends keyof NodeLifecycleHooks>(
    hook: K,
    value: NonNullable<NodeLifecycleHooks[K]>
  ): () => void;
  /** @internal Селектор узла. */
  __selector: string;
  /** @internal Хранилище области — его читает рендерер. */
  __overrideMaps: SchemaOverrideMaps;
}

/**
 * Схема одной области: адресует узлы по `selector`.
 *
 * @group Schema
 */
export interface SchemaScope {
  /**
   * Управление узлом области по его `selector`. Объект один на селектор: повторный вызов отдаёт
   * тот же, поэтому его можно держать зависимостью (`useMemo`, ключ подписки).
   */
  node(selector: string): SchemaNodeControl;
  /**
   * @internal Записать эффект, живущий, пока область смонтирована (`renderEffect`). Возвращает
   * снятие.
   */
  addRenderEffect(effect: () => void | (() => void)): () => void;
  /** @internal Хранилище области — его читает рендерер. */
  __overrideMaps: SchemaOverrideMaps;
}

/**
 * Схема-контроллер сборки: области по под-моделям.
 *
 * @group Schema
 */
export interface SchemaController {
  /**
   * Область под-модели: корня сборки, строки массива или группы подформы. Создаётся при первом
   * обращении; повторное обращение отдаёт ту же область.
   */
  scopeOf(subModel: object): SchemaScope;
}

/**
 * Записи поведений по селектору — стеками. Реестры хранилища (`conditionRegistry`,
 * `callbackRegistry`, `lifecycleRegistry`) держат действующую запись, а стек — все живые: снятие
 * поведения убирает только своё, и снова действует запись прежнего, ещё живого поведения.
 */
interface RuleStacks {
  /** Условия скрытия: узел скрыт, если истинно любое. Сигнал — чтобы смену состава видел рендерер. */
  readonly hide: Map<string, Signal<ReadonlyArray<() => boolean>>>;
  readonly events: Map<string, Map<string, Array<(...args: any[]) => any>>>;
  readonly hooks: Map<string, Map<keyof NodeLifecycleHooks, unknown[]>>;
}
const ruleStacks = new WeakMap<SchemaOverrideMaps, RuleStacks>();

function stacksOf(maps: SchemaOverrideMaps): RuleStacks {
  let stacks = ruleStacks.get(maps);
  if (!stacks) {
    stacks = { hide: new Map(), events: new Map(), hooks: new Map() };
    ruleStacks.set(maps, stacks);
  }
  return stacks;
}

/** Убрать одно вхождение из стека; `true` — стек опустел. */
function removeFrom<V>(stack: V[], value: V): boolean {
  const at = stack.lastIndexOf(value);
  if (at !== -1) stack.splice(at, 1);
  return stack.length === 0;
}

/** Один объект на селектор: первый вызов создаёт его, повторные отдают тот же. */
function oncePerSelector<V>(create: (selector: string) => V): (selector: string) => V {
  const created = new Map<string, V>();
  return (selector) => {
    let value = created.get(selector);
    if (value === undefined) {
      value = create(selector);
      created.set(selector, value);
    }
    return value;
  };
}

/**
 * Пустое хранилище переопределений области.
 *
 * @group Schema
 */
function createSchemaOverrideMaps(): SchemaOverrideMaps {
  const selectorVersions = new Map<string, Signal<number>>();
  return {
    hiddenOverrides: new Map(),
    propsOverrides: new Map(),
    refRegistry: new Map(),
    conditionRegistry: new Map(),
    effectRegistry: [],
    callbackRegistry: new Map(),
    lifecycleRegistry: new Map(),
    version: signal(0),
    versionFor(selector) {
      let version = selectorVersions.get(selector);
      if (!version) {
        version = signal(0);
        selectorVersions.set(selector, version);
      }
      return version;
    },
  };
}

/**
 * Схема области поверх хранилища: `node(selector)` → управление узлом.
 *
 * @param maps - Хранилище области; по умолчанию создаётся новое.
 * @group Schema
 */
export function createSchemaScope(
  maps: SchemaOverrideMaps = createSchemaOverrideMaps()
): SchemaScope {
  // Изменение уведомляет только подписчиков затронутого селектора; общий счётчик — для тех, кому
  // нужна любая правка области.
  //
  // Правка, которая ничего не меняет (повтор того же значения, сброс отсутствующей записи),
  // версий не трогает: иначе рендерер узла перерисовался бы впустую.
  const bump = (selector: string): void => {
    maps.version.value++;
    maps.versionFor(selector).value++;
  };

  return {
    __overrideMaps: maps,
    addRenderEffect(effect) {
      maps.effectRegistry.push(effect);
      return () => {
        const index = maps.effectRegistry.indexOf(effect);
        if (index !== -1) maps.effectRegistry.splice(index, 1);
      };
    },
    // Управление узлом — одно на селектор: у объекта стабильная идентичность, и тот, кто держит его
    // зависимостью (React-хук `useNodeHidden`), не пересоздаёт подписку на каждый вызов `node()`.
    // Функция, а не метод: рендерер отдаёт `node` отдельно от области (`createRenderSchema`).
    node: oncePerSelector<SchemaNodeControl>((selector) => ({
      setHidden(value) {
        if (maps.hiddenOverrides.get(selector) === value) return this;
        maps.hiddenOverrides.set(selector, value);
        bump(selector);
        return this;
      },
      resetHidden() {
        if (maps.hiddenOverrides.delete(selector)) bump(selector);
        return this;
      },
      isHidden() {
        return isNodeHidden(maps, selector);
      },
      patchProps(partial) {
        const current = maps.propsOverrides.get(selector);
        const same =
          current != null &&
          Object.keys(partial).every(
            (key) => key in current && Object.is(current[key], partial[key])
          );
        if (same) return this;
        maps.propsOverrides.set(selector, { ...(current ?? {}), ...partial });
        bump(selector);
        return this;
      },
      resetProps() {
        if (maps.propsOverrides.delete(selector)) bump(selector);
        return this;
      },
      getRef<H>() {
        let ref = maps.refRegistry.get(selector);
        if (!ref) {
          ref = { current: null };
          maps.refRegistry.set(selector, ref);
        }
        return ref as { current: H | null };
      },
      addHideCondition(condition) {
        // Условия на один селектор объединяются по «или»: узел скрыт, пока истинно любое.
        const { hide } = stacksOf(maps);
        let list = hide.get(selector);
        if (!list) {
          const conditions = signal<ReadonlyArray<() => boolean>>([]);
          list = conditions;
          hide.set(selector, conditions);
          maps.conditionRegistry.set(selector, () => conditions.value.some((test) => test()));
          // У узла появилось условие: тот, кто уже прочитал «условий нет» ({@link isNodeHidden}),
          // должен перечитать.
          bump(selector);
        }
        list.value = [...list.value, condition];
        const own = list;
        return () => {
          const rest = [...own.value];
          if (!removeFrom(rest, condition)) {
            own.value = rest;
            return;
          }
          own.value = rest;
          if (hide.get(selector) === own) {
            hide.delete(selector);
            maps.conditionRegistry.delete(selector);
            bump(selector);
          }
        };
      },
      addEventHandler(event, handler) {
        const { events } = stacksOf(maps);
        let byEvent = events.get(selector);
        if (!byEvent) events.set(selector, (byEvent = new Map()));
        let stack = byEvent.get(event);
        if (!stack) byEvent.set(event, (stack = []));
        stack.push(handler);
        let handlers = maps.callbackRegistry.get(selector);
        if (!handlers) maps.callbackRegistry.set(selector, (handlers = new Map()));
        handlers.set(event, handler);
        const own = stack;
        const ownEvents = byEvent;
        return () => {
          const emptied = removeFrom(own, handler);
          const registered = maps.callbackRegistry.get(selector);
          if (!emptied) {
            registered?.set(event, own[own.length - 1]);
            return;
          }
          ownEvents.delete(event);
          registered?.delete(event);
          if (registered?.size === 0) maps.callbackRegistry.delete(selector);
          if (ownEvents.size === 0) events.delete(selector);
        };
      },
      addLifecycleHook(hook, value) {
        const { hooks } = stacksOf(maps);
        let byHook = hooks.get(selector);
        if (!byHook) hooks.set(selector, (byHook = new Map()));
        let stack = byHook.get(hook);
        if (!stack) byHook.set(hook, (stack = []));
        stack.push(value);
        maps.lifecycleRegistry.set(selector, {
          ...(maps.lifecycleRegistry.get(selector) ?? {}),
          [hook]: value,
        });
        const own = stack;
        const ownHooks = byHook;
        return () => {
          const emptied = removeFrom(own, value);
          const current = { ...(maps.lifecycleRegistry.get(selector) ?? {}) };
          if (emptied) {
            ownHooks.delete(hook);
            delete current[hook];
          } else {
            (current as Record<string, unknown>)[hook] = own[own.length - 1];
          }
          if (Object.keys(current).length === 0) maps.lifecycleRegistry.delete(selector);
          else maps.lifecycleRegistry.set(selector, current);
          if (ownHooks.size === 0) hooks.delete(selector);
        };
      },
      __selector: selector,
      __overrideMaps: maps,
    })),
  };
}

/**
 * Скрыт ли узел области сейчас: принудительное значение (`setHidden`), иначе условия `hideWhen`,
 * иначе виден. Чтение реактивно — внутри `computed` / `effect` оно подписывается и на сигналы
 * условия, и на принудительное значение узла. Так же видимость узла считает рендерер.
 *
 * Функция ядра, в публичный вход она не выведена: снаружи то же чтение —
 * `schema.node(selector).isHidden()` ({@link SchemaNodeControl.isHidden}).
 *
 * @param maps - Хранилище области.
 * @param selector - Селектор узла.
 *
 * @example
 * ```typescript
 * const root = controller.scopeOf(model);
 * hideWhen(root.node('company'), () => model.customerType !== 'company');
 * isNodeHidden(root.__overrideMaps, 'company'); // true — у физлица
 * ```
 *
 * @group Schema
 */
export function isNodeHidden(maps: SchemaOverrideMaps, selector: string): boolean {
  // Версия селектора — подписка на `setHidden` / `resetHidden` и на появление условия у узла.
  void maps.versionFor(selector).value;
  const forced = maps.hiddenOverrides.get(selector) ?? null;
  if (forced != null) return forced;
  return maps.conditionRegistry.get(selector)?.() ?? false;
}

/**
 * Схема-контроллер одной сборки формы.
 *
 * @example
 * ```typescript
 * const controller = createSchemaController();
 * const root = controller.scopeOf(model);
 * root.node('mortgage').setHidden(true);
 *
 * controller.scopeOf(model.items.at(0)); // область строки — свои селекторы
 * ```
 *
 * @group Schema
 */
export function createSchemaController(): SchemaController {
  const scopes = new WeakMap<object, SchemaScope>();
  return {
    scopeOf(subModel) {
      let scope = scopes.get(subModel);
      if (!scope) {
        scope = createSchemaScope();
        scopes.set(subModel, scope);
      }
      return scope;
    },
  };
}

/**
 * Селекторы, на которые в области записаны правила, но которых нет в её скомпилированной схеме.
 * Такое правило ничего не делает — сборка и рендерер в dev предупреждают о нём.
 *
 * Ref в проверку не входит: его разрешено брать по абсолютному пути модели
 * (`phones.0.number`), а такой строки при сборке может ещё не быть.
 *
 * @param maps - Хранилище области.
 * @param compiled - Скомпилированная схема области ({@link CompiledSchema}).
 * @returns Селекторы с правилами, не найденные в схеме области.
 *
 * @example
 * ```typescript
 * const scope = controller.scopeOf(model);
 * unknownSchemaSelectors(scope.__overrideMaps, bundle.render.tree!); // ['mortgage'] — узла нет
 * ```
 *
 * @group Schema
 */
export function unknownSchemaSelectors(
  maps: SchemaOverrideMaps,
  compiled: CompiledSchema
): string[] {
  // Подформа на той же модели, что и область (`model: model.$`), делит с ней область контроллера:
  // правило к её узлу из поведения области работает, и предупреждать о нём не о чем.
  const sharing = [compiled];
  for (let i = 0; i < sharing.length; i++) {
    for (const node of sharing[i].nodes.values()) {
      const shared = compiled.model !== undefined && node.kind === 'part';
      if (shared && node.content.model === compiled.model) sharing.push(node.content);
    }
  }
  const known = (selector: string): boolean =>
    sharing.some((schema) => schema.nodes.get(selector as SchemaNodeId)?.selector === selector);
  const used = new Set<string>([
    ...maps.hiddenOverrides.keys(),
    ...maps.propsOverrides.keys(),
    ...maps.conditionRegistry.keys(),
    ...maps.callbackRegistry.keys(),
    ...maps.lifecycleRegistry.keys(),
  ]);
  return [...used].filter((selector) => !known(selector));
}

/* eslint-enable @typescript-eslint/no-explicit-any */
