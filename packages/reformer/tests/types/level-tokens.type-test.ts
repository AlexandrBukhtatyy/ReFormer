/**
 * Compile-time тест токенов уровней приложения: язык, уведомления, права, вход, маршрутизатор.
 * Проверяется `tsc`; vitest его не запускает.
 *
 * - Лицо по токену (`FaceOf`) — интерфейс лица уровня; лицо языка — то же, что у `languageLevel`.
 * - `optional(Token)` в `deps` и `with` даёт лицо или `undefined`, обязательная зависимость — лицо.
 * - Реализация с уточнёнными типами (пользователь, данные входа, имена маршрутов, тип объекта
 *   правила) подходит под лицо токена: `provides` её принимает.
 * - Типы лиц держат контракт: текст уведомления — строка или ключ, `info` не принимает вид,
 *   `promise` отдаёт результат операции, кодек и значение без параметра `bindQuery`
 *   (обязательное: из поля его не взять) сверяются с полем, итоги навигации и статусы входа —
 *   закрытые множества.
 */

import { expectTypeOf } from 'vitest';
import type { ReadonlySignal, Signal } from '@preact/signals-core';
import { createApp } from '../../src/app/create-app';
import { createModel } from '../../src/model/create-model';
import { defineLevel } from '../../src/levels/define-level';
import { optional, type FaceOf, type Token } from '../../src/levels/token';
import type { Language } from '../../src/language/create-language';
import { languageLevel } from '../../src/language/create-language';
import { LanguageToken } from '../../src/language/token';
import {
  NotificationsToken,
  type Notice,
  type NoticeAction,
  type NoticeHandle,
  type NoticeKey,
  type NoticeKind,
  type NoticeMessage,
  type NoticeOptions,
  type NoticePromiseMessages,
  type NoticeUpdate,
  type Notifications,
} from '../../src/notifications/token';
import {
  PermissionsToken,
  type PermissionObject,
  type PermissionRule,
  type PermissionSet,
  type PermissionSubject,
  type PermissionVerdict,
} from '../../src/permissions/token';
import {
  AuthToken,
  type AuthCall,
  type AuthResult,
  type AuthSession,
  type AuthState,
  type AuthStatus,
  type AuthTransport,
} from '../../src/auth/token';
import {
  RouterToken,
  type BindQueryOptions,
  type Codec,
  type HistoryAdapter,
  type NavigateOptions,
  type NavigateResult,
  type NavigationBlocker,
  type RouteDef,
  type RouteMatch,
  type RouteMeta,
  type RouteParams,
  type RouteQuery,
  type RouterLocation,
  type RouterScopeOptions,
  type RouterState,
  type RouteTarget,
} from '../../src/router/token';

interface User {
  readonly id: number;
  readonly name: string;
}
interface Article {
  readonly authorId: number;
}
interface Credentials {
  readonly login: string;
  readonly password: string;
}

declare const notifications: Notifications;
declare const permissions: PermissionSet;
declare const auth: AuthState;
declare const router: RouterState<'home' | 'user'>;
declare const page: Signal<number>;

export function levelTokensTypeChecks(): void {
  // Лицо по токену.
  expectTypeOf<FaceOf<typeof LanguageToken>>().toEqualTypeOf<Omit<Language, 'dispose'>>();
  expectTypeOf<FaceOf<typeof LanguageToken>>().toEqualTypeOf<FaceOf<typeof languageLevel>>();
  expectTypeOf<FaceOf<typeof NotificationsToken>>().toEqualTypeOf<Notifications>();
  expectTypeOf<FaceOf<typeof PermissionsToken>>().toEqualTypeOf<PermissionSet>();
  expectTypeOf<FaceOf<typeof AuthToken>>().toEqualTypeOf<AuthState>();
  expectTypeOf<FaceOf<typeof RouterToken>>().toEqualTypeOf<RouterState>();

  // Зависимости по токенам: обязательная — лицо, optional — лицо или undefined.
  const consumerLevel = defineLevel({
    id: 'test/consumer@1',
    deps: {
      language: optional(LanguageToken),
      notifications: NotificationsToken,
      auth: optional(AuthToken),
      permissions: optional(PermissionsToken),
    },
    setup(ctx, options: { title: string }) {
      expectTypeOf(ctx.deps.language).toEqualTypeOf<Omit<Language, 'dispose'> | undefined>();
      expectTypeOf(ctx.deps.notifications).toEqualTypeOf<Notifications>();
      expectTypeOf(ctx.deps.auth).toEqualTypeOf<AuthState | undefined>();
      expectTypeOf(ctx.deps.permissions).toEqualTypeOf<PermissionSet | undefined>();
      return { title: options.title };
    },
  });
  void consumerLevel.with(
    { auth: optional(AuthToken), router: RouterToken },
    ({ auth: face, router: routes }) => {
      expectTypeOf(face).toEqualTypeOf<AuthState | undefined>();
      expectTypeOf(routes).toEqualTypeOf<RouterState>();
      return { title: routes.pathname.value };
    }
  );

  // Реализация с уточнёнными типами подходит под лицо токена.
  const userAuth = {} as AuthState<User, Credentials>;
  const asAuth: AuthState = userAuth;
  void asAuth;
  const namedRouter: RouterState = router;
  void namedRouter;
  const articleRule: PermissionRule = {
    action: ['update', 'delete'],
    subject: 'Article',
    when: (article: Article, user: User | null) => article.authorId === user?.id,
  };
  void articleRule;
  void defineLevel({
    id: 'test/session@1',
    provides: AuthToken,
    setup: (): AuthState<User, Credentials> => userAuth,
  });
  // @ts-expect-error — лицо не реализует токен входа
  void defineLevel({ id: 'test/broken@1', provides: AuthToken, setup: () => ({ user: 1 }) });

  // app.get по токену — лицо или undefined.
  const app = createApp({ levels: () => ({}) });
  expectTypeOf(app.get(AuthToken)).toEqualTypeOf<AuthState | undefined>();
  expectTypeOf(app.get(RouterToken)).toEqualTypeOf<RouterState | undefined>();

  // Уведомления: текст — строка или ключ; info не принимает вид; promise — результат операции.
  const key: NoticeKey = { key: 'orders.saved', values: { count: 2 }, fallback: 'Saved' };
  const message: NoticeMessage = key;
  const action: NoticeAction = { label: { key: 'orders.undo' }, run: () => {} };
  const options: NoticeOptions = { title: 'Orders', duration: null, key: 'save', action };
  void options;
  expectTypeOf<Parameters<Notifications['update']>[1]>().toEqualTypeOf<NoticeUpdate>();
  expectTypeOf<Parameters<Notifications['promise']>[1]>().toEqualTypeOf<
    NoticePromiseMessages<unknown>
  >();
  expectTypeOf<Notice['action']>().toEqualTypeOf<
    { readonly label: string; run(): void } | undefined
  >();
  expectTypeOf(notifications.show(message, { kind: 'error' })).toEqualTypeOf<NoticeHandle>();
  expectTypeOf(notifications.items).toEqualTypeOf<ReadonlySignal<readonly Notice[]>>();
  expectTypeOf<Notice['kind']>().toEqualTypeOf<NoticeKind>();
  expectTypeOf(
    notifications.promise(Promise.resolve(42), {
      loading: 'Сохраняю',
      success: (value) => `${value + 1}`,
    })
  ).toEqualTypeOf<Promise<number>>();
  // @ts-expect-error — вид задаёт сам метод
  notifications.info('saved', { kind: 'error' });
  // @ts-expect-error — ключ дубля в правку не входит
  notifications.update('n1', { key: 'other' });

  // Права: объект проверки — тип или { type, value }; explain — итог с правилом.
  const article: PermissionObject<Article> = { type: 'Article', value: { authorId: 1 } };
  const subject: PermissionSubject = article;
  expectTypeOf(permissions.can('update', subject, 'title')).toEqualTypeOf<boolean>();
  expectTypeOf(permissions.explain('delete', 'Article')).toEqualTypeOf<PermissionVerdict>();
  // @ts-expect-error — объект проверки без типа
  permissions.can('update', { value: 1 });

  // Вход: закрытое множество статусов; транспорт с типами пользователя и данных входа.
  expectTypeOf(auth.status.value).toEqualTypeOf<AuthStatus>();
  expectTypeOf(auth.ready).toEqualTypeOf<Promise<void>>();
  // Ошибка — E | null по соглашению уровней; лицо токена с E = unknown.
  expectTypeOf(auth.error).toEqualTypeOf<ReadonlySignal<unknown>>();
  const typedAuth = {} as AuthState<User, Credentials, AuthSession, Error>;
  expectTypeOf(typedAuth.error.value).toEqualTypeOf<Error | null>();
  const typedAsFace: AuthState = typedAuth;
  void typedAsFace;
  expectTypeOf(auth.refresh()).toEqualTypeOf<Promise<boolean>>();
  const transport: AuthTransport<User, Credentials> = {
    login: async (credentials, call) => {
      expectTypeOf(credentials).toEqualTypeOf<Credentials>();
      expectTypeOf(call).toEqualTypeOf<AuthCall>();
      return { session: { accessToken: 'a', expiresAt: 0 }, user: { id: 1, name: 'Ann' } };
    },
  };
  void transport;
  expectTypeOf<AuthResult<User>['session']>().toEqualTypeOf<AuthSession>();
  // @ts-expect-error — статуса 'expired' нет
  const expired: AuthStatus = 'expired';
  void expired;

  // Маршрутизатор: имена маршрутов, итоги навигации, кодек сверяется с полем.
  expectTypeOf(router.match.value).toEqualTypeOf<RouteMatch<'home' | 'user'> | null>();
  expectTypeOf(router.navigate({ name: 'user', params: { id: 1 } })).toEqualTypeOf<
    Promise<NavigateResult>
  >();
  void router.navigate('/anything?page=2', { replace: true });
  // @ts-expect-error — маршрута 'settings' нет
  void router.navigate({ name: 'settings' });
  const int: Codec<number> = {
    parse: (raw) => (/^\d+$/.test(raw) ? Number(raw) : undefined),
    format: (value) => String(value),
  };
  expectTypeOf(router.bindQuery('page', page, int, { default: 0 })).toEqualTypeOf<() => void>();
  // Поле — ручка модели, как в rules приложения.
  const model = createModel({ filters: { page: 0, q: '' } });
  router.bindQuery('page', model.$.filters.page, int, { default: 0 });
  // @ts-expect-error — кодек числа к строковому полю модели
  router.bindQuery('q', model.$.filters.q, int, { default: 0 });
  // @ts-expect-error — значение без параметра обязательно: из поля его не взять
  router.bindQuery('page', page, int);
  // @ts-expect-error — значение без параметра обязательно и в настройках
  router.bindQuery('page', page, int, { replace: true });
  // @ts-expect-error — значение без параметра — значение поля
  router.bindQuery('page', page, int, { default: '0' });
  const text: Codec<string> = { parse: (raw) => raw, format: (value) => value };
  // @ts-expect-error — кодек строки к числовому полю
  router.bindQuery('page', page, text, { default: '0' });
  const billingRoutes: readonly RouteDef<'invoices'>[] = [{ name: 'invoices', path: '/invoices' }];
  const billing = router.scope('/billing', { routes: billingRoutes });
  expectTypeOf(billing).toEqualTypeOf<RouterState<'invoices'>>();
  expectTypeOf(router.scope('/settings')).toEqualTypeOf<RouterState>();
  expectTypeOf<Parameters<RouterState['navigate']>>().toEqualTypeOf<
    [to: RouteTarget, options?: NavigateOptions]
  >();
  expectTypeOf<Parameters<RouterState['block']>[0]>().toEqualTypeOf<NavigationBlocker>();
  expectTypeOf<Parameters<RouterState['bindQuery']>[3]>().toEqualTypeOf<
    BindQueryOptions<unknown>
  >();
  expectTypeOf<Parameters<RouterState['scope']>[1]>().toEqualTypeOf<
    RouterScopeOptions | undefined
  >();
  expectTypeOf<RouteMatch['params']>().toEqualTypeOf<RouteParams>();
  expectTypeOf(router.query.value).toEqualTypeOf<RouteQuery>();
  const meta: RouteMeta = { auth: true, can: ['read', 'Invoice'], title: 'Счета' };
  const guarded: RouteDef = { name: 'invoices', path: '/invoices', meta };
  void guarded;
  // @ts-expect-error — право маршрута — пара [action, subject]
  const brokenMeta: RouteMeta = { can: 'read' };
  void brokenMeta;
  const memory: HistoryAdapter = {
    location: (): RouterLocation => ({ pathname: '/', search: '', hash: '' }),
    push: () => {},
    replace: () => {},
    go: () => {},
    listen: () => () => {},
    createHref: (path) => path,
  };
  void memory;
  const tokens: Token<object>[] = [LanguageToken, NotificationsToken, PermissionsToken];
  void tokens;
}
