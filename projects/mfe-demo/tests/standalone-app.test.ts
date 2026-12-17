import { describe, expect, it } from 'vitest';
import { memoryHistory } from '@reformer/core/router';
import {
  STANDALONE_BASE,
  STANDALONE_MESSAGES,
  createStandaloneApp,
  standaloneRules,
  standaloneTransport,
} from '../standalone';
import { makeApp } from './support';

describe('своё приложение ремоута', () => {
  it('корень без родителя: уровни, которые встроенному ремоуту даёт хост', async () => {
    const { app } = await makeApp('reports', '/reports');
    expect(app.inspect().levels.map((level) => level.key)).toEqual([
      'theme',
      'language',
      'auth',
      'permissions',
      'notifications',
      'router',
    ]);
    expect(app.router.match.value?.name).toBe('remote');
    expect(app.language.t('standalone.signout')).toBe('Выйти');
  });

  it('язык по умолчанию — русский, другой — опцией', async () => {
    const app = createStandaloneApp({ remote: 'billing', history: memoryHistory('/'), lang: 'en' });
    await app.settled();
    expect(app.language.t('standalone.signout')).toBe('Sign out');
    app.dispose();
    expect(Object.keys(STANDALONE_MESSAGES.ru)).toEqual(Object.keys(STANDALONE_MESSAGES.en));
    expect(STANDALONE_BASE).toBe('/standalone');
  });

  it('вход разработчика — по роли, права — как у хоста', async () => {
    const transport = standaloneTransport();
    const call = { signal: new AbortController().signal, fetch };
    await expect(transport.login({ role: 'viewer' }, call)).resolves.toMatchObject({
      user: { role: 'viewer', name: 'Dev Viewer' },
    });
    expect(standaloneRules(null)).toEqual([]);
    expect(standaloneRules({ login: 'a', name: 'A', role: 'admin' })).toEqual([
      { action: 'manage', subject: 'all' },
    ]);
    expect(standaloneRules({ login: 'v', name: 'V', role: 'viewer' })).toEqual([
      { action: 'read', subject: 'all' },
    ]);
  });
});
