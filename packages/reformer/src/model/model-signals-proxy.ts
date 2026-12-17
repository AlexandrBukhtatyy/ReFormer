/**
 * Дерево `$` — доступ к сигналам модели и резолв пути в сигнал.
 *
 * Лист отдаётся как сам {@link PathAwareSignal}; группа/массив — как контейнерный узел:
 * сигнал агрегированного значения ПЛЮС доступ к детям по имени/индексу. Лист от контейнера
 * отличает служебный ключ `__kind` (`'group'` / `'array'`), см. {@link isModelContainerSignal}.
 *
 * ## Массив — ещё и ручка значения
 *
 * Группа читается целиком, но не пишется: её значение — сумма полей. Массив — другое дело: им
 * бывает и набор под-форм, и ОДНО значение поля (мультивыбор, теги, список файлов). Поэтому узел
 * массива записываем: `model.$.tags.value = ['a']` заменяет массив целиком, и к нему привязывают
 * компонент, правило валидации и поведение — так же, как к листу. Отличить «значение, к которому
 * можно привязаться» от группы умеет {@link isValueSignal}.
 *
 * Поле `nullable` (`__kind: 'nullable'`) — тоже ручка значения: в неё пишут `null` и объект, а
 * сигналы полей группы она отдаёт, пока значение не `null`. Контейнером для обходчиков она не
 * считается — её читают целиком, как лист.
 *
 * Агрегат контейнера — со структурным шарингом (см. `ModelGroupNode.aggregate` в model-nodes):
 * запись листа пересобирает только уровни на пути к нему.
 *
 * @group Model
 * @module model/model-signals-proxy
 */

import type { ReadonlySignal, Signal } from '@preact/signals-core';
import { isSignal } from '../signals';
import type { PathAwareSignal } from './types';
import {
  type ModelContainerNode,
  type ModelNode,
  ModelGroupNode,
  ModelArrayNode,
  isIndexKey,
  leafNodeOf,
} from './model-nodes';

/* eslint-disable @typescript-eslint/no-explicit-any */

// ============================================================================
// Proxy: сигналы ($)
// ============================================================================

// Кэш узлов дерева `$` → стабильная идентичность контейнерного узла (`model.$.inner === model.$.inner`)
// и, главное, ОДИН агрегирующий `computed` на узел (иначе каждое обращение плодило бы новый).
const signalsCache = new WeakMap<ModelContainerNode, any>();

// Обратная карта: контейнерный узел дерева `$` → узел модели. По ней ручка (`model.$.<группа>`,
// `model.$.<массив>`) находит свой value-фасад без обхода по пути — см. `modelOf`. Путь для этого
// не годится: он абсолютный и меняется при перестановке строк массива, а области поведения и
// формы строк вложенные.
const nodeByContainer = new WeakMap<object, ModelContainerNode>();

/**
 * Делегат `ReadonlySignal` над агрегатом контейнерного узла. Обычный объект, а НЕ подкласс/Proxy
 * вокруг инстанса `Computed`: методы замкнуты на `agg`, поэтому receiver прокси не утекает в
 * preact как `this` (иначе его запись во внутренние поля (`this._targets = …`) ушла бы в
 * set-трап). `ReadonlySignal` — структурный интерфейс, так что совместимость по типам сохраняется;
 * метку сигнала (`brand`) делегат несёт, поэтому `isSignal` его узнаёт.
 */
function containerSignal(node: ModelContainerNode): ReadonlySignal<unknown> {
  // Снимок общий для всех читателей `.value` и делит нетронутые поддеревья с прошлыми снимками:
  // правка на месте разошлась бы с моделью. В dev он заморожен — такая правка бросает.
  const agg: ReadonlySignal<unknown> = node.aggregate();
  return {
    get value() {
      return agg.value;
    },
    peek: () => agg.peek(),
    subscribe: (fn: (value: unknown) => void) => agg.subscribe(fn),
    valueOf: () => agg.value,
    toString: () => String(agg.value),
    toJSON: () => agg.value,
    brand: agg.brand,
  } as ReadonlySignal<unknown>;
}

/**
 * Узел дерева `$`: лист → сам {@link PathAwareSignal}, группа/массив/поле `nullable` →
 * контейнерный узел — {@link ReadonlySignal} агрегированного значения ПЛЮС доступ к детям по
 * имени/индексу.
 *
 * Узел массива вдобавок принимает запись `.value` — замену массива целиком (см. шапку модуля),
 * поле `nullable` — запись `null` или объекта. Любая другая запись в контейнер — ошибка: свойство,
 * молча осевшее на прокси, выглядело бы как удачная запись, а модель осталась бы прежней.
 *
 * Порядок разрешения ключа: служебные `__path`/`__kind` → ребёнок → свойство сигнала. Дети идут
 * раньше свойств сигнала — тот же приоритет, что у {@link makeFormModel} (поле формы затеняет метод
 * API). Поэтому имена `value`/`peek`/`subscribe`/`valueOf`/`toString`/`toJSON`/`brand`
 * зарезервированы: одноимённое поле затеняет свойство сигнала (`subscribe` при этом продолжает
 * работать — он замкнут на агрегат), и в dev о нём предупреждает создание группы
 * (`isReservedFieldName` в model-nodes).
 *
 * Дети поля `nullable` — поля его текущей группы: пока значение `null`, детей нет. Чтение ребёнка
 * подписывает на смену группы, поэтому `computed` над `model.$.user.name` переходит на сигнал
 * новой группы.
 *
 * `has`/`ownKeys` намеренно НЕ показывают свойства сигнала — ровно как `__path`, доступный через
 * `get`, но невидимый для `in`/`Object.keys`. Так `Object.keys(model.$.<group>)` остаётся списком
 * полей, а потребители, перечисляющие модель, не видят служебных ключей.
 */
export function signalsProxy(node: ModelNode): any {
  if (node.kind === 'leaf') return node.signal;
  const cached = signalsCache.get(node);
  if (cached) return cached;

  const api = containerSignal(node);
  const isArray = node.kind === 'array';
  /** Поля группы узла: у поля `nullable` — его текущей группы. */
  const fields = (): ReadonlyMap<string, ModelNode> | undefined =>
    node.kind === 'group'
      ? node.children
      : node.kind === 'nullable'
        ? node.group.value?.children
        : undefined;
  const childAt = (key: string): ModelNode | undefined =>
    isArray
      ? isIndexKey(key)
        ? (node as ModelArrayNode).items.value[Number(key)]
        : undefined
      : fields()?.get(key);

  // `length` массива — неперечислимый геттер, как у массива: `Object.keys` отдаёт индексы.
  const target = isArray
    ? Object.defineProperty({}, 'length', {
        get: (): number => (node as ModelArrayNode).items.value.length,
        enumerable: false,
        configurable: true,
      })
    : {};

  const proxy = new Proxy(target, {
    get: (t, key, recv) => {
      if (key === '__path') return node.path;
      if (key === '__kind') return node.kind;
      if (typeof key !== 'string') return Reflect.get(api, key, api);
      const child = childAt(key);
      if (child) return signalsProxy(child);
      // `length` массива — реактивный геттер на target; у группы такого ключа нет.
      if (isArray && Object.prototype.hasOwnProperty.call(t, key)) return Reflect.get(t, key, recv);
      return Reflect.get(api, key, api);
    },
    set: (_t, key, value) => {
      if (node.kind !== 'group' && key === 'value') {
        node.set(value);
        return true;
      }
      const at = node.path === '' ? 'model.$' : `model.$.${node.path}`;
      throw new TypeError(
        `[@reformer/core] ${at}: запись в «${String(key)}» ` +
          (isArray
            ? 'узла-массива невозможна — массив заменяется целиком через .value, ' +
              'а элемент правится своим сигналом (model.$.<массив>[i].value)'
            : node.kind === 'group'
              ? 'узла-группы невозможна — группа читается целиком, а пишется по полям ' +
                '(model.$.<поле>.value) либо через model.patch(...)'
              : 'поля «группа или null» невозможна — значение пишется целиком через .value, ' +
                'а поле группы — своим сигналом (model.$.<поле>.<имя>.value)')
      );
    },
    has: (t, key) =>
      typeof key === 'string' &&
      (childAt(key) !== undefined || (isArray && Object.prototype.hasOwnProperty.call(t, key))),
    ownKeys: () =>
      isArray
        ? [...(node as ModelArrayNode).items.value.keys()].map(String).concat('length')
        : [...(fields()?.keys() ?? [])],
    getOwnPropertyDescriptor: (t, key) => {
      if (typeof key === 'string' && childAt(key)) return { enumerable: true, configurable: true };
      return isArray ? Reflect.getOwnPropertyDescriptor(t, key) : undefined;
    },
  });

  signalsCache.set(node, proxy);
  nodeByContainer.set(proxy, node);
  // Пометку производного массива и поля `nullable` несёт ручка: по ней узел узнаёт, что он
  // производный.
  if (node.kind !== 'group') node.handle = proxy;
  return proxy;
}

/**
 * Узел модели за контейнерной ручкой дерева `$` (группа, массив, поле `nullable`). Для листа и
 * для всего, что ручкой не является, — `undefined`.
 *
 * @internal
 */
export function containerNodeOf(handle: unknown): ModelContainerNode | undefined {
  if (handle == null || typeof handle !== 'object') return undefined;
  return nodeByContainer.get(handle);
}

/**
 * Узел модели за ручкой: сигнал листа либо контейнер дерева `$`. Для всего остального — `undefined`.
 *
 * @internal
 */
export function modelNodeOf(handle: object): ModelNode | undefined {
  return leafNodeOf(handle) ?? nodeByContainer.get(handle);
}

/**
 * Узел дерева `model.$` — контейнер (группа/массив), а не лист?
 *
 * Контейнерный узел структурно совместим с `ReadonlySignal` (`peek`/`value`/`subscribe`), поэтому
 * duck-typing «есть `peek` ⇒ это лист» на нём даёт ложное срабатывание. Этот guard — надёжный
 * способ различить: обходчикам дерева нужно спускаться в контейнер, а не читать его целиком.
 *
 * @group Model
 * @example
 * ```typescript
 * const isLeaf = (v: unknown) => isSignalLike(v) && !isModelContainerSignal(v);
 * ```
 */
export function isModelContainerSignal(value: unknown): boolean {
  if (value == null || typeof value !== 'object') return false;
  const kind = (value as { __kind?: unknown }).__kind;
  return kind === 'group' || kind === 'array';
}

/** Узел-массив дерева `model.$` — ручка значения массива целиком. */
export function isModelArraySignal(value: unknown): boolean {
  if (value == null || typeof value !== 'object') return false;
  return (value as { __kind?: unknown }).__kind === 'array';
}

/**
 * «Ручка значения», к которой можно привязать поле: лист (сигнал, не контейнер) либо узел-массив
 * дерева `model.$` (значение — массив целиком, `.value` читается и пишется).
 *
 * Группа сюда не входит: она читается целиком, но не пишется и полем не бывает. Этой проверкой
 * `createForm` и рендереры отличают узел-поле схемы (`{ model, component }`) от контейнера.
 *
 * @group Model
 * @example
 * ```typescript
 * const model = createModel({ name: '', tags: [] as string[], address: { city: '' } });
 * isValueSignal(model.$.name);    // true — лист
 * isValueSignal(model.$.tags);    // true — массив как значение
 * isValueSignal(model.$.address); // false — группа
 * ```
 */
export function isValueSignal(value: unknown): value is Signal<unknown> {
  return isModelArraySignal(value) || (isSignal(value) && !isModelContainerSignal(value));
}

// ============================================================================
// signalAt: путь → сигнал
// ============================================================================

export function resolveSignalAt(
  root: ModelGroupNode,
  path: string
): PathAwareSignal<unknown> | undefined {
  if (!path) return undefined;
  // Поле верхнего уровня — без разбора пути.
  if (path.indexOf('.') === -1) return handleOf(root.children.get(path));
  let node: ModelNode | undefined = root;
  for (const seg of path.split('.')) {
    if (!node) return undefined;
    if (node.kind === 'group') node = node.children.get(seg);
    else if (node.kind === 'array') node = node.items.peek()[Number(seg)];
    // Поле `nullable` — поля его группы; пока значение `null`, их нет.
    else if (node.kind === 'nullable') node = node.group.peek()?.children.get(seg);
    else return undefined;
  }
  return handleOf(node);
}

/**
 * Ручка значения узла: сигнал листа, массив целиком либо поле `nullable` целиком. Группа ручкой
 * значения не является.
 */
function handleOf(node: ModelNode | undefined): PathAwareSignal<unknown> | undefined {
  if (!node || node.kind === 'group') return undefined;
  // Массив и поле `nullable` — тоже ручки значения: путь к ним резолвится так же, как к листу.
  return node.kind === 'leaf' ? node.signal : (signalsProxy(node) as PathAwareSignal<unknown>);
}

/* eslint-enable @typescript-eslint/no-explicit-any */
