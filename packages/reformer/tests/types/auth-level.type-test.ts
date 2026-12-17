/**
 * Compile-time тест уровня входа. Проверяется `tsc`; vitest его не запускает.
 *
 * - `authLevel(options)` выводит типы пользователя и данных входа из транспорта; лицо по
 *   определению — лицо токена, и зависимость по определению находит тот же уровень.
 * - Пользователь привязывается только к полю, в которое можно записать `null`: группа модели,
 *   поле другого типа и поле `opaque()` (начато с объекта) не подходят.
 * - `createAuth` и `createLevel(authLevel(…))` дают одно и то же лицо с `dispose`.
 * - `httpAuth` — транспорт с типами пользователя и данных входа.
 */

import { expectTypeOf } from 'vitest';
import { signal, type ReadonlySignal } from '@preact/signals-core';
import { createApp } from '../../src/app/create-app';
import { createModel } from '../../src/model/create-model';
import { nullable, opaque } from '../../src/model/model-nodes';
import { createLevel, defineLevel, type LevelSpec } from '../../src/levels/define-level';
import { optional, type FaceOf } from '../../src/levels/token';
import {
  AuthToken,
  authLevel,
  createAuth,
  httpAuth,
  type AuthSession,
  type AuthState,
  type AuthTransport,
} from '../../src/auth/index';

interface User {
  readonly id: number;
  readonly name: string;
}
interface Credentials {
  readonly login: string;
  readonly password: string;
}

export function authLevelTypeChecks(): void {
  const transport = httpAuth<User, Credentials>('/api/auth');
  expectTypeOf(transport).toEqualTypeOf<AuthTransport<User, Credentials, AuthSession>>();

  // Типы пользователя и данных входа — из явных параметров; ошибка — по соглашению E | null.
  const spec = authLevel<User, Credentials, AuthSession, Error>({ transport });
  expectTypeOf(spec).toEqualTypeOf<LevelSpec<AuthState<User, Credentials, AuthSession, Error>>>();
  expectTypeOf<FaceOf<typeof authLevel>>().toEqualTypeOf<AuthState>();
  expectTypeOf(authLevel.id).toEqualTypeOf<string>();

  // Пользователь — в поле nullable() модели или в поле, начатом с null.
  const model = createModel({
    user: nullable<User>(null),
    leaf: null as User | null,
    me: opaque<User>({ id: 1, name: 'Ann' }),
    profile: { id: 0, name: '' },
    name: '',
  });
  void authLevel<User, Credentials>({ transport, user: model.$.user });
  void authLevel<User, Credentials>({ transport, user: model.$.leaf });
  void authLevel<User, Credentials>({ transport, user: signal<User | null>(null) });
  // Пользователь выводится и из поля, и без типа транспорта.
  expectTypeOf(createAuth({ transport, user: model.$.leaf }).user).toEqualTypeOf<
    ReadonlySignal<User | null>
  >();
  void authLevel({ transport: httpAuth('/api/auth'), user: model.$.user });
  // @ts-expect-error — поле opaque() начато с пользователя: выход записал бы null мимо типа поля
  void authLevel<User, Credentials>({ transport, user: model.$.me });
  // @ts-expect-error — то же с выводом типа пользователя
  void authLevel({ transport, user: model.$.me });
  // @ts-expect-error — в группу модели null не записать
  void authLevel<User, Credentials>({ transport, user: model.$.profile });
  // @ts-expect-error — поле пользователя — не строка
  void authLevel<User, Credentials>({ transport, user: model.$.name });

  // Приложение: лицо уровня с типами пользователя и данных входа.
  const app = createApp({
    model: { user: nullable<User>(null) },
    levels: (root) => ({
      auth: authLevel<User, Credentials>({ transport, user: root.$.user }),
    }),
  });
  expectTypeOf(app.auth.user).toEqualTypeOf<ReadonlySignal<User | null>>();
  expectTypeOf(app.auth.login).parameters.toEqualTypeOf<[Credentials]>();
  expectTypeOf(app.auth.fetch).returns.toEqualTypeOf<Promise<Response>>();
  // @ts-expect-error — данные входа другого вида
  void app.auth.login({ email: 'ann@example.com' });
  expectTypeOf(app.get(AuthToken)).toEqualTypeOf<AuthState | undefined>();

  // Зависимость по определению или токену — лицо входа.
  void defineLevel({
    id: 'test/badge@1',
    deps: { auth: optional(authLevel), token: AuthToken },
    setup(ctx) {
      expectTypeOf(ctx.deps.auth).toEqualTypeOf<AuthState | undefined>();
      expectTypeOf(ctx.deps.token).toEqualTypeOf<AuthState>();
      return {};
    },
  });

  // Опции по лицам других уровней.
  void authLevel.with({ app: optional(AuthToken) }, () => ({ transport }));

  // Вне приложения — то же лицо с dispose.
  const standalone = createAuth<User, Credentials>({ transport });
  expectTypeOf(standalone).toEqualTypeOf<AuthState<User, Credentials> & { dispose(): void }>();
  expectTypeOf(createLevel(spec).error).toEqualTypeOf<ReadonlySignal<Error | null>>();
}
