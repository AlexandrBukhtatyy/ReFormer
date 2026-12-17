/**
 * Токены зависимостей уровней: ключ лица, по которому уровень находит другой уровень.
 *
 * Токен — строковый ключ и тип лица. Сравниваются токены по ключу, а не по объекту: определение
 * уровня, попавшее в два бандла отдельными копиями (микрофронтенды), остаётся тем же токеном.
 * Соглашение о ключе — `scope/name@major`: версия контракта лица входит в ключ, и несовместимое
 * лицо с тем же именем не найдётся по старому ключу.
 *
 * @module levels/token
 */

/**
 * Токен лица уровня: строковый ключ и тип лица `F`.
 *
 * Определение уровня само является токеном (`themeLevel.id`). Абстрактный токен, который
 * реализуют разные уровни, — {@link defineToken}.
 *
 * @typeParam F - Лицо уровня: то, что получает зависимый уровень.
 * @group Levels
 */
export interface Token<F> {
  /** Ключ: `scope/name@major`. Токены с одним ключом — один и тот же токен. */
  readonly id: string;
  /** Только для типов: лицо уровня. В рантайме поля нет. */
  readonly __face?: F;
}

/**
 * Необязательная зависимость: если уровня с таким токеном нет, вместо лица приходит `undefined`.
 *
 * @typeParam T - Токен зависимости.
 * @group Levels
 */
export interface Optional<T extends Token<object>> {
  /** Токен зависимости. */
  readonly optional: T;
}

/**
 * Зависимости уровня: имя в `ctx.deps` → токен или {@link Optional}.
 *
 * @group Levels
 */
export type DepsMap = Readonly<Record<string, Token<object> | Optional<Token<object>>>>;

/**
 * Лицо по токену.
 *
 * @typeParam T - Токен.
 * @group Levels
 */
export type FaceOf<T> = T extends Token<infer F> ? F : never;

/**
 * Разрешённые зависимости: имя → лицо; необязательная зависимость — лицо или `undefined`.
 *
 * @typeParam D - Зависимости уровня.
 * @group Levels
 */
export type ResolvedDeps<D> = {
  readonly [K in keyof D]: D[K] extends Optional<infer T> ? FaceOf<T> | undefined : FaceOf<D[K]>;
};

/**
 * Абстрактный токен лица: контракт, который реализует уровень через `provides`.
 *
 * Нужен, когда зависимому уровню важно лицо, а не конкретная реализация: вход через свой
 * сервер или через OAuth, права из правил или из ответа сервера. Токены сравниваются по ключу,
 * поэтому общий пакет контракта (`@acme/app-contract`) может объявить токен, а микрофронтенды —
 * получить его каждый своей копией.
 *
 * @typeParam F - Лицо, которое обещает уровень с этим токеном.
 * @param id - Ключ по соглашению `scope/name@major`.
 * @returns Замороженный токен.
 *
 * @example
 * ```typescript
 * import { defineToken } from '@reformer/core/app';
 *
 * interface Session {
 *   readonly user: ReadonlySignal<User | null>;
 *   logout(): Promise<void>;
 * }
 *
 * export const SessionToken = defineToken<Session>('acme/session@1');
 * ```
 *
 * @group Levels
 */
export function defineToken<F extends object>(id: string): Token<F> {
  return Object.freeze({ id });
}

/**
 * Отметить зависимость необязательной: без уровня с этим токеном зависимость — `undefined`.
 *
 * @typeParam T - Токен зависимости.
 * @param token - Токен или определение уровня.
 * @returns Метка необязательной зависимости.
 *
 * @example
 * ```typescript
 * const noticeLevel = defineLevel({
 *   id: 'acme/notice@1',
 *   deps: { language: optional(LanguageToken) },
 *   setup: (ctx) => ({
 *     title: computed(() => ctx.deps.language?.t('notice.title') ?? 'Notice'),
 *   }),
 * });
 * ```
 *
 * @group Levels
 */
export function optional<T extends Token<object>>(token: T): Optional<T> {
  return { optional: token };
}

/**
 * Токен записи зависимостей: сам токен или токен необязательной зависимости.
 *
 * @internal
 */
export function tokenOf(entry: Token<object> | Optional<Token<object>>): Token<object> {
  return 'optional' in entry ? entry.optional : entry;
}
