/**
 * Определение уровня (`defineLevel`) и уровень вне приложения (`createLevel`).
 *
 * Определение — чистый `setup` с зависимостями и ключом. Вызов определения с опциями даёт
 * спецификацию: её собирает приложение (по порядку зависимостей, со снимком и запуском после
 * монтирования) или `createLevel` — сразу и со стартом, как прежние `createTheme`/`createLanguage`.
 *
 * @module levels/define-level
 */

import type { Store } from '../model/scope';
import { canReadNodeEnvironment } from '../runtime-environment';
import { buildLevel, COMMAND_MARK, type LevelContext } from './context';
import { resolveEnv, type AppEnv } from './env';
import { tokenOf, type DepsMap, type ResolvedDeps, type Token } from './token';

/** Пустой объект: опции, все поля которых необязательны, и уровень без зависимостей. */
type Empty = Record<never, never>;

/** Лицо, но не промис: асинхронный `setup` — ошибка типов (и `ASYNC_SETUP` в рантайме). */
type NotThenable<F> = F extends PromiseLike<unknown> ? never : F;

/**
 * Определение уровня: само является токеном (`id`), вызов с опциями даёт {@link LevelSpec}.
 *
 * @typeParam F - Лицо уровня.
 * @typeParam O - Опции уровня.
 * @typeParam D - Зависимости `setup`.
 * @group Levels
 */
export interface LevelDef<
  F extends object = object,
  O = never,
  D extends DepsMap = DepsMap,
> extends Token<F> {
  /** Спецификация с опциями. Опции, все поля которых необязательны, можно не передавать. */
  (...args: Empty extends O ? [options?: O] : [options: O]): LevelSpec<F>;
  /**
   * Спецификация, опции которой зависят от других уровней: `deps` разрешаются приложением (или
   * передаются в `createLevel`), и `options` получает их лица. Зависимости `with` добавляются к
   * зависимостям определения; имя, занятое в определении другим токеном, `with` перекрывает — в
   * режиме разработки с предупреждением (тот же токен под тем же именем — не конфликт).
   *
   * @param deps - Зависимости опций: имя → токен.
   * @param options - Опции по лицам зависимостей.
   */
  with<E extends DepsMap>(deps: E, options: (deps: ResolvedDeps<E>) => O): LevelSpec<F>;
  /** Зависимости `setup`. */
  readonly deps: D;
  /** Абстрактный токен, который реализует уровень (кроме своего `id`). */
  readonly provides?: Token<F>;
  /**
   * Одиночка страницы: уровень владеет общим ресурсом страницы (документ, история), и экземпляр на
   * страницу один. Дочернее приложение (`createApp({ parent })`), объявившее свой уровень с тем же
   * `id`, что у родителя, затеняет его — в режиме разработки с предупреждением.
   */
  readonly singleton?: boolean;
  /** Чистая сборка лица — её вызывает строитель уровня. */
  readonly setup: (context: LevelContext<ResolvedDeps<D>>, options: O) => F;
}

/**
 * Уровень с опциями, готовый к сборке приложением или {@link createLevel}.
 *
 * @typeParam F - Лицо уровня.
 * @group Levels
 */
export interface LevelSpec<F = object> {
  /** Определение. */
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- опции и зависимости стёрты
  readonly def: LevelDef<F & object, any, any>;
  /** Все зависимости: определения и `with`. */
  readonly deps: DepsMap;
  /** Опции по лицам зависимостей. */
  readonly options: (deps: Readonly<Record<string, unknown>>) => unknown;
}

/**
 * Определить уровень.
 *
 * `setup` объявляет лицо уровня: сигналы, `computed`, команды, состояние для снимка, первую
 * загрузку (`ctx.onLoad`) и клиентскую часть (`ctx.onStart`). Он синхронный и чистый —
 * безопасен на сервере и при двойном вызове:
 *
 * - не пишет в привязанные поля модели (значение из хранилища или определения — в `onStart`);
 * - не трогает DOM, хранилище, `matchMedia`, `navigator` — это делает `ctx.onStart`, только
 *   на клиенте;
 * - не запускает загрузку — это делает `ctx.onLoad`: на сервере до готовности приложения, на
 *   клиенте при первом старте.
 *
 * @typeParam F - Лицо уровня — то, что вернул `setup`.
 * @typeParam O - Опции уровня — второй параметр `setup`.
 * @typeParam D - Зависимости: имя → токен или `optional(токен)`.
 * @param config - Ключ (`scope/name@major`), зависимости, абстрактный токен и `setup`.
 * @returns Определение: вызов с опциями — спецификация для приложения или `createLevel`.
 *
 * @example
 * ```typescript
 * import { computed, type Signal } from '@reformer/core/signals';
 * import { createLevel, defineLevel, persistSignal } from '@reformer/core/app';
 *
 * export const counterLevel = defineLevel({
 *   id: 'demo/counter@1',
 *   setup(ctx, options: { start?: number; count?: Signal<number> }) {
 *     const count = ctx.bind(options.count, options.start ?? 0);
 *     persistSignal(ctx, count.write, 'demo.counter', (raw) =>
 *       typeof raw === 'number' ? raw : undefined
 *     );
 *     return {
 *       count: count.view,
 *       double: computed(() => count.view.value * 2),
 *       add: ctx.command('add', (step: number = 1) => (count.write.value += step)),
 *     };
 *   },
 * });
 *
 * export const createCounter = (options: { start?: number } = {}) =>
 *   createLevel(counterLevel(options));
 * ```
 *
 * @group Levels
 */
export function defineLevel<F extends object, O = void, const D extends DepsMap = Empty>(config: {
  /** Ключ определения: `scope/name@major`. */
  id: string;
  /** Зависимости `setup`: имя → токен (определение уровня или `defineToken`) или `optional(…)`. */
  deps?: D;
  /** Абстрактный токен, который реализует уровень. */
  provides?: Token<F>;
  /** Одиночка страницы (тема, язык): затенение в дочернем приложении — предупреждение. */
  singleton?: boolean;
  /** Чистая сборка лица: синхронная, промис — ошибка. */
  setup(context: LevelContext<ResolvedDeps<D>>, options: O): NotThenable<F>;
}): LevelDef<F, O, D> {
  const deps = config.deps ?? ({} as D);
  const def = Object.assign(
    (options?: O): LevelSpec<F> => ({ def, deps, options: () => options ?? {} }),
    {
      id: config.id,
      deps,
      provides: config.provides,
      singleton: config.singleton,
      setup: config.setup,
      with(extra: DepsMap, options: (deps: never) => O): LevelSpec<F> {
        if (/* @__PURE__ */ canReadNodeEnvironment() && process.env.NODE_ENV !== 'production') {
          for (const name in extra) {
            if (name in deps && tokenOf(deps[name]).id !== tokenOf(extra[name]).id) {
              console.warn(
                `[@reformer/core] уровень «${config.id}»: зависимость «${name}» из with ` +
                  `(${tokenOf(extra[name]).id}) перекрывает зависимость определения ` +
                  `(${tokenOf(deps[name]).id}) — setup получит лицо из with. Если это не замена, ` +
                  'дайте ей в with другое имя.'
              );
            }
          }
        }
        return {
          def,
          deps: { ...deps, ...extra },
          options: (resolved) => options(resolved as never) ?? {},
        };
      },
    }
  ) as unknown as LevelDef<F, O, D>;
  return Object.freeze(def);
}

/**
 * Уровень вне приложения: собирается и сразу стартует, снимается `dispose()`.
 *
 * Так живут прежние фабрики уровней (`createTheme = (o) => createLevel(themeLevel(o))`):
 * клиентская часть и первая загрузка запускаются сразу, поэтому их наблюдаемое поведение не
 * меняется. С `env: { ssr: true }` — только первая загрузка (`ctx.onLoad`), без `onStart`. Внутри
 * `createStore` или `scope.run` уровень снимается вместе с областью. Хранилище по умолчанию вне
 * приложения — `null`: уровень помнит выбор, только если хранилище передано опцией.
 *
 * @typeParam F - Лицо уровня.
 * @param spec - Спецификация: `xxxLevel(options)` или `xxxLevel.with(deps, options)`.
 * @param options - Лица зависимостей по именам и окружение.
 * @returns Лицо уровня с `dispose()`.
 *
 * @example
 * ```typescript
 * const counter = createLevel(counterLevel({ start: 1 }));
 * counter.add();
 * counter.count.value; // 2
 * counter.dispose();
 *
 * // Зависимость вне приложения — лицо по имени.
 * const table = createLevel(usersLevel.with({ language: LanguageToken }, ({ language }) => ({
 *   locale: () => language.code.value,
 * })), { deps: { language } });
 * ```
 *
 * @group Levels
 */
export function createLevel<F extends object>(
  spec: LevelSpec<F>,
  options: { deps?: Readonly<Record<string, unknown>>; env?: Partial<AppEnv> } = {}
): Store<F> {
  const env = resolveEnv(options.env);
  const level = buildLevel(spec, { deps: options.deps, env });
  try {
    // Замороженное лицо (в production оно не проверяется) — TypeError здесь, уровень снимается.
    const face = attachDispose(level.face, level.dispose);
    // На сервере start() ничего не делает: там идёт только первая загрузка.
    if (env.ssr) level.load();
    else level.start();
    return face;
  } catch (error) {
    level.dispose();
    throw error;
  }
}

/**
 * Добавить лицу уровня `dispose()`: своё `dispose` лица вызывается первым, затем `teardown` —
 * как у `createStore`. Не перечисляется (по умолчанию `defineProperty`): лицо раскладывают и
 * сравнивают без `dispose`. Помечен командой, как функции `ctx.command`.
 *
 * @param face - Лицо уровня.
 * @param teardown - Снятие уровня хозяином.
 * @returns То же лицо с `dispose()`.
 *
 * @internal
 */
export function attachDispose<F>(face: F, teardown: () => void): Store<F & object> {
  const own = (face as { dispose?: unknown }).dispose;
  const dispose = (): void => {
    try {
      if (typeof own === 'function') own.call(face);
    } finally {
      teardown();
    }
  };
  // Команда: привязки фреймворков отдают `dispose` как есть и не подписывают на него компонент.
  Object.defineProperty(dispose, COMMAND_MARK, { value: true });
  Object.defineProperty(face, 'dispose', { configurable: true, writable: true, value: dispose });
  return face as Store<F & object>;
}
