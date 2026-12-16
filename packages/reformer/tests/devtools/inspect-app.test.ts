/**
 * Обзор приложения для отладки — устройство из `app.inspect()` вместе с текущими значениями
 * модели и состояния уровней; секреты закрыты заглушкой.
 */

import { describe, expect, it } from 'vitest';
import { signal } from '@preact/signals-core';
import { createApp } from '../../src/app/create-app';
import { inspectApp } from '../../src/devtools/inspect-app';
import { defineLevel } from '../../src/levels/define-level';

const sessionLevel = defineLevel({
  id: 'test/session@1',
  setup(ctx, options: { readonly theme?: ReturnType<typeof signal<string>> }) {
    const theme = ctx.bind(options.theme, 'light');
    const user = signal<string | null>('Анна');
    const token = signal('secret');
    ctx.state('theme', theme.write);
    ctx.state('user', user);
    ctx.state('token', token, { ssr: false });
    return { theme: theme.view, user, token };
  },
});

const usersLevel = defineLevel({
  id: 'test/users@1',
  deps: { session: sessionLevel },
  setup(ctx) {
    const page = signal(0);
    ctx.state('page', page);
    return { page };
  },
});

const draftLevel = defineLevel({
  id: 'test/draft@1',
  setup(ctx) {
    const text = signal('черновик');
    ctx.state('text', text);
    return { text };
  },
});

describe('inspectApp', () => {
  it('жизненный цикл, уровни с зависимостями и значениями, модель; секрет — заглушкой', () => {
    const app = createApp({
      model: { settings: { theme: 'dark' } },
      levels: (model) => ({
        session: sessionLevel({ theme: model.$.settings.theme }),
        users: usersLevel(),
      }),
    });
    const view = inspectApp(app);
    expect(view).toMatchObject({
      status: 'running',
      starts: 1,
      ssr: false,
      hydrated: false,
      model: { settings: { theme: 'dark' } },
      children: [],
    });
    expect(view.levels).toEqual([
      {
        key: 'session',
        id: 'test/session@1',
        provides: undefined,
        local: false,
        deps: {},
        state: ['user', 'token'],
        values: { user: 'Анна', token: '[masked]' },
      },
      {
        key: 'users',
        id: 'test/users@1',
        provides: undefined,
        local: false,
        deps: { session: 'session' },
        state: ['page'],
        values: { page: 0 },
      },
    ]);
    app.dispose();
    expect(inspectApp(app).status).toBe('disposed');
  });

  it('локальный уровень с ключом — со значениями, без ключа — без них; дети — обзором', () => {
    const app = createApp({ start: 'manual' });
    app.create(draftLevel(), { key: 'draft' });
    app.create(draftLevel());
    const child = createApp({ parent: app, model: { note: '' } });
    const view = inspectApp(app);
    expect(view.status).toBe('idle');
    expect(view.levels.map((level) => [level.key, level.local, level.values])).toEqual([
      ['draft', true, { text: 'черновик' }],
      ['test/draft@1', true, {}],
    ]);
    expect(view.children).toEqual([child.inspect()]);
    app.dispose();
  });

  it('копия: правка обзора приложение не меняет', () => {
    const app = createApp({
      model: { a: 1 },
      levels: () => ({ draft: draftLevel() }),
    });
    const view = inspectApp(app) as unknown as {
      model: { a: number };
      levels: { values: Record<string, unknown> }[];
    };
    view.model.a = 2;
    view.levels[0]!.values.text = 'другое';
    expect(app.model.a).toBe(1);
    expect(app.draft.text.value).toBe('черновик');
    app.dispose();
  });
});
