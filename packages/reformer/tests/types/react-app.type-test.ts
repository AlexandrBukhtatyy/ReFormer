/**
 * Compile-time тест привязки приложения к React: `useApp`, `useLevel`, `useAppLevel`,
 * `AppProvider`. Проверяется `tsc`; vitest его не запускает.
 *
 * - `useApp()` без регистрации — общий `AppState`; параметр типа — приложение без регистрации.
 * - `useLevel(face)` — сигнал становится значением, команда и простое поле — как есть.
 * - `useAppLevel(spec)` — лицо со снятием, как `app.create`.
 * - `AppProvider` принимает любое приложение, а не объект без управления.
 */

import { expectTypeOf } from 'vitest';
import { computed, signal, type ReadonlySignal } from '@preact/signals-core';
import { createApp } from '../../src/app/create-app';
import type { AppState, RegisteredApp } from '../../src/app/types';
import { defineLevel } from '../../src/levels/define-level';
import type { Store } from '../../src/model/scope';
import { AppProvider, useApp } from '../../src/platforms/react/app/app-provider';
import { useLevel, type LevelValues } from '../../src/platforms/react/app/use-level';
import { useAppLevel } from '../../src/platforms/react/app/use-app-level';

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

function Component() {
  // Без регистрации — общий тип; явный параметр — тип приложения.
  expectTypeOf(useApp()).toEqualTypeOf<RegisteredApp>();
  expectTypeOf(useApp()).toEqualTypeOf<AppState>();
  expectTypeOf(useApp<typeof app>()).toEqualTypeOf<typeof app>();

  const counter = useLevel(app.counter);
  expectTypeOf(counter.count).toEqualTypeOf<number>();
  expectTypeOf(counter.double).toEqualTypeOf<number>();
  expectTypeOf(counter.add).toEqualTypeOf<(step: number) => number>();
  expectTypeOf(counter.label).toEqualTypeOf<string>();
  expectTypeOf(counter).toEqualTypeOf<LevelValues<typeof app.counter>>();
  // @ts-expect-error — вид только для чтения
  counter.count = 1;

  const local = useAppLevel(counterLevel(), { key: 'local' });
  expectTypeOf(local).toEqualTypeOf<Store<typeof app.counter>>();
  // @ts-expect-error — ключ локального уровня — строка
  useAppLevel(counterLevel(), { key: 1 });
  return null;
}
void Component;

AppProvider({ app, children: null });
// @ts-expect-error — провайдеру нужно приложение, а не произвольный объект
AppProvider({ app: { model: {} } });
