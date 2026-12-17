/**
 * Хранилище настроек: разбор сохранённого, чтение на сервере и хранилище в памяти для тестов.
 */
import type { StorageAdapter } from '@reformer/core/app';
import type { DemoLanguage, DemoSettings } from './data';

/** Ключ настроек (`persist`) — внутри префикса приложения: `${storageKey}:settings`. */
export const SETTINGS_KEY = 'settings';
/** Ключ «cookie сессии» поддельного сервера входа: `${storageKey}:session`. */
export const SESSION_KEY = 'session';
/** Префикс ключей хранилища демо по умолчанию. */
export const DEFAULT_STORAGE_KEY = 'app-demo';

const THEMES: readonly string[] = ['light', 'dark', 'system'];
const LANGUAGES: readonly string[] = ['ru', 'en'];

/**
 * Сохранённые настройки: годные поля, остальное отбрасывается. Ни одного годного — `undefined`:
 * `persist` тогда настройки не трогает.
 *
 * @param data - Данные из хранилища.
 * @returns Настройки для `patch` группы `model.settings` или `undefined`.
 */
export function parseSettings(data: unknown): DemoSettings | undefined {
  if (typeof data !== 'object' || data === null) return undefined;
  const { theme, lang } = data as Record<string, unknown>;
  const settings: Partial<DemoSettings> = {};
  if (typeof theme === 'string' && THEMES.includes(theme)) {
    settings.theme = theme as DemoSettings['theme'];
  }
  if (typeof lang === 'string' && LANGUAGES.includes(lang)) settings.lang = lang as DemoLanguage;
  // Неполные настройки сливаются с текущими: persist восстанавливает группу через patch.
  return Object.keys(settings).length > 0 ? (settings as DemoSettings) : undefined;
}

/**
 * Прочитать сохранённые настройки синхронно — до сборки приложения. Нужно серверу (SSR): `persist`
 * на сервере хранилище не трогает, а разметка уже должна быть в теме и на языке пользователя.
 * Хранилище с асинхронным `get` здесь не годится — вернётся `undefined`.
 *
 * @param storage - Хранилище окружения (на сервере — cookie запроса).
 * @param storageKey - Префикс ключей приложения.
 * @returns Годные сохранённые настройки или `undefined`.
 */
export function readStoredSettings(
  storage: StorageAdapter,
  storageKey: string = DEFAULT_STORAGE_KEY
): Partial<DemoSettings> | undefined {
  const stored = storage.get(`${storageKey}:${SETTINGS_KEY}`);
  // Конверт persist: { v: версия, data }.
  if (
    typeof stored !== 'object' ||
    stored === null ||
    typeof (stored as PromiseLike<unknown>).then === 'function'
  ) {
    return undefined;
  }
  return parseSettings((stored as { data?: unknown }).data);
}

/**
 * Хранилище в памяти: тесты, сервер без cookie. Значения копируются при записи и чтении, как у
 * хранилища над JSON.
 *
 * @param initial - Начальные значения по ключам.
 * @returns Адаптер хранилища.
 */
export function memoryStorage(initial: Readonly<Record<string, unknown>> = {}): StorageAdapter {
  const values = new Map<string, unknown>(Object.entries(initial));
  const copy = (value: unknown): unknown =>
    value === undefined ? undefined : (JSON.parse(JSON.stringify(value)) as unknown);
  return {
    get: (key) => copy(values.get(key)),
    set(key, value) {
      if (value === undefined) values.delete(key);
      else values.set(key, copy(value));
    },
    remove(key) {
      values.delete(key);
    },
  };
}
