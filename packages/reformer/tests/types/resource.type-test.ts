/**
 * Compile-time тест загрузки как уровня: `resourceLevel` и `resource`. Проверяется `tsc`; vitest
 * его не запускает.
 *
 * - Определение приведено к дженерику: данные, ключ и ошибка выводятся из опций без явных
 *   generic-ов — и у `resourceLevel(options)`, и у `with`, и у `setup` внутри другого уровня.
 * - `resource(options)` возвращает прежний `Resource<T, E>`.
 * - Определение — токен зависимости: зависимый уровень получает лицо ресурса.
 * - Опция `load` обязательна, а ключ в `load` — того же типа, что у `key`.
 */

import { expectTypeOf } from 'vitest';
import type { ReadonlySignal } from '@preact/signals-core';
import type { Store } from '../../src/model/scope';
import { createLevel, defineLevel, type LevelSpec } from '../../src/levels/define-level';
import { defineToken } from '../../src/levels/token';
import {
  defaultToError,
  resource,
  resourceLevel,
  type AsyncResourceState,
  type Resource,
  type ResourceLevel,
} from '../../src/resource/index';

interface Locale {
  readonly code: ReadonlySignal<string>;
}
const LocaleToken = defineToken<Locale>('test/locale@1');

type User = { id: number; name: string };

export function resourceLevelTypeChecks(locale: Locale): void {
  expectTypeOf(resourceLevel).toEqualTypeOf<ResourceLevel>();
  expectTypeOf(resourceLevel.id).toEqualTypeOf<string>();

  // Данные и ключ — из опций.
  const user = resourceLevel({
    key: () => 7,
    load: async (id) => {
      expectTypeOf(id).toEqualTypeOf<number>();
      return { id, name: 'Анна' } as User;
    },
  });
  expectTypeOf(user).toEqualTypeOf<LevelSpec<Resource<User, unknown>>>();

  // Ошибка — из toError.
  const typed = resourceLevel({ load: async () => [1, 2], toError: defaultToError });
  expectTypeOf(typed).toEqualTypeOf<LevelSpec<Resource<number[], string>>>();

  // Вне приложения — лицо с dispose.
  const face = createLevel(user);
  expectTypeOf(face).toEqualTypeOf<Store<Resource<User, unknown>>>();
  expectTypeOf(face.state).toEqualTypeOf<ReadonlySignal<AsyncResourceState<User, unknown>>>();
  expectTypeOf(face.pending).toEqualTypeOf<ReadonlySignal<boolean>>();
  expectTypeOf(face.mutate)
    .parameter(0)
    .toEqualTypeOf<User | ((previous: User | undefined) => User)>();

  // Прежняя фабрика — прежний тип.
  expectTypeOf(resource({ key: () => 'ru', load: async (code) => code.length })).toEqualTypeOf<
    Resource<number, unknown>
  >();

  // Опции по лицам других уровней.
  const byLocale = resourceLevel.with({ locale: LocaleToken }, ({ locale: dep }) => {
    expectTypeOf(dep).toEqualTypeOf<Locale>();
    return { key: () => dep.code.value, load: async (code: string) => ({ code }) };
  });
  expectTypeOf(byLocale).toEqualTypeOf<LevelSpec<Resource<{ code: string }, unknown>>>();
  void createLevel(byLocale, { deps: { locale } });

  // Определение — токен зависимости.
  const pageLevel = defineLevel({
    id: 'test/page@1',
    deps: { users: resourceLevel },
    setup(ctx) {
      expectTypeOf(ctx.deps.users).toEqualTypeOf<Resource<unknown, unknown>>();
      // Загрузка внутри другого уровня: лицо без dispose, типы — из опций.
      const rows = resourceLevel.setup(ctx, { key: () => 1, load: async () => ['a'] });
      expectTypeOf(rows).toEqualTypeOf<Omit<Resource<string[], unknown>, 'dispose'>>();
      return { rows };
    },
  });
  void pageLevel;

  // @ts-expect-error — load обязателен
  resourceLevel({ key: () => 1 });
  // @ts-expect-error — ключ в load того же типа, что у key
  resourceLevel({ key: () => 1, load: async (id: string) => id });
}
