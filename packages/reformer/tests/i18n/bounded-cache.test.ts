/**
 * Кэши локализации с верхней границей.
 *
 * Объекты `Intl` и разобранные шаблоны кэшируются на уровне модуля. На сервере код языка может
 * прийти из запроса, и кэш без границы рос бы с каждым новым кодом. Проверяются сам кэш (размер,
 * вытеснение давней записи) и то, что модульные кэши им пользуются: после N+1 разных ключей самый
 * давний создаётся заново, а недавний берётся из кэша.
 */

import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  BoundedCache,
  FORMAT_CACHE_LIMIT,
  LOCALE_CACHE_LIMIT,
  TEMPLATE_CACHE_LIMIT,
} from '../../src/i18n/bounded-cache';
import { formatPattern, parseMessage } from '../../src/i18n/message-format';
import { createI18n } from '../../src/i18n/translator';
import { resolveIssueMessage } from '../../src/i18n/validation-message';
import type { ValidationIssue } from '../../src/form/types/contracts';

type IntlConstructor = 'PluralRules' | 'NumberFormat' | 'DateTimeFormat' | 'ListFormat';

/** Считать создания объекта `Intl`: сам объект создаётся настоящий. */
function countConstructions(name: IntlConstructor) {
  const intl = Intl as unknown as Record<IntlConstructor, new (...args: unknown[]) => object>;
  const Original = intl[name];
  return vi.spyOn(intl, name).mockImplementation(function (...args: unknown[]) {
    return new Original(...args);
  } as never);
}

/** Разные корректные коды BCP 47: частная часть тега отличает их друг от друга. */
const codes = (prefix: string, count: number): string[] =>
  Array.from({ length: count }, (_, index) => `en-x-${prefix}${index}`);

afterEach(() => {
  vi.restoreAllMocks();
});

describe('BoundedCache', () => {
  it('после N+1 записей в кэше N, вытеснена самая давняя', () => {
    const cache = new BoundedCache<string, number>(3);
    ['a', 'b', 'c', 'd'].forEach((key, index) => cache.set(key, index));
    expect(cache.size).toBe(3);
    expect(cache.get('a')).toBeUndefined();
    expect(cache.get('d')).toBe(3);
  });

  it('чтение освежает запись: вытесняется давно не читанная', () => {
    const cache = new BoundedCache<string, number>(3);
    ['a', 'b', 'c'].forEach((key, index) => cache.set(key, index));
    expect(cache.get('a')).toBe(0);
    cache.set('d', 3);
    expect(cache.get('a')).toBe(0);
    expect(cache.get('b')).toBeUndefined();
    expect(cache.size).toBe(3);
  });

  it('повторная запись ключа не растит кэш и освежает запись', () => {
    const cache = new BoundedCache<string, number>(3);
    ['a', 'b', 'c'].forEach((key, index) => cache.set(key, index));
    expect(cache.set('a', 10)).toBe(10);
    expect(cache.size).toBe(3);
    cache.set('d', 3);
    expect(cache.get('a')).toBe(10);
    expect(cache.get('b')).toBeUndefined();
  });

  it('null — хранимое значение, а не промах', () => {
    const cache = new BoundedCache<string, null>(1);
    cache.set('a', null);
    expect(cache.get('a')).toBeNull();
    expect(cache.get('b')).toBeUndefined();
  });

  it('граница меньше одной записи или дробная — RangeError, а не кэш, который ничего не хранит', () => {
    for (const limit of [0, -1, 1.5, Number.NaN]) {
      expect(() => new BoundedCache<string, number>(limit)).toThrow(RangeError);
    }
  });
});

describe('модульные кэши локализации — с верхней границей', () => {
  it('plural и число в сообщении: после N+1 кодов давний создаётся заново, недавний — из кэша', () => {
    const plural = countConstructions('PluralRules');
    const number = countConstructions('NumberFormat');
    const canonical = vi.spyOn(Intl, 'getCanonicalLocales');
    const pattern = parseMessage('{count, plural, one{# файл} other{# файлов}}');
    const all = codes('pl', LOCALE_CACHE_LIMIT + 1);
    for (const code of all) expect(formatPattern(pattern, { count: 2 }, code)).toBe('2 файлов');
    expect(plural).toHaveBeenCalledTimes(all.length);
    expect(number).toHaveBeenCalledTimes(all.length);

    vi.clearAllMocks();
    formatPattern(pattern, { count: 2 }, all.at(-1)!);
    expect(plural).not.toHaveBeenCalled();
    expect(number).not.toHaveBeenCalled();
    expect(canonical).not.toHaveBeenCalled();

    formatPattern(pattern, { count: 2 }, all[0]!);
    expect(plural).toHaveBeenCalledTimes(1);
    expect(number).toHaveBeenCalledTimes(1);
    expect(canonical).toHaveBeenCalledTimes(1); // и проверка кода — заново
  });

  it('числа и даты ручки: после N+1 кодов давний форматтер создаётся заново, недавний — из кэша', () => {
    const number = countConstructions('NumberFormat');
    const date = countConstructions('DateTimeFormat');
    const handles = codes('nf', FORMAT_CACHE_LIMIT + 1).map((code) =>
      createI18n({ code, messages: {} })
    );
    for (const i18n of handles) {
      i18n.number(1);
      i18n.date(0);
    }
    expect(number).toHaveBeenCalledTimes(handles.length);
    expect(date).toHaveBeenCalledTimes(handles.length);

    vi.clearAllMocks();
    handles.at(-1)!.number(1);
    handles.at(-1)!.date(0);
    expect(number).not.toHaveBeenCalled();
    expect(date).not.toHaveBeenCalled();

    handles[0]!.number(1);
    handles[0]!.date(0);
    expect(number).toHaveBeenCalledTimes(1);
    expect(date).toHaveBeenCalledTimes(1);
  });

  it('разбор defaultMessage: после N+1 шаблонов давний разбирается заново, недавний — из кэша', () => {
    // Битый шаблон тоже кэшируется, а диагностика о нём печатается на каждый разбор — по ней и
    // видно, разбирался шаблон или взят из кэша.
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const i18n = createI18n({ code: 'ru', messages: {} });
    const templates = Array.from(
      { length: TEMPLATE_CACHE_LIMIT + 1 },
      (_, index) => `{граница кэша ${index}`
    );
    for (const template of templates) i18n.t('app.bounded', undefined, template);
    expect(error).toHaveBeenCalledTimes(templates.length);

    error.mockClear();
    i18n.t('app.bounded', undefined, templates.at(-1)!);
    expect(error).not.toHaveBeenCalled();

    i18n.t('app.bounded', undefined, templates[0]!);
    expect(error).toHaveBeenCalledTimes(1);
  });

  it('перечень в тексте ошибки: после N+1 кодов давний форматтер создаётся заново', () => {
    const list = countConstructions('ListFormat');
    const issue: ValidationIssue = {
      code: 'url_protocol',
      params: { allowedProtocols: ['https', 'ftp'] as never },
    };
    const handles = codes('lf', LOCALE_CACHE_LIMIT + 1).map((code) =>
      createI18n({ code, messages: {} })
    );
    for (const i18n of handles) resolveIssueMessage(issue, i18n);
    expect(list).toHaveBeenCalledTimes(handles.length);

    list.mockClear();
    resolveIssueMessage(issue, handles.at(-1)!);
    expect(list).not.toHaveBeenCalled();

    resolveIssueMessage(issue, handles[0]!);
    expect(list).toHaveBeenCalledTimes(1);
  });
});
