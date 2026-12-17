/**
 * Уровень темы над моделью: выбор пользователя, системная тема и действующая тема — сигналами.
 *
 * `themeLevel` — определение уровня для приложения, `createTheme` — тот же уровень вне приложения.
 * `setup` чистый: системную тему, хранилище и документ уровень трогает только на старте
 * (`ctx.onStart`), поэтому на сервере и до гидратации он ничего не читает и не пишет.
 *
 * @module theme/create-theme
 */

import { computed, type ReadonlySignal, type Signal } from '@preact/signals-core';
import { createLevel, defineLevel } from '../levels/define-level';
import { persistSignal } from '../levels/persist-signal';
import { rootStorageKey, type StorageAdapter } from '../levels/storage';
import {
  documentTheme,
  isThemePreference,
  mediaQuerySystemTheme,
  type SystemThemeSource,
  type ThemeKind,
  type ThemePreference,
  type ThemeTarget,
} from './adapters';
import { themeScript, type ThemeScriptOptions } from './inline-script';

/**
 * Настройки {@link createTheme} и {@link themeLevel}.
 *
 * @group Theme
 */
export interface ThemeOptions {
  /**
   * Поле модели с выбором пользователя (`app.$.settings.theme`): форма настроек над этим полем
   * переключает тему без всякого клея. Без привязки уровень заводит свой сигнал.
   */
  preference?: Signal<ThemePreference>;
  /** Выбор на старте без привязки. По умолчанию `'system'`. */
  initial?: ThemePreference;
  /** Системная тема. По умолчанию {@link mediaQuerySystemTheme}; `null` — система светлая. */
  system?: SystemThemeSource | null;
  /**
   * Куда применять тему. По умолчанию — {@link documentTheme} на документе окружения с маркером
   * из `attribute` и `colorScheme`; `null` — DOM не трогать.
   */
  target?: ThemeTarget | null;
  /**
   * Маркер тёмной темы на корне: `'class'` — класс `dark`, `'data-theme'` — атрибут. Его ставят
   * цель по умолчанию и {@link Theme.inlineScript}. С явной `target` задайте тот же маркер, что у
   * неё: иначе скрипт против мигания поставит другой. По умолчанию `'class'`.
   */
  attribute?: 'class' | 'data-theme';
  /**
   * Ставить `color-scheme`: так делают цель по умолчанию и {@link Theme.inlineScript}. По умолчанию
   * `true`.
   */
  colorScheme?: boolean;
  /**
   * Где помнить выбор пользователя. Не задано — хранилище окружения приложения; вне приложения
   * его нет, и выбор живёт до перезагрузки. `null` — не помнить.
   */
  storage?: StorageAdapter | null;
  /** Ключ в хранилище. По умолчанию `'reformer.theme'`. */
  storageKey?: string;
}

/**
 * Уровень темы.
 *
 * @group Theme
 */
export interface Theme {
  /** Выбор пользователя. Непонятное значение в привязанном поле читается как `'system'`. */
  readonly preference: ReadonlySignal<ThemePreference>;
  /** Тема системы. До старта уровня (на сервере, до гидратации) — `'light'`. */
  readonly system: ReadonlySignal<ThemeKind>;
  /** Действующая тема: выбор пользователя, а при `'system'` — тема системы. */
  readonly resolved: ReadonlySignal<ThemeKind>;
  /** Выбрать тему или «как в системе». */
  set(preference: ThemePreference): void;
  /** Переключить действующую тему на противоположную (выбор становится явным). */
  toggle(): void;
  /**
   * Код скрипта против мигания для `<head>` (без тега `<script>`): до первой отрисовки ставит на
   * `<html>` маркер действующей темы — сохранённый выбор, а без него выбор уровня на момент
   * вызова; «как в системе» — по `prefers-color-scheme`. Ключ хранилища, маркер и `color-scheme` —
   * из опций уровня; в приложении со `storageKey` ключ — с его префиксом (`shop:reformer.theme`),
   * как его пишет уровень. Безопасен для вставки в `<script>`: `</script>` в ключе экранирован.
   *
   * @param options - Где скрипт читает сохранённый выбор.
   * @returns Код скрипта.
   */
  inlineScript(options?: ThemeScriptOptions): string;
  /** Снять подписки (система, хранилище) и перестать применять тему. Маркер с корня не снимается. */
  dispose(): void;
}

/** Сохранённое или привязанное значение — выбор темы; иначе `undefined`. */
const parsePreference = (value: unknown): ThemePreference | undefined =>
  isThemePreference(value) ? value : undefined;

/**
 * Определение уровня темы для приложения (`@reformer/core/app`); вне приложения —
 * {@link createTheme}.
 *
 * `setup` только объявляет: выбор (поле модели или свой сигнал), системную тему (до старта —
 * `'light'`), действующую тему и команды `set`, `toggle`. На старте (`ctx.onStart`, только клиент)
 * уровень восстанавливает выбор из хранилища командой `restore`, подписывается на системную тему
 * и применяет действующую тему к документу. Свой сигнал выбора уходит в снимок приложения под
 * именем `preference`; привязанное поле — нет, его источник — модель.
 *
 * @example
 * ```typescript
 * import { createLevel } from '@reformer/core/app';
 * import { themeLevel } from '@reformer/core/theme';
 *
 * // Сервер: setup без старта — ни matchMedia, ни хранилища, ни документа.
 * const theme = createLevel(themeLevel({ initial: 'dark' }), { env: { ssr: true } });
 * theme.resolved.value; // 'dark'
 * const head = `<script>${theme.inlineScript()}</script>`;
 * theme.dispose();
 * ```
 *
 * @group Theme
 */
export const themeLevel = defineLevel({
  id: 'reformer/theme@1',
  singleton: true,
  setup(ctx, options: ThemeOptions): Omit<Theme, 'dispose'> {
    // Непонятное значение в привязанном поле — «как в системе»; initial — только без привязки.
    const choice = ctx.bind<ThemePreference>(
      options.preference,
      options.preference ? 'system' : (options.initial ?? 'system'),
      { parse: parsePreference }
    );
    ctx.state('preference', choice.write, { parse: parsePreference });
    const storageKey = options.storageKey ?? 'reformer.theme';
    // Объявлено до цели: на старте к документу сразу применяется восстановленный выбор.
    persistSignal(ctx, choice.write, storageKey, parsePreference, { storage: options.storage });

    const system = ctx.owned<ThemeKind>('light');
    ctx.onStart(() => {
      const source = ctx.adapter(options.system, mediaQuerySystemTheme);
      if (!source) return;
      const read = (): void => system.set(source.current());
      read();
      return source.subscribe(read);
    });

    const preference = choice.view;
    const resolved = computed<ThemeKind>(() =>
      preference.value === 'system' ? system.view.value : preference.value
    );
    ctx.target(
      options.target,
      () => resolved.value,
      () => {
        // Документ окружения, а не глобальный: в приложении его задаёт env (Shadow DOM, тесты).
        const root = ctx.env.document?.documentElement;
        return root
          ? documentTheme({ root, attribute: options.attribute, colorScheme: options.colorScheme })
          : null;
      }
    );

    return {
      preference,
      system: system.view,
      resolved,
      set: ctx.command('set', (next: ThemePreference): void => {
        choice.write.value = next;
      }),
      toggle: ctx.command('toggle', (): void => {
        choice.write.value = resolved.peek() === 'dark' ? 'light' : 'dark';
      }),
      inlineScript(scriptOptions = {}) {
        // По умолчанию скрипт читает хранилище, только если уровень помнит выбор: иначе скрипт
        // поставил бы сохранённую когда-то тему, а уровень на старте — свою. Ключ — в исходном
        // хранилище страницы: у хранилища приложения со storageKey — с префиксом, как его пишет
        // уровень (`shop:reformer.theme`).
        const storage = options.storage !== undefined ? options.storage : ctx.env.storage;
        return themeScript({
          key: storage ? rootStorageKey(storage, storageKey) : storageKey,
          storage:
            scriptOptions.storage !== undefined ? scriptOptions.storage : storage && 'localStorage',
          fallback: preference.peek(),
          attribute: options.attribute ?? 'class',
          colorScheme: options.colorScheme ?? true,
        });
      },
    };
  },
});

/**
 * Создать уровень темы вне приложения: собирается и сразу стартует.
 *
 * Действующая тема — `computed` из выбора пользователя и темы системы; каждая её смена
 * применяется к цели (по умолчанию — класс `dark` на `<html>`, как ждут стили `@reformer/ui-kit`).
 * Уровень принадлежит текущей области (`createStore`) и снимается вместе с ней. В приложении тот
 * же уровень подключается определением {@link themeLevel}.
 *
 * @param options - См. {@link ThemeOptions}.
 * @returns Уровень темы.
 *
 * @example Тема из настроек приложения
 * ```typescript
 * import { createModel, createStore } from '@reformer/core/model';
 * import { createTheme, webStorage } from '@reformer/core/theme';
 *
 * const app = createStore(() => {
 *   const model = createModel({ settings: { theme: 'system' as ThemePreference } });
 *   const theme = createTheme({ preference: model.$.settings.theme, storage: webStorage() });
 *   return { model, theme };
 * });
 *
 * app.model.settings.theme = 'dark'; // <html class="dark">
 * app.theme.toggle(); // 'light'
 * ```
 *
 * @group Theme
 */
export function createTheme(options: ThemeOptions = {}): Theme {
  return createLevel(themeLevel(options));
}
