/**
 * Граница рантайма приложения: объекты другой копии ядра — ошибка `FOREIGN_RUNTIME`.
 *
 * Микрофронтенды делят одну копию ядра общим модулем (Module Federation, import map,
 * `externals`). Если ремоут принёс свою копию, реактивность и реестры ядра раздваиваются молча:
 * приложение одной копии для другой — обычный объект, модель — значение для новой модели, поле —
 * сигнал без узла. Юнит-тесты и dev-сервер этого не видят: копия там одна.
 *
 * Поэтому приложение и лица его уровней несут метку из общего реестра символов (`Symbol.for`), а
 * копия ядра помнит свои объекты. Метка есть, а объект не свой — он создан другой копией. Модель
 * проверяется так же, своими метками (`model/foreign-model`). Проверку зовут `createApp`
 * (модель, родитель, опции уровней), `app.create` (опции уровня) и привязки фреймворков (приложение
 * у провайдера).
 *
 * @module app/runtime-check
 */

import { levelError } from '../levels/context';
import { isContainerHandle, isForeignModelObject } from '../model/foreign-model';
import { MODEL_MARK } from '../model/model-value-proxy';
import { canReadNodeEnvironment } from '../runtime-environment';

/**
 * Метка приложения и лица уровня: общая для копий ядра. Значение — что это: `'app'` или
 * `'level'`.
 */
const MARK = Symbol.for('reformer.app');

/** Приложения и лица уровней, созданные этой копией ядра. */
const own = new WeakSet<object>();

/**
 * Пометить приложение или лицо уровня этой копией ядра. Замороженное лицо не метится: его
 * принадлежность не проверить, и это не ошибка.
 *
 * @param value - Приложение или лицо уровня.
 * @param kind - Что это.
 *
 * @internal
 */
export function markOwn(value: object, kind: 'app' | 'level'): void {
  if (!Object.isExtensible(value)) return;
  Object.defineProperty(value, MARK, { value: kind });
  own.add(value);
}

/**
 * Что из другой копии ядра: приложение, лицо уровня, модель; `undefined` — своё или не ядро.
 * Метка сверяется со значениями протокола: объект, который отвечает на любой ключ (прокси-заглушка
 * в опциях), меткой не считается.
 */
function foreignKind(value: unknown): 'app' | 'level' | 'model' | undefined {
  if (value === null || typeof value !== 'object') return undefined;
  const kind = (value as { [MARK]?: unknown })[MARK];
  if (kind === 'app' || kind === 'level') return own.has(value) ? undefined : kind;
  return isForeignModelObject(value) ? 'model' : undefined;
}

/**
 * Проверить, что приложение, лицо уровня или объект модели создан этой копией ядра.
 *
 * Граница рантайма для привязок фреймворков и мостов микрофронтенда: провайдер получает
 * приложение хоста, а ремоут, по ошибке вшивший свою копию ядра, работал бы с ним молча и неверно.
 * Проверка у границы превращает это в ошибку `FOREIGN_RUNTIME` с подсказкой. Привязки ядра
 * (`AppProvider`, `useLevel`) зовут её сами; своя привязка или своя точка монтирования зовёт её
 * тем же способом.
 *
 * @param value - Проверяемое значение; не объект ядра — проходит.
 * @param where - Где получено значение: в сообщении об ошибке.
 * @throws LevelError `FOREIGN_RUNTIME` — значение создано другой копией ядра.
 *
 * @example
 * ```typescript
 * import { assertOwnRuntime, type AppState } from '@reformer/core/app';
 *
 * export function mount(element: HTMLElement, { app }: { app: AppState }) {
 *   assertOwnRuntime(app, 'billing: mount'); // ремоут со своей копией ядра — FOREIGN_RUNTIME
 *   return render(element, app);
 * }
 * ```
 *
 * @group App
 */
export function assertOwnRuntime(value: unknown, where: string): void {
  const kind = foreignKind(value);
  if (kind === undefined) return;
  let message = where;
  if (/* @__PURE__ */ canReadNodeEnvironment() && process.env.NODE_ENV !== 'production') {
    const what = kind === 'app' ? 'приложение' : kind === 'level' ? 'лицо уровня' : 'модель';
    message =
      `${where}: ${what} из другой копии @reformer/core на странице. Копии не видят реестров ` +
      'друг друга, и приложение сломалось бы молча. Подключайте ядро и @preact/signals-core ' +
      'общим модулем — Module Federation (shared, singleton), import map или externals; ' +
      'checkRuntime() из @reformer/form-registry/guard покажет копии на странице.';
  }
  throw levelError('FOREIGN_RUNTIME', message);
}

/** Объект, в который проверка опций заглядывает: plain-объект, но не фасад и не ручка модели. */
const isPlainContainer = (value: unknown): value is Record<string, unknown> => {
  if (value === null || typeof value !== 'object') return false;
  const proto = Object.getPrototypeOf(value) as object | null;
  return (
    (proto === null || proto === Object.prototype) &&
    (value as { [MODEL_MARK]?: unknown })[MODEL_MARK] !== true &&
    !isContainerHandle(value)
  );
};

/**
 * Проверить опции уровня: сами опции, их значения и значения вложенных plain-объектов
 * (`{ state: { pageIndex: model.$.page } }`). Массивы не обходятся — в них данные.
 *
 * @param options - Опции уровня (результат спецификации).
 * @param where - Где получены опции: в сообщении об ошибке.
 * @param depth - Сколько уровней plain-объектов ещё обходить: опции — два (значения и значения
 *   вложенных объектов), глубже — данные.
 * @returns Те же опции.
 * @throws LevelError `FOREIGN_RUNTIME` — в опциях объект другой копии ядра.
 *
 * @internal
 */
export function checkOptionsRuntime<O>(options: O, where: string, depth = 2): O {
  assertOwnRuntime(options, where);
  if (depth > 0 && isPlainContainer(options)) {
    for (const name of Object.keys(options)) {
      checkOptionsRuntime(options[name], `${where}.${name}`, depth - 1);
    }
  }
  return options;
}
