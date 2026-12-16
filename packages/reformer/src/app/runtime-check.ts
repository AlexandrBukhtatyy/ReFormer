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
import { isForeignModelObject } from '../model/foreign-model';
import { MODEL_MARK } from '../model/model-value-proxy';
import { isModelContainerSignal } from '../model/model-signals-proxy';
import { canReadNodeEnvironment } from '../runtime-environment';

/** Метка приложения: общая для копий ядра. */
const APP_MARK = Symbol.for('reformer.app');

/** Метка лица уровня приложения: общая для копий ядра. */
const FACE_MARK = Symbol.for('reformer.app-level');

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
  Object.defineProperty(value, kind === 'app' ? APP_MARK : FACE_MARK, { value: true });
  own.add(value);
}

/** Что из другой копии ядра: приложение, лицо уровня, модель; `undefined` — своё или не ядро. */
function foreignKind(value: unknown): 'app' | 'level' | 'model' | undefined {
  if (value === null || typeof value !== 'object') return undefined;
  const marked = value as Record<symbol, unknown>;
  if (marked[APP_MARK] === true) return own.has(value) ? undefined : 'app';
  if (marked[FACE_MARK] === true) return own.has(value) ? undefined : 'level';
  return isForeignModelObject(value) ? 'model' : undefined;
}

/**
 * Проверить, что приложение, лицо уровня или объект модели создан этой копией ядра.
 *
 * @param value - Проверяемое значение; не объект ядра — проходит.
 * @param where - Где получено значение: в сообщении об ошибке.
 * @throws LevelError `FOREIGN_RUNTIME` — значение создано другой копией ядра.
 *
 * @internal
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
    !isModelContainerSignal(value)
  );
};

/**
 * Проверить опции уровня: сами опции, их значения и значения вложенных plain-объектов
 * (`{ state: { pageIndex: model.$.page } }`). Массивы не обходятся — в них данные.
 *
 * @param options - Опции уровня (результат спецификации).
 * @param where - Где получены опции: в сообщении об ошибке.
 * @returns Те же опции.
 * @throws LevelError `FOREIGN_RUNTIME` — в опциях объект другой копии ядра.
 *
 * @internal
 */
export function checkOptionsRuntime<O>(options: O, where: string): O {
  assertOwnRuntime(options, where);
  if (isPlainContainer(options)) {
    for (const name of Object.keys(options)) {
      const value = options[name];
      assertOwnRuntime(value, `${where}.${name}`);
      if (isPlainContainer(value)) {
        for (const inner of Object.keys(value)) {
          assertOwnRuntime(value[inner], `${where}.${name}.${inner}`);
        }
      }
    }
  }
  return options;
}
