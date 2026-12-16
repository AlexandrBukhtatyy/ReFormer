/**
 * Compile-time тест формы-уровня `formBundleLevel`. Проверяется `tsc`; vitest его не запускает.
 *
 * - `formBundleLevel(config)` generic, как `createForm`: тип данных выводится из `initial` или
 *   задаётся явно; лицо — бандл формы.
 * - `with` выводит тип данных из конфига, собранного по лицам зависимостей.
 * - `app.create(spec)` и `createLevel(spec)` дают бандл с `dispose`.
 */

import { expectTypeOf } from 'vitest';
import { createApp } from '../../src/app/create-app';
import { createLevel, type LevelSpec } from '../../src/levels/define-level';
import { defineToken } from '../../src/levels/token';
import { formBundleLevel, type FormBundleLevel } from '../../src/form/app';
import type { FormBundle } from '../../src/form/form-bundle';
import type { FormModel } from '../../src/model/types';

interface Profile {
  name: string;
  email: string;
}

export function formBundleLevelTypeChecks(): void {
  expectTypeOf(formBundleLevel).toEqualTypeOf<FormBundleLevel>();

  // Тип данных — из initial.
  const spec = formBundleLevel({ initial: { name: '', email: '' } });
  expectTypeOf(spec).toEqualTypeOf<LevelSpec<FormBundle<{ name: string; email: string }>>>();

  // Явный тип и модель приложения.
  const app = createApp({ model: { profile: { name: '', email: '' } } });
  const profile = app.create(
    formBundleLevel<Profile>({ model: app.model.profile as unknown as FormModel<Profile> }),
    { key: 'profile' }
  );
  expectTypeOf(profile.model).toEqualTypeOf<FormModel<Profile>>();
  expectTypeOf(profile.form.email.value.value).toEqualTypeOf<string>();
  expectTypeOf(profile.dispose).toEqualTypeOf<() => void>();
  // @ts-expect-error — поля phone в форме нет
  void profile.form.phone;

  // Вне приложения — тот же бандл.
  const standalone = createLevel(formBundleLevel<Profile>({ initial: { name: '', email: '' } }));
  expectTypeOf(standalone).toMatchTypeOf<FormBundle<Profile>>();

  // with: конфиг по лицам зависимостей.
  const DefaultsToken = defineToken<{ readonly name: string }>('test/defaults@1');
  const fromDeps = formBundleLevel.with({ defaults: DefaultsToken }, ({ defaults }) => {
    expectTypeOf(defaults.name).toEqualTypeOf<string>();
    return { initial: { name: defaults.name, email: '' } };
  });
  expectTypeOf(fromDeps).toEqualTypeOf<LevelSpec<FormBundle<{ name: string; email: string }>>>();

  // @ts-expect-error — конфиг createForm, а не произвольный объект
  formBundleLevel({ initial: { name: '' }, unknownOption: true });
}
