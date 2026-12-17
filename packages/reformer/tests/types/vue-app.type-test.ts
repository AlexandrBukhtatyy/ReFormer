/**
 * Compile-time тест привязки к Vue: `useApp`, `useLevel`, `useAppLevel`, `provideApp`,
 * `reformerPlugin`, мост сигналов и язык. Проверяется `tsc`; vitest его не запускает.
 *
 * - `useApp()` без регистрации — общий `AppState`; параметр типа — приложение без регистрации.
 * - `useLevel(face)` — сигнал становится ссылкой только для чтения, команда и простое поле — как
 *   есть; вид только для чтения.
 * - `useAppLevel(spec)` — лицо со снятием, как `app.create`.
 * - `provideApp` и `reformerPlugin` принимают приложение, а не объект без управления.
 */

import { expectTypeOf } from 'vitest';
import { createApp as createVueApp, type Plugin, type ShallowRef } from 'vue';
import { computed, signal, type ReadonlySignal } from '@preact/signals-core';
import { createApp } from '../../src/app/create-app';
import type { AppState, RegisteredApp } from '../../src/app/types';
import type { I18nHandle } from '../../src/i18n/translator';
import { defineLevel } from '../../src/levels/define-level';
import type { Store } from '../../src/model/scope';
import {
  provideApp,
  provideLanguage,
  reformerPlugin,
  useApp,
  useAppLevel,
  useCoreComputed,
  useI18n,
  useLevel,
  useSignalValue,
  type LevelRefs,
} from '../../src/vue';

const counterLevel = defineLevel({
  id: 'test/counter@1',
  setup(ctx) {
    const count = signal(0);
    return {
      count,
      double: computed(() => count.value * 2) as ReadonlySignal<number>,
      add: ctx.command('add', (step: number) => (count.value += step)),
      label: 'счётчик',
    };
  },
});

const app = createApp({ levels: () => ({ counter: counterLevel() }) });

function setup(): void {
  // Без регистрации — общий тип; явный параметр — тип приложения.
  expectTypeOf(useApp()).toEqualTypeOf<RegisteredApp>();
  expectTypeOf(useApp()).toEqualTypeOf<AppState>();
  expectTypeOf(useApp<typeof app>()).toEqualTypeOf<typeof app>();

  const counter = useLevel(app.counter);
  expectTypeOf(counter.count).toEqualTypeOf<Readonly<ShallowRef<number>>>();
  expectTypeOf(counter.double).toEqualTypeOf<Readonly<ShallowRef<number>>>();
  expectTypeOf(counter.count.value).toEqualTypeOf<number>();
  expectTypeOf(counter.add).toEqualTypeOf<(step: number) => number>();
  expectTypeOf(counter.label).toEqualTypeOf<string>();
  expectTypeOf(counter).toEqualTypeOf<LevelRefs<typeof app.counter>>();
  // @ts-expect-error — вид только для чтения
  counter.count = signal(1);
  // @ts-expect-error — ссылка только для чтения: пишет в неё мост
  counter.count.value = 1;

  const local = useAppLevel(counterLevel(), { key: 'local' });
  expectTypeOf(local).toEqualTypeOf<Store<typeof app.counter>>();
  // @ts-expect-error — ключ локального уровня — строка
  useAppLevel(counterLevel(), { key: 1 });

  expectTypeOf(useSignalValue(() => app.counter.count.value)).toEqualTypeOf<
    Readonly<ShallowRef<number>>
  >();
  expectTypeOf(
    useCoreComputed(
      () => [1],
      (a, b) => a.length === b.length
    )
  ).toEqualTypeOf<Readonly<ShallowRef<number[]>>>();
  expectTypeOf(useI18n()).toEqualTypeOf<Readonly<ShallowRef<I18nHandle>>>();
  // @ts-expect-error — языку нужен сигнал `i18n`
  provideLanguage({ i18n: 'ru' });

  provideApp(app);
  // @ts-expect-error — провайдеру нужно приложение, а не произвольный объект
  provideApp({ model: {} });
}
void setup;

expectTypeOf(reformerPlugin(app)).toEqualTypeOf<Plugin>();
createVueApp({}).use(reformerPlugin(app));
// @ts-expect-error — плагину нужно приложение
reformerPlugin({ model: {} });
