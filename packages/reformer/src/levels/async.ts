/**
 * Гонки асинхронных операций уровней: «действует последний запуск» и «один запуск на всех».
 *
 * - {@link latestOnly} — загрузка по ключу, смена языка, навигация: новый запуск отменяет прежний,
 *   и ответ прежнего уже ничего не меняет.
 * - {@link singleFlight} — обновление сессии, загрузка словаря: одновременные вызовы делят один
 *   запуск, а не запускают каждый свой.
 *
 * Задача получает `AbortSignal`: отменённый запуск может прервать запрос (`fetch(url, { signal })`).
 *
 * @module levels/async
 */

/**
 * Итог запуска {@link latestOnly}: значение последнего запуска или «вытеснен».
 *
 * @typeParam R - Результат задачи.
 * @internal
 */
export type Latest<R> =
  | { readonly superseded: false; readonly value: R }
  | { readonly superseded: true };

/**
 * Задача, из запусков которой действует только последний.
 *
 * @internal
 */
export interface LatestOnly<A extends unknown[], R> {
  /**
   * Запустить задачу; идущий запуск отменяется. Промис последнего запуска выполняется его
   * значением или отклоняется его ошибкой; промис вытесненного выполняется `{ superseded: true }`,
   * чем бы ни закончилась его задача.
   */
  (...args: A): Promise<Latest<R>>;
  /** Отменить идущий запуск: его промис выполнится как вытесненный. */
  abort(): void;
}

/** Итог вытесненного запуска. */
const SUPERSEDED = Object.freeze({ superseded: true as const });

/**
 * Задача, из запусков которой действует только последний: новый запуск отменяет прежний
 * (`AbortSignal`), а ответ прежнего — ни значение, ни ошибка — уже не доходит до вызывающего.
 *
 * @param task - Задача: получает сигнал отмены и аргументы запуска.
 * @returns Запуск задачи с методом `abort`.
 *
 * @example
 * ```typescript
 * const load = latestOnly((signal, id: string) => fetchUser(id, { signal }));
 * onStart(() => () => load.abort());
 *
 * const result = await load('42');
 * if (!result.superseded) user.set(result.value);
 * ```
 *
 * @internal
 */
export function latestOnly<A extends unknown[], R>(
  task: (signal: AbortSignal, ...args: A) => R | PromiseLike<R>
): LatestOnly<A, R> {
  let current: AbortController | undefined;
  const run = (...args: A): Promise<Latest<R>> => {
    current?.abort();
    const own = (current = new AbortController());
    const settle = (): boolean => {
      if (current !== own) return false;
      current = undefined;
      return true;
    };
    return new Promise<R>((resolve) => resolve(task(own.signal, ...args))).then(
      (value): Latest<R> => (settle() ? { superseded: false, value } : SUPERSEDED),
      (error: unknown) => {
        if (!settle()) return SUPERSEDED;
        throw error;
      }
    );
  };
  run.abort = (): void => {
    current?.abort();
    current = undefined;
  };
  return run;
}

/**
 * Задача, одновременные вызовы которой делят один запуск.
 *
 * @internal
 */
export interface SingleFlight<A extends unknown[], R> {
  /** Запустить задачу или присоединиться к идущему запуску с тем же ключом. */
  (...args: A): Promise<R>;
  /** Отменить идущие запуски (`AbortSignal`) и забыть их: следующий вызов запустит задачу заново. */
  abort(): void;
}

/**
 * Задача, одновременные вызовы которой делят один запуск: пока он идёт, новый вызов с тем же
 * ключом получает его промис. После завершения следующий вызов запускает задачу заново.
 *
 * @param task - Задача: получает сигнал отмены и аргументы первого вызова.
 * @param key - Ключ запуска по аргументам. По умолчанию запуск один на все аргументы.
 * @returns Запуск задачи с методом `abort`.
 *
 * @example
 * ```typescript
 * // 401 от десяти запросов сразу — одно обновление сессии.
 * const refresh = singleFlight((signal) => transport.refresh({ signal }));
 * await refresh();
 *
 * // Словарь языка: одновременные запросы одного языка — одна загрузка.
 * const loadLocale = singleFlight((signal, lang: string) => load(lang, { signal }), (lang) => lang);
 * ```
 *
 * @internal
 */
export function singleFlight<A extends unknown[], R>(
  task: (signal: AbortSignal, ...args: A) => R | PromiseLike<R>,
  key: (...args: A) => unknown = () => undefined
): SingleFlight<A, R> {
  const flights = new Map<unknown, { promise: Promise<R>; controller: AbortController }>();
  const run = (...args: A): Promise<R> => {
    const id = key(...args);
    const flight = flights.get(id);
    if (flight) return flight.promise;
    const controller = new AbortController();
    const promise = new Promise<R>((resolve) => resolve(task(controller.signal, ...args))).finally(
      () => {
        if (flights.get(id)?.controller === controller) flights.delete(id);
      }
    );
    flights.set(id, { promise, controller });
    return promise;
  };
  run.abort = (): void => {
    for (const flight of flights.values()) flight.controller.abort();
    flights.clear();
  };
  return run;
}
