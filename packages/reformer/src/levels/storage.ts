/**
 * Где уровень хранит выбор пользователя: тема, язык. `StorageAdapter` и `webStorage` отдают
 * `@reformer/core/app`, `@reformer/core/theme` и `@reformer/core/language`.
 *
 * Связь сигнала с ключом — `bindStorage` (модуль `levels/bind-storage`), на ней стоит
 * `persistSignal` уровня. Правки из других вкладок все хранилища над Web Storage получают через
 * один общий слушатель события `storage` на рантайм, а не через слушатель на каждую подписку.
 *
 * @module levels/storage
 */

/**
 * Хранилище выбора уровня: `localStorage`, настройки приложения, cookie.
 *
 * @group Levels
 */
export interface StorageAdapter {
  /**
   * Сохранённое значение ключа; `undefined` — ничего не сохранено. Асинхронное хранилище
   * возвращает промис: уровень восстановит значение, когда хранилище ответит.
   */
  get(key: string): unknown;
  /** Сохранить значение. Промис — для асинхронных хранилищ; ошибку уровень не ждёт. */
  set(key: string, value: unknown): void | Promise<void>;
  /** Правка ключа снаружи (другая вкладка, панель настроек). Возвращает отписку. */
  subscribe?(key: string, onChange: () => void): () => void;
}

/**
 * Хранилище над Web Storage (`localStorage` по умолчанию): значения в JSON.
 *
 * Без `localStorage` (сервер, воркер, запрет политикой) хранилище пустое и ничего не пишет —
 * уровень работает, просто не помнит выбор. Битый JSON читается как «ничего не сохранено»,
 * ошибка записи (квота, приватный режим) молча пропускается. Правки из других вкладок приходят
 * событием `storage`: на все подписки — один слушатель.
 *
 * @param storage - Web Storage; `null` — пустое хранилище. По умолчанию `localStorage`.
 * @returns Адаптер для опции `storage` уровней и окружения приложения.
 *
 * @example
 * ```typescript
 * import { createTheme, webStorage } from '@reformer/core/theme';
 *
 * const theme = createTheme({ storage: webStorage() });
 * ```
 *
 * @group Levels
 */
export function webStorage(storage: Storage | null = defaultStorage()): StorageAdapter {
  return {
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
      } catch {
        // Квота, приватный режим: выбор просто не сохранится.
      }
    },
    subscribe(key, onChange) {
      if (storage === null || typeof window === 'undefined') return () => {};
      return listenStorage({ area: storage, key, onChange });
    },
  };
}

export { bindStorage, writeStorage } from './bind-storage';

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

/** Ошибка подписки — туда же, куда браузер отдаёт ошибку слушателя события: `window.onerror`. */
function reportListenerError(error: unknown): void {
  if (typeof reportError === 'function') reportError(error);
  else
    setTimeout(() => {
      throw error;
    });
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
