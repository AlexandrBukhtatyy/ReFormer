/**
 * Хранилище на cookie: запрос и ответ сервера, `document.cookie` клиента, ключи приложения с
 * двоеточием, битые значения.
 */
import { describe, expect, it } from 'vitest';
import { cookieStorage, documentCookies, requestCookies } from '../src/cookie-storage';

/** `document.cookie` в миниатюре: запись одной cookie — `Set-Cookie`, чтение — все пары. */
function fakeDocument(initial: Record<string, string> = {}): Document {
  const values = new Map(Object.entries(initial));
  return {
    get cookie() {
      return [...values].map(([name, value]) => `${name}=${value}`).join('; ');
    },
    set cookie(cookie: string) {
      const [pair = ''] = cookie.split(';');
      const at = pair.indexOf('=');
      if (/Max-Age=0/.test(cookie)) values.delete(pair.slice(0, at));
      else values.set(pair.slice(0, at), pair.slice(at + 1));
    },
  } as Document;
}

describe('cookieStorage над cookie запроса', () => {
  it('читает JSON из cookie запроса; имя ключа — через encodeURIComponent', () => {
    const header =
      `other=1; ${encodeURIComponent('app-demo:settings')}=` +
      encodeURIComponent(JSON.stringify({ v: 0, data: { theme: 'dark' } }));
    const storage = cookieStorage(requestCookies(header, () => {}));
    expect(storage.get('app-demo:settings')).toEqual({ v: 0, data: { theme: 'dark' } });
    expect(storage.get('missing')).toBeUndefined();
  });

  it('битое значение — «ничего не сохранено»', () => {
    const storage = cookieStorage(requestCookies('broken=%7Bnot-json', () => {}));
    expect(storage.get('broken')).toBeUndefined();
  });

  it('запись уходит в Set-Cookie и сразу видна чтению того же запроса', () => {
    const written: string[] = [];
    const storage = cookieStorage(requestCookies(undefined, (cookie) => written.push(cookie)));
    storage.set('app-demo:session', { login: 'admin' });
    expect(storage.get('app-demo:session')).toEqual({ login: 'admin' });
    expect(written).toEqual([
      `app-demo%3Asession=${encodeURIComponent('{"login":"admin"}')}; Path=/; SameSite=Lax; ` +
        `Max-Age=${60 * 60 * 24 * 365}`,
    ]);

    storage.remove!('app-demo:session');
    expect(storage.get('app-demo:session')).toBeUndefined();
    expect(written[1]).toBe('app-demo%3Asession=; Path=/; SameSite=Lax; Max-Age=0');
  });

  it('set(key, undefined) стирает cookie; атрибуты — из настроек', () => {
    const written: string[] = [];
    const storage = cookieStorage(
      requestCookies('a=1', (cookie) => written.push(cookie)),
      { path: '/app', maxAge: 60, sameSite: 'Strict', secure: true }
    );
    storage.set('a', 2);
    storage.set('a', undefined);
    expect(written).toEqual([
      'a=2; Path=/app; SameSite=Strict; Secure; Max-Age=60',
      'a=; Path=/app; SameSite=Strict; Secure; Max-Age=0',
    ]);
    expect(storage.get('a')).toBeUndefined();
  });
});

describe('cookieStorage над document.cookie', () => {
  it('пишет и читает cookie документа', () => {
    const document = fakeDocument({ theme: '%22dark%22' });
    const storage = cookieStorage(documentCookies(document));
    expect(storage.get('theme')).toBe('dark');
    storage.set('app-demo:settings', { v: 0, data: { lang: 'en' } });
    expect(document.cookie).toContain('app-demo%3Asettings=');
    expect(storage.get('app-demo:settings')).toEqual({ v: 0, data: { lang: 'en' } });
    storage.remove!('theme');
    expect(storage.get('theme')).toBeUndefined();
  });
});
