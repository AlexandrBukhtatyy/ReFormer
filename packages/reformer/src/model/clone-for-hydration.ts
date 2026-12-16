/**
 * Копия значения снимка для гидратации — без общих ссылок с источником.
 *
 * Контейнер приложения копирует значение снимка перед записью в модель (`model.patch`): лист
 * модели хранит значение по ссылке, и снимок из константы модуля иначе разделили бы все
 * гидрированные из него приложения.
 *
 * @group Model
 * @module model/clone-for-hydration
 */

import { arrayOf, blankOf, isOpaqueValue, rowKeyOf } from './model-nodes';
import type { ArrayRowKey } from './types';

/** Тег встроенного объекта: `[object Map]`, `[object Date]`, … */
const tagOf = (value: object): string => Object.prototype.toString.call(value);

/**
 * Копия значения для гидратации без общих ссылок с источником.
 *
 * Лист модели хранит значение по ссылке. Снимок из константы модуля (тест, статический снимок,
 * одно значение для всех запросов на сервере) отдал бы свои `Date`, `Map` и `Set` каждой
 * гидрированной модели, и правка на месте в одном приложении меняла бы остальные. Поэтому значение
 * копируется перед `model.patch`.
 *
 * Копируются plain-объекты, массивы (с шаблоном и ключом строки `arrayOf`), `Date`, `Map` (ключи —
 * как есть, значения — копией) и `Set`. Экземпляры классов, файлы и прочие встроенные объекты
 * остаются по ссылке: копия потеряла бы их прототип. Значение `opaque` — тоже по ссылке, как его
 * держит сама модель: копия потеряла бы пометку, и строка массива, собранная из неё, стала бы
 * группой полей, а не листом. Общая ссылка внутри значения остаётся общей и в копии, а цикл —
 * циклом: о нём сообщит сама запись в модель.
 *
 * @param value - Значение снимка модели.
 * @returns Копия значения.
 * @internal
 */
export function cloneForHydration<T>(value: T): T {
  const copies = new Map<object, unknown>();
  const copy = (source: unknown): unknown => {
    if (typeof source !== 'object' || source === null || isOpaqueValue(source)) return source;
    let target = copies.get(source);
    if (target) return target;
    const tag = tagOf(source);
    const proto = Object.getPrototypeOf(source) as object | null;
    if (tag === '[object Date]') target = new Date((source as Date).getTime());
    else if (Array.isArray(source)) {
      // Ключ источника проверил тип строки при объявлении его `arrayOf`; копия берёт его как есть.
      const key = rowKeyOf(source) as ArrayRowKey<unknown> | undefined;
      target = arrayOf(blankOf(source) ?? null, [], key === undefined ? undefined : { key });
    } else if (tag === '[object Map]') target = new Map();
    else if (tag === '[object Set]') target = new Set();
    // Plain-объект — и из другого realm: у его прототипа своего прототипа нет.
    else if (proto === null || Object.getPrototypeOf(proto) === null) target = {};
    else return source;
    // Запомнить до обхода: цикл в значении вернётся к этой же копии.
    copies.set(source, target);
    if (Array.isArray(source)) {
      for (const item of source) (target as unknown[]).push(copy(item));
    } else if (tag === '[object Map]') {
      for (const [key, item] of source as Map<unknown, unknown>) {
        (target as Map<unknown, unknown>).set(key, copy(item));
      }
    } else if (tag === '[object Set]') {
      for (const item of source as Set<unknown>) (target as Set<unknown>).add(copy(item));
    } else if (tag !== '[object Date]') {
      for (const key of Object.keys(source)) {
        (target as Record<string, unknown>)[key] = copy((source as Record<string, unknown>)[key]);
      }
    }
    return target;
  };
  return copy(value) as T;
}
