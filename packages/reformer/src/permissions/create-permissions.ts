/**
 * Уровень прав: правила как данные в стиле CASL и проверка `can` — реактивно.
 *
 * `permissionsLevel` — определение уровня для приложения, `createPermissions` — тот же уровень вне
 * приложения. Платформы уровень не трогает: `setup` объявляет сигнал правил, их список и команду
 * `set`, и только. Пользователь для условий `when` — `auth.user` уровня входа (зависимость
 * `optional(AuthToken)`), явный пользователь из опции или `null`.
 *
 * @module permissions/create-permissions
 */

import { computed, signal, type ReadonlySignal } from '@preact/signals-core';
import type { Store } from '../model/scope';
import { canReadNodeEnvironment } from '../runtime-environment';
import { createLevel, defineLevel, type LevelDef, type LevelSpec } from '../levels/define-level';
import {
  optional,
  type DepsMap,
  type Optional,
  type ResolvedDeps,
  type Token,
} from '../levels/token';
import { AuthToken, type AuthState } from '../auth/token';
import {
  PermissionsToken,
  type PermissionRule,
  type PermissionSet,
  type PermissionSubject,
  type PermissionVerdict,
} from './token';

/**
 * Правила уровня: список или функция от пользователя.
 *
 * Функция — правила по роли: `(user) => (user?.role === 'admin' ? ADMIN : VIEWER)`. Она
 * вызывается внутри `computed`, поэтому правила пересчитываются при смене пользователя (вход,
 * выход) и сигналов, которые она читает. Условие `when` для этого не годится: проверка без объекта
 * (`can('delete', 'Article')`) разрешающее правило с условием не проверяет — оно разрешает.
 *
 * @typeParam User - Пользователь.
 * @group Permissions
 */
export type PermissionRules<User = unknown> =
  | readonly PermissionRule<unknown, User>[]
  | ((user: User | null) => readonly PermissionRule<unknown, User>[]);

/**
 * Настройки {@link createPermissions} и {@link permissionsLevel}.
 *
 * @typeParam User - Пользователь: его получают условия `when` и функция правил.
 * @group Permissions
 */
export interface PermissionsOptions<User = unknown> {
  /**
   * Правила: список или функция от пользователя ({@link PermissionRules}). По умолчанию — пусто,
   * то есть всё запрещено. `set` заменяет их целиком, в том числе функцию.
   */
  rules?: PermissionRules<User>;
  /**
   * Пользователь для условий `when` и функции правил: сигнал или функция; читается реактивно. Не
   * задан — `auth.user` уровня входа приложения, а без уровня входа — `null`.
   */
  user?: ReadonlySignal<User | null> | (() => User | null);
}

/**
 * Определение уровня прав — для приложения и своих уровней. Generic, как
 * {@link createPermissions}: тип пользователя выводится из опций.
 *
 * @group Permissions
 */
export interface PermissionsLevel extends Omit<
  LevelDef<PermissionSet, PermissionsOptions, { readonly auth: Optional<Token<AuthState>> }>,
  'with'
> {
  /** Спецификация уровня с опциями — см. {@link PermissionsOptions}. */
  <User = unknown>(options?: PermissionsOptions<User>): LevelSpec<PermissionSet>;
  /**
   * Спецификация, опции которой зависят от других уровней: например, пользователь — из своего
   * уровня сессии вместо уровня входа.
   *
   * @param deps - Зависимости опций: имя → токен.
   * @param options - Опции по лицам зависимостей.
   */
  with<E extends DepsMap, User = unknown>(
    deps: E,
    options: (deps: ResolvedDeps<E>) => PermissionsOptions<User>
  ): LevelSpec<PermissionSet>;
}

/** Совпадает ли значение правила (одно или список) с проверяемым; `wildcard` — с любым. */
const matches = (value: string | readonly string[], wanted: string, wildcard: string): boolean =>
  typeof value === 'string'
    ? value === wanted || value === wildcard
    : value.includes(wanted) || value.includes(wildcard);

/**
 * Определение уровня прав для приложения. Вне приложения — {@link createPermissions}, это то же
 * самое.
 *
 * - Решает последнее совпавшее правило: общее разрешение — в начале списка, исключения — после
 *   него. Ни одно не совпало — запрещено. `manage` в правиле — любое действие, `all` — любой тип.
 * - Проверка без объекта (`can('update', 'Article')`) — «можно ли хоть с каким-то объектом»:
 *   разрешающее правило с `when` разрешает, запрещающее с `when` не запрещает. Проверка без поля так
 *   же отвечает «хоть какое-то поле»: разрешение части полей разрешает, запрет части — не запрещает.
 * - `can`, `cannot` и `explain` читают сигналы правил и пользователя: внутри `computed` и эффектов
 *   они реактивны.
 * - Пользователь — `auth.user` уровня входа по токену (`optional(AuthToken)`), опция `user` или
 *   `null`.
 * - `set` — команда уровня: в приложении её видит трассировка (devtools).
 * - Снимок SSR: правила-данные (без `when`) уходят в снимок, и клиент гидратируется с ними —
 *   например, правила, загруженные сервером и записанные `set`. Правила с условиями и функция правил
 *   — код: в снимок они не попадают (функцию не перенести в HTML), их сервер и клиент строят
 *   одинаково из опций.
 * - Ключ — ключ {@link PermissionsToken}: зависимость по токену (маршрутизатор: `meta.can`) находит
 *   этот уровень, а код уровня в бандл зависимого уровня не попадает.
 *
 * @example
 * ```typescript
 * import { createApp } from '@reformer/core/app';
 * import { permissionsLevel } from '@reformer/core/permissions';
 *
 * const app = createApp({
 *   levels: () => ({
 *     auth: authLevel({ transport }),
 *     permissions: permissionsLevel({
 *       rules: (user: User | null) => [
 *         { action: 'read', subject: 'Article' },
 *         ...(user?.role === 'editor' ? [{ action: 'manage', subject: 'Article' }] : []),
 *       ],
 *     }),
 *   }),
 * });
 *
 * const canEdit = computed(() => app.permissions.can('update', 'Article')); // следит за входом
 * ```
 *
 * @group Permissions
 */
export const permissionsLevel = defineLevel<
  PermissionSet,
  PermissionsOptions,
  { readonly auth: Optional<Token<AuthState>> }
>({
  id: PermissionsToken.id,
  deps: { auth: optional(AuthToken) },
  setup(ctx, options): PermissionSet {
    const given = options.user;
    const user: () => unknown =
      typeof given === 'function'
        ? given
        : given
          ? () => given.value
          : () => ctx.deps.auth?.user.value ?? null;
    const source = signal<PermissionRules>(options.rules ?? []);
    const rules = computed(() => {
      const value = source.value;
      return typeof value === 'function' ? value(user()) : value;
    });
    // Правила-данные — в снимок: клиент гидратируется с правилами, которые выбрал сервер. Условие
    // `when` и функция правил — код, в снимок (JSON в HTML) его не перенести: вместо них — `null`,
    // и клиент остаётся с правилами из опций.
    ctx.state('rules', source, {
      serialize: (value) =>
        typeof value === 'function' || value.some((rule) => rule.when) ? null : value,
      parse: (raw) => (Array.isArray(raw) ? (raw as readonly PermissionRule[]) : undefined),
    });

    const explain = (
      action: string,
      subject: PermissionSubject,
      field?: string
    ): PermissionVerdict => {
      const object = typeof subject === 'string' ? undefined : subject;
      const type = object ? object.type : (subject as string);
      // Объект без типа (`can('delete', article)` из JS или через приведение типов) молча
      // совпадает только с правилами `all` — в режиме разработки сказать, как задать тип.
      if (
        /* @__PURE__ */ canReadNodeEnvironment() &&
        process.env.NODE_ENV !== 'production' &&
        typeof type !== 'string'
      ) {
        console.warn(
          '[@reformer/core/permissions] у объекта проверки нет строки type: с ним совпадают ' +
            "только правила с subject 'all'. Передайте объект с типом: " +
            "can('delete', { type: 'Article', value: article })."
        );
      }
      const list = rules.value;
      for (let index = list.length - 1; index >= 0; index--) {
        const rule = list[index];
        if (
          matches(rule.action, action, 'manage') &&
          matches(rule.subject, type, 'all') &&
          // Без поля запрет части полей не запрещает объект; с полем — правило о других полях мимо.
          !(rule.fields && (field === undefined ? rule.inverted : !rule.fields.includes(field))) &&
          // Без объекта условие нечем проверить: запрет с условием не запрещает, разрешение — разрешает.
          !(rule.when && (object ? !rule.when(object.value, user()) : rule.inverted))
        ) {
          return { allowed: !rule.inverted, rule, reason: rule.inverted ? rule.reason : undefined };
        }
      }
      return { allowed: false, rule: null };
    };

    return {
      rules,
      can: (action, subject, field) => explain(action, subject, field).allowed,
      cannot: (action, subject, field) => !explain(action, subject, field).allowed,
      explain,
      set: ctx.command('set', (next: readonly PermissionRule[]): void => {
        source.value = next;
      }),
    };
  },
}) as unknown as PermissionsLevel;

/**
 * Создать уровень прав вне приложения: собирается и сразу стартует (стартовать уровню нечего).
 *
 * Пользователя для условий `when` здесь не даёт уровень входа — передайте его опцией `user` или
 * лицо входа зависимостью: `createLevel(permissionsLevel(options), { deps: { auth } })`. Уровень
 * принадлежит текущей области (`createStore`) и снимается вместе с ней. В приложении тот же
 * уровень подключается определением {@link permissionsLevel}.
 *
 * @typeParam User - Пользователь.
 * @param options - См. {@link PermissionsOptions}.
 * @returns Лицо уровня прав с `dispose()`.
 *
 * @example
 * ```typescript
 * import { signal } from '@reformer/core/signals';
 * import { createPermissions } from '@reformer/core/permissions';
 *
 * const user = signal<User | null>({ id: 7 });
 * const permissions = createPermissions({
 *   user,
 *   rules: [
 *     { action: 'read', subject: 'Article' },
 *     { action: 'update', subject: 'Article', when: (a: Article, u: User | null) => a.authorId === u?.id },
 *     { action: 'update', subject: 'Article', fields: ['published'], inverted: true,
 *       reason: 'Публикует редактор' },
 *   ],
 * });
 *
 * permissions.can('update', { type: 'Article', value: { authorId: 7 } }); // true
 * permissions.explain('update', 'Article', 'published').reason; // 'Публикует редактор'
 * ```
 *
 * @group Permissions
 */
export function createPermissions<User = unknown>(
  options: PermissionsOptions<User> = {}
): Store<PermissionSet> {
  return createLevel(permissionsLevel(options));
}
