/**
 * Токен и лицо уровня прав: правила как данные в стиле CASL и проверка `can`.
 *
 * Правило говорит, какое действие (`action`) над каким типом объектов (`subject`) разрешено или
 * запрещено (`inverted`), — для всего объекта или его полей (`fields`), всегда или по условию
 * (`when`). Из совпавших правил решает последнее: общее разрешение в начале списка, исключения —
 * после него. Ни одно не совпало — запрещено.
 *
 * Здесь только контракт — лицо, типы и токен; другие уровни (маршрутизатор: `meta.can`) берут
 * права зависимостью по {@link PermissionsToken}, не вшивая код уровня.
 *
 * @module permissions/token
 */

import type { ReadonlySignal } from '@preact/signals-core';
import { defineToken, type Token } from '../levels/token';

/**
 * Правило прав.
 *
 * Действие `manage` совпадает с любым действием, тип `all` — с любым типом объекта.
 *
 * @typeParam Value - Объект проверки, который получает условие `when`.
 * @typeParam User - Пользователь, которого получает условие `when`.
 *
 * @example
 * ```typescript
 * const rules: PermissionRule<Article, User>[] = [
 *   { action: 'read', subject: 'Article' },
 *   { action: ['update', 'delete'], subject: 'Article', when: (a, u) => a.authorId === u?.id },
 *   { action: 'update', subject: 'Article', fields: ['published'], inverted: true,
 *     reason: 'Публикует редактор' },
 * ];
 * ```
 *
 * @group Permissions
 */
export interface PermissionRule<Value = unknown, User = unknown> {
  /** Действие или несколько: `'read'`, `['update', 'delete']`; `'manage'` — любое. */
  readonly action: string | readonly string[];
  /** Тип объекта или несколько: `'Article'`; `'all'` — любой. */
  readonly subject: string | readonly string[];
  /** Поля, к которым относится правило; без полей — к объекту целиком. */
  readonly fields?: readonly string[];
  /**
   * Условие: правило действует, только если вернуло `true`. Получает объект проверки
   * (`can(action, { type, value })`) и пользователя — по умолчанию `auth.user` приложения.
   *
   * @param value - Объект проверки.
   * @param user - Пользователь, для которого идёт проверка; `null` — никто не вошёл (или в
   *   приложении нет уровня входа, а пользователь не задан уровню прав явно).
   */
  when?(value: Value, user: User | null): boolean;
  /** Запрещающее правило: совпав последним, запрещает. */
  readonly inverted?: boolean;
  /** Почему запрещено — для {@link PermissionSet.explain} и сообщения пользователю. */
  readonly reason?: string;
}

/**
 * Объект проверки с типом: `{ type: 'Article', value: article }`.
 *
 * Тип задаётся явно, а не угадывается по классу или полю объекта: значения модели — простые
 * объекты без класса.
 *
 * @typeParam T - Объект.
 * @group Permissions
 */
export interface PermissionObject<T = unknown> {
  /** Тип объекта — `subject` правил. */
  readonly type: string;
  /** Сам объект — его получает условие `when`. */
  readonly value: T;
}

/**
 * Что проверяется: тип объектов (`'Article'`) или объект с типом ({@link PermissionObject}).
 *
 * @group Permissions
 */
export type PermissionSubject = string | PermissionObject;

/**
 * Итог проверки с объяснением ({@link PermissionSet.explain}).
 *
 * @group Permissions
 */
export interface PermissionVerdict {
  /** Разрешено. */
  readonly allowed: boolean;
  /** Правило, которое решило проверку; `null` — ни одно не совпало (запрещено). */
  readonly rule: PermissionRule | null;
  /** Причина запрета — `reason` решившего правила. */
  readonly reason?: string;
}

/**
 * Лицо уровня прав.
 *
 * `can`, `cannot` и `explain` читают сигналы правил и пользователя, поэтому внутри `computed` и
 * эффектов они реактивны: кнопка «Удалить» пропадает, когда сменились правила (`set`) или
 * пользователь (выход, вход под другим).
 *
 * Проверка без объекта (`can('update', 'Article')`) отвечает «можно ли хоть с каким-то
 * объектом»: разрешающее правило с условием `when` её разрешает, а запрещающее с условием — не
 * запрещает (условие нечем проверить). Проверка без поля так же учитывает правила с `fields`:
 * «можно ли хоть какое-то поле».
 *
 * @group Permissions
 */
export interface PermissionSet {
  /** Правила в порядке применения: правила опций уровня, затем правила `set`. */
  readonly rules: ReadonlySignal<readonly PermissionRule[]>;
  /**
   * Разрешено ли действие.
   *
   * @param action - Действие: `'update'`.
   * @param subject - Тип объектов или объект с типом.
   * @param field - Поле объекта: проверка правил с `fields`.
   * @returns `true` — последнее совпавшее правило разрешает.
   */
  can(action: string, subject: PermissionSubject, field?: string): boolean;
  /**
   * Запрещено ли действие — отрицание {@link PermissionSet.can}.
   *
   * @param action - Действие.
   * @param subject - Тип объектов или объект с типом.
   * @param field - Поле объекта.
   * @returns `true` — запрещено.
   */
  cannot(action: string, subject: PermissionSubject, field?: string): boolean;
  /**
   * Проверка с объяснением: какое правило решило и почему запрещено.
   *
   * @param action - Действие.
   * @param subject - Тип объектов или объект с типом.
   * @param field - Поле объекта.
   * @returns Итог, решившее правило и причина.
   */
  explain(action: string, subject: PermissionSubject, field?: string): PermissionVerdict;
  /**
   * Заменить правила-данные (ответ сервера после входа). Команда уровня.
   *
   * Правила `set` идут после правил опций уровня и при совпадении решают они; правила опций
   * остаются. В снимок SSR уходят только правила `set`, поэтому условия `when` (функции) держат в
   * опциях: правила `set` с условием в снимок не попадут.
   *
   * @param rules - Новые правила-данные.
   */
  set(rules: readonly PermissionRule[]): void;
}

/**
 * Токен уровня прав: ключ `reformer/permissions@1`, лицо — {@link PermissionSet}.
 *
 * @example
 * ```typescript
 * import { computed } from '@reformer/core/signals';
 * import { defineLevel } from '@reformer/core/app';
 * import { PermissionsToken } from '@reformer/core/permissions';
 *
 * const toolbarLevel = defineLevel({
 *   id: 'acme/toolbar@1',
 *   deps: { permissions: PermissionsToken },
 *   setup: (ctx) => ({
 *     canDelete: computed(() => ctx.deps.permissions.can('delete', 'Article')),
 *   }),
 * });
 * ```
 *
 * @group Permissions
 */
export const PermissionsToken: Token<PermissionSet> =
  /* @__PURE__ */ defineToken<PermissionSet>('reformer/permissions@1');
