/**
 * Где уровень хранит выбор пользователя: тема, язык, настройки (`persist`). `StorageAdapter` и
 * `webStorage` отдают `@reformer/core/app`, `@reformer/core/persist`, `@reformer/core/theme` и
 * `@reformer/core/language`.
 *
 * Связь сигнала с ключом — `bindStorage` (модуль `levels/bind-storage`), на ней стоят
 * `persistSignal` уровня и `persist`. Общий хаб хранилищ рантайма:
 *
 * - правки из других вкладок все хранилища над Web Storage получают через один слушатель события
 *   `storage`, а не через слушатель на каждую подписку;
 * - в режиме разработки хаб ведёт учёт живых связей с ключами по физической области хранения:
 *   два `webStorage()` над одним `localStorage` — одна область, хранилище приложения со
 *   `storageKey` — вид исходного хранилища с префиксом. Вторая живая связь с тем же ключом той
 *   же области — предупреждение: два сохранения перезаписывали бы друг друга.
 *
 * @module levels/storage
 */

import { canReadNodeEnvironment } from '../runtime-environment';
import { reportListenerError } from './report-error';

/**
 * Хранилище выбора уровня: `localStorage`, настройки приложения, cookie, IndexedDB.
 *
 * @group Levels
 */
export interface StorageAdapter {
  /**
   * Сохранённое значение ключа; `undefined` — ничего не сохранено. Асинхронное хранилище
   * возвращает промис: уровень восстановит значение, когда хранилище ответит.
   */
  get(key: string): unknown;
  /**
   * Сохранить значение. Промис — для асинхронных хранилищ. Отказ (квота, сеть) — исключение или
   * отклонённый промис: уровень его не ждёт, а `persist` отдаёт в `onError`.
   */
  set(key: string, value: unknown): void | Promise<void>;
  /** Удалить значение ключа (`persist(…).clear()`). Без метода ключ получает `set(key, undefined)`. */
  remove?(key: string): void | Promise<void>;
  /** Правка ключа снаружи (другая вкладка, панель настроек). Возвращает отписку. */
  subscribe?(key: string, onChange: () => void): () => void;
}

/**
 * Хранилище над Web Storage (`localStorage` по умолчанию): значения в JSON.
 *
 * Без `localStorage` (сервер, воркер, запрет политикой) хранилище пустое и ничего не пишет —
 * уровень работает, просто не помнит выбор. Битый JSON читается как «ничего не сохранено».
 * Ошибка записи (квота, приватный режим) не бросает: `set` возвращает отклонённый промис — тема и
 * язык выбор на экране не отменяют, а `persist` отдаёт отказ в `onError`. Вызывающий, который
 * промис не ждёт, необработанного отклонения не получает — как прежде, когда отказ проглатывался.
 * Правки из других вкладок приходят событием `storage`: на все подписки — один слушатель.
 *
 * @param storage - Web Storage; `null` — пустое хранилище. По умолчанию `localStorage`.
 * @returns Адаптер для опции `storage` уровней, `persist` и окружения приложения.
 *
 * @example
 * ```typescript
 * import { createTheme, webStorage } from '@reformer/core/theme';
 *
 * const theme = createTheme({ storage: webStorage() });
 * const session = webStorage(sessionStorage); // до закрытия вкладки
 * ```
 *
 * @group Levels
 */
export function webStorage(storage: Storage | null = defaultStorage()): StorageAdapter {
  const adapter: StorageAdapter = {
    get(key) {
      try {
        const raw = storage?.getItem(key);
        return raw == null ? undefined : (JSON.parse(raw) as unknown);
      } catch {
        return undefined;
      }
    },
    set(key, value) {
      try {
        storage?.setItem(key, JSON.stringify(value));
      } catch (error) {
        // Квота, приватный режим: отказ — промисом, вызвавший решает, сообщать ли о нём. Обработчик
        // заранее: кто промис не ждёт, необработанного отклонения не получит.
        const failed = Promise.reject(error);
        failed.catch(() => {});
        return failed;
      }
    },
    remove(key) {
      storage?.removeItem(key);
    },
    subscribe(key, onChange) {
      if (storage === null || typeof window === 'undefined') return () => {};
      return listenStorage({ area: storage, key, onChange });
    },
  };
  // Учёт ключей — ветка разработки: все webStorage над одним Storage — одна область хранения.
  if (/* @__PURE__ */ canReadNodeEnvironment() && process.env.NODE_ENV !== 'production') {
    if (storage) areas.set(adapter, { area: storage, prefix: '' });
  }
  return adapter;
}

/** Подписка на правку ключа области хранения из другой вкладки. */
interface StorageListener {
  readonly area: Storage;
  readonly key: string;
  readonly onChange: () => void;
}

/** Подписки всех хранилищ рантайма: один слушатель события `storage` на всех. */
const listeners = new Set<StorageListener>();

/**
 * Разослать событие подпискам. Каждая изолирована, как отдельный слушатель окна: исключение
 * одной не мешает остальным и уходит в обработчик ошибок страницы (`reportError`), а не из
 * `dispatchEvent`. Отписанная во время рассылки подписка события уже не получает.
 */
function onStorageEvent(event: StorageEvent): void {
  const area = event.storageArea;
  for (const listener of [...listeners]) {
    if (
      listeners.has(listener) &&
      event.key === listener.key &&
      (area === null || area === listener.area)
    ) {
      try {
        listener.onChange();
      } catch (error) {
        reportListenerError(error);
      }
    }
  }
}

/** Подписаться на событие `storage`: слушатель окна ставится с первой подпиской и снимается с последней. */
function listenStorage(listener: StorageListener): () => void {
  if (listeners.size === 0) window.addEventListener('storage', onStorageEvent);
  listeners.add(listener);
  return () => {
    if (listeners.delete(listener) && listeners.size === 0) {
      window.removeEventListener('storage', onStorageEvent);
    }
  };
}

/** `localStorage`, если он есть и доступен; иначе `null`. */
function defaultStorage(): Storage | null {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage;
  } catch {
    return null; // доступ к localStorage запрещён политикой
  }
}

// ─── Хранилище приложения со storageKey ─────────────────────────────────────────────────────

/**
 * Хранилище приложения → исходное хранилище окружения и полный префикс ключей в нём: ключ `k`
 * хранилища приложения со `storageKey` — это `${storageKey}:k` исходного. Заполняет `createApp`, и
 * в production тоже: по нему дочернее приложение над хранилищем родителя считает префикс от
 * исходного хранилища, а скрипт против мигания темы читает тот ключ, что пишет уровень.
 *
 * @internal
 */
export const storageRoots = new WeakMap<
  StorageAdapter,
  { readonly root: StorageAdapter; readonly prefix: string }
>();

/**
 * Ключ в исходном хранилище: у хранилища приложения со `storageKey` — с его префиксом, у
 * остальных — сам ключ.
 *
 * @param storage - Хранилище, в которое пишет уровень.
 * @param key - Ключ в нём.
 * @returns Ключ, под которым значение лежит в исходном хранилище (`localStorage`, cookie).
 *
 * @internal
 */
export function rootStorageKey(storage: StorageAdapter, key: string): string {
  return (storageRoots.get(storage)?.prefix ?? '') + key;
}

// ─── Учёт ключей (режим разработки) ─────────────────────────────────────────────────────────

/** Физическая область хранения адаптера и префикс его ключей в ней. */
interface StorageArea {
  readonly area: object;
  readonly prefix: string;
}

/**
 * Адаптер → его область хранения. Не записан — область сам адаптер (своё хранилище в памяти,
 * IndexedDB). Заполняется только в режиме разработки.
 */
const areas = new WeakMap<StorageAdapter, StorageArea>();

/** Живые связи с ключами: область хранения → полный ключ в ней → сколько связей его держат. */
const claims = new WeakMap<object, Map<string, number>>();

/**
 * Объявить хранилище видом другого: ключ `key` вида — это ключ `prefix + key` в базовом
 * хранилище (хранилище приложения со `storageKey`). Нужно только учёту ключей: зовите в ветке
 * разработки.
 *
 * @param view - Хранилище-вид.
 * @param base - Хранилище, в которое вид пишет.
 * @param prefix - Префикс ключей вида в базовом хранилище.
 *
 * @internal
 */
export function registerStorageView(
  view: StorageAdapter,
  base: StorageAdapter,
  prefix: string
): void {
  const at = areas.get(base);
  areas.set(view, { area: at?.area ?? base, prefix: (at?.prefix ?? '') + prefix });
}

/**
 * Занять ключ хранилища на время связи — учёт ключей в режиме разработки. Ключ занимают
 * `persistSignal` уровней и `persist`; область хранения и полный ключ берутся по
 * {@link registerStorageView}: два `webStorage()` над одним `localStorage` и приложения со
 * своими `storageKey` сравниваются по физическому ключу. Вторая живая связь с тем же ключом —
 * предупреждение: сохранения пишут разное в один ключ и перезаписывают друг друга.
 *
 * @param storage - Хранилище связи.
 * @param key - Ключ в нём.
 * @returns Освобождение ключа; повторный вызов ничего не делает.
 *
 * @internal
 */
export function claimStorageKey(storage: StorageAdapter, key: string): () => void {
  const at = areas.get(storage);
  const area = at?.area ?? storage;
  const full = (at?.prefix ?? '') + key;
  let taken = claims.get(area);
  if (!taken) claims.set(area, (taken = new Map()));
  const count = taken.get(full) ?? 0;
  if (count > 0) {
    console.warn(
      `[@reformer/core] ключ хранилища «${full}» уже занят: два сохранения перезаписывают друг ` +
        'друга. Дайте им разные ключи, а приложениям на странице — разные storageKey.'
    );
  }
  taken.set(full, count + 1);
  let held = true;
  return () => {
    if (!held) return;
    held = false;
    const left = taken.get(full)! - 1;
    if (left > 0) taken.set(full, left);
    else taken.delete(full);
  };
}
