/**
 * Кэш с верхней границей для модульных кэшей локализации.
 *
 * Ключи этих кэшей — коды языков и тексты шаблонов, а живут кэши столько же, сколько модуль. На
 * сервере код языка может прийти из запроса, и кэш без границы рос бы с каждым новым кодом до
 * исчерпания памяти. Поэтому при переполнении вытесняется запись, которую дольше всех не читали
 * (LRU). Порядок давности держит сам `Map`: ключи перебираются в порядке вставки, а чтение
 * переставляет запись в конец.
 *
 * @module i18n/bounded-cache
 */

/**
 * Сколько разных кодов языка помнит кэш объектов `Intl` (правила `plural`, числа в сообщениях,
 * перечни, проверенные коды). Приложению хватает единиц языков, а граница с запасом держит память,
 * даже если коды приходят извне.
 *
 * @internal
 */
export const LOCALE_CACHE_LIMIT = 64;

/**
 * Сколько форматтеров чисел и дат помнит кэш: ключ — код языка вместе с настройками
 * форматирования, поэтому записей больше, чем языков.
 *
 * @internal
 */
export const FORMAT_CACHE_LIMIT = 256;

/**
 * Сколько разобранных шаблонов `defaultMessage` помнит кэш. Тексты пишет автор приложения, их
 * сотни, а не тысячи; граница — на случай текста, собранного из данных.
 *
 * @internal
 */
export const TEMPLATE_CACHE_LIMIT = 1024;

/**
 * Кэш с верхней границей числа записей: при переполнении вытесняется запись, которую дольше всех
 * не читали. Значение `undefined` не хранится — им `get` отвечает на промах.
 *
 * @internal
 */
export class BoundedCache<K, V extends NonNullable<unknown> | null> {
  private readonly entries = new Map<K, V>();

  /**
   * @param limit - Наибольшее число записей: целое, не меньше одной. Иначе — `RangeError`: кэш с
   *   такой границей молча ничего бы не хранил.
   */
  constructor(readonly limit: number) {
    if (!Number.isInteger(limit) || limit < 1) {
      throw new RangeError(
        `[@reformer/core] BoundedCache: граница — целое число не меньше 1, получено ${limit}`
      );
    }
  }

  /** Число записей. */
  get size(): number {
    return this.entries.size;
  }

  /** Значение по ключу или `undefined`. Найденная запись становится самой свежей. */
  get(key: K): V | undefined {
    const value = this.entries.get(key);
    if (value !== undefined) {
      this.entries.delete(key);
      this.entries.set(key, value);
    }
    return value;
  }

  /** Записать значение самым свежим; при переполнении вытеснить самое давнее. Возвращает значение. */
  set(key: K, value: V): V {
    this.entries.delete(key);
    this.entries.set(key, value);
    if (this.entries.size > this.limit) {
      this.entries.delete(this.entries.keys().next().value as K);
    }
    return value;
  }
}
