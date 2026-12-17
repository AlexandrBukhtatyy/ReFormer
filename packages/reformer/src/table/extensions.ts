/**
 * Расширения таблицы — шов для слоёв поверх уровня таблицы (будущий сабпат редактирования строк
 * `@reformer/core/table/edit`): состояние слоя живёт рядом с таблицей, а не в узлах модели и не в
 * публичном лице таблицы.
 *
 * Реестр — модульный `WeakMap` «таблица → расширения». Узлы модели слой не помечает (их метки —
 * дело формы), лицо таблицы новыми полями не обрастает, а запись реестра уходит вместе с таблицей.
 * Расширение создаётся лениво, одно на ключ, внутри области таблицы: эффекты, операторы модели и
 * очистки (`onScopeDispose`), созданные в `create`, снимает `table.dispose()`.
 *
 * Модуль внутренний: из входов пакета не экспортируется. Слой поверх таблицы импортирует его
 * относительно и делит с таблицей один экземпляр реестра — общий чанк сборки.
 *
 * @internal
 * @module table/extensions
 */

import type { Scope } from '../model/scope';

/** Расширения одной таблицы: её область, созданные значения по ключу и ключи в создании. */
interface TableExtensions {
  readonly scope: Scope;
  readonly values: Map<symbol, unknown>;
  /** Ключи, чья фабрика выполняется сейчас: запрос того же ключа из неё — ошибка, а не рекурсия. */
  readonly creating: Set<symbol>;
}

/** Таблица → её расширения. Ключ — лицо таблицы из `createTable`. */
const registry = new WeakMap<object, TableExtensions>();

/**
 * Зарегистрировать таблицу и её область. Вызывает `createTable` сразу после сборки лица. Снятие
 * области забывает созданные расширения: повторно их не создать (см. {@link tableExtension}).
 *
 * @param table - Лицо таблицы.
 * @param scope - Область таблицы: в ней создаются расширения, с ней они снимаются.
 */
export function registerTable(table: object, scope: Scope): void {
  const values = new Map<symbol, unknown>();
  registry.set(table, { scope, values, creating: new Set() });
  scope.add(() => values.clear());
}

/**
 * Расширение таблицы по ключу: уже создано — вернуть его, нет — создать `create` в области
 * таблицы и запомнить. Ключ — `symbol` слоя: два слоя не видят расширений друг друга.
 *
 * @param table - Лицо таблицы из `createTable`.
 * @param key - Ключ расширения.
 * @param create - Фабрика; выполняется один раз, в области таблицы. Расширения других ключей
 *   она запрашивать может, своё — нет. Фабрика бросила — расширение не запоминается, следующий
 *   запрос вызовет её снова.
 * @returns Расширение.
 * @throws TypeError — `table` не таблица `createTable` этой копии ядра, таблица уже снята или
 *   фабрика запросила расширение своего же ключа.
 *
 * @example
 * ```typescript
 * const EDITING = Symbol('table.editing');
 * const editing = tableExtension(table, EDITING, () => {
 *   const forms = new Map<RowKey, Form>();
 *   onScopeDispose(() => forms.forEach((form) => form.dispose()));
 *   return { forms };
 * });
 * ```
 */
export function tableExtension<T>(table: object, key: symbol, create: () => T): T {
  const entry = registry.get(table);
  if (entry === undefined) {
    throw new TypeError(
      '[@reformer/core/table] расширение таблицы: объект — не таблица createTable этой копии ' +
        'ядра. Передайте лицо, которое вернул createTable.'
    );
  }
  if (entry.values.has(key)) return entry.values.get(key) as T;
  if (entry.scope.disposed) {
    throw new TypeError(
      '[@reformer/core/table] расширение таблицы: таблица уже снята (dispose) — создавать ' +
        'расширение не в чем.'
    );
  }
  if (entry.creating.has(key)) {
    throw new TypeError(
      `[@reformer/core/table] расширение таблицы ${String(key)} запрошено из своей же фабрики — ` +
        'оно ещё создаётся. Внутри фабрики пользуйтесь значением, которое она строит.'
    );
  }
  entry.creating.add(key);
  try {
    const value = entry.scope.run(create);
    entry.values.set(key, value);
    return value;
  } finally {
    entry.creating.delete(key);
  }
}

/**
 * Расширение, если оно уже создано; ничего не создаёт.
 *
 * @param table - Лицо таблицы.
 * @param key - Ключ расширения.
 * @returns Расширение или `undefined` — не создано, таблица снята или это не таблица.
 *
 * @example
 * ```typescript
 * const editing = peekTableExtension<Editing>(table, EDITING); // вид: есть ли редактирование
 * ```
 */
export function peekTableExtension<T>(table: object, key: symbol): T | undefined {
  return registry.get(table)?.values.get(key) as T | undefined;
}
