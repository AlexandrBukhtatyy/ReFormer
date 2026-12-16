/**
 * Кодеки параметров адреса для `bindQuery`: строка параметра ↔ значение поля.
 *
 * @module router/codecs
 */

import type { Codec } from './token';

/**
 * Готовые кодеки: число, строка, флаг, список, JSON.
 *
 * Строка, которую кодек не разобрал (`?page=abc` у `int`), даёт полю значение по умолчанию
 * привязки, а не ошибку: адрес пишет и пользователь.
 *
 * @group Router
 */
export interface Codecs {
  /** Целое число: `-12`, `0`, `42`. Дробь, пробелы и числа вне `Number.MAX_SAFE_INTEGER` — нет. */
  readonly int: Codec<number>;
  /** Строка как есть. */
  readonly string: Codec<string>;
  /** Флаг: `true` или `false`. */
  readonly bool: Codec<boolean>;
  /**
   * Список через разделитель: `?tags=a,b`. Один неразобранный элемент — весь параметр не годится.
   *
   * @param item - Кодек элемента; по умолчанию — строка.
   * @param separator - Разделитель; по умолчанию `,`.
   */
  list<T = string>(item?: Codec<T>, separator?: string): Codec<T[]>;
  /**
   * Значение JSON: фильтр-объект в одном параметре.
   *
   * @param check - Проверка разобранного значения: `undefined` — не годится.
   */
  json<T>(check?: (value: unknown) => T | undefined): Codec<T>;
}

const text: Codec<string> = { parse: (raw) => raw, format: (value) => value };

/**
 * Готовые кодеки для `router.bindQuery`.
 *
 * @example
 * ```typescript
 * import { codecs } from '@reformer/core/router';
 *
 * app.router.bindQuery('page', app.model.$.filters.page, codecs.int, { default: 0 });
 * app.router.bindQuery('tags', tags, codecs.list(), { default: [] });
 * ```
 *
 * @group Router
 */
export const codecs: Codecs = {
  int: {
    parse: (raw) => (/^-?\d+$/.test(raw) && Number.isSafeInteger(+raw) ? +raw : undefined),
    format: String,
  },
  string: text,
  bool: {
    parse: (raw) => (raw === 'true' ? true : raw === 'false' ? false : undefined),
    format: String,
  },
  list<T>(item: Codec<T> = text as unknown as Codec<T>, separator = ','): Codec<T[]> {
    return {
      parse(raw) {
        const values = raw ? raw.split(separator).map((part) => item.parse(part)) : [];
        return values.includes(undefined) ? undefined : (values as T[]);
      },
      format: (values) => values.map((value) => item.format(value) ?? '').join(separator),
    };
  },
  json<T>(check?: (value: unknown) => T | undefined): Codec<T> {
    return {
      parse(raw) {
        try {
          const value: unknown = JSON.parse(raw);
          return check ? check(value) : (value as T);
        } catch {
          return undefined;
        }
      },
      format: (value) => JSON.stringify(value),
    };
  },
};
