/**
 * Value-фасад модели: `model.email`, `model.profile.name`, `model.tags.at(0)`.
 *
 * Объектная группа промоутится в под-модель {@link makeFormModel} (value-доступ + `.$` + API),
 * массив — в прокси с мутациями и обходом, лист — в реактивное чтение значения. Идентичность
 * фасадов стабильна (`facadeCache`), поэтому `model.profile.$.name === model.$.profile.name`
 * и `arr[i] === arr.at(i)` — на это опираются per-item формы и ключи в рендере.
 *
 * @group Model
 * @module model/model-value-proxy
 */

import type { ReadonlySignal } from '@preact/signals-core';
import { isSignal } from '../signals';
import { canReadNodeEnvironment } from '../runtime-environment';
import {
  type ModelNode,
  ModelGroupNode,
  ModelArrayNode,
  MODEL_METHODS,
  blankFrom,
  modelPath,
  isIndexKey,
  leafOfSignal,
} from './model-nodes';
import {
  signalsProxy,
  resolveSignalAt,
  containerNodeOf,
  isModelArraySignal,
  isModelContainerSignal,
} from './model-signals-proxy';
import type { FormModel, ModelArray } from './types';

/* eslint-disable @typescript-eslint/no-explicit-any */

// ============================================================================
// Proxy: value-доступ
// ============================================================================

/**
 * Value-фасад узла модели: объектная группа → под-модель {@link makeFormModel} (value-доступ + `.$` + API),
 * массив → {@link arrayValueProxy}, лист → значение (реактивное чтение). Единая точка value-доступа —
 * и для полей корня/групп (`model.personalData`), и для обхода массива (`at`/`map`/`forEach`/индекс/итератор):
 * объектные узлы всюду единообразно промоутятся в {@link FormModel} со стабильной идентичностью (facadeCache),
 * поэтому `model.personalData.$.lastName === model.$.personalData.lastName` и `arr[i] === arr.at(i)`.
 *
 * Поле `nullable` — значение, как у листа: `null` либо снимок группы из её агрегата (тип поля —
 * `T | null`, а не под-модель). Под-модель группы — `modelOf(model.$.<поле>)`.
 */
function nodeValue(node: ModelNode | undefined): unknown {
  if (!node) return undefined;
  if (node.kind === 'group') return makeFormModel(node);
  if (node.kind === 'array') return arrayValueProxy(node);
  if (node.kind === 'nullable') return node.aggregate().value;
  return node.read(); // лист — реактивное чтение (подписка в effect/computed)
}

/**
 * Метка фасада модели — под-модели и массива: `Symbol.for`, поэтому её видит и другая копия ядра.
 * Фасад с меткой, которого нет в реестрах этой копии, создан другой копией (`model/foreign-model`).
 *
 * @internal
 */
export const MODEL_MARK: unique symbol = Symbol.for('reformer.model') as never;

// Кэш фасадов массивов → стабильная идентичность (`model.items === model.items`). На неё опираются
// узел массива формы (ключ эффекта синхронизации), рендерер (зависимость хуков) и привязка по
// идентичности — без кэша каждое обращение к массиву отдавало бы новый прокси.
const arrayFacadeCache = new WeakMap<ModelArrayNode, any>();

// Обратный поиск: фасад массива → узел модели. По нему фасад находит свою ручку `$` (`signalsOf`).
const arrayByFacade = new WeakMap<object, ModelArrayNode>();

function arrayValueProxy(arr: ModelArrayNode): any {
  const cached = arrayFacadeCache.get(arr);
  if (cached) return cached;
  const api = {
    get length(): number {
      return arr.items.value.length;
    },
    push: (v?: unknown) => arr.push(v),
    insertAt: (i: number, v?: unknown) => arr.insertAt(i, v),
    removeAt: (i: number) => arr.removeAt(i),
    move: (f: number, t: number) => arr.move(f, t),
    swap: (a: number, b: number) => arr.swap(a, b),
    clear: () => arr.clear(),
    at: (i: number) => nodeValue(arr.items.value[i]),
    map: (fn: (item: unknown, i: number) => unknown) =>
      arr.items.value.map((n, i) => fn(nodeValue(n), i)),
    forEach: (fn: (item: unknown, i: number) => void) =>
      arr.items.value.forEach((n, i) => fn(nodeValue(n), i)),
    toArray: () => arr.peek(),
    toJSON: () => arr.peek(),
    [MODEL_MARK]: true,
    [Symbol.iterator]: function* () {
      // Длина — на начало обхода: `push` дописывает в тот же массив узлов, и строка, добавленная
      // в теле цикла, в обход не попадает — как у `forEach` и `map`.
      const list = arr.items.value;
      for (let i = 0, length = list.length; i < length; i++) yield nodeValue(list[i]);
    },
  };
  const proxy = new Proxy(api, {
    get: (target, key, recv) => {
      if (key === '__path') return arr.path;
      if (typeof key === 'string' && isIndexKey(key))
        return nodeValue(arr.items.value[Number(key)]);
      return Reflect.get(target, key, recv);
    },
    has: (target, key) => {
      if (typeof key === 'string' && isIndexKey(key)) return Number(key) < arr.items.value.length;
      return Reflect.has(target, key);
    },
    // Перечисляются данные, как у массива: индексы и неперечислимый `length`, а не методы API.
    ownKeys: () => [...arr.items.value.keys()].map(String).concat('length'),
    getOwnPropertyDescriptor: (target, key) => {
      if (key === 'length') {
        return { ...Reflect.getOwnPropertyDescriptor(target, key), enumerable: false };
      }
      if (typeof key === 'string' && isIndexKey(key) && Number(key) < arr.items.value.length) {
        return {
          enumerable: true,
          configurable: true,
          writable: true,
          value: nodeValue(arr.items.value[Number(key)]),
        };
      }
      return undefined;
    },
    set: (_target, key, value) => {
      if (typeof key === 'string' && isIndexKey(key)) {
        const item = arr.items.peek()[Number(key)];
        if (item) {
          item.set(value);
          return true;
        }
        throw new TypeError(
          `[@reformer/core] ${modelPath(arr.path)}[${key}]: элемента нет — добавляйте через ` +
            'push(…) / insertAt(…).'
        );
      }
      throw new TypeError(
        `[@reformer/core] ${modelPath(arr.path)}: запись в «${String(key)}» невозможна — элементы пишутся по ` +
          'индексу или через push / insertAt / removeAt / move / swap / clear.'
      );
    },
  });
  arrayFacadeCache.set(arr, proxy);
  arrayByFacade.set(proxy, arr);
  return proxy;
}
// ============================================================================
// Фасад FormModel
// ============================================================================

const toStringOf = (): string => '[object Object]';

// Кэш фасадов по ModelGroupNode → стабильная идентичность под-модели (для per-item форм/ключей в рендере).
const facadeCache = new WeakMap<ModelGroupNode, any>();

// Обратный поиск: фасад FormModel → корневой ModelGroupNode. Нужен для обхода листьев модели
// (`eachLeafSignal`) без публичного доступа к внутреннему дереву.
export const rootByFacade = new WeakMap<object, ModelGroupNode>();

// Члены API модели, которые зовёт само ядро (сборка и сброс формы, проверка, отправка), — через
// узел группы, а не по имени на фасаде: поле с именем из API (`$`, `get`, `captureInitial`)
// главнее одноимённого члена фасада и затеняет его. Фасад другой копии ядра узла здесь не имеет —
// у него берётся его собственный член API.

/** Ручка `model.$` модели или под-модели в обход фасада. @internal */
export function handleOfModel(model: object): any {
  const group = rootByFacade.get(model);
  return group ? signalsProxy(group) : (model as { $: unknown }).$;
}

/** Снимок значений модели (`model.get()`) в обход фасада. @internal */
export function snapshotOfModel(model: object): unknown {
  const group = rootByFacade.get(model);
  return group ? group.peek() : (model as { get(): unknown }).get();
}

/** Новая точка отсчёта модели (`model.captureInitial()`) в обход фасада. @internal */
export function captureModelInitial(model: object): void {
  (rootByFacade.get(model) ?? (model as { captureInitial(): void })).captureInitial();
}

export function makeFormModel(group: ModelGroupNode): any {
  const cached = facadeCache.get(group);
  if (cached) return cached;
  const api: Record<string, unknown> = {
    $: signalsProxy(group),
    get: () => group.peek(),
    set: (v: Record<string, unknown>) => group.set(v),
    patch: (v: Record<string, unknown>) => group.patch(v),
    isDirty: () => group.dirty(),
    reset: () => group.resetToInitial(),
    captureInitial: () => group.captureInitial(),
    signalAt: (path: string) => resolveSignalAt(group, path),
  };
  const proxy = new Proxy(
    {},
    {
      get: (_t, key) => {
        // Путь группы читаем и на под-модели (не enumerable — см. ownKeys ниже).
        if (key === '__path') return group.path;
        if (typeof key !== 'string') return key === MODEL_MARK || undefined;
        // Поле главнее одноимённого метода API и затеняет его; в dev о таком поле предупреждает
        // создание группы (см. `isReservedFieldName` в model-nodes).
        const child = group.children.get(key);
        if (child) return nodeValue(child);
        if (MODEL_METHODS.has(key)) return api[key];
        // Приведение к строке (`String(model)`, шаблонная строка) — как у обычного объекта.
        if (key === 'toString') return toStringOf;
        return undefined;
      },
      set: (_t, key, val) => {
        const child = typeof key === 'string' ? group.children.get(key) : undefined;
        if (child) {
          child.set(val);
          return true;
        }
        // Бросаем сами: `return false` — TypeError движка без пояснения в строгом режиме и молча
        // потерянная запись в нестрогом.
        throw new TypeError(
          `[@reformer/core] ${modelPath(group.path)}: поля «${String(key)}» в модели нет — запись невозможна. ` +
            'Состав полей задаёт начальное значение модели' +
            (typeof key === 'string' && MODEL_METHODS.has(key)
              ? `; «${key}» — метод API модели.`
              : '.')
        );
      },
      has: (_t, key) =>
        typeof key === 'string' && (group.children.has(key) || MODEL_METHODS.has(key)),
      ownKeys: () => [...group.children.keys()],
      getOwnPropertyDescriptor: (_t, key) =>
        typeof key === 'string' && group.children.has(key)
          ? { enumerable: true, configurable: true }
          : undefined,
    }
  );
  facadeCache.set(group, proxy);
  rootByFacade.set(proxy, group);
  return proxy;
}

// ============================================================================
// Ручка `$` ↔ value-фасад
// ============================================================================

/**
 * Value-фасад для ручки {@link modelOf}: массив → {@link ModelArray}, объект → под-модель
 * {@link FormModel}.
 *
 * @group Model
 */
export type ModelOf<V> =
  NonNullable<V> extends ReadonlyArray<infer U> ? ModelArray<U> : FormModel<NonNullable<V>>;

/**
 * Value-фасад по ручке дерева `model.$`: группа → под-модель {@link FormModel}, массив →
 * {@link ModelArray}. Обратная операция к `model.$`: `modelOf(model.$.address) === model.address`.
 *
 * Ручка находит фасад по ИДЕНТИЧНОСТИ, а не по пути. Путь для этого не годится: он абсолютный
 * (`items.0.phones`) и меняется при перестановке строк, а области поведения и формы строк
 * вложенные — поиск по пути от под-модели строки ничего не находит.
 *
 * Лист ручкой контейнера не является — функция бросает. В частности, группа или массив,
 * созданные из начального `null`, в модели — лист: вид узла фиксируется при создании. Поле,
 * объявленное через `nullable`, отдаёт под-модель своей группы, пока значение не `null`; при
 * `null` функция бросает. После записи `null` и нового объекта группа другая — и под-модель тоже.
 *
 * @typeParam V - Значение, которое хранит ручка (выводится из `peek()`).
 * @param handle - Узел-группа или узел-массив дерева `model.$`.
 * @returns Под-модель группы либо фасад массива.
 * @throws TypeError если `handle` — лист или не ручка модели.
 *
 * @example
 * ```typescript
 * const model = createModel({ address: { city: '' }, phones: [{ number: '' }] });
 *
 * modelOf(model.$.address).city = 'Казань'; // под-модель: чтение, запись, get/set/patch
 * modelOf(model.$.phones).push({ number: '+7' }); // фасад массива: мутации и обход
 * modelOf(model.$.phones[0]).number; // строка массива — тоже группа
 * ```
 *
 * @group Model
 */
export function modelOf<V extends object | null | undefined>(handle: { peek(): V }): ModelOf<V> {
  const node = containerNodeOf(handle);
  if (!node) {
    const path = (handle as { __path?: unknown } | null)?.__path;
    const at = typeof path === 'string' && path !== '' ? ` «${path}»` : '';
    if (!isSignal(handle) || isModelContainerSignal(handle)) {
      throw new TypeError(
        '[@reformer/core] modelOf: ожидалась ручка группы или массива из дерева model.$ ' +
          '(например, model.$.address или model.$.items).'
      );
    }
    let message = `[@reformer/core] modelOf: ручка${at} — лист, у него нет под-модели.`;
    // Подсказка — сообщение разработчику: в production ошибка без неё.
    if (/* @__PURE__ */ canReadNodeEnvironment() && process.env.NODE_ENV !== 'production') {
      message +=
        ' Группа или массив, созданные из начального null, в модели тоже лист: задайте ' +
        'начальное значение объектом или массивом, а поле, которое бывает null, объявите через ' +
        'nullable(blank).';
    }
    throw new TypeError(message);
  }
  if (node.kind === 'array') return arrayValueProxy(node) as ModelOf<V>;
  const group = node.kind === 'group' ? node : node.group.value;
  if (group === null) {
    throw new TypeError(
      `[@reformer/core] modelOf: значение ${modelPath(node.path)} — null, под-модели нет.`
    );
  }
  return makeFormModel(group) as ModelOf<V>;
}

/**
 * Ручка `$` по value-фасаду: под-модель → её `model.$`, фасад массива → узел-массив дерева `$`.
 * Для всего остального — `undefined`.
 *
 * @internal
 */
function signalsOf(facade: unknown): object | undefined {
  if (facade == null || typeof facade !== 'object') return undefined;
  const array = arrayByFacade.get(facade);
  if (array) return signalsProxy(array);
  const group = rootByFacade.get(facade);
  return group ? signalsProxy(group) : undefined;
}

/**
 * Ручка массива по привязке: сама ручка `model.$.<массив>` либо value-фасад `model.<массив>`.
 * Для всего остального — `undefined`.
 *
 * @internal
 */
export function arrayHandleOf(binding: unknown): object | undefined {
  if (isModelArraySignal(binding)) return binding as object;
  const handle = signalsOf(binding);
  return isModelArraySignal(handle) ? handle : undefined;
}

/**
 * Ручка группы по привязке: `model.$.<группа>` либо под-модель `model.<группа>`. Для всего
 * остального — `undefined`.
 *
 * @internal
 */
export function groupHandleOf(binding: unknown): object | undefined {
  const handle = isModelContainerSignal(binding) ? (binding as object) : signalsOf(binding);
  return handle !== undefined && !isModelArraySignal(handle) ? handle : undefined;
}

/**
 * Запасной шаблон нового элемента массива — от того, кто строит модель извне: сборка формы
 * передаёт сюда `initialValue` узла-массива. Действует, только если модель своего шаблона не
 * объявила (`arrayOf`): так живут формы, чья модель строится из данных без кода. Что это узел
 * схемы, модель не знает.
 *
 * @internal
 */
export function provideArrayBlank(handle: unknown, initialValue: unknown): void {
  const node = containerNodeOf(handle);
  if (node?.kind === 'array') node.provideBlank(blankFrom(initialValue));
}

/**
 * Value-фасад модели (под-модель или фасад массива), а не обычный объект?
 *
 * Обходчикам чужих деревьев, в которых могут лежать фасады модели, в фасад спускаться нельзя:
 * чтение его ключей — это реактивное чтение значений модели.
 *
 * @internal
 */
/**
 * Точка отсчёта модели по ручке, к которой привязана нода формы: сигналу листа или фасаду
 * массива. К ней сброс формы (`form.reset()`) возвращает ноду — к тому же, к чему `model.reset()`
 * возвращает модель: последний `captureInitial` либо значение создания модели.
 *
 * `undefined` — ручка не из модели (нода над собственным сигналом): сбрасывать её не к чему,
 * кроме значения, с которым она создана. @internal
 */
export function referenceOf(handle: unknown): { readonly value: unknown } | undefined {
  if (typeof handle !== 'object' || handle === null) return undefined;
  const array = arrayByFacade.get(handle);
  if (array !== undefined) return { value: array.reference() };
  // Поле над `nullable` целиком привязано к его ручке `$`.
  const container = containerNodeOf(handle);
  if (container?.kind === 'nullable') return { value: container.reference() };
  const leaf = leafOfSignal(handle);
  return leaf === undefined ? undefined : { value: leaf.reference() };
}

/**
 * Производный ли массив за фасадом — цель `computeFrom` или поле с `markDerived(model.$.<массив>)`.
 * Его, как и производный лист, не пишут запись значений группы формы и сброс без значения. Не
 * фасад массива модели — `false`.
 *
 * @internal
 */
export function isDerivedArray(facade: unknown): boolean {
  return arrayByFacade.get(facade as object)?.derived() === true;
}

/**
 * Путь в модели как сигнал — по ручке `$` (лист, группа, массив) либо value-фасаду (под-модель,
 * массив). У строки массива и её полей путь меняется вместе с индексом строки: после
 * `removeAt(0)` поле прежней второй строки — `items.0.name`. Не ручка модели — `undefined`.
 *
 * @internal
 */
export function livePathOf(binding: unknown): ReadonlySignal<string> | undefined {
  if (binding == null || typeof binding !== 'object') return undefined;
  const leaf = leafOfSignal(binding);
  if (leaf !== undefined) return leaf.livePath();
  return (containerNodeOf(binding) ?? containerNodeOf(signalsOf(binding)))?.livePath();
}

export function isModelFacade(value: unknown): boolean {
  if (value == null || typeof value !== 'object') return false;
  return arrayByFacade.has(value) || rootByFacade.has(value);
}

/* eslint-enable @typescript-eslint/no-explicit-any */
