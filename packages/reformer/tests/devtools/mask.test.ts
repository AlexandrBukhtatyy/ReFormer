/**
 * Маска инструментов отладки: скрытие по пути с `*` без правки исходного значения.
 */

import { describe, expect, it } from 'vitest';
import { MASKED, maskPath, matchesPattern } from '../../src/devtools/mask';

describe('maskPath', () => {
  it('копирует только путь к скрытому, остальное — по ссылке', () => {
    const card = { holder: 'ANNA' };
    const value = { card, profile: { number: '4111', name: 'Анна' } };
    const masked = maskPath(value, ['profile', 'number']) as typeof value;
    expect(masked).toEqual({ card, profile: { number: MASKED, name: 'Анна' } });
    expect(masked.card).toBe(card);
    expect(value.profile.number).toBe('4111');
  });

  it('* — любой ключ или индекс', () => {
    expect(
      maskPath({ users: [{ password: 'a' }, { password: 'b' }] }, ['users', '*', 'password'])
    ).toEqual({ users: [{ password: MASKED }, { password: MASKED }] });
  });

  it('путь, которого нет, и примитив или null на пути — значение без изменений', () => {
    const value = { name: 'Анна', manager: null };
    expect(maskPath(value, ['missing', 'x'])).toBe(value);
    expect(maskPath(value, ['name', 'first'])).toBe(value);
    expect(maskPath(value, ['manager', 'name'])).toBe(value);
  });
});

describe('matchesPattern', () => {
  it('сегменты по порядку, * — любой, длина — та же', () => {
    expect(matchesPattern(['*', 'login'], ['auth', 'login'])).toBe(true);
    expect(matchesPattern(['auth', 'login'], ['auth', 'logout'])).toBe(false);
    expect(matchesPattern(['auth'], ['auth', 'login'])).toBe(false);
  });
});
