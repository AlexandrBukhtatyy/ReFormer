/**
 * Хранилище окружения на cookie — одно у сервера и клиента.
 *
 * Сервер читает выбор пользователя (настройки, «сессию» поддельного сервера входа) из cookie
 * запроса и рисует страницу сразу в его теме и на его языке; клиент пишет в те же cookie
 * (`document.cookie`), и следующий запрос сервер видит уже с ними. С `localStorage` сервер выбора
 * не знал бы: разметка уходила бы в теме по умолчанию и перекрашивалась после старта.
 *
 * Значения — JSON, закодированный `encodeURIComponent`; имена — тоже через `encodeURIComponent`:
 * двоеточие ключей приложения (`app-demo:settings`) в имени cookie не допускается.
 */
import type { StorageAdapter } from '@reformer/core/app';

/** Где лежат cookie: заголовок запроса и ответ сервера или `document.cookie` клиента. */
export interface CookieJar {
  /** Cookie строкой `имя=значение; имя2=значение2` — как заголовок `Cookie` и `document.cookie`. */
  read(): string;
  /** Записать одну cookie строкой `Set-Cookie`: `имя=значение; Path=/; Max-Age=…`. */
  write(cookie: string): void;
}

/** Атрибуты cookie хранилища. */
export interface CookieStorageOptions {
  /** Путь cookie. По умолчанию `/`: выбор виден на всех страницах сайта. */
  readonly path?: string;
  /** Срок жизни, секунды. По умолчанию год. */
  readonly maxAge?: number;
  /** `SameSite`. По умолчанию `Lax`. */
  readonly sameSite?: 'Lax' | 'Strict' | 'None';
  /** `Secure` — только по HTTPS. По умолчанию нет: демо работает на `http://localhost`. */
  readonly secure?: boolean;
}

/** Год в секундах — срок cookie по умолчанию. */
const YEAR = 60 * 60 * 24 * 365;

/** Значение cookie по закодированному имени; нет такой — `undefined`. */
function cookieValue(cookies: string, name: string): string | undefined {
  for (const pair of cookies.split(';')) {
    const at = pair.indexOf('=');
    if (at > 0 && pair.slice(0, at).trim() === name) return pair.slice(at + 1).trim();
  }
  return undefined;
}

/**
 * Хранилище на cookie для опции `storage` приложения: `persist`, хранилища уровней, транспорт
 * входа. Битое значение читается как «ничего не сохранено». Подписки на правку из другой вкладки
 * нет: у cookie нет события, а выход в других вкладках сообщает канал уровня входа.
 *
 * @param jar - Cookie запроса (`requestCookies`) или документа (`documentCookies`).
 * @param options - Атрибуты записываемых cookie.
 * @returns Адаптер хранилища.
 *
 * @example
 * ```typescript
 * // сервер — cookie запроса и Set-Cookie ответа
 * const storage = cookieStorage(requestCookies(request.headers.cookie, (cookie) => …));
 * // клиент
 * const storage = cookieStorage(documentCookies(document));
 * ```
 */
export function cookieStorage(jar: CookieJar, options: CookieStorageOptions = {}): StorageAdapter {
  const attributes =
    `; Path=${options.path ?? '/'}; SameSite=${options.sameSite ?? 'Lax'}` +
    (options.secure ? '; Secure' : '');
  const remove = (key: string): void => {
    jar.write(`${encodeURIComponent(key)}=${attributes}; Max-Age=0`);
  };
  return {
    get(key) {
      const raw = cookieValue(jar.read(), encodeURIComponent(key));
      if (raw === undefined) return undefined;
      try {
        return JSON.parse(decodeURIComponent(raw)) as unknown;
      } catch {
        return undefined;
      }
    },
    set(key, value) {
      if (value === undefined) {
        remove(key);
        return;
      }
      const encoded = encodeURIComponent(JSON.stringify(value));
      jar.write(
        `${encodeURIComponent(key)}=${encoded}${attributes}; Max-Age=${options.maxAge ?? YEAR}`
      );
    },
    remove,
  };
}

/**
 * Cookie запроса на сервере. Запись уходит в ответ (`onSetCookie` — заголовок `Set-Cookie`) и сразу
 * видна чтению того же запроса: уровень, записавший значение, прочитает своё.
 *
 * @param header - Заголовок `Cookie` запроса.
 * @param onSetCookie - Запись cookie в ответ.
 * @returns Cookie запроса для {@link cookieStorage}.
 */
export function requestCookies(
  header: string | undefined,
  onSetCookie: (cookie: string) => void
): CookieJar {
  const values = new Map<string, string>();
  for (const pair of (header ?? '').split(';')) {
    const at = pair.indexOf('=');
    if (at > 0) values.set(pair.slice(0, at).trim(), pair.slice(at + 1).trim());
  }
  return {
    read: () => [...values].map(([name, value]) => `${name}=${value}`).join('; '),
    write(cookie) {
      onSetCookie(cookie);
      const [pair = ''] = cookie.split(';');
      const at = pair.indexOf('=');
      const name = pair.slice(0, at).trim();
      if (/;\s*Max-Age=0(;|$)/i.test(cookie)) values.delete(name);
      else values.set(name, pair.slice(at + 1).trim());
    },
  };
}

/**
 * Cookie документа на клиенте: `document.cookie`.
 *
 * @param document - Документ страницы.
 * @returns Cookie документа для {@link cookieStorage}.
 */
export function documentCookies(document: Document): CookieJar {
  return {
    read: () => document.cookie,
    write(cookie) {
      document.cookie = cookie;
    },
  };
}
