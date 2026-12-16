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
 * @group Model
 * @module model/model-signals-proxy
 */

import { computed, type ReadonlySignal, type Signal } from '@preact/signals-core';
import { isSignal } from '../signals';
import type { PathAwareSignal } from './types';
import {
  type ModelNode,
  ModelGroupNode,
  ModelArrayNode,
  isIndexKey,
  leafNodeOf,
} from './model-nodes';
import { canReadNodeEnvironment } from '../runtime-environment';

/* eslint-disable @typescript-eslint/no-explicit-any */

// ============================================================================
// Proxy: сигналы ($)
// ============================================================================

// Кэш узлов дерева `$` → стабильная идентичность контейнерного узла (`model.$.inner === model.$.inner`)
// и, главное, ОДИН агрегирующий `computed` на узел (иначе каждое обращение плодило бы новый).
const signalsCache = new WeakMap<ModelGroupNode | ModelArrayNode, any>();

// Обратная карта: контейнерный узел дерева `$` → узел модели. По ней ручка (`model.$.<группа>`,
// `model.$.<массив>`) находит свой value-фасад без обхода по пути — см. `modelOf`. Путь для этого
// не годится: он абсолютный и меняется при перестановке строк массива, а области поведения и
// формы строк вложенные.
const nodeByContainer = new WeakMap<object, ModelGroupNode | ModelArrayNode>();

/**
 * Делегат `ReadonlySignal` над агрегатом контейнерного узла. Обычный объект, а НЕ подкласс/Proxy
 * вокруг инстанса `Computed`: методы замкнуты на `agg`, поэтому receiver прокси не утекает в
 * preact как `this` (иначе его запись во внутренние поля (`this._targets = …`) ушла бы в
 * set-трап). `ReadonlySignal` — структурный интерфейс, так что совместимость по типам сохраняется;
 * метку сигнала (`brand`) делегат несёт, поэтому `isSignal` его узнаёт.
 */
function containerSignal(node: ModelGroupNode | ModelArrayNode): ReadonlySignal<unknown> {
  // Снимок общий для всех читателей `.value` до следующего изменения: правка на месте разошлась
  // бы с моделью. В dev он заморожен — такая правка бросает.
  const agg = computed(() =>
    /* @__PURE__ */ canReadNodeEnvironment() && process.env.NODE_ENV !== 'production'
      ? freezeSnapshot(node.read(), node)
      : node.read()
  );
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
 * Заморозить уровни снимка, построенные узлами-контейнерами. Значения листьев (объекты, даты,
 * файлы) не трогаются — они принадлежат модели, а не снимку.
 */
function freezeSnapshot(value: unknown, node: ModelNode): unknown {
  if (node.kind === 'leaf' || value === null || typeof value !== 'object') return value;
  const record = value as Record<string, unknown>;
  if (node.kind === 'group') {
    for (const [key, child] of node.children) freezeSnapshot(record[key], child);
  } else {
    node.items.peek().forEach((child, i) => freezeSnapshot(record[i], child));
  }
  return Object.freeze(value);
}

/**
 * Узел дерева `$`: лист → сам {@link PathAwareSignal}, группа/массив → контейнерный узел —
 * {@link ReadonlySignal} агрегированного значения ПЛЮС доступ к детям по имени/индексу.
 *
 * Узел массива вдобавок принимает запись `.value` — замену массива целиком (см. шапку модуля).
 * Любая другая запись в контейнер — ошибка: свойство, молча осевшее на прокси, выглядело бы как
 * удачная запись, а модель осталась бы прежней.
 *
 * Порядок разрешения ключа: служебные `__path`/`__kind` → ребёнок → свойство сигнала. Дети идут
 * раньше свойств сигнала — тот же приоритет, что у {@link makeFormModel} (поле формы затеняет метод
 * API). Поэтому имена `value`/`peek`/`subscribe`/`valueOf`/`toString`/`toJSON`/`brand`
 * зарезервированы: одноимённое поле затеняет свойство сигнала (`subscribe` при этом продолжает
 * работать — он замкнут на агрегат), и в dev о нём предупреждает создание группы
 * (`isReservedFieldName` в model-nodes).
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
  const isGroup = node.kind === 'group';
  const childAt = (key: string): ModelNode | undefined =>
    isGroup
      ? (node as ModelGroupNode).children.get(key)
      : isIndexKey(key)
        ? (node as ModelArrayNode).items.value[Number(key)]
        : undefined;

  // `length` массива — неперечислимый геттер, как у массива: `Object.keys` отдаёт индексы.
  const target = isGroup
    ? {}
    : Object.defineProperty({}, 'length', {
        get: (): number => (node as ModelArrayNode).items.value.length,
        enumerable: false,
        configurable: true,
      });

  const proxy = new Proxy(target, {
    get: (t, key, recv) => {
      if (key === '__path') return node.path;
      if (key === '__kind') return node.kind;
      if (typeof key !== 'string') return Reflect.get(api, key, api);
      const child = childAt(key);
      if (child) return signalsProxy(child);
      // `length` массива — реактивный геттер на target; у группы такого ключа нет.
      if (!isGroup && Object.prototype.hasOwnProperty.call(t, key))
        return Reflect.get(t, key, recv);
      return Reflect.get(api, key, api);
    },
    set: (_t, key, value) => {
      if (!isGroup && key === 'value') {
        (node as ModelArrayNode).set(value);
        return true;
      }
      const at = node.path === '' ? 'model.$' : `model.$.${node.path}`;
      throw new TypeError(
        `[@reformer/core] ${at}: запись в «${String(key)}» ` +
          (isGroup
            ? 'узла-группы невозможна — группа читается целиком, а пишется по полям ' +
              '(model.$.<поле>.value) либо через model.patch(...)'
            : 'узла-массива невозможна — массив заменяется целиком через .value, ' +
              'а элемент правится своим сигналом (model.$.<массив>[i].value)')
      );
    },
    has: (t, key) =>
      typeof key === 'string' &&
      (childAt(key) !== undefined || (!isGroup && Object.prototype.hasOwnProperty.call(t, key))),
    ownKeys: () =>
      isGroup
        ? [...(node as ModelGroupNode).children.keys()]
        : [...(node as ModelArrayNode).items.value.keys()].map(String).concat('length'),
    getOwnPropertyDescriptor: (t, key) => {
      if (typeof key === 'string' && childAt(key)) return { enumerable: true, configurable: true };
      return isGroup ? undefined : Reflect.getOwnPropertyDescriptor(t, key);
    },
  });

  signalsCache.set(node, proxy);
  nodeByContainer.set(proxy, node);
  // Пометку производного массива несёт его ручка: по ней узел узнаёт, что он производный.
  if (!isGroup) (node as ModelArrayNode).handle = proxy;
  return proxy;
}

/**
 * Узел модели за контейнерной ручкой дерева `$` (группа или массив). Для листа и для всего, что
 * ручкой не является, — `undefined`.
 *
 * @internal
 */
export function containerNodeOf(handle: unknown): ModelGroupNode | ModelArrayNode | undefined {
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
    else return undefined;
  }
  return handleOf(node);
}

/** Ручка значения узла: сигнал листа либо массив целиком. Группа ручкой значения не является. */
function handleOf(node: ModelNode | undefined): PathAwareSignal<unknown> | undefined {
  if (!node) return undefined;
  if (node.kind === 'leaf') return node.signal;
  // Массив — тоже ручка значения: путь к нему резолвится так же, как к листу. Группа — нет.
  return node.kind === 'array' ? (signalsProxy(node) as PathAwareSignal<unknown>) : undefined;
}

/* eslint-enable @typescript-eslint/no-explicit-any */
