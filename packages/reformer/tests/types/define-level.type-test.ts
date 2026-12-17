/**
 * Compile-time тест набора уровня: `defineLevel`, `with`, `createLevel`. Проверяется `tsc`;
 * vitest его не запускает.
 *
 * - Лицо и опции выводятся из `setup` без явных generic-ов.
 * - `ctx.deps` типизирован токенами `deps`: определение уровня и `defineToken` дают лицо,
 *   `optional(…)` — лицо или `undefined`.
 * - `with` типизирует лица зависимостей опций, а опции сверяются с опциями `setup`.
 * - Опции, все поля которых необязательны, можно не передавать; обязательные — нельзя.
 * - Хелперы контекста сохраняют тип значения; первая загрузка получает сигнал отмены и признак
 *   гидратации.
 * - Асинхронный `setup` — ошибка типов.
 */

import { expectTypeOf } from 'vitest';
import type { ReadonlySignal, Signal } from '@preact/signals-core';
import { computed, signal } from '@preact/signals-core';
import type { Store } from '../../src/model/scope';
import {
  createLevel,
  defineLevel,
  type LevelDef,
  type LevelSpec,
} from '../../src/levels/define-level';
import { defineToken, optional, type FaceOf, type Token } from '../../src/levels/token';

interface Locale {
  readonly code: ReadonlySignal<string>;
  t(key: string): string;
}
interface Session {
  readonly user: ReadonlySignal<string | null>;
}

const LocaleToken = defineToken<Locale>('test/locale@1');
const SessionToken = defineToken<Session>('test/session@1');

const counterLevel = defineLevel({
  id: 'test/counter@1',
  setup(ctx, options: { start?: number; count?: Signal<number> }) {
    const count = ctx.bind(options.count, options.start ?? 0, {
      parse: (raw) => (typeof raw === 'number' ? raw : undefined),
    });
    const status = ctx.owned<'idle' | 'busy'>('idle');
    ctx.state('status', status.view);
    ctx.onLoad((load) => {
      expectTypeOf(load.signal).toEqualTypeOf<AbortSignal>();
      expectTypeOf(load.hydrated).toEqualTypeOf<boolean>();
      return load.hydrated ? undefined : Promise.resolve();
    });
    return {
      count: count.view,
      status: status.view,
      add: ctx.command('add', (step: number) => (count.write.value += step)),
    };
  },
});

const tableLevel = defineLevel({
  id: 'test/table@1',
  deps: { counter: counterLevel, session: optional(SessionToken) },
  setup(ctx, options: { locale: () => string }) {
    expectTypeOf(ctx.deps.counter.count).toEqualTypeOf<ReadonlySignal<number>>();
    expectTypeOf(ctx.deps.session).toEqualTypeOf<Session | undefined>();
    // @ts-expect-error — зависимости «language» у уровня нет
    void ctx.deps.language;
    return { locale: computed(options.locale) };
  },
});

const markerLevel = defineLevel({ id: 'test/marker@1', setup: () => ({ ok: true }) });

export function defineLevelTypeChecks(locale: Locale): void {
  // Лицо и опции — из setup.
  expectTypeOf(counterLevel).toMatchTypeOf<
    LevelDef<
      { count: ReadonlySignal<number>; status: ReadonlySignal<'idle' | 'busy'> },
      { start?: number }
    >
  >();
  expectTypeOf<FaceOf<typeof counterLevel>['add']>().toEqualTypeOf<(step: number) => number>();

  // Определение — токен: лицо по нему.
  const asToken: Token<{ count: ReadonlySignal<number> }> = counterLevel;
  void asToken;

  // Все поля опций необязательны — опции можно не передавать; без опций — тоже.
  expectTypeOf(counterLevel()).toEqualTypeOf<LevelSpec<FaceOf<typeof counterLevel>>>();
  void counterLevel({ start: 1 });
  void markerLevel();
  // @ts-expect-error — опции таблицы обязательны
  void tableLevel();
  // @ts-expect-error — тип поля опций
  void counterLevel({ start: '1' });

  // with: лица зависимостей опций типизированы токенами.
  const spec = tableLevel.with(
    { locale: LocaleToken, session: optional(SessionToken) },
    ({ locale: face, session }) => {
      expectTypeOf(face).toEqualTypeOf<Locale>();
      expectTypeOf(session).toEqualTypeOf<Session | undefined>();
      return { locale: () => face.code.value };
    }
  );
  expectTypeOf(spec).toEqualTypeOf<LevelSpec<{ locale: ReadonlySignal<string> }>>();
  // @ts-expect-error — опции из with сверяются с опциями setup
  void tableLevel.with({ locale: LocaleToken }, () => ({ locale: 1 }));

  // setup синхронный: промис вместо лица — ошибка типов (и ASYNC_SETUP в рантайме).
  // @ts-expect-error — async setup
  void defineLevel({ id: 'test/async@1', setup: async () => ({ ready: true }) });

  // createLevel — лицо со снятием.
  const counter = createLevel(counterLevel({ count: signal(1) }));
  expectTypeOf(counter).toEqualTypeOf<Store<FaceOf<typeof counterLevel>>>();
  expectTypeOf(counter.dispose).toEqualTypeOf<() => void>();
  const table = createLevel(spec, { deps: { locale, counter }, env: { ssr: true } });
  expectTypeOf(table.locale.value).toEqualTypeOf<string>();
  // @ts-expect-error — окружение: ssr — boolean
  void createLevel(spec, { env: { ssr: 'yes' } });
}
