/**
 * Окружение уровней: сервер или клиент, хранилище, часы, сеть и документ.
 *
 * Уровень не берёт `localStorage`, `setTimeout`, `fetch` и `document` из глобальной области
 * напрямую, а получает их из окружения: на сервере у каждого запроса своё хранилище (cookie) и
 * своя сеть, в тестах — фейковые часы, в Shadow DOM — свой документ.
 *
 * @module levels/env
 */

import type { StorageAdapter } from './storage';

/**
 * Часы уровня: текущее время и отложенный вызов.
 *
 * @group Levels
 */
export interface Clock {
  /** Текущее время, мс с начала эпохи. */
  now(): number;
  /**
   * Вызвать `callback` через `ms` миллисекунд — и через долгую задержку тоже. Таймер среды держит
   * не больше 2^31 − 1 мс (около 24.8 дня), а дольше срабатывает почти сразу: системные часы ставят
   * его частями, свои часы над таймером среды должны делать так же.
   *
   * @returns Отмена вызова.
   */
  setTimeout(callback: () => void, ms: number): () => void;
}

/**
 * Окружение уровней.
 *
 * @group Levels
 */
export interface AppEnv {
  /** Сборка на сервере: `onStart` уровней не вызывается. */
  readonly ssr: boolean;
  /** Хранилище по умолчанию для `persistSignal`; `null` — уровни ничего не помнят. */
  readonly storage: StorageAdapter | null;
  /** Часы: таймеры и время. */
  readonly clock: Clock;
  /** Сеть. По умолчанию — глобальный `fetch` на момент вызова. */
  readonly fetch: typeof fetch;
  /** Документ, к которому уровни применяют состояние; `null` — DOM не трогать. */
  readonly document: Document | null;
}

/** Самая долгая задержка таймера среды: дольше браузеры и Node ставят 1 мс. */
const LONGEST_DELAY = 2 ** 31 - 1;

/** Системные часы: `Date.now` и таймеры среды. */
const systemClock: Clock = {
  now: () => Date.now(),
  setTimeout(callback, ms) {
    let timer: ReturnType<typeof setTimeout>;
    // Долгая задержка идёт частями не длиннее предела: иначе таймер сработал бы сразу.
    const wait = (left: number): void => {
      timer = setTimeout(
        left > LONGEST_DELAY ? () => wait(left - LONGEST_DELAY) : callback,
        Math.min(left, LONGEST_DELAY)
      );
    };
    wait(ms);
    return () => clearTimeout(timer);
  },
};

/**
 * Окружение с умолчаниями: клиент, без хранилища, системные часы, глобальный `fetch`, документ
 * страницы (на сервере и без DOM — `null`).
 *
 * @param env - Заданные поля окружения.
 * @returns Полное окружение.
 *
 * @internal
 */
export function resolveEnv(env: Partial<AppEnv> = {}): AppEnv {
  const ssr = env.ssr ?? false;
  return Object.freeze({
    ssr,
    storage: env.storage ?? null,
    clock: env.clock ?? systemClock,
    // Не ссылка на глобальный fetch: вызов env.fetch(...) с чужим this браузер отклоняет, а
    // подмена fetch в тестах после создания уровня должна действовать.
    fetch: env.fetch ?? ((input: RequestInfo | URL, init?: RequestInit) => fetch(input, init)),
    document:
      env.document !== undefined
        ? env.document
        : ssr || typeof document === 'undefined'
          ? null
          : document,
  });
}
