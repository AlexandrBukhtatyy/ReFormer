/**
 * Compile-time тест уровня прав (`@reformer/core/permissions`). Проверяется `tsc`; vitest его не
 * запускает.
 *
 * - Лицо уровня в приложении и вне его — лицо токена {@link PermissionSet} (вне приложения — с
 *   `dispose`); определение — токен зависимости.
 * - Тип пользователя выводится из опций: из сигнала `user` или из параметра функции правил, — и
 *   условие `when` с уточнёнными типами объекта и пользователя подходит под правило.
 * - `set` лица принимает только список правил: функция правил — опция уровня, а не команда.
 */

import { expectTypeOf } from 'vitest';
import { signal } from '@preact/signals-core';
import { createApp } from '../../src/app/create-app';
import { defineLevel } from '../../src/levels/define-level';
import type { Store } from '../../src/model/scope';
import {
  createPermissions,
  permissionsLevel,
  PermissionsToken,
  type PermissionRule,
  type PermissionRules,
  type PermissionSet,
  type PermissionsOptions,
} from '../../src/permissions/index';

interface User {
  readonly id: number;
  readonly role: 'admin' | 'viewer';
}
interface Article {
  readonly authorId: number;
}

export function permissionsLevelTypes(): void {
  // Лицо в приложении — лицо токена; определение с ключом токена.
  const app = createApp({ levels: () => ({ permissions: permissionsLevel() }) });
  expectTypeOf(app.permissions).toMatchTypeOf<PermissionSet>();
  expectTypeOf(permissionsLevel.id).toEqualTypeOf<string>();
  expectTypeOf(app.get(PermissionsToken)).toEqualTypeOf<PermissionSet | undefined>();

  // Вне приложения — лицо с dispose.
  expectTypeOf(createPermissions()).toEqualTypeOf<Store<PermissionSet>>();

  // Определение — токен зависимости.
  void defineLevel({
    id: 'test/toolbar@1',
    deps: { permissions: permissionsLevel },
    setup: (ctx) => {
      expectTypeOf(ctx.deps.permissions).toEqualTypeOf<PermissionSet>();
      return {};
    },
  });

  // Пользователь из сигнала — тип параметра функции правил.
  const user = signal<User | null>(null);
  void permissionsLevel({
    user,
    rules: (current) => {
      expectTypeOf(current).toEqualTypeOf<User | null>();
      return current?.role === 'admin' ? [{ action: 'manage', subject: 'all' }] : [];
    },
  });
  // Пользователь из параметра функции правил: тип выводится и без опции user.
  void createPermissions({
    rules: (current: User | null) => (current ? [{ action: 'read', subject: 'Article' }] : []),
  });

  // Условие с уточнёнными типами объекта и пользователя.
  const rules: readonly PermissionRule<Article, User>[] = [
    { action: 'update', subject: 'Article', when: (article, who) => article.authorId === who?.id },
  ];
  void createPermissions<User>({ user, rules });
  const options: PermissionsOptions<User> = { rules };
  void options;
  expectTypeOf<PermissionRules<User>>().toMatchTypeOf<PermissionsOptions<User>['rules']>();

  // Тип объекта проверки задаётся явно.
  expectTypeOf(
    createPermissions().can('update', { type: 'Article', value: { authorId: 1 } })
  ).toEqualTypeOf<boolean>();

  // @ts-expect-error — функция правил — опция уровня, set принимает только список
  createPermissions().set(() => []);
  // @ts-expect-error — функция правил возвращает список правил
  void createPermissions({ rules: () => 'manage' });
}
