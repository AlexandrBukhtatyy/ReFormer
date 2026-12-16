/**
 * Привязка к Vue на сервере (`renderToString` из `vue/server-renderer`).
 *
 * Серверный рендерер Vue не останавливает области компонентов: effect, заведённый мостом в `setup`,
 * пережил бы запрос. Поэтому на сервере мост читает значение один раз и effect не заводит —
 * проверяется счётом созданных effect'ов. Приложение не стартует (хуков жизненного цикла на сервере
 * нет), локальный уровень подключается сразу, попадает в снимок по ключу и снимается вместе с
 * приложением.
 */

import { vi } from 'vitest';

vi.mock('@preact/signals-core', async (importOriginal) =>
  (await import('../test-utils/effect-tracker')).trackEffects(await importOriginal())
);

import { describe, expect, it } from 'vitest';
import { createSSRApp, defineComponent, effectScope, h, type Component } from 'vue';
import { renderToString } from 'vue/server-renderer';
import { computed, signal } from '@preact/signals-core';
import { createApp } from '../../src/app/create-app';
import { defineLevel } from '../../src/levels/define-level';
import { createI18n } from '../../src/i18n/translator';
import { provideApp, reformerPlugin, useApp, useAppLevel } from '../../src/platforms/vue/app';
import { provideLanguage, useI18n } from '../../src/platforms/vue/language';
import { useCoreComputed, useSignalValue } from '../../src/platforms/vue/signals';
import { useLevel } from '../../src/platforms/vue/use-level';
import { createdEffects, liveEffects } from '../test-utils/effect-tracker';

/** Уровень настроек: сигнал в снимке, производное, функция чтения; журнал старта и загрузки. */
function prefLevel(log: string[], id = 'test/pref@1') {
  return defineLevel({
    id,
    setup(ctx, options: { mode: string }) {
      const mode = signal(options.mode);
      ctx.state('mode', mode);
      ctx.onLoad(() => void log.push(`load ${ctx.key}`));
      ctx.onStart(() => {
        log.push(`start ${ctx.key}`);
        return () => log.push(`stop ${ctx.key}`);
      });
      ctx.onDispose(() => log.push(`dispose ${ctx.key}`));
      const i18n = signal(createI18n({ code: 'ru', messages: { title: 'Заголовок' } }));
      return {
        mode,
        upper: computed(() => mode.value.toUpperCase()),
        i18n,
        label: (prefix: string) => `${prefix}:${mode.value}`,
      };
    },
  });
}

const createServerApp = (log: string[]) =>
  createApp({ levels: () => ({ pref: prefLevel(log)({ mode: 'light' }) }), env: { ssr: true } });

type ServerApp = ReturnType<typeof createServerApp>;

/** Страница: лицо уровня, мост, селектор, язык и локальный уровень с ключом. */
function page(log: string[]): Component {
  const Local = defineComponent({
    setup() {
      const local = useLevel(
        useAppLevel(prefLevel(log, 'test/page@1')({ mode: 'local' }), { key: 'page' })
      );
      return () => h('i', local.mode.value);
    },
  });
  return defineComponent({
    setup() {
      const pref = useLevel(useApp<ServerApp>().pref);
      const doubled = useSignalValue(() => pref.mode.value.repeat(2));
      const length = useCoreComputed(() => useApp<ServerApp>().pref.mode.value.length);
      const i18n = useI18n();
      return () =>
        h('p', [
          `${pref.mode.value} ${pref.upper.value} ${doubled.value} ${length.value} `,
          `${pref.label('m')} ${i18n.value.t('title')}`,
          h(Local),
        ]);
    },
  });
}

describe('привязка Vue на сервере — одно чтение без effect, без старта', () => {
  it('рендер по текущим значениям; effect не заводится; локальный уровень — в снимке', async () => {
    const log: string[] = [];
    const app = createServerApp(log);
    const Page = page(log);
    const Root = defineComponent({
      setup() {
        provideApp(app);
        provideLanguage(app.pref);
        return () => h(Page);
      },
    });

    const created = createdEffects();
    const html = await renderToString(createSSRApp(Root));
    expect(html).toBe('<p>light LIGHT lightlight 5 m:light Заголовок<i>local</i></p>');
    expect(createdEffects() - created).toBe(0);
    // Контроль: вне серверного рендера тот же мост заводит effect — счётчик его видит.
    const scope = effectScope();
    scope.run(() => useSignalValue(() => app.pref.mode.value));
    expect(createdEffects() - created).toBe(1);
    scope.stop();

    // Приложение не стартовало; локальный уровень подключён и загружается, как на сервере.
    expect(app.inspect()).toMatchObject({ status: 'idle', starts: 0 });
    expect(log).toEqual(['load pref', 'load page']);
    expect(app.inspect().levels.map((level) => level.key)).toEqual(['pref', 'page']);
    expect(app.snapshot().local).toEqual({ page: { mode: 'local' } });

    // Снимает приложение тот, кто его создал, — вместе с локальным уровнем.
    const live = liveEffects();
    app.dispose();
    expect(log.slice(2)).toEqual(['dispose page', 'dispose pref']);
    expect(liveEffects()).toBeLessThanOrEqual(live);
  });

  it('плагин на сервере: контекст есть, старта нет — серверный рендер не монтирует', async () => {
    const log: string[] = [];
    const app = createServerApp(log);
    const Mode = defineComponent({
      setup() {
        const { mode } = useLevel(useApp<ServerApp>().pref);
        return () => h('span', mode.value);
      },
    });
    const html = await renderToString(createSSRApp(Mode).use(reformerPlugin(app)));
    expect(html).toBe('<span>light</span>');
    expect(app.inspect()).toMatchObject({ status: 'idle', starts: 0 });
    expect(log).not.toContain('start pref');
    app.dispose();
  });
});
