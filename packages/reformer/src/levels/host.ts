/**
 * То, что от собранного уровня нужно только контейнеру приложения: снимок, живая гидратация,
 * готовность и ожидание идущей работы.
 *
 * Отдельный модуль от строителя (`levels/context`): строитель — общий код всех уровней, и его
 * грузит каждый уровень, в том числе вне приложения (`createLevel`), где снимка и готовности не
 * ждёт никто. Строитель отдаёт сырьё — объявления `ctx.state`, промисы загрузок, хуки `settle`, —
 * а собирает из него ответ контейнер функциями отсюда.
 *
 * @module levels/host
 */

import { writeState, type LevelInstance } from './context';

/**
 * Состояние уровня для снимка.
 *
 * @param level - Собранный уровень.
 * @param purpose - `'ssr'` — без объявленного `ssr: false` (секреты), `'devtools'` — всё.
 * @returns Значения `ctx.state` по именам, после `serialize`.
 *
 * @internal
 */
export function snapshotLevel(
  level: LevelInstance<unknown>,
  purpose: 'ssr' | 'devtools' = 'ssr'
): Record<string, unknown> {
  const values: Record<string, unknown> = {};
  for (const [name, entry] of level.states) {
    if (purpose === 'ssr' && entry.ssr === false) continue;
    const value = entry.source.peek();
    values[name] = entry.serialize ? entry.serialize(value) : value;
  }
  return values;
}

/**
 * Живая гидратация (перемотка в devtools): записать значения снимка в объявленное состояние.
 * Имена, которых уровень не объявлял, пропускаются; `parse` объявления может отвергнуть значение.
 *
 * @param level - Собранный уровень.
 * @param values - Значения снимка уровня по именам.
 *
 * @internal
 */
export function hydrateLevel(
  level: LevelInstance<unknown>,
  values: Readonly<Record<string, unknown>>
): void {
  for (const [name, entry] of level.states) if (name in values) writeState(entry, values[name]);
}

/**
 * Готовность уровня: все промисы загрузок (`onLoad`, `track`), включая добавленные, пока ждём.
 * Не отклоняется: ошибки загрузок уровень держит в своём состоянии.
 *
 * @param level - Собранный уровень.
 *
 * @internal
 */
export async function levelReady(level: LevelInstance<unknown>): Promise<void> {
  let count;
  do {
    count = level.tracked.length;
    await Promise.allSettled(level.tracked);
  } while (count !== level.tracked.length);
}

/**
 * Идущая работа уровня: вызвать хуки `ctx.settle`.
 *
 * @param level - Собранный уровень.
 * @returns Промисы хуков; хук, вернувший `undefined`, пропускается.
 *
 * @internal
 */
export function settleLevel(level: LevelInstance<unknown>): PromiseLike<unknown>[] {
  const pending: PromiseLike<unknown>[] = [];
  for (const settle of level.settlers) {
    const promise = settle();
    if (promise !== undefined) pending.push(promise);
  }
  return pending;
}
