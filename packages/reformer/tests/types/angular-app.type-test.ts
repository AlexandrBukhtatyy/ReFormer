/**
 * Compile-time тест привязки приложения к Angular: `injectApp`, `injectLevel`, `injectAppLevel`,
 * `injectCoreComputed`, `provideReformerApp`, `provideReformerLanguage`. Проверяется `tsc`; vitest
 * его не запускает.
 *
 * - `injectApp()` без регистрации — общий `AppState`; параметр типа — приложение без регистрации.
 * - `injectLevel(face)` — сигнал ядра становится сигналом Angular, команда и простое поле — как
 *   есть.
 * - `injectAppLevel(spec)` — лицо со снятием, как `app.create`.
 * - `provideReformerApp` принимает приложение или фабрику, а не объект без управления.
 */

import type { EnvironmentProviders, Signal } from '@angular/core';
import { expectTypeOf } from 'vitest';
import { computed, signal, type ReadonlySignal } from '@preact/signals-core';
import { createApp } from '../../src/app/create-app';
import type { AppState, RegisteredApp } from '../../src/app/types';
import { defineLevel } from '../../src/levels/define-level';
import type { Store } from '../../src/model/scope';
import {
  injectApp,
  provideReformerApp,
  type ReformerAppContext,
} from '../../src/platforms/angular/app';
import { injectAppLevel } from '../../src/platforms/angular/app-level';
import { injectLevel, type LevelSignals } from '../../src/platforms/angular/level';
import { provideReformerLanguage } from '../../src/platforms/angular/language';
import { injectCoreComputed } from '../../src/platforms/angular/signals';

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

function inComponent() {
  // Без регистрации — общий тип; явный параметр — тип приложения.
  expectTypeOf(injectApp()).toEqualTypeOf<RegisteredApp>();
  expectTypeOf(injectApp()).toEqualTypeOf<AppState>();
  expectTypeOf(injectApp<typeof app>()).toEqualTypeOf<typeof app>();

  const counter = injectLevel(app.counter);
  expectTypeOf(counter.count).toEqualTypeOf<Signal<number>>();
  expectTypeOf(counter.double).toEqualTypeOf<Signal<number>>();
  expectTypeOf(counter.add).toEqualTypeOf<(step: number) => number>();
  expectTypeOf(counter.label).toEqualTypeOf<string>();
  expectTypeOf(counter).toEqualTypeOf<LevelSignals<typeof app.counter>>();
  // @ts-expect-error — вид только для чтения
  counter.count = signal(1) as never;

  const local = injectAppLevel(counterLevel(), { key: 'local' });
  expectTypeOf(local).toEqualTypeOf<Store<typeof app.counter>>();
  expectTypeOf(injectLevel(local).dispose).toEqualTypeOf<() => void>();
  // @ts-expect-error — ключ локального уровня — строка
  injectAppLevel(counterLevel(), { key: 1 });

  expectTypeOf(injectCoreComputed(() => app.counter.count.value)).toEqualTypeOf<Signal<number>>();
  injectCoreComputed(() => [app.counter.count.value], {
    equal: (previous, next) => previous[0] === next[0],
  });
}
void inComponent;

expectTypeOf(provideReformerApp(app)).toEqualTypeOf<EnvironmentProviders>();
provideReformerApp((context) => {
  expectTypeOf(context).toEqualTypeOf<ReformerAppContext>();
  return createApp({ env: { ssr: context.ssr }, initialState: context.initialState });
});
provideReformerApp(app, { transferState: 'billing', timeout: 2000 });
// @ts-expect-error — провайдеру нужно приложение, а не произвольный объект
provideReformerApp({ model: {} });
// @ts-expect-error — языку нужно лицо с сигналом перевода
provideReformerLanguage({ code: signal('ru') });
