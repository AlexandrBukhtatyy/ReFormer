/**
 * Compile-time тест контейнера приложения: `createApp`, лица уровней, зависимости, регистрация.
 * Проверяется `tsc`; vitest его не запускает.
 *
 * - Модель выводится из начального объекта и из готовой модели; `levels` получает ту же модель.
 * - Лица уровней — поля приложения с типом лица; чужого ключа нет.
 * - `with` типизирует лица зависимостей опций, `rules` получает модель и лица уровней.
 * - `app.get(token)` — лицо токена или `undefined`, `app.create(spec)` — лицо со снятием,
 *   `app.prepare(spec)` — то же лицо и подключение.
 * - `RegisteredApp` — тип из регистрации, без неё — общий `AppState`.
 * - Конкретное приложение годится там, где ждут `AppState` (плагины, привязки).
 * - Родитель — любое приложение; `settled` принимает только `timeout`; события детей типизированы.
 * - `singleton` определения — необязательный флаг.
 */

import { expectTypeOf } from 'vitest';
import { computed, type ReadonlySignal, type Signal } from '@preact/signals-core';
import { createModel } from '../../src/model/create-model';
import type { Store } from '../../src/model/scope';
import type { Model } from '../../src/model/types';
import { createApp } from '../../src/app/create-app';
import type {
  AppEvent,
  AppInspection,
  AppPlugin,
  AppSnapshot,
  AppState,
  LevelFaces,
  PreparedLevel,
  RegisteredApp,
} from '../../src/app/types';
import { defineLevel } from '../../src/levels/define-level';
import { defineToken, optional } from '../../src/levels/token';

interface Locale {
  readonly code: ReadonlySignal<string>;
}
const LocaleToken = defineToken<Locale>('test/locale@1');

const localeLevel = defineLevel({
  id: 'test/locale-impl@1',
  provides: LocaleToken,
  setup(ctx, options: { code?: Signal<string> }) {
    const code = ctx.bind(options.code, 'ru');
    return {
      code: code.view,
      set: ctx.command('set', (next: string) => (code.write.value = next)),
    };
  },
});

const counterLevel = defineLevel({
  id: 'test/counter@1',
  deps: { locale: optional(LocaleToken) },
  setup(ctx, options: { start?: number }) {
    const count = ctx.owned(options.start ?? 0);
    return {
      count: count.view,
      label: computed(() => `${ctx.deps.locale?.code.value ?? '?'}:${count.view.value}`),
    };
  },
});

const reportLevel = defineLevel({
  id: 'test/report@1',
  setup: (_ctx, options: { title: () => string }) => ({ title: computed(options.title) }),
});

export function appTypeChecks(snapshot: AppSnapshot): void {
  // Модель из начального объекта, лица уровней — поля приложения.
  const app = createApp({
    model: { settings: { lang: 'ru' }, count: 0 },
    levels: (model) => {
      expectTypeOf(model).toEqualTypeOf<Model<{ settings: { lang: string }; count: number }>>();
      return {
        locale: localeLevel({ code: model.$.settings.lang }),
        counter: counterLevel({ start: model.count }),
        report: reportLevel.with({ locale: LocaleToken }, ({ locale }) => {
          expectTypeOf(locale).toEqualTypeOf<Locale>();
          return { title: () => locale.code.value };
        }),
      };
    },
    rules: (faces, ctx) => {
      expectTypeOf(faces.model.settings.lang).toEqualTypeOf<string>();
      expectTypeOf(faces.counter.count).toEqualTypeOf<ReadonlySignal<number>>();
      expectTypeOf(ctx.key).toEqualTypeOf<string>();
    },
    env: { ssr: false },
    initialState: snapshot,
    start: 'manual',
  });
  expectTypeOf(app.model.settings.lang).toEqualTypeOf<string>();
  expectTypeOf(app.locale.code).toEqualTypeOf<ReadonlySignal<string>>();
  expectTypeOf(app.counter.label).toEqualTypeOf<ReadonlySignal<string>>();
  expectTypeOf(app.report.title).toEqualTypeOf<ReadonlySignal<string>>();
  // @ts-expect-error — уровня «theme» в приложении нет
  void app.theme;
  // @ts-expect-error — лицо уровня только для чтения
  app.counter = { ...app.counter };

  // Управление.
  expectTypeOf(app.ready).toEqualTypeOf<Promise<void>>();
  expectTypeOf(app.start()).toEqualTypeOf<() => void>();
  expectTypeOf(app.snapshot({ for: 'devtools' })).toEqualTypeOf<AppSnapshot>();
  expectTypeOf(app.get(LocaleToken)).toEqualTypeOf<Locale | undefined>();
  expectTypeOf(app.get(counterLevel)?.count).toEqualTypeOf<ReadonlySignal<number> | undefined>();
  const local = app.create(reportLevel({ title: () => 'x' }), { key: 'report' });
  expectTypeOf(local).toEqualTypeOf<Store<{ title: ReadonlySignal<string> }>>();
  // В две фазы: лицо то же, подключение — без аргументов.
  const prepared = app.prepare(reportLevel({ title: () => 'x' }));
  expectTypeOf(prepared).toEqualTypeOf<PreparedLevel<{ title: ReadonlySignal<string> }>>();
  expectTypeOf(prepared.face).toEqualTypeOf<typeof local>();
  expectTypeOf(prepared.attach).toEqualTypeOf<() => void>();
  // @ts-expect-error — снимок: v — 1
  app.hydrate({ v: 2 });

  // Готовая модель: тип значений — её.
  const model = createModel({ user: { name: '' } });
  const withModel = createApp({
    model,
    levels: (m) => ({ counter: counterLevel({ start: m.user.name.length }) }),
  });
  expectTypeOf(withModel.model).toEqualTypeOf<Model<{ user: { name: string } }>>();
  expectTypeOf(withModel.model.user.name).toEqualTypeOf<string>();

  // Без модели и уровней — пустая модель.
  const empty = createApp();
  expectTypeOf(empty.inspect().status).toEqualTypeOf<'idle' | 'running' | 'disposed'>();

  // Лица по спецификациям.
  expectTypeOf<LevelFaces<{ c: ReturnType<typeof counterLevel> }>['c']['count']>().toEqualTypeOf<
    ReadonlySignal<number>
  >();

  // Конкретное приложение — там, где ждут общий AppState (плагин, привязка).
  const plugin: AppPlugin = {
    name: 'log',
    setup: (target, on) => {
      expectTypeOf(target).toEqualTypeOf<AppState>();
      return on((event) => {
        if (event.type === 'command') expectTypeOf(event.level).toEqualTypeOf<string>();
      });
    },
  };
  plugin.setup(app, () => () => {});
  const asState: AppState = app;
  void asState;

  // Дочернее приложение: родитель — любое приложение, лица родителя в типах ребёнка не видны.
  const child = createApp({
    parent: app,
    levels: () => ({ report: reportLevel({ title: () => '' }) }),
  });
  expectTypeOf(child.report.title).toEqualTypeOf<ReadonlySignal<string>>();
  createApp({ parent: empty });
  // @ts-expect-error — родитель — приложение, а не модель
  createApp({ parent: model });
  expectTypeOf(app.settled({ timeout: 2000 })).toEqualTypeOf<Promise<void>>();
  // @ts-expect-error — у ожидания только timeout
  void app.settled({ rounds: 2 });
  expectTypeOf(app.inspect().children).toEqualTypeOf<readonly AppInspection[]>();
  const onEvent = (event: AppEvent): void => {
    if (event.type === 'child') expectTypeOf(event.event).toEqualTypeOf<AppEvent>();
    if (event.type === 'app') expectTypeOf(event.phase).toEqualTypeOf<'created' | 'disposed'>();
  };
  void onEvent;
  const pageLevel = defineLevel({ id: 'test/page@1', singleton: true, setup: () => ({}) });
  expectTypeOf(pageLevel.singleton).toEqualTypeOf<boolean | undefined>();

  // Регистрация: тип приложения из Register, без неё — общий.
  expectTypeOf<RegisteredApp<{ app: typeof app }>>().toEqualTypeOf<typeof app>();
  expectTypeOf<RegisteredApp>().toEqualTypeOf<AppState>();
}
