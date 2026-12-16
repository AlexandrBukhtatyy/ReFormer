/**
 * Внутреннее дерево узлов модели: значения, начальный снимок, dirty/reset.
 *
 * `ModelLeafNode`/`ModelGroupNode`/`ModelArrayNode` держат ТОЛЬКО значение (сигнал `@preact/signals-core` плюс
 * снимок `initial`). Это НЕ узлы формы: тёзки из `form/nodes/` несут touched/dirty/status/issues
 * и строятся поверх этих сигналов. Наружу дерево не отдаётся — доступ идёт через прокси
 * (`model-value-proxy` — значения, `model-signals-proxy` — `$`-сигналы).
 *
 * @group Model
 * @module model/model-nodes
 */

import { batch, computed, signal, type ReadonlySignal, type Signal } from '@preact/signals-core';
import type { ArrayOfOptions, Opaque, PathAwareSignal } from './types';
import { isDerived } from './derived-registry';
import { stampCoreRuntime } from '../runtime-realm';
import { canReadNodeEnvironment } from '../runtime-environment';

// Штамп копии ядра в общий слот страницы. Модуль входит в общий чанк рантайма — его грузит любой
// сабпат с состоянием модели, поэтому копия штампуется один раз; вторая копия ядра на странице
// даёт предупреждение в разработке, а guard `@reformer/form-registry/guard` видит обе.
stampCoreRuntime();

// ============================================================================
// Утилиты
// ============================================================================

/** Тег встроенного объекта: `[object Map]`, `[object Date]`, … */
const tagOf = (v: object): string => Object.prototype.toString.call(v);

/**
 * Встроенные объекты-значения, которые модель держит целиком в листе, а не разбирает на поля.
 * Распознаются по тегу, а не через `instanceof`: так узнаётся и объект из другого realm (iframe
 * превью), у которого свои конструкторы `Map` и `Date`.
 */
const VALUE_TAGS = new Set([
  '[object Date]',
  '[object Map]',
  '[object Set]',
  '[object WeakMap]',
  '[object WeakSet]',
  '[object RegExp]',
  '[object Promise]',
  '[object ArrayBuffer]',
  '[object SharedArrayBuffer]',
]);

const isDate = (v: unknown): v is Date =>
  v instanceof Date || (typeof v === 'object' && v !== null && tagOf(v) === '[object Date]');
const isMap = (v: object): v is Map<unknown, unknown> => tagOf(v) === '[object Map]';
const isSet = (v: object): v is Set<unknown> => tagOf(v) === '[object Set]';

/** Пометка `nullable`: шаблон группы и значение поля. */
interface NullableMark {
  readonly blank: Blank | undefined;
  readonly value: unknown;
}

/**
 * Объекты, которые модель не разбирает на поля: значения {@link opaque} (→ `true`) и пометки
 * {@link nullable}. Слабая карта, а не свойство на объекте: значение `opaque` — чужой объект
 * (`URL`, экземпляр класса), он бывает заморожен, а метка на нём была бы видна в `Object.keys`
 * и JSON.
 */
const special = new WeakMap<object, NullableMark | true>();

/**
 * Заводились ли пометки `opaque` и `nullable`. Пока нет, сборка узла не читает образец места в
 * шаблоне родительского массива, а сборка, копия и сравнение значений не ищут пометок: модель без
 * них не вызывает шаблон чаще, чем раньше, и не платит за поиск в слабой карте на каждый объект.
 */
let marksInUse = false;

/**
 * Значение помечено {@link opaque}. Примитив — нет: `WeakMap.get` на нём отдаёт `undefined`.
 * Экспорт — для копии снимка гидратации (`model/clone-for-hydration`). @internal
 */
export const isOpaqueValue = (value: unknown): boolean =>
  marksInUse && special.get(value as object) === true;

/**
 * Пометка {@link nullable} или `undefined`. Зовут её только там, где пометки уже заводились: при
 * сборке узла за проверкой {@link marksInUse} и в узле поля `nullable`.
 */
const nullableMarkOf = (value: unknown): NullableMark | undefined => {
  const mark = special.get(value as object);
  return mark === true ? undefined : mark;
};

/** Значение поля под пометкой {@link nullable}: сама пометка в записи означает её значение. */
const unmark = (value: unknown): unknown => {
  const mark = nullableMarkOf(value);
  return mark ? mark.value : value;
};

const isPlainObject = (v: unknown): v is Record<string, unknown> => {
  if (v === null || typeof v !== 'object') return false;
  if (Array.isArray(v) || (marksInUse && special.has(v))) return false;
  if (VALUE_TAGS.has(tagOf(v)) || ArrayBuffer.isView(v)) return false;
  if (typeof Blob !== 'undefined' && v instanceof Blob) return false;
  if (typeof File !== 'undefined' && v instanceof File) return false;
  return true;
};

/**
 * Экземпляр класса: прототип объекта — не `Object.prototype` своего realm (у того прототипа нет).
 * Модель разбирает его в группу полей, теряя прототип и методы.
 */
const isClassInstance = (v: object): boolean => {
  const proto = Object.getPrototypeOf(v) as object | null;
  return proto !== null && Object.getPrototypeOf(proto) !== null;
};

/** Прототипы, о которых уже предупредили: одно предупреждение на класс. */
const warnedClasses = new WeakSet<object>();

function warnClassInstance(value: object, path: string): void {
  const proto = Object.getPrototypeOf(value) as object;
  if (warnedClasses.has(proto)) return;
  warnedClasses.add(proto);
  const name = (proto as { constructor?: { name?: string } }).constructor?.name || 'без имени';
  console.warn(
    `[@reformer/core] ${modelPath(path)}: экземпляр класса ${name} разобран в группу полей — прототип и ` +
      'методы в модели потеряны. Передайте в модель данные (plain-объект) либо пометьте значение ' +
      'opaque(…): тогда модель хранит его листом целиком.'
  );
}

const joinPath = (base: string, key: string | number): string =>
  base === '' ? String(key) : `${base}.${key}`;

/** Путь узла так, как его пишут в коде: `model`, `model.address`. @internal */
export const modelPath = (path: string): string => (path === '' ? 'model' : `model.${path}`);

/**
 * Сообщение о записи не объекта в группы: что случилось, чем кончилось (`outcome`) и как хранить
 * поле, которое бывает `null`.
 */
function nonObjectMessage(paths: readonly string[], outcome: string): string {
  return (
    `${paths.length === 1 ? 'в группу' : 'в группы'} ${paths.map(modelPath).join(', ')} ` +
    `передан не объект (null, undefined или примитив) — ${outcome}. Группа хранит только объект ` +
    'своих полей. Поле, которое бывает null, объявите через nullable(blank): в него пишут и null, ' +
    'и объект.'
  );
}

export const isIndexKey = (key: string): boolean => /^\d+$/.test(key);

// ============================================================================
// Зарезервированные имена полей
// ============================================================================

/**
 * Методы фасада модели и под-модели: `model.get()`, `model.address.patch(...)`, ручка `model.$`.
 * По этому списку их отдаёт фасад (`model-value-proxy`).
 */
export const MODEL_METHODS: ReadonlySet<string> = new Set([
  '$',
  'get',
  'set',
  'patch',
  'isDirty',
  'reset',
  'captureInitial',
  'signalAt',
]);

/**
 * Свойства ручки группы `model.$.<группа>` — делегата сигнала её значения
 * (`model-signals-proxy`): `value`, `peek()`, `subscribe()`, метка сигнала `brand` и приведение.
 */
const HANDLE_PROPERTIES = ['value', 'peek', 'subscribe', 'valueOf', 'toString', 'toJSON', 'brand'];

/**
 * Имя из API модели. Поле главнее одноимённого члена API и затеняет его: `model.get` — значение
 * поля, а не метод; подписки и хуки читают `value`, `peek()` и `brand` ручки `$`. Само ядро идёт к
 * модели через её узел, а не через фасад, — сборке, проверке и отправке формы такое поле не
 * мешает. Служебные `__path` и `__kind` фасад и ручка отдают раньше полей — поле с таким именем
 * недоступно.
 *
 * Затенение — разрешённый, хоть и рискованный, случай: форма отдаёт такое поле через `form.$`, а
 * поле `value` встречается в обычных данных (`{ label, value }`). Поэтому в dev о нём сообщает
 * предупреждение, а не ошибка. Проверка нужна только этому предупреждению — функция, а не
 * множество модуля, чтобы production-сборка её выбросила.
 */
const isReservedFieldName = (key: string): boolean =>
  MODEL_METHODS.has(key) || HANDLE_PROPERTIES.includes(key) || key === '__path' || key === '__kind';

/** Имена, о которых уже предупредили: одно предупреждение на имя, а не на каждую строку массива. */
const warnedFieldNames = new Set<string>();

/** Предупредить о поле с зарезервированным именем: чей это член API и что из-за поля сломается. */
function warnReservedField(key: string, groupPath: string): void {
  if (warnedFieldNames.has(key)) return;
  warnedFieldNames.add(key);
  const facade = modelPath(groupPath);
  const handle = groupPath === '' ? 'model.$' : `model.$.${groupPath}`;
  const shadowed =
    key === '$'
      ? `ручку сигналов ${facade}.$ — ручку поля тогда отдаёт ${facade}.signalAt(path)`
      : MODEL_METHODS.has(key) || key === 'toString'
        ? `метод ${facade}.${key}() — вместо метода читается значение поля`
        : key.startsWith('__')
          ? `служебное свойство ${facade}.${key} — поле так недоступно`
          : `свойство ${handle}.${key} — вместо него отдаётся сигнал поля; значение группы ` +
            `читайте через ${facade}.get()`;
  console.warn(
    `[@reformer/core] ${modelPath(joinPath(groupPath, key))}: имя поля «${key}» совпадает с API ` +
      `модели, и поле затеняет ${shadowed}. Если можете, переименуйте поле.`
  );
}

// ============================================================================
// Циклические структуры
// ============================================================================

/** Цикл в значении: путь повторной встречи объекта и путь его первой встречи выше по ветке. */
interface Cycle {
  readonly at: string;
  readonly target: string;
}

/**
 * Первый цикл в значении. Обходит то, во что спускаются модель, копия и сравнение: массивы,
 * plain-объекты и значения Map. Общая ссылка в соседних ветках циклом не считается.
 */
function findCycle(value: unknown, path: string): Cycle | undefined {
  const ancestors = new Map<object, string>();
  const visit = (current: unknown, at: string): Cycle | undefined => {
    if (typeof current !== 'object' || current === null) return undefined;
    const target = ancestors.get(current);
    if (target !== undefined) return { at, target };
    let entries: Array<[string | number, unknown]>;
    if (Array.isArray(current)) entries = [...current.entries()];
    else if (isMap(current)) entries = [...current].map(([key, item]) => [String(key), item]);
    else if (isPlainObject(current)) entries = Object.entries(current);
    else return undefined;
    ancestors.set(current, at);
    for (const [key, item] of entries) {
      const found = visit(item, joinPath(at, key));
      if (found) return found;
    }
    ancestors.delete(current);
    return undefined;
  };
  return visit(value, path);
}

/**
 * Понятная ошибка вместо переполнения стека на цикле. Переполнение — `RangeError`; если в
 * значениях нашёлся цикл, возвращается `TypeError` с его путями, иначе — исходная ошибка (в том
 * числе переполнение на очень глубоком значении без цикла).
 *
 * Поиск цикла и его путей — только сообщение разработчику: зовут его обёртки копии, сравнения и
 * сборки узлов, а они есть только в разработке ({@link clone}). В production ошибка остаётся
 * исходным переполнением, а сам поиск сборщик выбрасывает вместе с обёртками.
 *
 * @param path - Путь значения в модели; без него пути в сообщении — от «значение».
 */
function cycleErrorOr(error: unknown, values: readonly unknown[], path?: string): unknown {
  if (!(error instanceof RangeError)) return error;
  const label = (at: string): string =>
    path !== undefined ? modelPath(at) : at === '' ? 'значение' : `значение.${at}`;
  for (const value of values) {
    let cycle: Cycle | undefined;
    try {
      cycle = findCycle(value, path ?? '');
    } catch {
      // Поиск сам переполнил стек: значение глубже предела, а не циклическое.
      return error;
    }
    if (cycle) {
      return new TypeError(
        `[@reformer/core] циклическая структура: ${label(cycle.at)} ссылается на ` +
          `${label(cycle.target)}. DOM-элемент, ref компонента и объект с обратной ссылкой ` +
          'держите вне модели.'
      );
    }
  }
  return error;
}

/** Глубокая копия значения модели; рекурсия {@link clone}. Значение `opaque` — по ссылке. */
const copy = <T>(v: T): T => {
  if (isOpaqueValue(v)) return v;
  // Дата — изменяемый объект: снимок с общей ссылкой портился бы правкой на месте (`setFullYear`).
  if (isDate(v)) return new Date(v.getTime()) as unknown as T;
  if (Array.isArray(v)) return v.map(copy) as unknown as T;
  // Map и Set — тоже изменяемые: снимок — поверхностная копия (элементы — по ссылке).
  if (typeof v === 'object' && v !== null && isMap(v)) return new Map(v) as unknown as T;
  if (typeof v === 'object' && v !== null && isSet(v)) return new Set(v) as unknown as T;
  if (isPlainObject(v)) {
    const o: Record<string, unknown> = {};
    for (const k of Object.keys(v)) o[k] = copy((v as Record<string, unknown>)[k]);
    return o as T;
  }
  return v;
};

/**
 * Глубокая копия значения модели. В разработке цикл в значении — понятная ошибка с путём, а не
 * переполнение стека; `path` — путь значения в модели для этого сообщения.
 *
 * Обёртка с поиском цикла выбирается один раз, при загрузке модуля, а не на каждый вызов: копия —
 * горячий путь, и проверка режима на каждый вызов заметно стоила бы в Node без сборщика. В
 * production-сборке сборщик оставляет голую рекурсию {@link copy}.
 */
const clone: <T>(value: T, path?: string) => T =
  /* @__PURE__ */ canReadNodeEnvironment() && process.env.NODE_ENV !== 'production'
    ? (value, path) => {
        try {
          return copy(value);
        } catch (error) {
          throw cycleErrorOr(error, [value], path);
        }
      }
    : copy;

/** Сравнение значений модели; рекурсия {@link deepEqual}. */
const equal = (a: unknown, b: unknown): boolean => {
  if (a === b) return true;
  // NaN не равен самому себе: без этой ветки число-NaN считалось бы изменённым всегда.
  if (Number.isNaN(a) && Number.isNaN(b)) return true;
  // Значение `opaque` модель не разбирает: разные ссылки — разные значения.
  if (isOpaqueValue(a) || isOpaqueValue(b)) return false;
  if (isDate(a) && isDate(b)) return Object.is(a.getTime(), b.getTime());
  if (Array.isArray(a) && Array.isArray(b)) {
    if (a.length !== b.length) return false;
    return a.every((x, i) => equal(x, b[i]));
  }
  if (typeof a !== 'object' || a === null || typeof b !== 'object' || b === null) return false;
  // Map — по ключам (ключи — по идентичности, как в самой Map) и значениям; Set — по элементам.
  if (isMap(a) && isMap(b)) {
    if (a.size !== b.size) return false;
    for (const [key, value] of a) {
      if (!b.has(key) || !equal(value, b.get(key))) return false;
    }
    return true;
  }
  if (isSet(a) && isSet(b)) {
    if (a.size !== b.size) return false;
    for (const item of a) if (!b.has(item)) return false;
    return true;
  }
  if (isPlainObject(a) && isPlainObject(b)) {
    const ka = Object.keys(a);
    const kb = Object.keys(b);
    if (ka.length !== kb.length) return false;
    return ka.every((k) => equal(a[k], b[k]));
  }
  return false;
};

/**
 * Глубокое сравнение значений модели: объекты и массивы — по содержимому, даты — по времени,
 * Map — по ключам и значениям, Set — по элементам, `NaN` равен себе, остальное (включая файлы,
 * экземпляры других встроенных классов и значения, помеченные {@link opaque}) — по ссылке.
 *
 * То же сравнение стоит за `isDirty` модели и за сверкой «модель изменилась, пока шла проверка»
 * при отправке и переходе шага: значение, изменённое и возвращённое, изменением не считается.
 *
 * @example
 * ```typescript
 * deepEqual({ date: new Date(0), tags: ['a'] }, { date: new Date(0), tags: ['a'] }); // true
 * ```
 *
 * Значения с циклом (объект, который ссылается сам на себя) сравнение не принимает: оба
 * циклических значения в dev дают ошибку с путём цикла, а не переполнение стека. Обёртка с поиском
 * цикла выбирается при загрузке модуля, как у копии: в production её нет.
 */
export const deepEqual: (a: unknown, b: unknown) => boolean =
  /* @__PURE__ */ canReadNodeEnvironment() && process.env.NODE_ENV !== 'production'
    ? (a, b) => {
        try {
          return equal(a, b);
        } catch (error) {
          throw cycleErrorOr(error, [a, b]);
        }
      }
    : equal;

// ============================================================================
// Шаблон нового элемента массива
// ============================================================================

/** Фабрика нового элемента массива. */
type Blank = () => unknown;

// Шаблон и ключ строки едут на самом массиве начальных значений под символами: массив остаётся
// обычным `U[]` (тип данных формы не меняется), а в `Object.keys`/JSON/`clone` метки не попадают.
const BLANK = Symbol.for('@reformer/core:arrayBlank');
const ROW_KEY = Symbol.for('@reformer/core:arrayKey');

/** Ключ строки: имя поля либо функция значения строки ({@link ArrayOfOptions}). */
type RowKey = string | ((row: unknown) => unknown);

/** Метка `arrayOf` на массиве: шаблон или ключ строки. */
const markOf = <T>(value: unknown, mark: symbol): T | undefined =>
  Array.isArray(value) ? (value as unknown as Record<symbol, T | undefined>)[mark] : undefined;

/** Шаблон элемента массива начальных значений (`arrayOf`); `undefined` — шаблона нет. @internal */
export const blankOf = (value: unknown): Blank | undefined => markOf<Blank>(value, BLANK);

/** Ключ строки массива начальных значений (`arrayOf`); `undefined` — ключа нет. @internal */
export const rowKeyOf = (value: unknown): RowKey | undefined => markOf<RowKey>(value, ROW_KEY);

/**
 * Ключ значения строки. У `null` и `undefined` ключ — само значение: такие строки — листья, и
 * сопоставлять их с группами по ключу незачем.
 */
const keyOfRow = (key: RowKey, row: unknown): unknown =>
  row == null ? row : typeof key === 'function' ? key(row) : (row as Record<string, unknown>)[key];

/** Ключ строки-узла. Имя поля читается из узла этого поля — без снимка всей строки. */
const keyOfNode = (key: RowKey, node: ModelNode): unknown =>
  typeof key === 'string' && node.kind === 'group'
    ? node.children.get(key)?.peek()
    : keyOfRow(key, node.peek());

/**
 * Прежняя строка для каждой новой — по ключу: первая ещё не взятая прежняя строка с тем же ключом,
 * поэтому строки с одинаковым ключом сопоставляются по порядку. У новой строки без пары —
 * `undefined`.
 */
function matchByKey(
  previous: readonly ModelNode[],
  rows: readonly unknown[],
  key: RowKey
): (ModelNode | undefined)[] {
  // Очередь строк ключа лежит задом наперёд: `pop` отдаёт первую из них за O(1).
  const queues = new Map<unknown, ModelNode[]>();
  for (let index = previous.length - 1; index >= 0; index--) {
    const rowKey = keyOfNode(key, previous[index]);
    const queue = queues.get(rowKey);
    if (queue) queue.push(previous[index]);
    else queues.set(rowKey, [previous[index]]);
  }
  return rows.map((row) => queues.get(keyOfRow(key, row))?.pop());
}

/** Массивы, о ключе-объекте которых уже предупредили: путь с `*` на месте индексов строк. */
const warnedObjectKeys = new Set<string>();

/**
 * Предупредить, что ключ строки — объект (или функция). Ключи сравниваются по ссылке, как ключи
 * `Map`, и строка из новой записи прежнюю с таким ключом не находит: сверка молча собирает строки
 * заново. Одно предупреждение на массив, вложенные массивы разных строк — один массив. Только для
 * разработки.
 */
function warnObjectKey(arrayPath: string, rows: readonly unknown[], key: RowKey): void {
  const array = arrayPath
    .split('.')
    .map((part) => (isIndexKey(part) ? '*' : part))
    .join('.');
  if (warnedObjectKeys.has(array)) return;
  const index = rows.findIndex((row) => {
    const rowKey = keyOfRow(key, row);
    return (typeof rowKey === 'object' && rowKey !== null) || typeof rowKey === 'function';
  });
  if (index < 0) return;
  warnedObjectKeys.add(array);
  console.warn(
    `[@reformer/core] ${modelPath(joinPath(arrayPath, index))}: ключ строки — объект, а ключи ` +
      'строк сравниваются по ссылке, как ключи Map. Строка из новой записи прежнюю не найдёт, и ' +
      'массив соберёт строки заново. Ключ строки — примитив: id или составной ключ строкой.'
  );
}

/**
 * Образец того же места модели внутри шаблона родительского массива. Ленивый: шаблон родителя
 * ради него вызывается, только когда образец действительно понадобился.
 */
type Shape = () => unknown;

const fieldOf = (shape: unknown, key: string): unknown =>
  isPlainObject(shape) ? shape[key] : undefined;

/**
 * Частичное значение элемента поверх шаблона: ключи значения главнее, недостающие (и `undefined`)
 * берутся из шаблона, вложенные группы сливаются так же, массивы и листья значения заменяют
 * шаблонные целиком — как `patch` модели. Не объект — значение как есть.
 */
function fillFromBlank(base: unknown, value: unknown): unknown {
  if (!isPlainObject(base) || !isPlainObject(value)) return value;
  const merged: Record<string, unknown> = { ...base };
  for (const [key, part] of Object.entries(value)) {
    merged[key] = part === undefined ? base[key] : fillFromBlank(base[key], part);
  }
  return merged;
}

/**
 * Массив модели с шаблоном нового элемента и ключом строки.
 *
 * Шаблон — фабрика значения, которое получает `push()` / `insertAt(i)` без аргумента: кнопка
 * «Добавить» секции массива, `model.items.push()` в поведении. Частичное значение
 * (`push({ type: 'house' })`) дополняется из шаблона. Объявляется там же, где остальные
 * начальные значения, — в модели; схеме и JSX знать его не нужно. Массив без шаблона, но с
 * ключом, — `arrayOf(null, items, { key })`.
 *
 * Ключ строки (`{ key: 'id' }` или `{ key: (row) => row.id }`) нужен массиву, который
 * перезаписывают целиком: загрузка с сервера, опрос API, гидратация, шаг отмены. С ключом `set`,
 * `patch`, `reset` и присваивание массива сверяют строки по ключу: строка с тем же ключом
 * остаётся прежним узлом — её сигналы, под-модель, форма строки (`touched`, замечания) и ключ
 * строки в списке те же, а в ней меняются только отличающиеся значения. Строки с новым ключом
 * собираются заново, строки, ключа которых нет в новом значении, снимаются. Строка, у которой
 * изменился набор полей или вид поля (было `null`, стал объект), тоже собирается заново. Без ключа
 * запись массива пересобирает все строки — сигналы прежних строк от модели отсоединяются, и в
 * разработке запись в них предупреждает. Запись с тем же составом и значениями подписчиков не
 * уведомляет — с ключом и без.
 *
 * Возвращает обычный массив: тип поля остаётся `U[]`. Шаблон и ключ переживают `set` / `patch` /
 * `reset` модели. Вложенные массивы объявляются внутри шаблона элемента — тогда и элементы,
 * пришедшие обычными данными (загрузка с сервера), получают их шаблоны и ключи.
 *
 * Шаблон и ключ привязаны к самому массиву, поэтому до `createModel` его нельзя копировать:
 * `structuredClone`, `JSON.parse(JSON.stringify(…))` и `[...array]` отдают массив без них, и
 * `push()` без значения бросит ошибку. Начальные значения с `arrayOf` держат в фабрике
 * (`const initial = () => ({ items: arrayOf(blank) })`), а не в константе, которую клонируют.
 *
 * @typeParam U - Тип элемента массива.
 * @param blank - Фабрика нового элемента. Вызывается на каждое добавление — значение не делится
 *   между элементами. `null` — массив без шаблона.
 * @param items - Начальные элементы. По умолчанию массив пуст.
 * @param options - Параметры массива: ключ строки ({@link ArrayOfOptions}).
 * @returns Массив начальных значений с шаблоном и ключом.
 *
 * @example
 * ```typescript
 * const blankPhone = () => ({ number: '' });
 * const blankCoBorrower = () => ({ name: '', phones: arrayOf(blankPhone) });
 *
 * const model = createModel({ coBorrowers: arrayOf(blankCoBorrower) });
 *
 * model.coBorrowers.push(); // { name: '', phones: [] }
 * model.coBorrowers.at(0).phones.push(); // { number: '' }
 * model.coBorrowers.push({ name: 'Анна' }); // { name: 'Анна', phones: [] } — остальное из шаблона
 *
 * // Ключ строки: перезапись списка с сервера сохраняет строки с тем же id.
 * const app = createModel({ users: arrayOf(blankUser, cachedUsers, { key: 'id' }) });
 * const first = app.users.at(0);
 * app.$.users.value = await api.loadUsers(); // строка с тем же id — тот же first и его форма
 * ```
 *
 * @group Model
 */
export function arrayOf<U>(
  blank: (() => U) | null,
  items: readonly U[] = [],
  options?: ArrayOfOptions<U>
): U[] {
  const array = [...items];
  if (blank) Object.defineProperty(array, BLANK, { value: blank });
  if (options?.key !== undefined) Object.defineProperty(array, ROW_KEY, { value: options.key });
  return array;
}

/**
 * Значение, которое модель хранит листом целиком, не разбирая на поля: экземпляр класса, `URL`,
 * `Error`, `Headers`, объект настроек, который меняют только целиком.
 *
 * Без пометки модель разбирает любой объект с прототипом-классом в группу его собственных полей:
 * прототип и методы теряются, а у `URL`, `Error` и `Headers` собственных полей нет — значение
 * пропадает (в разработке об этом предупреждает консоль). С пометкой поле — лист: его сигнал
 * хранит сам объект, `get()` и агрегат `model.$` отдают его по ссылке, без копии. Модель не
 * заглядывает внутрь и не копирует его ни в снимок `captureInitial`, ни при `reset`: значения
 * сравниваются по ссылке, поэтому новый объект — изменение, а правка того же объекта на месте —
 * нет. Меняйте такое поле записью нового значения.
 *
 * Пометка относится к месту в модели: поле, начатое со значения `opaque`, остаётся листом, что бы
 * в него ни записали. Даты, `Map` и `Set` листьями модель держит и без пометки, но копирует их в
 * снимок и сравнивает по содержимому; с пометкой — по ссылке. Пометка в шаблоне массива
 * (`arrayOf(() => ({ link: opaque(new URL('about:blank')) }))`) делает листом то же поле и у строк,
 * пришедших обычными данными. Сам объект пометка не меняет и возвращается как есть; значение,
 * побывавшее в листе `opaque`, модель и дальше считает непрозрачным.
 *
 * Тип поля — {@link Opaque}: при выводе типа из начального значения он получается сам, а в
 * объявленном типе модели поле пишут как `Opaque<URL>`.
 *
 * @typeParam T - Тип значения.
 * @param value - Значение-объект.
 * @returns То же значение с пометкой.
 *
 * @example
 * ```typescript
 * const model = createModel({ endpoint: opaque(new URL('https://api.example.com')), retries: 3 });
 *
 * model.endpoint.href; // 'https://api.example.com/' — значение, а не под-модель
 * model.endpoint = new URL('https://backup.example.com'); // новое значение — запись листа
 * model.get().endpoint instanceof URL; // true — по ссылке, без копии
 * ```
 *
 * @group Model
 */
export function opaque<T extends object>(value: T): Opaque<T> {
  marksInUse = true;
  special.set(value, true);
  return value as Opaque<T>;
}

/**
 * Поле «группа или null»: пользователь, которого может не быть, выбранная запись, адрес доставки
 * по флажку. В такое поле пишут и `null`, и объект, туда и обратно.
 *
 * Без пометки вид поля задаёт первое значение: поле, начатое с объекта, — группа, и записать в неё
 * `null` нельзя; поле, начатое с `null`, — лист, у которого нет сигналов полей, и правку объекта на
 * месте модель не видит. С пометкой поле — группа, пока значение не `null`:
 *
 * - запись объекта в поле со значением `null` собирает группу — недостающие ключи берутся из
 *   шаблона `blank`, как у строки массива; у группы появляются сигналы полей
 *   (`model.$.user.name`) и под-модель (`modelOf(model.$.user)`);
 * - запись `null` снимает группу: сигналов полей больше нет (`model.$.user.name` — `undefined`),
 *   прежние сигналы от модели отсоединяются, и в разработке запись в них предупреждает;
 *   следующий объект собирает группу заново, с новыми сигналами;
 * - запись объекта в поле с объектом пишет только отличающиеся значения: сигналы полей те же.
 *   Объект с другим набором полей собирает группу заново, как строку массива; `patch` сливает
 *   переданные ключи в группу.
 *
 * Значение поля `model.user` — `null` или обычный объект: снимок группы из агрегата
 * `model.$.user.value`, в разработке замороженный (`model.get().user` — своя изменяемая копия, как
 * всё в `get()`). Поля правят через сигналы (`model.$.user.name.value = …`), под-модель
 * (`modelOf(model.$.user).name = …`) или `patch`, а не правкой снимка. Сама ручка `model.$.user` —
 * сигнал значения целиком: её читают, на неё подписываются и пишут в неё
 * (`model.$.user.value = null`), к ней привязывают поле формы. Обходы модели (`eachLeafSignal`)
 * посещают её как лист.
 *
 * Тип поля в модели — обычный `T | null`: `Model<{ user: User | null }>`.
 *
 * @typeParam T - Тип группы.
 * @param blank - Шаблон группы: из него берутся недостающие ключи записанного объекта и шаблоны
 *   вложенных массивов (`arrayOf`) и пометок. `null` — группа собирается из записанного объекта
 *   как есть.
 * @param value - Начальное значение поля. По умолчанию `null`.
 * @returns Пометку поля для начального значения модели или шаблона строки массива.
 *
 * @example
 * ```typescript
 * interface User { name: string; email: string }
 * const blankUser = (): User => ({ name: '', email: '' });
 *
 * const app = createModel<{ user: User | null }>({ user: nullable(blankUser) });
 *
 * app.user = await api.me(); // группа собрана: app.$.user.name — сигнал поля
 * modelOf(app.$.user).name = 'Анна'; // правка поля, подписчики уведомлены
 * app.user = null; // выход: группы нет, app.$.user.name — undefined
 * ```
 *
 * @group Model
 */
export function nullable<T extends object>(
  blank: (() => T) | null,
  value: T | null = null
): T | null {
  const mark = {};
  marksInUse = true;
  special.set(mark, { blank: blank ?? undefined, value });
  return mark as T;
}

// ============================================================================
// Внутренние узлы модели
// ============================================================================

export type ModelNode = ModelLeafNode | ModelGroupNode | ModelArrayNode | ModelNullableNode;

/** Узел с агрегатом и ручкой-контейнером в дереве `$`: всё, кроме листа. */
export type ModelContainerNode = ModelGroupNode | ModelArrayNode | ModelNullableNode;

/**
 * Лист модели в его сигнале — сигнал и есть ручка, к которой привязано поле формы. Свойство сигнала,
 * а не запись в `WeakMap`: сигнал листа и так несёт `__path`, а запись в слабую коллекцию на каждый
 * лист модели заметно дороже.
 *
 * Ключ — из общего реестра символов (`Symbol.for`), а не локальный `Symbol`: лист модели узнаёт и
 * другая копия ядра на странице. С локальным символом у второй копии `modelOf` и поиск листа по
 * сигналу молча не срабатывали — ручка модели выглядела для неё обычным сигналом.
 */
const LEAF: unique symbol = Symbol.for('reformer.model-leaf');

/** Узел листа модели по его сигналу; `undefined` — сигнал не из модели. @internal */
export function leafNodeOf(handle: object): ModelLeafNode | undefined {
  return (handle as { [LEAF]?: ModelLeafNode })[LEAF];
}

/** Лист модели, чей это сигнал; `undefined` — сигнал не из модели. @internal */
export function leafOfSignal(
  handle: object
): { reference(): unknown; livePath(): ReadonlySignal<string> } | undefined {
  return leafNodeOf(handle);
}

/**
 * Путь узла как сигнал. Заводится по первому запросу: живой путь нужен немногим (путь поля строки
 * массива в разметке), а узлов в модели много. Пока сигнала нет, переезд узла его не создаёт.
 */
class PathCell {
  private cell: Signal<string> | undefined;

  live(path: string): ReadonlySignal<string> {
    return (this.cell ??= signal(path));
  }

  move(path: string): void {
    if (this.cell) this.cell.value = path;
  }
}

// ============================================================================
// Агрегат: значение поддерева одним объектом, со структурным шарингом
// ============================================================================

/**
 * Уровень агрегата в разработке замораживается: правка снимка на месте разошлась бы с моделью и
 * с прошлыми снимками, которые делят с ним поддеревья. Замораживается только новый уровень — его
 * вложенные уровни заморожены своими агрегатами, а значения листьев (даты, файлы, значения
 * `opaque`) принадлежат модели и не трогаются. Режим выбирается при загрузке модуля, как у копии:
 * сборка уровня идёт после каждой записи, на агрегат которой подписан читатель.
 */
const seal: <T extends object>(value: T) => T =
  /* @__PURE__ */ canReadNodeEnvironment() && process.env.NODE_ENV !== 'production'
    ? (Object.freeze as <T extends object>(value: T) => T)
    : (value) => value;

/** Значение узла в агрегате родителя: у листа — значение сигнала, у контейнера — его агрегат. */
const aggregated = (node: ModelNode): unknown =>
  node.kind === 'leaf' ? node.signal.value : node.aggregate().value;

/** Лист модели. Экспорт — для проверки рантайма (`model/foreign-model`). @internal */
export class ModelLeafNode {
  readonly kind = 'leaf' as const;
  readonly signal: PathAwareSignal<unknown>;
  /** Слот ноды формы последней сборки над узлом — его ведёт реестр форм. @internal */
  formSlot: unknown = undefined;
  private initial: unknown;
  private readonly pathCell = new PathCell();

  /**
   * @param opaque - Лист {@link opaque}: значение не копируется в снимок и сравнивается по
   *   ссылке.
   */
  constructor(
    initial: unknown,
    public path: string,
    readonly opaque = false
  ) {
    const s = signal(initial) as Signal<unknown> & { __path: string; [LEAF]: ModelLeafNode };
    s.__path = path;
    s[LEAF] = this;
    this.signal = s as PathAwareSignal<unknown>;
    this.initial = this.snapshot();
  }

  rebase(path: string): void {
    this.path = path;
    (this.signal as Signal<unknown> & { __path: string }).__path = path;
    this.pathCell.move(path);
  }

  /** Путь как сигнал: у листа строки массива меняется вместе с индексом строки. */
  livePath(): ReadonlySignal<string> {
    return this.pathCell.live(this.path);
  }

  /** Реактивное чтение (внутри effect/computed создаёт зависимость). */
  read(): unknown {
    return this.signal.value;
  }
  /** Нереактивный снимок. */
  peek(): unknown {
    return this.signal.peek();
  }
  set(value: unknown): void {
    this.signal.value = value;
  }
  /**
   * Своя копия значения. У листа `opaque` — само значение: оно помечается непрозрачным, чтобы
   * копия снимка массива, в который оно попадёт, взяла его по ссылке.
   */
  private own(value: unknown): unknown {
    if (!this.opaque) return clone(value, this.path);
    if (typeof value === 'object' && value !== null) special.set(value, true);
    return value;
  }
  /** Копия текущего значения — для точки отсчёта (своей и массива, в котором лист). */
  snapshot(): unknown {
    // Путь — для сообщения о цикле: объект в лист пишут целиком, и он бывает циклическим.
    return this.own(this.signal.peek());
  }
  /**
   * Вернуть значение к снимку. Производное поле (цель `compute`, поле сервера с `markDerived`)
   * сброс не пишет — как `set` и `patch`: значением владеет поведение, а снимок такого поля снят
   * до первого расчёта, и `compute` пересчитал бы его только при смене источников.
   */
  resetToInitial(): void {
    if (isDerived(this.signal)) return;
    this.signal.value = this.own(this.initial);
  }
  captureInitial(): void {
    this.initial = this.snapshot();
  }
  /** Значение точки отсчёта — копия: правка полученного снимок не трогает. */
  reference(): unknown {
    return this.own(this.initial);
  }
  dirty(): boolean {
    return this.differsFrom(this.initial);
  }
  /** То же ли значение у листа: у `opaque` — та же ссылка, у остальных — {@link deepEqual}. */
  holds(value: unknown): boolean {
    const current = this.signal.peek();
    return this.opaque ? Object.is(current, value) : deepEqual(current, value);
  }
  /**
   * Отличается ли значение от снимка. Производное поле отличием не считается: его пишет поведение,
   * а не пользователь — иначе форма без единой правки была бы «изменённой».
   */
  differsFrom(snapshot: unknown): boolean {
    return !isDerived(this.signal) && !this.holds(snapshot);
  }
}

export class ModelGroupNode {
  readonly kind = 'group' as const;
  readonly children = new Map<string, ModelNode>();
  /** Слот ноды формы последней сборки над узлом — его ведёт реестр форм. @internal */
  formSlot: unknown = undefined;
  private readonly pathCell = new PathCell();
  /** Агрегат группы ({@link aggregate}) — заводится по первому чтению. */
  private aggregateSignal: ReadonlySignal<Record<string, unknown>> | undefined;

  /**
   * О поле с именем из API модели (`get`, `value`, `$`, …) в dev предупреждает: оно затеняет член
   * API (см. {@link isReservedFieldName}).
   *
   * @param shape Образец той же группы из шаблона родительского массива: из него вложенные
   *   массивы берут шаблоны, если значение пришло обычными данными (см. {@link ModelArrayNode}).
   */
  constructor(
    initial: Record<string, unknown>,
    public path: string,
    shape?: Shape
  ) {
    for (const key of Object.keys(initial)) {
      if (
        /* @__PURE__ */ canReadNodeEnvironment() &&
        process.env.NODE_ENV !== 'production' &&
        isReservedFieldName(key)
      ) {
        warnReservedField(key, path);
      }
      const childShape = shape && (() => fieldOf(shape(), key));
      this.children.set(key, buildNode(initial[key], joinPath(path, key), childShape));
    }
  }

  rebase(path: string): void {
    this.path = path;
    this.pathCell.move(path);
    for (const [key, node] of this.children) node.rebase(joinPath(path, key));
  }

  /** Путь как сигнал: у строки массива меняется вместе с её индексом. */
  livePath(): ReadonlySignal<string> {
    return this.pathCell.live(this.path);
  }

  /**
   * Агрегат группы — её значение одним объектом, со структурным шарингом. Объект собирается из
   * значений листьев и агрегатов вложенных групп и массивов, и каждый уровень — свой `computed`.
   * Поэтому запись листа пересобирает только уровни на пути от листа к читаемому агрегату, по
   * одному объекту на уровень, а нетронутые поддеревья остаются теми же объектами (`===`): на это
   * опираются селекторы, мемоизация, глубокие наблюдатели Vue и Angular, снимки отмены.
   *
   * Объект, однажды отданный, модель не меняет: следующая запись собирает новые уровни. В
   * разработке уровни заморожены ({@link seal}); в production — нет, и снимок общий для всех его
   * читателей, поэтому правка снимка на месте — нарушение контракта: значение модели она не
   * меняет, но видна другим читателям и следующим снимкам с тем же поддеревом. Своя изменяемая
   * копия — `model.get()`.
   *
   * Агрегат заводится по первому чтению: пока его никто не читает, запись листа не стоит ничего
   * сверх записи сигнала.
   */
  aggregate(): ReadonlySignal<Record<string, unknown>> {
    return (this.aggregateSignal ??= computed(() => {
      const out: Record<string, unknown> = {};
      for (const [key, node] of this.children) out[key] = aggregated(node);
      return seal(out);
    }));
  }

  /** Значение группы — новый объект на каждый вызов, без подписки. */
  peek(): Record<string, unknown> {
    const out: Record<string, unknown> = {};
    for (const [key, node] of this.children) out[key] = node.peek();
    return out;
  }
  /** Копия значения для точки отсчёта массива, в котором группа. */
  snapshot(): Record<string, unknown> {
    const out: Record<string, unknown> = {};
    for (const [key, node] of this.children) out[key] = node.snapshot();
    return out;
  }
  /**
   * Полная установка: значение ожидается целиком. Ключи, которых в нём нет, остаются прежними —
   * как у {@link patch}, — но в dev о них сообщает предупреждение: неполный объект в `set` — почти
   * всегда ошибка вызывающего кода, а не намерение. Не объект на месте группы в dev — ошибка до
   * записи ({@link nonObjectGroups}).
   */
  set(value: unknown): void {
    if (/* @__PURE__ */ canReadNodeEnvironment() && process.env.NODE_ENV !== 'production') {
      const rejected: string[] = [];
      nonObjectGroups(this, value, false, rejected, rejected);
      if (rejected.length > 0) {
        throw new TypeError(
          `[@reformer/core] ${modelPath(this.path)}.set(...): ` +
            nonObjectMessage(rejected, 'ничего не записано')
        );
      }
      // Пути недостающих ключей собираются только для предупреждения — в production их нет.
      const missing: string[] = [];
      this.write(value, missing);
      if (missing.length > 0) {
        console.warn(
          `[@reformer/core] ${modelPath(this.path)}.set(...): в значении нет ключей ` +
            `${missing.map((key) => `«${key}»`).join(', ')} — эти поля остались прежними. ` +
            '`set` ожидает объект целиком; для частичного обновления есть `patch`.'
        );
      }
      return;
    }
    this.write(value, undefined);
  }

  /**
   * Частичное обновление: записываются только переданные ключи. Вложенная группа сливается так
   * же, массив заменяется целиком. Не объект на месте группы в dev — предупреждение, группа
   * остаётся прежней; на месте группы строки массива — ошибка до записи ({@link nonObjectRows}).
   */
  patch(value: unknown): void {
    if (/* @__PURE__ */ canReadNodeEnvironment() && process.env.NODE_ENV !== 'production') {
      const rows: string[] = [];
      const rejected = nonObjectGroups(this, value, true, rows);
      if (rows.length > 0) {
        throw new TypeError(
          `[@reformer/core] ${modelPath(this.path)}.patch(...): ` +
            nonObjectMessage(rows, 'ничего не записано')
        );
      }
      if (rejected.length > 0) {
        console.warn(
          `[@reformer/core] ${modelPath(this.path)}.patch(...): ` +
            nonObjectMessage(
              rejected,
              rejected.length === 1 ? 'группа осталась прежней' : 'группы остались прежними'
            )
        );
      }
    }
    this.write(value, undefined, true);
  }

  /**
   * Запись значения по ключам группы. Лишние ключи значения игнорируются, производные поля не
   * затираются.
   *
   * @param missing - Куда складывать пути ключей, для которых значение не пришло. Передаётся при
   *   полной установке ({@link set}); при частичной ({@link patch}) — `undefined`.
   * @param partial - Частичное обновление: ключ со значением `undefined` — «не трогать», как в
   *   частичном значении элемента массива (`DeepPartial` допускает `{ ключ: undefined }`).
   * @internal
   */
  write(value: unknown, missing: string[] | undefined, partial = false): void {
    // Группа без объекта-значения не записывается вовсе. В dev до записи не доходит: `set`
    // бросает, `patch` предупреждает.
    if (value == null || typeof value !== 'object') return;
    const v = value as Record<string, unknown>;
    // batch: иначе подписчик агрегата группы (`model.$.<group>`) получит по уведомлению на каждое поле.
    batch(() => {
      for (const [key, node] of this.children) {
        // Производные поля (цели compute) не затираем значением из payload — ими владеет compute.
        if (node.kind === 'leaf' ? isDerived(node.signal) : node.kind !== 'group' && node.derived())
          continue;
        if (!(key in v)) {
          missing?.push(joinPath(this.path, key));
          continue;
        }
        if (partial && v[key] === undefined) continue;
        if (node.kind === 'group' || node.kind === 'nullable') node.write(v[key], missing, partial);
        else node.set(v[key]);
      }
    });
  }
  resetToInitial(): void {
    batch(() => {
      for (const node of this.children.values()) node.resetToInitial();
    });
  }
  captureInitial(): void {
    for (const node of this.children.values()) node.captureInitial();
  }
  dirty(): boolean {
    for (const node of this.children.values()) if (node.dirty()) return true;
    return false;
  }
  /** Отличается ли группа от снимка её значения (строка массива сверяется со снимком массива). */
  differsFrom(snapshot: unknown): boolean {
    if (!isPlainObject(snapshot)) return true;
    for (const [key, node] of this.children) if (node.differsFrom(snapshot[key])) return true;
    return false;
  }
}

/**
 * Состав массива — узлы строк и сигнал версии. Массив узлов правится на месте: добавление в конец
 * его не копирует, и `n` вызовов `push` стоят O(n), а не O(n²). Остальные изменения состава
 * собирают новый массив. Чтение `value` подписывает на версию; полученный массив держат только на
 * время одного чтения — следующий `push` дописывает в него.
 */
class RowList {
  /** Версия состава: каждая запись её меняет. */
  readonly version = signal(0);

  constructor(private nodes: ModelNode[]) {}

  get value(): ModelNode[] {
    void this.version.value;
    return this.nodes;
  }

  peek(): ModelNode[] {
    return this.nodes;
  }

  /** Новый состав целиком. */
  replace(nodes: ModelNode[]): void {
    this.nodes = nodes;
    this.bump();
  }

  /** Строка в конец — без копии массива. */
  append(node: ModelNode): void {
    this.nodes.push(node);
    this.bump();
  }

  private bump(): void {
    // `peek`, а не чтение: мутацию зовут и из эффекта, и он не должен подписаться на версию.
    this.version.value = this.version.peek() + 1;
  }
}

/** Индексы `start…end - 1` — строки, которые сдвинулись при вставке, удалении или переносе. */
function* range(start: number, end: number): Generator<number> {
  for (let index = start; index < end; index++) yield index;
}

export class ModelArrayNode {
  readonly kind = 'array' as const;
  readonly items: RowList;
  /** Слот ноды формы последней сборки над узлом — его ведёт реестр форм. @internal */
  formSlot: unknown = undefined;
  /**
   * Ручка массива в дереве `$` — её заводит `model-signals-proxy`. Пометку производного
   * (`markDerived(model.$.items)`, цель `computeFrom`) несёт ручка, а не узел. @internal
   */
  handle: object | undefined = undefined;
  private initial: unknown[];
  // Шаблон нового элемента и ключ строки (`arrayOf`). Принадлежат узлу, а не значению:
  // `set`/`reset` заменяют элементы, узел остаётся — и шаблон с ключом с ним.
  private blank: Blank | undefined;
  private rowKey: RowKey | undefined;
  // Запасной шаблон — от того, кто строит модель извне (сборка формы передаёт `initialValue`).
  private fallback: Blank | undefined;
  // Образец элемента — один вызов шаблона. Нужен только ради вложенных шаблонов: элемент из
  // обычных данных (`set` с сервера, `push(значение)`) метку `arrayOf` на своих массивах не несёт.
  private sample: { readonly value: unknown } | undefined;
  private readonly pathCell = new PathCell();
  /** Агрегат массива ({@link aggregate}) — заводится по первому чтению. */
  private aggregateSignal: ReadonlySignal<unknown[]> | undefined;

  /** @param shape Образец того же массива из шаблона родителя (см. {@link ModelGroupNode}). */
  constructor(
    initial: unknown[],
    public path: string,
    private readonly shape?: Shape
  ) {
    this.blank = markOf(initial, BLANK);
    this.rowKey = markOf(initial, ROW_KEY);
    this.items = new RowList(initial.map((v, i) => this.build(v, i)));
    // Снимок — из собранных строк, а не из начального массива: в нём бывают пометки `nullable`, а
    // значения `opaque` строки уже пометили, и копия берёт их по ссылке.
    this.initial = this.snapshot();
  }

  /** Шаблон по старшинству: свой (`arrayOf`) → из шаблона родителя → запасной извне. @internal */
  template(): Blank | undefined {
    this.blank ??= markOf(this.shape?.(), BLANK);
    return this.blank ?? this.fallback;
  }

  /** Ключ строки: свой (`arrayOf`) либо из шаблона родителя. @internal */
  keySpec(): RowKey | undefined {
    return (this.rowKey ??= markOf(this.shape?.(), ROW_KEY));
  }

  // Образец читается лениво — лишний вызов шаблона случается, только когда вложенному массиву
  // элемента из обычных данных понадобился свой шаблон.
  private readonly itemShape: Shape = () => {
    if (!this.sample) {
      const blank = this.template();
      if (!blank) return undefined;
      this.sample = { value: blank() };
    }
    return this.sample.value;
  };

  /**
   * Значение шаблона для нового элемента. Первое из них становится и образцом элемента: элементу,
   * собранному из шаблона, образец нужен сразу (пометки `opaque` и `nullable` его полей), и
   * отдельный вызов шаблона ради образца сдвинул бы счётчики в шаблоне (`id: ++next`).
   */
  private instantiate(blank: Blank): unknown {
    const value = blank();
    this.sample ??= { value };
    return value;
  }

  private build(value: unknown, index: number): ModelNode {
    return buildNode(value, joinPath(this.path, index), this.itemShape);
  }

  /**
   * Значение нового элемента: из шаблона; переданный объект накладывается поверх шаблона —
   * недостающие ключи берутся из шаблона, поэтому `push({ type: 'house' })` даёт полный элемент.
   */
  private fresh(value: unknown): unknown {
    const blank = this.template();
    if (value !== undefined) return blank ? fillFromBlank(this.instantiate(blank), value) : value;
    if (!blank) {
      let message =
        `[@reformer/core] ${this.path || 'массив'}: добавление элемента без значения, а шаблона ` +
        'у массива нет.';
      // Подсказка — сообщение разработчику: в production ошибка без неё.
      if (/* @__PURE__ */ canReadNodeEnvironment() && process.env.NODE_ENV !== 'production') {
        message +=
          ' Объявите его в модели — `arrayOf(() => ({ … }))` — либо передайте значение: ' +
          '`push(значение)`.';
      }
      throw new Error(message);
    }
    return this.instantiate(blank);
  }

  /** Запасной шаблон извне (сборка формы передаёт `initialValue`): шаблон модели главнее. */
  provideBlank(blank: Blank): void {
    this.fallback ??= blank;
  }

  rebase(path: string): void {
    this.path = path;
    this.pathCell.move(path);
    this.items.peek().forEach((node, i) => node.rebase(joinPath(path, i)));
  }

  /** Путь как сигнал: у вложенного массива строки меняется вместе с индексом строки. */
  livePath(): ReadonlySignal<string> {
    return this.pathCell.live(this.path);
  }

  /**
   * Новый состав и пути сдвинутых строк — одной записью: подписчик состава (строки формы, разметка
   * списка) должен видеть элементы уже с их новыми путями, а не прежними. Путь пересчитывается
   * только у строк из `moved` — у остальных он прежний, и вставка в конец длинного массива не
   * обходит все его строки.
   */
  private reorder(items: ModelNode[], moved: Iterable<number>): void {
    batch(() => {
      this.items.replace(items);
      for (const index of moved) items[index].rebase(joinPath(this.path, index));
    });
  }

  /**
   * Строки, которых больше нет в массиве. В разработке запись в их сигналы предупреждает
   * ({@link detach}): модель её не видит.
   *
   * @param replaced - Строки сняла запись массива целиком, а не удаление.
   */
  private drop(nodes: Iterable<ModelNode>, replaced: boolean): void {
    if (/* @__PURE__ */ canReadNodeEnvironment() && process.env.NODE_ENV !== 'production') {
      const cause = !replaced ? 'removed' : this.keySpec() === undefined ? 'rebuilt' : 'unmatched';
      for (const node of nodes) detach(node, detachedWarning(node.path, this.path, cause));
    }
  }

  /**
   * Индекс за концом массива — ошибка, а не «в конец»: `splice` молча сдвигал бы элемент на
   * другой индекс, и вызывающий код получал бы путь, которого не просил. Подсказка, как добавить
   * в конец, — только в разработке.
   */
  private beyondEnd(op: string, index: number, last: number): RangeError {
    const length = this.items.peek().length;
    let message =
      `[@reformer/core] ${modelPath(this.path)}.${op}: индекс ${index} за концом массива (длина ${length}, ` +
      `наибольший допустимый — ${last}).`;
    if (
      /* @__PURE__ */ canReadNodeEnvironment() &&
      process.env.NODE_ENV !== 'production' &&
      op.startsWith('insertAt')
    ) {
      message += ' Добавить в конец — push(…) или insertAt(length, …).';
    }
    return new RangeError(message);
  }

  push(value?: unknown): void {
    this.items.append(this.build(this.fresh(value), this.items.peek().length));
  }
  insertAt(index: number, value?: unknown): void {
    if (!Number.isInteger(index) || index < 0) return;
    const arr = [...this.items.peek()];
    if (index > arr.length) throw this.beyondEnd(`insertAt(${index})`, index, arr.length);
    arr.splice(index, 0, this.build(this.fresh(value), index));
    this.reorder(arr, range(index + 1, arr.length));
  }
  removeAt(index: number): void {
    const arr = [...this.items.peek()];
    // `removeAt(list.findIndex(…))` без находки не должен удалять последний элемент.
    if (!Number.isInteger(index) || index < 0 || index >= arr.length) return;
    const removed = arr.splice(index, 1);
    this.reorder(arr, range(index, arr.length));
    this.drop(removed, false);
  }
  move(from: number, to: number): void {
    const arr = [...this.items.peek()];
    if (!Number.isInteger(from) || !Number.isInteger(to) || from < 0 || to < 0) return;
    const last = arr.length - 1;
    if (from > last) throw this.beyondEnd(`move(${from}, ${to})`, from, last);
    if (to > last) throw this.beyondEnd(`move(${from}, ${to})`, to, last);
    if (from === to) return;
    const [moved] = arr.splice(from, 1);
    arr.splice(to, 0, moved);
    this.reorder(arr, range(Math.min(from, to), Math.max(from, to) + 1));
  }
  swap(a: number, b: number): void {
    const arr = [...this.items.peek()];
    if (a < 0 || b < 0 || a >= arr.length || b >= arr.length || a === b) return;
    [arr[a], arr[b]] = [arr[b], arr[a]];
    this.reorder(arr, [a, b]);
  }
  clear(): void {
    const items = this.items.peek();
    // Пустой массив не пишется: подписчики состава не уведомляются зря.
    if (items.length === 0) return;
    this.items.replace([]);
    this.drop(items, false);
  }

  /**
   * Агрегат массива — его значение одним массивом, со структурным шарингом (см.
   * {@link ModelGroupNode.aggregate}). Читает состав (`items.value`), поэтому `push`, `removeAt` и
   * `move` пересобирают массив, а строки, которых изменение не коснулось, остаются теми же
   * объектами. Строки, сохранённые сверкой по ключу, — тоже.
   */
  aggregate(): ReadonlySignal<unknown[]> {
    return (this.aggregateSignal ??= computed(() => seal(this.items.value.map(aggregated))));
  }

  peek(): unknown[] {
    return this.items.peek().map((node) => node.peek());
  }
  /** Копия значения для точки отсчёта: значения `opaque` — по ссылке. */
  snapshot(): unknown[] {
    return this.items.peek().map((node) => node.snapshot());
  }
  /**
   * Новый состав массива. Элемент-объект без части ключей (строка заказа с сервера без колонки,
   * которой там нет) дополняется из шаблона, как у `push`: иначе у строки нет узлов этих полей, и
   * разметка строки обращается к несуществующему полю. Не объект на месте группы строки в dev —
   * ошибка до записи ({@link nonObjectRows}).
   */
  set(value: unknown): void {
    if (/* @__PURE__ */ canReadNodeEnvironment() && process.env.NODE_ENV !== 'production') {
      const rejected = nonObjectRows(this, value);
      if (rejected.length > 0) {
        throw new TypeError(
          `[@reformer/core] ${modelPath(this.path)}: ` +
            nonObjectMessage(rejected, 'ничего не записано')
        );
      }
    }
    this.assign(value);
  }
  /**
   * Новый состав без проверки: так массив возвращается к своему же снимку, а строка, которую
   * сверка оставила, принимает своё значение. Тот же состав и значения не пишутся вовсе.
   *
   * Массив с ключом сверяет строки по ключу ({@link reconcile}). Без ключа строки собираются
   * заново, а прежние снимаются ({@link drop}). Запись без ключа пропускается, только если у строк
   * прежние и значения, и вид узлов ({@link holds}): строка-лист, в которую записали объект
   * (строка начата с `null`), собирается группой, как при любой записи массива, — дерево не
   * зависит от истории записей. @internal
   */
  assign(value: unknown): void {
    const blank = this.template();
    const rows = (Array.isArray(value) ? value : []).map((v) =>
      blank && isPlainObject(v) ? fillFromBlank(this.instantiate(blank), v) : v
    );
    const key = this.keySpec();
    if (key !== undefined) {
      this.reconcile(rows, key);
      return;
    }
    if (holds(this, rows)) return;
    const previous = this.items.peek();
    this.items.replace(rows.map((v, i) => this.build(v, i)));
    this.drop(previous, true);
  }
  /**
   * Производный ли массив — цель `computeFrom` или поле с `markDerived`. Его, как и производный
   * лист, не пишут запись данных группы (`set`, `patch`) и сброс, и в `isDirty` он не входит.
   */
  derived(): boolean {
    return derivedHandle(this.handle);
  }

  /**
   * Сверка строк по ключу. Новая строка берёт прежнюю строку с тем же ключом
   * ({@link matchByKey}), если та той же формы ({@link sameShape}), и получает в неё своё
   * значение — пишутся только отличающиеся листья ({@link writeInto}). Иначе строка собирается
   * заново. Состав пишется, только если он изменился; путь пересчитывается у строк, сменивших
   * место. Всё — одной транзакцией: подписчик видит итог один раз.
   */
  private reconcile(rows: readonly unknown[], key: RowKey): void {
    if (/* @__PURE__ */ canReadNodeEnvironment() && process.env.NODE_ENV !== 'production') {
      warnObjectKey(this.path, rows, key);
    }
    const previous = this.items.peek();
    const matched = matchByKey(previous, rows, key);
    const dropped = new Set(previous);
    batch(() => {
      const moved: number[] = [];
      const next = rows.map((row, index) => {
        const node = matched[index];
        if (node === undefined || !sameShape(node, row)) return this.build(row, index);
        dropped.delete(node);
        writeInto(node, row);
        if (node !== previous[index]) moved.push(index);
        return node;
      });
      // Новая строка занимает место снятой либо удлиняет массив, поэтому состав тот же, только
      // если длина прежняя, никто не снят и не сдвинут.
      if (next.length !== previous.length || dropped.size > 0 || moved.length > 0) {
        this.reorder(next, moved);
      }
    });
    this.drop(dropped, true);
  }

  resetToInitial(): void {
    if (!this.derived()) this.assign(clone(this.initial));
  }
  /**
   * Новая точка отсчёта массива и его строк. Снимок строк переснимается тоже: строка, которую
   * запись с ключом оставила прежним узлом, или строка, которую не переписывали, держит снимок
   * своей сборки, и её сброс (поле формы строки, под-модель строки) возвращал бы значение до
   * загрузки, а не то, к которому возвращает `model.reset()`.
   */
  captureInitial(): void {
    for (const node of this.items.peek()) node.captureInitial();
    this.initial = this.snapshot();
  }
  /** Элементы точки отсчёта — копия: правка полученного снимок не трогает. */
  reference(): unknown[] {
    return clone(this.initial);
  }
  dirty(): boolean {
    return this.differsFrom(this.initial);
  }
  /**
   * Отличается ли массив от снимка: другая длина либо отличается элемент. Сверка идёт по узлам, а
   * не по значению целиком — производные поля строк (цели `compute` поведения строки) не в счёт.
   * Производный массив целиком отличием не считается, как производный лист.
   */
  differsFrom(snapshot: unknown): boolean {
    if (this.derived()) return false;
    const items = this.items.peek();
    if (!Array.isArray(snapshot) || snapshot.length !== items.length) return true;
    return items.some((node, index) => node.differsFrom(snapshot[index]));
  }
}

/**
 * Помечена ли ручка узла производной (`markDerived`). Ручку массиву и полю `nullable` заводит
 * `model-signals-proxy`; узел без ручки ещё никто не мог пометить.
 */
const derivedHandle = (handle: object | undefined): boolean =>
  handle !== undefined && isDerived(handle as Signal<unknown>);

/**
 * Поле {@link nullable}: группа, пока значение не `null`. Группа значения лежит в сигнале: ручка
 * `model.$.<поле>`, её агрегат и обращение к сигналам полей (`model.$.user.name`) внутри
 * `computed` подписываются на её смену и переходят на новую группу.
 */
export class ModelNullableNode {
  readonly kind = 'nullable' as const;
  /** Группа значения; `null` — значение поля `null`. */
  readonly group: Signal<ModelGroupNode | null>;
  /** Слот ноды формы последней сборки над узлом — его ведёт реестр форм. @internal */
  formSlot: unknown = undefined;
  /**
   * Ручка поля в дереве `$` — её заводит `model-signals-proxy`. Пометку производного
   * (`markDerived(model.$.user)`, цель `computeFrom`) несёт ручка, а не узел. @internal
   */
  handle: object | undefined = undefined;
  private initial: Record<string, unknown> | null;
  private readonly pathCell = new PathCell();
  // Образец группы — один вызов шаблона: из него вложенные массивы и пометки берут шаблоны, если
  // объект пришёл обычными данными.
  private sample: { readonly value: unknown } | undefined;
  private aggregateSignal: ReadonlySignal<Record<string, unknown> | null> | undefined;

  /**
   * @param blank - Шаблон группы ({@link nullable}).
   * @param value - Начальное значение: `null`, объект или пометка `nullable` с ним.
   */
  constructor(
    readonly blank: Blank | undefined,
    value: unknown,
    public path: string
  ) {
    this.group = signal(this.build(unmark(value)));
    this.initial = this.snapshot();
  }

  /** Образец группы из шаблона — для вложенных пометок и для проверки записи в разработке. */
  readonly shape: Shape = () => {
    if (!this.blank) return undefined;
    this.sample ??= { value: this.blank() };
    return this.sample.value;
  };

  /**
   * Объект с недостающими ключами из шаблона. Первое значение шаблона становится и образцом
   * группы — отдельного вызова ради образца нет.
   */
  private fill(value: object): unknown {
    if (!this.blank) return value;
    const template = this.blank();
    this.sample ??= { value: template };
    return fillFromBlank(template, value);
  }

  /** Группа значения; не объект (`null`, примитив) — группы нет. */
  private build(value: unknown): ModelGroupNode | null {
    return isPlainObject(value)
      ? new ModelGroupNode(this.fill(value) as Record<string, unknown>, this.path, this.shape)
      : null;
  }

  /**
   * Новая группа значения. Прежняя снимается: её сигналы живы, но модель их не видит, и в
   * разработке запись в них предупреждает ({@link detach}).
   */
  private replace(next: ModelGroupNode | null): void {
    const previous = this.group.peek();
    if (previous === next) return;
    this.group.value = next;
    if (
      previous !== null &&
      /* @__PURE__ */ canReadNodeEnvironment() &&
      process.env.NODE_ENV !== 'production'
    ) {
      const at = this.path;
      detach(
        previous,
        warnOnce(
          () =>
            `${modelPath(at)}: запись в поле группы, которой больше нет: в поле записали null, ` +
            `и группа снята. ${UNSEEN} Берите поля заново, когда значение не null: ` +
            `model.$.${at}.<поле> или modelOf(model.$.${at}).`
        )
      );
    }
  }

  rebase(path: string): void {
    this.path = path;
    this.pathCell.move(path);
    this.group.peek()?.rebase(path);
  }

  /** Путь как сигнал: у поля строки массива меняется вместе с индексом строки. */
  livePath(): ReadonlySignal<string> {
    return this.pathCell.live(this.path);
  }

  /** Агрегат поля: `null` либо агрегат группы — тот же объект (см. {@link ModelGroupNode.aggregate}). */
  aggregate(): ReadonlySignal<Record<string, unknown> | null> {
    return (this.aggregateSignal ??= computed(() => this.group.value?.aggregate().value ?? null));
  }
  peek(): Record<string, unknown> | null {
    return this.group.peek()?.peek() ?? null;
  }
  snapshot(): Record<string, unknown> | null {
    return this.group.peek()?.snapshot() ?? null;
  }

  /**
   * Запись значения целиком: `null` снимает группу, объект собирает её или пишет в неё. В
   * разработке не объект и не `null` — ошибка до записи, как и не объект на месте вложенной
   * группы ({@link nonObjectNullable}).
   */
  set(value: unknown): void {
    if (/* @__PURE__ */ canReadNodeEnvironment() && process.env.NODE_ENV !== 'production') {
      const next = unmark(value);
      if (next != null && !isPlainObject(next)) {
        throw new TypeError(
          `[@reformer/core] ${modelPath(this.path)}: в поле «группа или null» передан не объект ` +
            'и не null — ничего не записано.'
        );
      }
      const rejected: string[] = [];
      nonObjectNullable(this, next, false, rejected, rejected);
      if (rejected.length > 0) {
        throw new TypeError(
          `[@reformer/core] ${modelPath(this.path)}: ` +
            nonObjectMessage(rejected, 'ничего не записано')
        );
      }
    }
    this.write(value, undefined);
  }

  /**
   * Запись значения. `null` снимает группу; объект в поле без группы собирает её. Объект в поле с
   * группой при записи целиком пишет только отличающиеся значения ({@link writeInto}), а объект с
   * другим набором полей собирает группу заново, как строку массива; частичная запись сливает
   * ключи в группу. Не объект — не пишется (в разработке до записи не доходит). @internal
   */
  write(value: unknown, missing: string[] | undefined, partial = false): void {
    const next = unmark(value);
    const group = this.group.peek();
    if (next == null) this.replace(null);
    else if (!isPlainObject(next)) return;
    else if (group === null) this.replace(this.build(next));
    else if (partial) group.write(next, missing, true);
    else {
      const full = this.fill(next);
      if (sameShape(group, full)) batch(() => writeInto(group, full));
      else this.replace(this.build(next));
    }
  }

  /**
   * Производное ли поле — цель `computeFrom` или поле с `markDerived`. Его, как и производный
   * массив, не пишут запись данных группы (`set`, `patch`, гидратация) и сброс, и в `isDirty` оно
   * не входит.
   */
  derived(): boolean {
    return derivedHandle(this.handle);
  }

  resetToInitial(): void {
    if (!this.derived()) this.write(clone(this.initial), undefined);
  }
  /** Новая точка отсчёта поля и его группы: сброс поля формы над полем группы — к ней же. */
  captureInitial(): void {
    this.group.peek()?.captureInitial();
    this.initial = this.snapshot();
  }
  /** Значение точки отсчёта — копия: правка полученного снимок не трогает. */
  reference(): Record<string, unknown> | null {
    return clone(this.initial);
  }
  dirty(): boolean {
    return this.differsFrom(this.initial);
  }
  /** Производное поле отличием не считается, как производный лист и массив. */
  differsFrom(snapshot: unknown): boolean {
    if (this.derived()) return false;
    const group = this.group.peek();
    return group === null ? snapshot != null : group.differsFrom(snapshot);
  }
}

/**
 * Тот же ли вид у узла, что собрала бы из значения новая строка: массив — из массива, группа — из
 * объекта с тем же набором полей той же формы, поле `nullable` — из объекта или `null`, лист — из
 * остального, лист `opaque` — из чего угодно. Строку другой формы сверка собирает заново — так
 * запись с ключом даёт то же дерево, что и без ключа. Строки вложенных массивов не сверяются:
 * массив сверяет их сам, когда в него пишут значение.
 */
function sameShape(node: ModelNode, value: unknown): boolean {
  if (node.kind === 'array') return Array.isArray(value);
  if (node.kind === 'leaf') return node.opaque || (!Array.isArray(value) && !isPlainObject(value));
  if (node.kind === 'nullable') {
    const next = unmark(value);
    return next == null || isPlainObject(next);
  }
  if (!isPlainObject(value)) return false;
  const keys = Object.keys(value);
  return (
    keys.length === node.children.size &&
    keys.every((key) => {
      const child = node.children.get(key);
      return child !== undefined && sameShape(child, value[key]);
    })
  );
}

/**
 * Не изменит ли значение узел: тот же вид ({@link sameShape}) — со строками вложенных массивов —
 * и те же значения листьев ({@link ModelLeafNode.holds}). Сверка идёт по узлам, без снимка
 * значения целиком.
 */
function holds(node: ModelNode, value: unknown): boolean {
  if (node.kind === 'leaf') return sameShape(node, value) && node.holds(value);
  if (node.kind === 'array') {
    const rows = node.items.peek();
    return (
      Array.isArray(value) &&
      rows.length === value.length &&
      rows.every((row, index) => holds(row, value[index]))
    );
  }
  if (node.kind === 'nullable') {
    const group = node.group.peek();
    const next = unmark(value);
    // Без шаблона: проверка не вызывает его. Объект без части ключей шаблона — изменение, и запись
    // собирает строку заново: осторожная ошибка, а не потерянная запись.
    return group === null ? next == null : isPlainObject(next) && holds(group, next);
  }
  if (!isPlainObject(value)) return false;
  const keys = Object.keys(value);
  return (
    keys.length === node.children.size &&
    keys.every((key) => {
      const child = node.children.get(key);
      return child !== undefined && holds(child, value[key]);
    })
  );
}

/**
 * Записать в узел значение той же формы ({@link sameShape}). Лист пишется, только если значение
 * отличается ({@link ModelLeafNode.holds}): равная дата или копия списка подписчиков не будит.
 * Производные поля не затираются — ими владеет поведение, как и при записи группы; производные
 * вложенный массив и поле `nullable` ({@link ModelArrayNode.derived}) — тоже. Вложенный массив и
 * поле `nullable` пишут значение сами.
 */
function writeInto(node: ModelNode, value: unknown): void {
  if (node.kind === 'array') {
    if (!node.derived()) node.assign(value);
  } else if (node.kind === 'nullable') {
    if (!node.derived()) node.write(value, undefined);
  } else if (node.kind === 'group') {
    for (const [key, child] of node.children) {
      writeInto(child, (value as Record<string, unknown>)[key]);
    }
  } else if (!isDerived(node.signal) && !node.holds(value)) {
    node.signal.value = value;
  }
}

/** Аксессор `value` сигнала из его прототипа — через него идёт запись в снятую строку. */
let signalValue: PropertyDescriptor | undefined;

/**
 * Снять узел, которого больше нет в модели: строку массива или группу поля `nullable`. Сигналы
 * узла живы и записываемы, но модель их больше не видит: `get()`, `model.$`, `isDirty` и
 * сохранение читают новые узлы. Поэтому в разработке запись в его листья, в состав вложенного
 * массива и в поле `nullable` предупреждает — `warn` выводит одно предупреждение на узел. Сама
 * запись проходит, как прежде.
 *
 * Только для разработки: перехват — собственное свойство `value` снятого сигнала поверх
 * аксессора прототипа, а живые сигналы модели не трогаются.
 */
function detach(node: ModelNode, warn: () => void): void {
  const guard = (target: Signal<unknown>): void => {
    signalValue ??= Object.getOwnPropertyDescriptor(Object.getPrototypeOf(target), 'value');
    const { get, set } = signalValue as PropertyDescriptor;
    Object.defineProperty(target, 'value', {
      configurable: true,
      get,
      set(next: unknown) {
        warn();
        set?.call(this, next);
      },
    });
  };
  if (node.kind === 'leaf') guard(node.signal);
  else if (node.kind === 'group') for (const child of node.children.values()) detach(child, warn);
  else if (node.kind === 'nullable') {
    guard(node.group);
    const group = node.group.peek();
    if (group !== null) detach(group, warn);
  } else {
    guard(node.items.version);
    node.items.peek().forEach((row) => detach(row, warn));
  }
}

/**
 * Почему строки больше нет в массиве: её удалили (`removeAt`, `clear`); запись массива целиком
 * собрала все строки заново (массив без ключа); в записи массива с ключом не нашлось строки с её
 * ключом той же формы.
 */
type DetachCause = 'removed' | 'rebuilt' | 'unmatched';

const DETACH_CAUSES: Record<DetachCause, string> = {
  removed: 'её удалили (removeAt, clear)',
  rebuilt: 'запись массива целиком (set, patch, reset, присваивание) собрала все строки заново',
  unmatched:
    'в записи массива целиком (set, patch, reset, присваивание) нет строки с её ключом, либо у ' +
    'строки сменился набор полей',
};

/** Что видно и чего не видно после записи в снятый узел — общая часть предупреждений. */
const UNSEEN =
  'Модель эту запись не видит: её нет ни в get(), ни в model.$, ни в isDirty и сохранении.';

/** Предупреждение о записи в снятый узел — одно на узел; текст собирается при выводе. */
function warnOnce(message: () => string): () => void {
  let warned = false;
  return () => {
    if (warned) return;
    warned = true;
    console.warn(`[@reformer/core] ${message()}`);
  };
}

/** Предупреждение о записи в снятую строку — одно на строку. */
const detachedWarning = (rowPath: string, arrayPath: string, cause: DetachCause): (() => void) =>
  warnOnce(
    () =>
      `${modelPath(rowPath)}: запись в строку, которой больше нет в массиве ` +
      `${modelPath(arrayPath)}: ${DETACH_CAUSES[cause]}. ${UNSEEN} Берите строку из массива ` +
      'заново — по индексу или через at(i).' +
      (cause === 'rebuilt'
        ? ' Чтобы запись массива целиком сохраняла строки, объявите ключ строки: ' +
          "arrayOf(blank, items, { key: 'id' })."
        : '')
  );

/**
 * Пути групп, на место которых значение кладёт не объект: самой группы и вложенных. Ключ, которого
 * в значении нет, и `undefined` при частичном обновлении — «не трогать», а не запись.
 *
 * Группа такое значение не хранит, и запись молча потерялась бы, поэтому в dev `set` группы
 * бросает и не пишет ничего, а `patch` предупреждает и оставляет группу прежней. В production
 * проверки нет: группа остаётся прежней, остальные поля записываются.
 *
 * @param rows - Куда складывать пути групп строк массивов, которые значение заменяет целиком
 *   ({@link nonObjectRows}).
 */
function nonObjectGroups(
  group: ModelGroupNode,
  value: unknown,
  partial: boolean,
  rows: string[],
  found: string[] = []
): string[] {
  if (value == null || typeof value !== 'object') {
    found.push(group.path);
    return found;
  }
  const v = value as Record<string, unknown>;
  for (const [key, node] of group.children) {
    if (node.kind === 'leaf' || !(key in v) || (partial && v[key] === undefined)) continue;
    if (node.kind === 'group') nonObjectGroups(node, v[key], partial, rows, found);
    else if (node.kind === 'array') nonObjectRows(node, v[key], rows);
    else nonObjectNullable(node, v[key], partial, rows, found);
  }
  return found;
}

/**
 * Пути групп поля {@link nullable}, на место которых значение кладёт не объект. `null` — законное
 * значение поля; не объект на месте самого поля — тоже ошибка, как у группы. Объект сверяется с
 * группой поля, а у поля без группы — с её шаблоном ({@link nonObjectFields}).
 */
function nonObjectNullable(
  node: ModelNullableNode,
  value: unknown,
  partial: boolean,
  rows: string[],
  found: string[]
): void {
  const next = unmark(value);
  if (next == null) return;
  const group = node.group.peek();
  if (!isPlainObject(next)) found.push(node.path);
  else if (group !== null) nonObjectGroups(group, next, partial, rows, found);
  else nonObjectFields(node.shape(), next, node.path, found);
}

/**
 * Пути групп строк, на место которых новый состав массива кладёт не объект: иначе группа строки
 * молча стала бы листом. В dev такая запись — ошибка, и ничего не записывается: и присваивание
 * массива, и `set`/`patch` с ним проверяют все строки до записи.
 *
 * Строка, у которой есть прежняя строка-группа, сверяется с ней — это запись в её группы. Прежняя —
 * строка того же индекса, а у массива с ключом — строка с тем же ключом ({@link matchByKey}). Новая
 * строка (за концом прежних, с новым ключом или на месте строки-листа) собирается из шаблона
 * `arrayOf`, и сверяется с ним ({@link nonObjectFields}); без шаблона её форма ничем не задана.
 * Строка `null` целиком — законный элемент. С шаблоном ключ `undefined` — «взять из шаблона».
 */
function nonObjectRows(array: ModelArrayNode, rows: unknown, found: string[] = []): string[] {
  if (!Array.isArray(rows)) return found;
  const blank = array.template();
  const key = array.keySpec();
  const nodes = key === undefined ? array.items.peek() : matchByKey(array.items.peek(), rows, key);
  for (let index = 0; index < rows.length; index++) {
    const row: unknown = rows[index];
    if (row === null || typeof row !== 'object') continue;
    const node = nodes[index];
    if (node?.kind === 'group') nonObjectGroups(node, row, blank !== undefined, found, found);
    else if (blank) nonObjectFields(blank(), row, joinPath(array.path, index), found);
  }
  return found;
}

/**
 * Пути групп образца новой строки (значения шаблона), на место которых значение кладёт не объект.
 * `undefined` — «взять из шаблона», а не запись.
 */
function nonObjectFields(shape: unknown, value: object, path: string, found: string[]): void {
  if (!isPlainObject(shape)) return;
  for (const [key, part] of Object.entries(value)) {
    if (!isPlainObject(shape[key]) || part === undefined) continue;
    if (part === null || typeof part !== 'object') found.push(joinPath(path, key));
    else nonObjectFields(shape[key], part, joinPath(path, key), found);
  }
}

/** Идёт ли сборка узлов: вложенные узлы собираются без своей проверки на цикл. */
let building = false;

/**
 * Собрать узлы; цикл в значении — понятная ошибка с путём вместо переполнения стека. Проверяет
 * внешний вызов сборки: путь цикла ищется от начала собираемого значения, а у вложенного узла он
 * начинался бы с середины цикла.
 */
function guardBuild<N extends ModelNode>(value: unknown, path: string, build: () => N): N {
  const outer = building;
  building = true;
  try {
    return build();
  } catch (error) {
    throw cycleErrorOr(error, [value], path);
  } finally {
    building = outer;
  }
}

/**
 * Корень модели для `createModel`: группа из начального значения. В разработке корень проверяется
 * всегда — даже модель, созданная посреди сборки другой (в геттере данных), сообщает о цикле своим
 * путём. Проверка выбирается при загрузке модуля, как у `clone`; в production её нет.
 */
export const buildRootNode: (initial: Record<string, unknown>) => ModelGroupNode =
  /* @__PURE__ */ canReadNodeEnvironment() && process.env.NODE_ENV !== 'production'
    ? (initial) => guardBuild(initial, '', () => new ModelGroupNode(initial, ''))
    : (initial) => new ModelGroupNode(initial, '');

/**
 * Собрать узел значения; в разработке внешний вызов сборки проверяется на цикл
 * ({@link guardBuild}).
 */
const buildNode: (value: unknown, path: string, shape?: Shape) => ModelNode =
  /* @__PURE__ */ canReadNodeEnvironment() && process.env.NODE_ENV !== 'production'
    ? (value, path, shape) =>
        building
          ? makeNode(value, path, shape)
          : guardBuild(value, path, () => makeNode(value, path, shape))
    : makeNode;

/**
 * Узел по значению и пометке места. Пометка — у самого значения ({@link opaque}, {@link nullable})
 * либо у образца того же места в шаблоне родительского массива: так строка, пришедшая обычными
 * данными, получает те же листья `opaque` и поля `nullable`, что и строка из шаблона. Образец
 * читается только для объектов и `null` — примитив всегда лист — и только если пометки
 * заводились ({@link marksInUse}).
 */
function makeNode(value: unknown, path: string, shape?: Shape): ModelNode {
  if (typeof value !== 'object') return new ModelLeafNode(value, path);
  if (marksInUse) {
    const own = nullableMarkOf(value);
    if (own) return new ModelNullableNode(own.blank, own.value, path);
    const pattern = shape?.();
    const mark = nullableMarkOf(pattern);
    if (mark) return new ModelNullableNode(mark.blank, value, path);
    if (isOpaqueValue(value) || isOpaqueValue(pattern)) return new ModelLeafNode(value, path, true);
  }
  if (Array.isArray(value)) return new ModelArrayNode(value, path, shape);
  if (isPlainObject(value)) {
    if (
      /* @__PURE__ */ canReadNodeEnvironment() &&
      process.env.NODE_ENV !== 'production' &&
      isClassInstance(value)
    ) {
      warnClassInstance(value, path);
    }
    return new ModelGroupNode(value, path, shape);
  }
  return new ModelLeafNode(value, path);
}

/** Начальное значение элемента как шаблон: фабрика — как есть, значение — копией. */
export const blankFrom = (initialValue: unknown): Blank =>
  typeof initialValue === 'function' ? (initialValue as Blank) : () => clone(initialValue);
