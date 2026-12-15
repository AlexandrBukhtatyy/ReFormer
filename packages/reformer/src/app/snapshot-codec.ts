/**
 * Снимок приложения для SSR: формат, кодек и перенос снимка с сервера на клиент.
 *
 * JSON теряет типы листьев: `Date` приходит строкой, `Map` и `Set` — пустым объектом, `BigInt`
 * роняет `JSON.stringify`, а `undefined` пропадает из объекта и становится `null` в массиве.
 * Гидратация записала бы строку в поле с датой. Поэтому снимок кодируется: такие значения
 * заменяются объектами с меткой типа, а декодер собирает их обратно.
 *
 * - {@link encodeSnapshot} и {@link decodeSnapshot} — снимок в значение, которое переживает
 *   `JSON.stringify`, и обратно: для своего транспорта (`TransferState` Angular, ответ API).
 * - {@link serializeSnapshot} — снимок в `<script type="application/json">` для HTML ответа,
 *   {@link readSnapshot} — чтение этого `<script>` на клиенте.
 *
 * Формат один для React, Vue и Angular; версия формата — поле `v` снимка.
 *
 * @module app/snapshot-codec
 */

import { canReadNodeEnvironment } from '../runtime-environment';

/**
 * Снимок приложения: состояние модели и уровней в одной точке времени. Сервер отдаёт его клиенту
 * в HTML ({@link serializeSnapshot}), клиент гидратирует по нему приложение ({@link readSnapshot}).
 *
 * @group Levels
 */
export interface AppSnapshot {
  /** Версия формата снимка. Снимок другой версии {@link decodeSnapshot} не читает. */
  v: 1;
  /** Значение модели приложения. */
  model?: unknown;
  /** Состояние уровней приложения: ключ уровня → имя из `ctx.state` → значение. */
  levels?: Record<string, Record<string, unknown>>;
  /** Состояние локальных уровней с ключом: ключ → имя из `ctx.state` → значение. */
  local?: Record<string, Record<string, unknown>>;
}

/** `id` элемента `<script>` со снимком по умолчанию: его пишет сервер и ищет клиент. */
const SNAPSHOT_ID = '__REFORMER_STATE__';

/**
 * Ключ метки типа в закодированном значении: `{ $t: 'Date', v: '2026-01-01T00:00:00.000Z' }`.
 * Свой объект с таким ключом кодируется меткой `Object`, поэтому с меткой он не спутается.
 */
const TAG = '$t';

/** Код ошибки кодека: значение не переносится в снимок или снимок замкнут в цикл. */
type SnapshotErrorCode = 'SNAPSHOT_UNSERIALIZABLE' | 'SNAPSHOT_CYCLE';

/** Ошибка кодека с кодом: `error.code === 'SNAPSHOT_CYCLE'`. */
function snapshotError(code: SnapshotErrorCode, message: string): TypeError {
  return Object.assign(new TypeError(`[@reformer/core] ${code}: ${message}`), { code });
}

/**
 * Путь значения в снимке так, как его пишут в коде: `model.user.birthDate`; корень — `snapshot`,
 * как параметр кодека.
 */
const pathOf = (keys: readonly (string | number)[]): string => keys.join('.') || 'snapshot';

/**
 * Снимок в значение, которое переживает `JSON.stringify`: `Date`, `Map`, `Set`, `BigInt`,
 * `undefined`, `NaN` и `±Infinity` заменяются объектами с меткой типа, вложенные — тоже. `Error`
 * переносится именем и сообщением, без стека: стек раскрыл бы пути сервера.
 *
 * Функция, символ и экземпляр класса (кроме перечисленных) в снимок не переносятся — это
 * `TypeError` с кодом `SNAPSHOT_UNSERIALIZABLE` и путём значения; цикл — `TypeError` с кодом
 * `SNAPSHOT_CYCLE`. Общая ссылка в соседних ветках не цикл: она кодируется дважды. Ключи-символы и
 * неперечисляемые свойства пропускаются, как в `JSON.stringify`.
 *
 * @param snapshot - Снимок приложения.
 * @returns Закодированный снимок: обычные объекты, массивы, строки, конечные числа, `boolean` и
 *   `null`.
 * @throws TypeError `SNAPSHOT_UNSERIALIZABLE` или `SNAPSHOT_CYCLE`.
 *
 * @group Levels
 *
 * @example
 * ```typescript
 * import { decodeSnapshot, encodeSnapshot } from '@reformer/core/app';
 *
 * const encoded = encodeSnapshot({ v: 1, model: { birthDate: new Date('1990-05-01') } });
 * const json = JSON.stringify(encoded); // дата — объект с меткой, а не строка
 * decodeSnapshot(JSON.parse(json))?.model; // { birthDate: Date }
 * ```
 */
export function encodeSnapshot(snapshot: AppSnapshot): unknown {
  /** Путь текущего значения: ключи от корня снимка. */
  const keys: (string | number)[] = [];
  /** Объекты на текущей ветке обхода и глубина пути, на которой их встретили. */
  const ancestors = new Map<object, number>();

  /**
   * Ошибка значения, которое снимок не переносит: функции, символа или экземпляра класса. Что это
   * за значение, сообщение называет только в режиме разработки — в production его текста нет.
   */
  function unserializable(value: unknown): TypeError {
    let message = pathOf(keys);
    if (/* @__PURE__ */ canReadNodeEnvironment() && process.env.NODE_ENV !== 'production') {
      const prototype = typeof value === 'object' ? (Object.getPrototypeOf(value) as object) : null;
      const kind =
        typeof value === 'function'
          ? 'функция'
          : prototype
            ? `экземпляр класса ${prototype.constructor?.name || '(без имени)'}`
            : 'символ';
      message =
        `${pathOf(keys)} — ${kind} не переносится в снимок. Снимок — данные: строки, числа, ` +
        'boolean, null, undefined, Date, Map, Set, BigInt, Error, массивы и plain-объекты. ' +
        'Уберите значение из снимка (ctx.state(name, signal, { ssr: false })) или приведите ' +
        'его к данным в serialize объявления.';
    }
    return snapshotError('SNAPSHOT_UNSERIALIZABLE', message);
  }

  /** Закодировать значение под ключом `key` текущего пути. */
  function child(key: string | number, value: unknown): unknown {
    keys.push(key);
    const encoded = encode(value);
    keys.pop();
    return encoded;
  }

  /** Закодировать значение текущего пути и вложенные в него. */
  function encode(value: unknown): unknown {
    switch (typeof value) {
      case 'string':
      case 'boolean':
        return value;
      case 'number':
        return Number.isFinite(value) ? value : { [TAG]: 'Number', v: String(value) };
      case 'bigint':
        return { [TAG]: 'BigInt', v: value.toString() };
      case 'undefined':
        return { [TAG]: 'undefined' };
      case 'function':
      case 'symbol':
        throw unserializable(value);
    }
    if (value === null) return null;
    const object = value as object;
    if (object instanceof Date) {
      return { [TAG]: 'Date', v: Number.isNaN(object.getTime()) ? null : object.toISOString() };
    }
    if (object instanceof Error) return { [TAG]: 'Error', v: [object.name, object.message] };
    const depth = ancestors.get(object);
    if (depth !== undefined) {
      let message = `${pathOf(keys)} → ${pathOf(keys.slice(0, depth))}`;
      if (/* @__PURE__ */ canReadNodeEnvironment() && process.env.NODE_ENV !== 'production') {
        message =
          `${pathOf(keys)} ссылается на ${pathOf(keys.slice(0, depth))} — снимок замкнут в ` +
          'цикл. DOM-элемент, ref компонента и объект с обратной ссылкой держите вне снимка.';
      }
      throw snapshotError('SNAPSHOT_CYCLE', message);
    }
    ancestors.set(object, keys.length);
    let encoded: unknown;
    if (Array.isArray(object)) {
      encoded = Array.from(object, (item, index) => child(index, item));
    } else if (object instanceof Map) {
      encoded = {
        [TAG]: 'Map',
        v: Array.from(object, ([key, item], index) => {
          // Ключ-объект в пути не прочесть — вместо него номер записи.
          const segment = typeof key === 'string' || typeof key === 'number' ? key : index;
          return [child(segment, key), child(segment, item)];
        }),
      };
    } else if (object instanceof Set) {
      encoded = { [TAG]: 'Set', v: Array.from(object, (item, index) => child(index, item)) };
    } else {
      const prototype = Object.getPrototypeOf(object) as object | null;
      // Прототип прототипа есть только у экземпляра класса: у plain-объекта (и из другого realm)
      // прототип — Object.prototype, а у Object.create(null) прототипа нет.
      if (prototype !== null && Object.getPrototypeOf(prototype) !== null) {
        throw unserializable(object);
      }
      const record = object as Record<string, unknown>;
      // fromEntries, а не присваивание: ключ «__proto__» остаётся своим ключом объекта.
      const entries = Object.fromEntries(
        Object.keys(record).map((key) => [key, child(key, record[key])])
      );
      encoded = TAG in entries ? { [TAG]: 'Object', v: entries } : entries;
    }
    ancestors.delete(object);
    return encoded;
  }

  return encode(snapshot);
}

/** Раскодировать значение; объект без метки и с меткой `Object` — по ключам. */
function decode(value: unknown): unknown {
  if (typeof value !== 'object' || value === null) return value;
  if (Array.isArray(value)) return value.map(decode);
  const record = value as Record<string, unknown>;
  const payload = record.v;
  if (TAG in record) {
    switch (record[TAG]) {
      case 'undefined':
        return undefined;
      case 'Number':
        return Number(payload);
      case 'BigInt':
        return BigInt(payload as string);
      case 'Date':
        return new Date((payload as string | null) ?? Number.NaN);
      case 'Error': {
        const [name, message] = payload as [string, string];
        return Object.assign(new Error(message), { name });
      }
      case 'Map':
        return new Map(
          (payload as [unknown, unknown][]).map(([key, item]) => [decode(key), decode(item)])
        );
      case 'Set':
        return new Set((payload as unknown[]).map(decode));
      case 'Object':
        return decodeEntries(payload as Record<string, unknown>);
    }
  }
  return decodeEntries(record);
}

/** Раскодировать свойства объекта; ключ «__proto__» остаётся своим ключом объекта. */
function decodeEntries(record: Record<string, unknown>): Record<string, unknown> {
  return Object.fromEntries(Object.keys(record).map((key) => [key, decode(record[key])]));
}

/**
 * Значение от {@link encodeSnapshot} — обратно в снимок: метки типов становятся `Date`, `Map`,
 * `Set`, `BigInt`, `undefined`, `NaN` и `±Infinity`, `Error` (имя и сообщение). Значения новые:
 * общих ссылок с входом у снимка нет.
 *
 * Снимок другой версии формата (или не снимок) не читается: ответ `undefined`, в режиме
 * разработки — предупреждение. Приложение тогда стартует без снимка.
 *
 * @param encoded - Закодированный снимок, например `JSON.parse` строки от сервера.
 * @returns Снимок или `undefined`, если версия формата не `1`.
 *
 * @group Levels
 *
 * @example
 * ```typescript
 * import { decodeSnapshot, encodeSnapshot } from '@reformer/core/app';
 *
 * // Сервер: свой транспорт, например ответ API.
 * const body = JSON.stringify(encodeSnapshot(snapshot));
 * // Клиент:
 * const initialState = decodeSnapshot(await response.json());
 * ```
 */
export function decodeSnapshot(encoded: unknown): AppSnapshot | undefined {
  const version = (encoded as { v?: unknown } | null | undefined)?.v;
  if (version === 1) return decode(encoded) as AppSnapshot;
  if (/* @__PURE__ */ canReadNodeEnvironment() && process.env.NODE_ENV !== 'production') {
    console.warn(
      `[@reformer/core] снимок приложения не прочитан: версия формата ${String(version)}, а ` +
        'эта версия @reformer/core читает снимок версии 1. Приложение стартует без снимка — ' +
        'соберите сервер и клиент одной версией @reformer/core.'
    );
  }
  return undefined;
}

/**
 * Символ, опасный внутри `<script>`, — в escape-последовательность JSON: `<` закрыл бы элемент
 * (`</script>`, `<!--`), `>` и `&` экранируются для надёжности, U+2028 и U+2029 старые движки
 * читают как перевод строки.
 */
const escapeJson = (character: string): string =>
  `\\u${character.charCodeAt(0).toString(16).padStart(4, '0')}`;

/** Значение атрибута в двойных кавычках: `&`, `"`, `<` и `>` — числовыми ссылками. */
const escapeAttribute = (value: string): string =>
  value.replace(/[&"<>]/g, (character) => `&#${character.charCodeAt(0)};`);

/**
 * Снимок — в элемент `<script type="application/json">` для HTML ответа сервера. Значение
 * кодируется {@link encodeSnapshot}, а символы `<`, `>`, `&`, U+2028 и U+2029 в JSON заменяются
 * escape-последовательностями: строка `</script>` в данных элемент не закроет.
 *
 * Элемент пишется в HTML после разметки приложения; клиент читает его {@link readSnapshot}.
 *
 * @param snapshot - Снимок приложения (`app.snapshot({ for: 'ssr' })`).
 * @param options - `id` элемента (по умолчанию `__REFORMER_STATE__` — его же ищет
 *   {@link readSnapshot}) и CSP-`nonce` ответа.
 * @returns HTML элемента `<script>`.
 * @throws TypeError `SNAPSHOT_UNSERIALIZABLE` или `SNAPSHOT_CYCLE` — см. {@link encodeSnapshot}.
 *
 * @group Levels
 *
 * @example
 * ```typescript
 * import { serializeSnapshot } from '@reformer/core/app';
 *
 * // Сервер, после рендера:
 * const html = renderToString(<AppProvider app={app}><Root /></AppProvider>);
 * const state = serializeSnapshot(app.snapshot({ for: 'ssr' }), { nonce });
 * response.end(`<div id="root">${html}</div>${state}<script type="module" src="/client.js"></script>`);
 * ```
 */
export function serializeSnapshot(
  snapshot: AppSnapshot,
  options: { readonly id?: string; readonly nonce?: string } = {}
): string {
  const json = JSON.stringify(encodeSnapshot(snapshot)).replace(/[<>&\u2028\u2029]/g, escapeJson);
  const nonce = options.nonce === undefined ? '' : ` nonce="${escapeAttribute(options.nonce)}"`;
  return (
    `<script type="application/json" id="${escapeAttribute(options.id ?? SNAPSHOT_ID)}"${nonce}>` +
    `${json}</script>`
  );
}

/**
 * Снимок с сервера — на клиенте: прочитать элемент `<script>` от {@link serializeSnapshot},
 * удалить его из документа и раскодировать ({@link decodeSnapshot}).
 *
 * Элемент удаляется: данные не остаются в DOM, а повторное чтение (вторая фабрика приложения,
 * горячая замена модуля) получает `undefined`. Поэтому читайте снимок один раз, при загрузке
 * клиента, а не в компоненте.
 *
 * Без `document` (сервер), без элемента `<script>` с этим `id` (страница без SSR) — `undefined`.
 * Снимок другой версии формата или испорченный JSON — тоже `undefined`, в режиме разработки с
 * предупреждением: приложение стартует без снимка.
 *
 * @param id - `id` элемента; по умолчанию тот же, что у {@link serializeSnapshot}.
 * @returns Снимок или `undefined`.
 *
 * @group Levels
 *
 * @example
 * ```typescript
 * import { readSnapshot } from '@reformer/core/app';
 *
 * // Клиент, при загрузке модуля — до рендера:
 * const app = createAppForClient({ initialState: readSnapshot() });
 * hydrateRoot(root, <AppProvider app={app}><Root /></AppProvider>);
 * ```
 */
export function readSnapshot(id: string = SNAPSHOT_ID): AppSnapshot | undefined {
  if (typeof document === 'undefined') return undefined;
  const element = document.getElementById(id);
  // Чужой элемент с тем же id (не <script>) не трогаем.
  if (element?.localName !== 'script') return undefined;
  element.remove();
  try {
    return decodeSnapshot(JSON.parse(element.textContent as string));
  } catch (error) {
    if (/* @__PURE__ */ canReadNodeEnvironment() && process.env.NODE_ENV !== 'production') {
      console.warn(
        `[@reformer/core] снимок приложения в <script id="${id}"> не прочитан — приложение ` +
          'стартует без снимка:',
        error
      );
    }
    return undefined;
  }
}
