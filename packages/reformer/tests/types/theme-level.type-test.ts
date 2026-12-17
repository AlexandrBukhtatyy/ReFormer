/**
 * Compile-time тест уровня темы на наборе уровня. Проверяется `tsc`; vitest его не запускает.
 *
 * - `themeLevel` — определение без зависимостей: опции необязательны, лицо — тема без `dispose`
 *   (его добавляет хозяин).
 * - `createTheme` и `createLevel(themeLevel(…))` дают одну и ту же тему.
 * - Лицо отдаёт сигналы только для чтения, команды и скрипт против мигания.
 */

import { expectTypeOf } from 'vitest';
import type { ReadonlySignal } from '@preact/signals-core';
import { createModel } from '../../src/model/create-model';
import { createLevel, type LevelSpec } from '../../src/levels/define-level';
import type { FaceOf } from '../../src/levels/token';
import {
  createTheme,
  themeLevel,
  type Theme,
  type ThemeKind,
  type ThemePreference,
  type ThemeScriptOptions,
} from '../../src/theme/index';

export function themeLevelTypeChecks(): void {
  const model = createModel({ settings: { theme: 'system' as ThemePreference } });

  // Опции необязательны: themeLevel() без аргумента.
  expectTypeOf(themeLevel()).toEqualTypeOf<LevelSpec<Omit<Theme, 'dispose'>>>();
  expectTypeOf<FaceOf<typeof themeLevel>>().toEqualTypeOf<Omit<Theme, 'dispose'>>();
  // @ts-expect-error — привязка темы — поле выбора темы, а не строка
  themeLevel({ preference: createModel({ x: '' }).$.x });

  // Вне приложения — та же тема, что у createTheme.
  const fromLevel = createLevel(themeLevel({ preference: model.$.settings.theme }));
  expectTypeOf(fromLevel).toMatchTypeOf<Theme>();
  expectTypeOf(createTheme()).toEqualTypeOf<Theme>();

  // Лицо: сигналы только для чтения, команды, скрипт против мигания.
  expectTypeOf(fromLevel.system).toEqualTypeOf<ReadonlySignal<ThemeKind>>();
  expectTypeOf(fromLevel.set).parameters.toEqualTypeOf<[ThemePreference]>();
  expectTypeOf(fromLevel.inlineScript).parameters.toEqualTypeOf<[ThemeScriptOptions?]>();
  expectTypeOf(fromLevel.inlineScript).returns.toEqualTypeOf<string>();
  // @ts-expect-error — скрипт читает только известные хранилища
  fromLevel.inlineScript({ storage: 'indexedDB' });
}
