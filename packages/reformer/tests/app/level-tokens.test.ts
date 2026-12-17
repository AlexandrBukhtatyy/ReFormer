/**
 * Токены уровней приложения: уведомления, права, вход, маршрутизатор (и язык — в общем списке
 * ключей; зависимость по токену языка — в тестах языка).
 *
 * Токен — ключ `reformer/<имя>@1` и тип лица, без реализации: уровни берут друг друга
 * зависимостью по токену, а не определением, и не вшивают чужой код. Зависимость по токену
 * находит и определение с тем же ключом, и уровень, который реализует токен (`provides`), — свою
 * реализацию входа или прав.
 */

import { describe, expect, it } from 'vitest';
import { computed, signal } from '@preact/signals-core';
import { createApp } from '../../src/app/create-app';
import { defineLevel } from '../../src/levels/define-level';
import { optional, type Token } from '../../src/levels/token';
import { LanguageToken } from '../../src/language/token';
import { NotificationsToken } from '../../src/notifications/token';
import { PermissionsToken } from '../../src/permissions/token';
import { AuthToken, type AuthState, type AuthStatus } from '../../src/auth/token';
import { RouterToken } from '../../src/router/token';

const TOKENS: Readonly<Record<string, Token<object>>> = {
  'reformer/language@1': LanguageToken,
  'reformer/notifications@1': NotificationsToken,
  'reformer/permissions@1': PermissionsToken,
  'reformer/auth@1': AuthToken,
  'reformer/router@1': RouterToken,
};

/** Лицо входа для проверки зависимостей: пользователь — сигнал теста. */
function fakeAuth(user = signal<{ name: string } | null>(null)): AuthState<{ name: string }> {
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
    logout: async () => {
      user.value = null;
    },
    refresh: async () => false,
    fetch: (input, init) => fetch(input, init),
  };
}

describe('токены уровней', () => {
  it('ключ — reformer/<имя>@1; токен заморожен и не несёт реализации', () => {
    for (const [id, token] of Object.entries(TOKENS)) {
      expect(token).toEqual({ id });
      expect(Object.isFrozen(token)).toBe(true);
    }
  });

  it('уровень, реализующий AuthToken (provides), — зависимость optional(AuthToken)', () => {
    const user = signal<{ name: string } | null>(null);
    const sessionLevel = defineLevel({
      id: 'test/session@1',
      provides: AuthToken,
      setup: () => fakeAuth(user),
    });
    const badgeLevel = defineLevel({
      id: 'test/badge@1',
      deps: { auth: optional(AuthToken) },
      setup: (ctx) => ({
        label: computed(() => {
          const current = ctx.deps.auth?.user.value as { name: string } | null | undefined;
          return current ? current.name : 'guest';
        }),
      }),
    });
    const app = createApp({ levels: () => ({ session: sessionLevel(), badge: badgeLevel() }) });
    expect(app.badge.label.value).toBe('guest');
    user.value = { name: 'Ann' };
    expect(app.badge.label.value).toBe('Ann');
    expect(app.get(AuthToken)).toBe(app.session);
    app.dispose();

    // Без уровня входа необязательная зависимость — undefined.
    const anonymous = createApp({ levels: () => ({ badge: badgeLevel() }) });
    expect(anonymous.badge.label.value).toBe('guest');
    expect(anonymous.get(AuthToken)).toBeUndefined();
    anonymous.dispose();
  });

  it('определение с ключом токена находится по токену: уведомления, права, маршрутизатор', () => {
    const marker = (token: Token<object>) =>
      defineLevel({ id: token.id, setup: () => ({ marker: token.id }) });
    const consumerLevel = defineLevel({
      id: 'test/consumer@1',
      deps: {
        notifications: NotificationsToken,
        permissions: PermissionsToken,
        router: optional(RouterToken),
      },
      setup: (ctx) => ({ deps: ctx.deps as unknown as Record<string, { marker: string }> }),
    });
    const app = createApp({
      levels: () => ({
        notifications: marker(NotificationsToken)(),
        permissions: marker(PermissionsToken)(),
        router: marker(RouterToken)(),
        consumer: consumerLevel(),
      }),
    });
    expect(app.consumer.deps.notifications).toBe(app.notifications);
    expect(app.consumer.deps.permissions).toBe(app.permissions);
    expect(app.consumer.deps.router).toBe(app.router);
    expect(app.consumer.deps.router?.marker).toBe('reformer/router@1');
    app.dispose();
  });
});
