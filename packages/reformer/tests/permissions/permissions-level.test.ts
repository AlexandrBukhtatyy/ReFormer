/**
 * Уровень прав: правила как данные в стиле CASL и проверка `can`.
 *
 * - Решает последнее совпавшее правило; ни одно не совпало — запрещено. `manage` — любое
 *   действие, `all` — любой тип, действие и тип правила — одно значение или список.
 * - `inverted` запрещает, `reason` объясняет запрет (`explain`).
 * - `fields`: проверка поля смотрит только правила этого поля (и правила без полей); проверка без
 *   поля — «хоть какое-то поле»: разрешение части полей разрешает, запрет части — не запрещает.
 * - `when`: условие над объектом и пользователем; без объекта разрешающее правило с условием
 *   разрешает, запрещающее — не запрещает. Объект без `type` — предупреждение в режиме разработки,
 *   один раз на уровень; в production предупреждений нет.
 * - Реактивность: `can` внутри `computed` следит за правилами (`set`, функция правил) и за
 *   пользователем — из уровня входа по токену, из опции-сигнала или опции-функции.
 * - `set` — команда уровня (трассировка приложения): заменяет правила-данные, они идут после
 *   правил опций, а правила опций остаются.
 * - Снимок SSR: в снимок идут только правила `set` и гидратируются; правила опций — код, сервер и
 *   клиент строят их сами. Правила `set` с условием `when` — в снимке `null` и предупреждение.
 *   Испорченное правило в снимке отвергает его целиком.
 */

import { describe, expect, it, vi } from 'vitest';
import { computed, signal, type Signal } from '@preact/signals-core';
import { createApp } from '../../src/app/create-app';
import { decodeSnapshot, encodeSnapshot, serializeSnapshot } from '../../src/app/snapshot-codec';
import type { AppEvent } from '../../src/app/types';
import { createLevel, defineLevel } from '../../src/levels/define-level';
import { defineToken } from '../../src/levels/token';
import { AuthToken, type AuthState, type AuthStatus } from '../../src/auth/token';
import {
  createPermissions,
  permissionsLevel,
  PermissionsToken,
  type PermissionObject,
  type PermissionRule,
} from '../../src/permissions/index';

interface User {
  readonly id: number;
  readonly role: 'admin' | 'editor' | 'viewer';
}
interface Article {
  readonly authorId: number;
}

const article = (authorId: number): PermissionObject<Article> => ({
  type: 'Article',
  value: { authorId },
});

/** Автор статьи — пользователь проверки. */
const own = (value: Article, user: User | null): boolean => value.authorId === user?.id;

/** Лицо входа для зависимости по токену: пользователь — сигнал теста. */
function fakeAuth(user: Signal<User | null>): AuthState<User> {
  const status = computed<AuthStatus>(() => (user.value ? 'authenticated' : 'anonymous'));
  return {
    status,
    user,
    session: signal(null),
    isAuthenticated: computed(() => status.value === 'authenticated'),
    error: signal(null),
    pending: signal(false),
    ready: Promise.resolve(),
    login: async () => {},
    logout: async () => {},
    refresh: async () => false,
    fetch: (input, init) => fetch(input, init),
  };
}

/** Уровень входа теста: реализует токен входа (`provides`). */
const sessionLevel = defineLevel({
  id: 'test/session@1',
  provides: AuthToken,
  setup: (_ctx, options: { user: Signal<User | null> }) => fakeAuth(options.user),
});

describe('правила — последнее совпадение', () => {
  it('ни одно правило не совпало — запрещено, решившего правила нет', () => {
    const permissions = createPermissions();
    expect(permissions.can('read', 'Article')).toBe(false);
    expect(permissions.cannot('read', 'Article')).toBe(true);
    expect(permissions.explain('read', 'Article')).toEqual({ allowed: false, rule: null });
    expect(permissions.rules.value).toEqual([]);
    permissions.dispose();
  });

  it('позднее правило перекрывает раннее — в обе стороны', () => {
    const allow: PermissionRule = { action: 'delete', subject: 'Article' };
    const deny: PermissionRule = { action: 'delete', subject: 'Article', inverted: true };
    const denied = createPermissions({ rules: [allow, deny] });
    expect(denied.can('delete', 'Article')).toBe(false);
    expect(denied.explain('delete', 'Article').rule).toBe(deny);
    const allowed = createPermissions({ rules: [deny, allow] });
    expect(allowed.can('delete', 'Article')).toBe(true);
    expect(allowed.explain('delete', 'Article')).toEqual({
      allowed: true,
      rule: allow,
      reason: undefined,
    });
    denied.dispose();
    allowed.dispose();
  });

  it('manage — любое действие, all — любой тип; действия и типы — списком', () => {
    const permissions = createPermissions({
      rules: [
        { action: ['read', 'update'], subject: ['Article', 'Comment'] },
        { action: 'manage', subject: 'Invoice' },
        { action: 'read', subject: 'all' },
      ],
    });
    expect(permissions.can('update', 'Comment')).toBe(true);
    expect(permissions.can('delete', 'Comment')).toBe(false);
    expect(permissions.can('delete', 'Invoice')).toBe(true);
    expect(permissions.can('read', 'User')).toBe(true);
    expect(permissions.can('update', 'User')).toBe(false);
    // Проверка самого `manage` — только правила с `manage`, а не любое действие.
    expect(permissions.can('manage', 'Article')).toBe(false);
    expect(permissions.can('manage', 'Invoice')).toBe(true);
    permissions.dispose();
  });

  it('запрет с причиной: explain отдаёт правило и reason, разрешение — без причины', () => {
    const deny: PermissionRule = {
      action: 'delete',
      subject: 'Article',
      inverted: true,
      reason: 'Удаляет только администратор',
    };
    const permissions = createPermissions({
      rules: [{ action: 'manage', subject: 'Article', reason: 'не причина' }, deny],
    });
    expect(permissions.explain('delete', 'Article')).toEqual({
      allowed: false,
      rule: deny,
      reason: 'Удаляет только администратор',
    });
    expect(permissions.explain('read', 'Article').reason).toBeUndefined();
    permissions.dispose();
  });
});

describe('правила — поля', () => {
  const permissions = createPermissions({
    rules: [
      { action: 'update', subject: 'Article', fields: ['title', 'body'] },
      { action: 'read', subject: 'Article' },
      { action: 'read', subject: 'Article', fields: ['draft'], inverted: true, reason: 'Черновик' },
    ],
  });

  it('проверка поля — только правила этого поля и правила без полей', () => {
    expect(permissions.can('update', 'Article', 'title')).toBe(true);
    expect(permissions.can('update', 'Article', 'published')).toBe(false);
    expect(permissions.can('read', 'Article', 'title')).toBe(true);
    expect(permissions.explain('read', 'Article', 'draft')).toMatchObject({
      allowed: false,
      reason: 'Черновик',
    });
  });

  it('без поля — «хоть какое-то поле»: разрешение части разрешает, запрет части — нет', () => {
    expect(permissions.can('update', 'Article')).toBe(true);
    // Запрет поля draft не запрещает читать статью: решает разрешение без полей.
    expect(permissions.can('read', 'Article')).toBe(true);
    expect(permissions.explain('read', 'Article').rule).toBe(permissions.rules.value[1]);
  });
});

describe('правила — условие when', () => {
  it('условие получает объект и пользователя; объект с типом — subject правил', () => {
    const user = signal<User | null>({ id: 7, role: 'editor' });
    const permissions = createPermissions({
      user,
      rules: [
        { action: 'read', subject: 'Article' },
        { action: 'update', subject: 'Article', when: own },
      ],
    });
    expect(permissions.can('update', article(7))).toBe(true);
    expect(permissions.can('update', article(8))).toBe(false);
    expect(permissions.can('read', article(8))).toBe(true);
    expect(permissions.can('read', { type: 'Comment', value: {} })).toBe(false);
    permissions.dispose();
  });

  it('без объекта: разрешение с условием разрешает, запрет с условием не запрещает', () => {
    const permissions = createPermissions({
      user: () => ({ id: 1, role: 'viewer' }) as User,
      rules: [
        { action: 'update', subject: 'Article', when: own },
        { action: 'read', subject: 'Article' },
        {
          action: 'read',
          subject: 'Article',
          inverted: true,
          when: (a: Article) => a.authorId < 0,
        },
      ],
    });
    expect(permissions.can('update', 'Article')).toBe(true);
    expect(permissions.can('read', 'Article')).toBe(true);
    // С объектом запрет с условием проверяется.
    expect(permissions.can('read', article(-1))).toBe(false);
    expect(permissions.can('read', article(1))).toBe(true);
    permissions.dispose();
  });

  it('объект без type — предупреждение в режиме разработки, совпадают только правила all', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const permissions = createPermissions({
      rules: [
        { action: 'read', subject: 'all' },
        { action: 'delete', subject: 'Article' },
      ],
    });
    const untyped = { authorId: 1 } as unknown as PermissionObject<Article>;
    expect(permissions.can('delete', untyped)).toBe(false);
    expect(permissions.can('read', untyped)).toBe(true);
    expect(warn).toHaveBeenCalledTimes(1);
    expect(String(warn.mock.calls[0]?.[0])).toContain("{ type: 'Article', value: article }");
    warn.mockClear();
    permissions.can('delete', article(1));
    permissions.can('delete', 'Article');
    expect(warn).not.toHaveBeenCalled();
    warn.mockRestore();
    permissions.dispose();
  });

  it('предупреждение об объекте без type — один раз на уровень, а не на каждый пересчёт', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const permissions = createPermissions({ rules: [{ action: 'read', subject: 'all' }] });
    const untyped = signal({ authorId: 1 } as unknown as PermissionObject<Article>);
    const canRead = computed(() => permissions.can('read', untyped.value));
    for (let index = 2; index < 5; index++) {
      untyped.value = { authorId: index } as unknown as PermissionObject<Article>;
      expect(canRead.value).toBe(true);
    }
    expect(warn).toHaveBeenCalledTimes(1);
    // Свой флаг у каждого уровня: другой уровень предупредит снова.
    const other = createPermissions();
    other.can('read', untyped.value);
    expect(warn).toHaveBeenCalledTimes(2);
    warn.mockRestore();
    other.dispose();
    permissions.dispose();
  });

  it('в production предупреждений нет: ни об объекте без type, ни о when в правилах set', () => {
    vi.stubEnv('NODE_ENV', 'production');
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const app = createApp({ levels: () => ({ permissions: permissionsLevel() }) });
    app.permissions.can('read', { authorId: 1 } as unknown as PermissionObject<Article>);
    app.permissions.set([{ action: 'update', subject: 'Article', when: own }]);
    expect(app.snapshot().levels).toEqual({ permissions: { rules: null } });
    expect(warn).not.toHaveBeenCalled();
    warn.mockRestore();
    app.dispose();
  });

  it('без пользователя (нет уровня входа и опции) условие получает null', () => {
    let seen: unknown = 'не вызвано';
    const permissions = createPermissions({
      rules: [
        {
          action: 'update',
          subject: 'Article',
          when: (_value: Article, user: User | null) => ((seen = user), true),
        },
      ],
    });
    expect(permissions.can('update', article(1))).toBe(true);
    expect(seen).toBeNull();
    permissions.dispose();
  });
});

describe('реактивность can', () => {
  it('computed пересчитывается при set: правила set идут после правил опций', () => {
    const permissions = createPermissions({ rules: [{ action: 'read', subject: 'Article' }] });
    const canDelete = computed(() => permissions.can('delete', 'Article'));
    expect(canDelete.value).toBe(false);
    permissions.set([{ action: 'manage', subject: 'all' }]);
    expect(canDelete.value).toBe(true);
    expect(permissions.rules.value).toEqual([
      { action: 'read', subject: 'Article' },
      { action: 'manage', subject: 'all' },
    ]);
    // set заменяет только свои правила: правила опций остаются.
    permissions.set([]);
    expect(canDelete.value).toBe(false);
    expect(permissions.rules.value).toEqual([{ action: 'read', subject: 'Article' }]);
    permissions.dispose();
  });

  it('пользователь из уровня входа по токену: вход и выход меняют ответ условия', () => {
    const user = signal<User | null>(null);
    const app = createApp({
      levels: () => ({
        session: sessionLevel({ user }),
        permissions: permissionsLevel({
          rules: [{ action: 'update', subject: 'Article', when: own }],
        }),
      }),
    });
    const canEdit = computed(() => app.permissions.can('update', article(7)));
    expect(canEdit.value).toBe(false);
    user.value = { id: 7, role: 'editor' };
    expect(canEdit.value).toBe(true);
    user.value = { id: 8, role: 'editor' };
    expect(canEdit.value).toBe(false);
    expect(app.get(PermissionsToken)).toBe(app.permissions);
    app.dispose();
  });

  it('правила-функция от пользователя: роль после входа — свои правила', () => {
    const user = signal<User | null>(null);
    const app = createApp({
      levels: () => ({
        session: sessionLevel({ user }),
        permissions: permissionsLevel({
          rules: (current: User | null): PermissionRule[] =>
            current?.role === 'admin'
              ? [{ action: 'manage', subject: 'all' }]
              : [{ action: 'read', subject: 'Article' }],
        }),
      }),
    });
    const canDelete = computed(() => app.permissions.can('delete', 'Article'));
    expect(canDelete.value).toBe(false);
    user.value = { id: 1, role: 'admin' };
    expect(canDelete.value).toBe(true);
    user.value = { id: 2, role: 'viewer' };
    expect(canDelete.value).toBe(false);
    // set не заменяет функцию: его правила идут после её правил и решают при совпадении, а
    // функция по-прежнему следит за пользователем.
    app.permissions.set([{ action: 'delete', subject: 'Article', inverted: true }]);
    user.value = { id: 1, role: 'admin' };
    expect(app.permissions.can('update', 'Article')).toBe(true);
    expect(canDelete.value).toBe(false);
    app.dispose();
  });

  it('явный пользователь главнее уровня входа: сигнал и функция', () => {
    const authUser = signal<User | null>({ id: 7, role: 'editor' });
    const explicit = signal<User | null>(null);
    const app = createApp({
      levels: () => ({
        session: sessionLevel({ user: authUser }),
        permissions: permissionsLevel({
          user: explicit,
          rules: [{ action: 'update', subject: 'Article', when: own }],
        }),
      }),
    });
    const canEdit = computed(() => app.permissions.can('update', article(7)));
    expect(canEdit.value).toBe(false);
    explicit.value = { id: 7, role: 'viewer' };
    expect(canEdit.value).toBe(true);
    app.dispose();

    const source = signal(3);
    const viaFunction = createPermissions({
      user: () => ({ id: source.value, role: 'viewer' }) as User,
      rules: [{ action: 'update', subject: 'Article', when: own }],
    });
    const canEditThree = computed(() => viaFunction.can('update', article(3)));
    expect(canEditThree.value).toBe(true);
    source.value = 4;
    expect(canEditThree.value).toBe(false);
    viaFunction.dispose();
  });

  it('with: пользователь из своего уровня сессии вместо уровня входа', () => {
    interface Session {
      readonly current: Signal<User | null>;
    }
    const SessionToken = defineToken<Session>('test/own-session@1');
    const current = signal<User | null>({ id: 5, role: 'viewer' });
    const ownSession = defineLevel({
      id: SessionToken.id,
      setup: (): Session => ({ current }),
    });
    const app = createApp({
      levels: () => ({
        own: ownSession(),
        permissions: permissionsLevel.with({ session: SessionToken }, ({ session }) => ({
          user: session.current,
          rules: [{ action: 'update', subject: 'Article', when: own }],
        })),
      }),
    });
    expect(app.permissions.can('update', article(5))).toBe(true);
    current.value = null;
    expect(app.permissions.can('update', article(5))).toBe(false);
    app.dispose();
  });

  it('вне приложения лицо входа передаётся зависимостью по имени', () => {
    const user = signal<User | null>({ id: 9, role: 'viewer' });
    const permissions = createLevel(
      permissionsLevel({ rules: [{ action: 'update', subject: 'Article', when: own }] }),
      { deps: { auth: fakeAuth(user) } }
    );
    expect(permissions.can('update', article(9))).toBe(true);
    user.value = null;
    expect(permissions.can('update', article(9))).toBe(false);
    permissions.dispose();
  });
});

describe('команда set', () => {
  it('в приложении set видна трассировке: уровень, имя и правила аргументом', () => {
    const events: AppEvent[] = [];
    const app = createApp({
      levels: () => ({ permissions: permissionsLevel() }),
      plugins: [{ name: 'log', setup: (_app, on) => on((event) => void events.push(event)) }],
    });
    const next: PermissionRule[] = [{ action: 'read', subject: 'Article' }];
    app.permissions.set(next);
    expect(events.filter((event) => event.type === 'command')).toMatchObject([
      { phase: 'start', level: 'permissions', name: 'set', args: [next] },
      { phase: 'end', level: 'permissions', name: 'set' },
    ]);
    app.dispose();
  });
});

describe('снимок SSR', () => {
  const data: PermissionRule[] = [
    { action: 'read', subject: 'Article' },
    { action: 'delete', subject: 'Article', inverted: true, reason: 'Нельзя' },
  ];

  it('правила set от сервера — в снимке, клиент гидратируется с ними', () => {
    const server = createApp({
      levels: () => ({ permissions: permissionsLevel() }),
      env: { ssr: true },
    });
    server.permissions.set(data);
    const snapshot = server.snapshot();
    expect(snapshot.levels).toEqual({ permissions: { rules: data } });
    // Через JSON: кодек снимка переносит правила-данные без потерь.
    const state = decodeSnapshot(JSON.parse(JSON.stringify(encodeSnapshot(snapshot))));
    server.dispose();

    const client = createApp({
      levels: () => ({ permissions: permissionsLevel() }),
      initialState: state,
    });
    expect(client.permissions.rules.value).toEqual(data);
    expect(client.permissions.explain('delete', 'Article').reason).toBe('Нельзя');
    client.dispose();
  });

  it('правила опций — код: в снимок не идут, клиент строит их из опций', () => {
    const withCondition = permissionsLevel({
      rules: [{ action: 'update', subject: 'Article', when: own }],
    });
    const server = createApp({
      levels: () => ({ permissions: withCondition }),
      env: { ssr: true },
    });
    const snapshot = server.snapshot();
    expect(snapshot.levels).toEqual({ permissions: { rules: [] } });
    // Функцию не перенести в HTML — и кодек снимка не падает на ней.
    expect(() => serializeSnapshot(snapshot)).not.toThrow();
    server.dispose();

    const client = createApp({
      levels: () => ({ permissions: withCondition }),
      initialState: snapshot,
    });
    expect(client.permissions.rules.value).toHaveLength(1);
    expect(client.permissions.rules.value[0]?.when).toBe(own);
    client.dispose();

    const byRole = createApp({
      levels: () => ({ permissions: permissionsLevel({ rules: () => data }) }),
    });
    expect(byRole.snapshot().levels).toEqual({ permissions: { rules: [] } });
    byRole.dispose();
  });

  it('условия в опциях и правила set с сервера: клиент решает так же, как сервер', async () => {
    let requests = 0;
    // Свой уровень грузит правила-данные и записывает их set; после гидратации — не грузит.
    const aclLevel = defineLevel({
      id: 'test/acl@1',
      deps: { permissions: PermissionsToken },
      setup(ctx) {
        ctx.onLoad(async ({ hydrated }) => {
          if (hydrated) return;
          requests++;
          const response = await Promise.resolve(JSON.stringify(data));
          ctx.deps.permissions.set(JSON.parse(response) as PermissionRule[]);
        });
        return {};
      },
    });
    const user = signal<User | null>({ id: 7, role: 'editor' });
    const levels = () => ({
      session: sessionLevel({ user }),
      permissions: permissionsLevel({
        rules: [{ action: 'update', subject: 'Article', when: own }],
      }),
      acl: aclLevel(),
    });
    const server = createApp({ levels, env: { ssr: true } });
    await server.ready;
    expect(requests).toBe(1);
    const snapshot = server.snapshot();
    expect(snapshot.levels).toEqual({ permissions: { rules: data } });
    const state = decodeSnapshot(JSON.parse(JSON.stringify(encodeSnapshot(snapshot))));
    const answers = (app: typeof server) => [
      app.permissions.can('read', 'Article'),
      app.permissions.can('update', article(7)),
      app.permissions.can('update', article(8)),
      app.permissions.explain('delete', 'Article').reason,
    ];
    const onServer = answers(server);
    expect(onServer).toEqual([true, true, false, 'Нельзя']);
    server.dispose();

    const client = createApp({ levels, initialState: state });
    const stop = client.start();
    await client.ready;
    expect(requests).toBe(1);
    expect(answers(client)).toEqual(onServer);
    expect(client.permissions.rules.value).toHaveLength(3);
    stop();
    client.dispose();
  });

  it('правила set с условием: в снимке null, предупреждение — один раз на уровень', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const app = createApp({ levels: () => ({ permissions: permissionsLevel() }) });
    app.permissions.set([{ action: 'update', subject: 'Article', when: own }]);
    expect(app.snapshot().levels).toEqual({ permissions: { rules: null } });
    expect(app.snapshot({ for: 'devtools' }).levels).toEqual({ permissions: { rules: null } });
    expect(warn).toHaveBeenCalledTimes(1);
    expect(String(warn.mock.calls[0]?.[0])).toContain('опцией rules');
    warn.mockRestore();
    app.dispose();
  });

  it('живая гидратация (devtools) возвращает прежние правила set; не массив — пропуск', () => {
    const app = createApp({
      levels: () => ({ permissions: permissionsLevel({ rules: data }) }),
    });
    const before = app.snapshot({ for: 'devtools' });
    app.permissions.set([{ action: 'manage', subject: 'all' }]);
    expect(app.permissions.can('delete', 'Article')).toBe(true);
    app.hydrate(before);
    expect(app.permissions.can('delete', 'Article')).toBe(false);
    app.hydrate({ v: 1, levels: { permissions: { rules: 'испорчено' } } });
    expect(app.permissions.rules.value).toEqual(data);
    app.dispose();
  });

  it('испорченное правило в снимке отвергает снимок целиком: проверка не падает', () => {
    const loaded: PermissionRule[] = [{ action: 'read', subject: 'Article' }];
    const corrupted: unknown[] = [
      [null],
      ['read'],
      [{ subject: 'Article' }],
      [{ action: 1, subject: 'Article' }],
      [{ action: 'read', subject: null }],
      [{ action: 'read', subject: 'Article', fields: 'title' }],
      [{ action: 'read', subject: 'Article', when: 'own' }],
      // Годный элемент рядом с испорченным не спасает снимок: запрет мог быть в испорченном.
      [
        { action: 'manage', subject: 'all' },
        { action: 'delete', inverted: true },
      ],
    ];
    for (const rules of corrupted) {
      const client = createApp({
        levels: () => ({ permissions: permissionsLevel() }),
        initialState: { v: 1, levels: { permissions: { rules } } },
      });
      expect(client.permissions.rules.value).toEqual([]);
      expect(client.permissions.can('read', 'Article')).toBe(false);
      client.permissions.set(loaded);
      client.hydrate({ v: 1, levels: { permissions: { rules } } });
      expect(client.permissions.rules.value).toEqual(loaded);
      client.dispose();
    }
    // Годные правила, в том числе с полями null из JSON, гидратируются.
    const valid = [
      { action: ['read', 'update'], subject: 'Article', fields: null },
      { action: 'update', subject: ['Article'], fields: ['title'], inverted: true, reason: 'Нет' },
    ];
    const client = createApp({
      levels: () => ({ permissions: permissionsLevel() }),
      initialState: { v: 1, levels: { permissions: { rules: valid } } },
    });
    expect(client.permissions.rules.value).toEqual(valid);
    expect(client.permissions.can('update', 'Article', 'title')).toBe(false);
    expect(client.permissions.can('update', 'Article', 'body')).toBe(true);
    client.dispose();
  });

  it('живая гидратация с условиями в опциях: правила set — те, что были до перемотки', () => {
    const app = createApp({
      levels: () => ({
        permissions: permissionsLevel({
          user: () => ({ id: 7, role: 'editor' }) as User,
          rules: [{ action: 'update', subject: 'Article', when: own }],
        }),
      }),
    });
    app.permissions.set([{ action: 'delete', subject: 'Article' }]);
    const before = app.snapshot({ for: 'devtools' });
    app.permissions.set([{ action: 'manage', subject: 'all' }]);
    expect(app.permissions.can('update', 'Comment')).toBe(true);
    app.hydrate(before);
    expect(app.permissions.can('update', 'Comment')).toBe(false);
    expect(app.permissions.can('delete', 'Article')).toBe(true);
    expect(app.permissions.can('update', article(7))).toBe(true);
    expect(app.permissions.can('update', article(8))).toBe(false);
    app.dispose();
  });
});
