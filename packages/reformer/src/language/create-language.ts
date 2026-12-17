/**
 * Уровень языка над моделью: запрошенный и показанный язык, локаль и перевод — сигналами.
 *
 * Загрузку не дублирует: внутри — `createLocaleStore` из `@reformer/core/i18n` (прежний язык на
 * экране, пока новый грузится; применяется только последний запрос; кэш загрузчика).
 *
 * Уровень собран на наборе уровня (`defineLevel`): `setup` чистый — объявляет сигналы и команды,
 * но не пишет в привязанное поле, не читает хранилище и `navigator`, не трогает документ и не
 * грузит словарь. Начальный язык (хранилище, язык браузера) выбирается в `onStart`, первая загрузка
 * идёт в `onLoad` — и на сервере, и на клиенте.
 *
 * @module language/create-language
 */

import {
  batch,
  computed,
  signal,
  untracked,
  type ReadonlySignal,
  type Signal,
} from '@preact/signals-core';
import { watchField } from '../model/behaviors-value';
import { getCurrentScope, type Scope } from '../model/scope';
import { signalFrom } from '../model/signal-from';
import { createLocaleStore, type LocaleLoad } from '../i18n/locale-store';
import { createI18n, type I18nHandle } from '../i18n/translator';
import { DEFAULT_LOCALE, hasOwn, type FormLocale, type Messages } from '../i18n/locale';
import type { MessageValues } from '../i18n/message-format';
import type { AsyncStatus } from '../resource/machine';
import { createLevel, defineLevel } from '../levels/define-level';
import { persistSignal } from '../levels/persist-signal';
import type { StorageAdapter } from '../levels/storage';
import {
  browserLanguage,
  documentLang,
  textDirection,
  type LanguageTarget,
  type TextDirection,
} from './adapters';
import { LanguageToken } from './token';
import { canReadNodeEnvironment } from '../runtime-environment';

/**
 * Настройки {@link createLanguage}.
 *
 * @group Language
 */
export interface LanguageOptions {
  /** Загрузчик локалей — `createLocaleLoader([...])` из `@reformer/core/i18n`. */
  load: LocaleLoad;
  /**
   * Поле модели с языком (`app.$.settings.lang`): форма настроек над этим полем переключает язык.
   * Без привязки уровень заводит свой сигнал.
   */
  lang?: Signal<string>;
  /** Язык на старте, если его не дали хранилище и привязка. */
  initial?: string;
  /** Язык, если ничего не подошло. По умолчанию `'en'`. */
  fallback?: string;
  /**
   * Языки приложения. Сохранённый, привязанный и определённый язык вне списка пропускается.
   * `set` языка вне списка отклоняется, а запись такого языка в привязанное поле язык не меняет
   * (в режиме разработки — предупреждение). `fallback` принимается всегда.
   */
  supported?: readonly string[];
  /** Определение языка пользователя. По умолчанию {@link browserLanguage}; `null` — не определять. */
  detect?: (() => string | undefined) | null;
  /**
   * Где помнить выбор. Сохраняется язык, который загрузился: неудачный не переживёт перезагрузку.
   * Не задано — хранилище окружения приложения (вне приложения его нет); `null` — не помнить.
   */
  storage?: StorageAdapter | null;
  /** Ключ в хранилище. По умолчанию `'reformer.lang'`. */
  storageKey?: string;
  /**
   * Куда применять язык. По умолчанию {@link documentLang} документа окружения; `null` — DOM не
   * трогать. Атрибуты ставятся, когда загрузилась первая локаль: до этого на корне остаётся язык,
   * с которым страницу отдал сервер.
   */
  document?: LanguageTarget | null;
  /** Отказ загрузки языка, который всё ещё запрошен. */
  onError?: (error: unknown, lang: string) => void;
}

/**
 * Уровень языка.
 *
 * @group Language
 */
export interface Language {
  /** Запрошенный язык. Пока он грузится, на экране прежний. */
  readonly lang: ReadonlySignal<string>;
  /** Код языка на экране (код показанной локали). */
  readonly code: ReadonlySignal<string>;
  /** Показанная локаль; `null` — ни одна ещё не загружена. */
  readonly locale: ReadonlySignal<FormLocale | null>;
  /** Перевод и форматирование показанного языка; до первой загрузки — встроенный английский. */
  readonly i18n: ReadonlySignal<I18nHandle>;
  /** Идёт загрузка запрошенного языка. */
  readonly pending: ReadonlySignal<boolean>;
  /** Ошибка последней загрузки; `undefined` — ошибки нет. */
  readonly error: ReadonlySignal<unknown>;
  /**
   * Состояние загрузки: `'loading'` — первой локали ещё нет, `'ready'` — локаль на экране (смена
   * языка идёт поверх неё: `pending`), `'error'` — последняя загрузка упала (прежняя локаль, если
   * была, остаётся на экране).
   */
  readonly status: ReadonlySignal<AsyncStatus>;
  /** Направление письма показанного языка. */
  readonly dir: ReadonlySignal<TextDirection>;
  /** Перевести ключ показанным языком. Внутри `computed` и эффектов — реактивно. */
  t(key: string, values?: MessageValues, defaultMessage?: string): string;
  /**
   * Запросить язык. Промис выполняется, когда язык показан или вытеснен новым запросом, и
   * отклоняется ошибкой загрузки. Повтор языка, загрузка которого упала, — повторная попытка.
   * Внутри `batch` промис так же ждёт загрузки; если поле в том же `batch` переписали, язык
   * следует за полем, а промис выполняется как вытесненный. Язык вне `supported` не
   * запрашивается: промис отклоняется `RangeError`, поле и язык на экране не меняются. После
   * {@link Language.dispose} ничего не меняет и выполняется сразу.
   */
  set(lang: string): Promise<void>;
  /** Повторить упавшую загрузку. После {@link Language.dispose} ничего не делает. */
  retry(): void;
  /**
   * Добавить словари поверх загруженной локали: ключи микрофронтенда, плагина, ленивой страницы.
   * Добавленные ключи переводятся языком приложения и переключаются вместе с ним, без своей
   * загрузки. Ключ загруженной локали главнее добавленного, из добавленных главнее поздний.
   *
   * Ограничения:
   * - словари синхронные: микрофронтенд держит в бандле словари всех своих языков, ленивой
   *   подгрузки словаря по языку нет (её даёт загрузчик хоста — `createLocaleLoader`);
   * - до первой загруженной локали добавленные ключи не применяются, даже для встроенного
   *   английского: `t` откатывается на `defaultMessage`, а без него — на ключ;
   * - `extend` — команда уровня (её видит трассировка), а возвращённая функция снятия — нет.
   *
   * @param messages - Код языка → словарь. Для показанного языка берётся словарь по его коду, а
   *   если такого нет — по основной части кода (`ru-RU` → `ru`).
   * @returns Убрать добавленные словари (размонтирование микрофронтенда).
   *
   * @example
   * ```typescript
   * const remove = language.extend({
   *   ru: { 'billing.title': 'Счета' },
   *   en: { 'billing.title': 'Invoices' },
   * });
   * language.t('billing.title'); // 'Счета'
   * remove();
   * ```
   */
  extend(messages: Readonly<Record<string, Messages>>): () => void;
  /**
   * Перестать следить за привязкой и хранилищем; `set` и `retry` после этого ничего не
   * запрашивают, идущая загрузка отменяется. Атрибуты документа не снимаются.
   */
  dispose(): void;
}

/**
 * Определение уровня языка для приложения и зависимостей других уровней. Вне приложения —
 * {@link createLanguage}, это то же самое.
 *
 * - `setup` объявляет сигналы и команды и не трогает платформу: на сервере уровень сразу грузит
 *   язык из привязанного поля, `initial` или `fallback`.
 * - На клиенте при старте язык уточняется: хранилище, затем привязанное поле или снимок сервера,
 *   `initial`, язык браузера, `fallback`. Язык из снимка или `set` до старта — выбор, даже равный
 *   `fallback`: язык браузера его не перебивает. Выбор записывается в поле командой `initial`, язык
 *   из хранилища — командой `restore`.
 * - Повторный старт (все потребители размонтированы и смонтированы снова) перечитывает хранилище —
 *   правку из другой вкладки, пока уровень стоял. Смену языка, которая ещё грузится, прежний
 *   сохранённый язык не перебивает.
 * - Первая загрузка — после старта: грузится уже уточнённый язык, без лишнего запроса.
 * - `<html lang dir>` ставится, только когда пришёл словарь: язык, с которым страницу отдал
 *   сервер, до этого не перезаписывается.
 * - В снимок попадает запрошенный язык своего сигнала; язык в поле модели берётся из модели.
 * - Команды: `set`, `retry`, `extend`, `initial` (начальный язык), `restore` (из хранилища).
 * - Ключ — ключ {@link LanguageToken}: зависимость по токену находит этот уровень, а код уровня
 *   в бандл зависимого уровня не попадает.
 *
 * @example
 * ```typescript
 * import { computed } from '@reformer/core/signals';
 * import { createLevel, defineLevel } from '@reformer/core/app';
 * import { LanguageToken, languageLevel } from '@reformer/core/language';
 *
 * // Уровень, который говорит языком приложения: зависимость — токен уровня языка.
 * const greetingLevel = defineLevel({
 *   id: 'acme/greeting@1',
 *   deps: { language: LanguageToken },
 *   setup: (ctx) => ({ text: computed(() => ctx.deps.language.t('greeting')) }),
 * });
 *
 * // Вне приложения лицо зависимости передаётся по имени.
 * const language = createLevel(languageLevel({ load, supported: ['ru', 'en'] }));
 * const greeting = createLevel(greetingLevel(), { deps: { language } });
 * ```
 *
 * @group Language
 */
export const languageLevel = defineLevel({
  id: LanguageToken.id,
  singleton: true,
  setup(ctx, options: LanguageOptions): Omit<Language, 'dispose'> {
    const fallback = options.fallback ?? 'en';
    const { supported } = options;
    const usable = (code: unknown): code is string =>
      typeof code === 'string' && code !== '' && (!supported || supported.includes(code));
    /** Язык, который можно запросить: из `supported` или `fallback` — его уровень показывает и сам. */
    const accepted = (code: unknown): code is string => code === fallback || usable(code);

    // Язык без платформы: поле модели, `initial` или `fallback`. Хранилище и язык браузера — при
    // старте: сервер их не видит, и setup на нём должен дать тот же язык, что на клиенте до старта.
    const start = [options.lang?.peek(), options.initial].find(usable) ?? fallback;
    const lang = ctx.bind(options.lang, start);
    /**
     * Свой сигнал получил язык из снимка сервера или `set`: язык браузера при старте его не
     * перебивает, даже если он равен языку старта (сервер явно выбрал `fallback`).
     */
    let given = false;
    // Свой сигнал — в снимок: клиент начинает с языка, который выбрал сервер.
    ctx.state('lang', lang.write, {
      parse(raw) {
        if (!accepted(raw)) return undefined;
        given = true;
        return raw;
      },
    });
    /** Язык для загрузки: запрошенный, а вместо языка вне `supported` в поле — язык старта. */
    const requestable = (): string => {
      const requested = lang.write.peek();
      return accepted(requested) ? requested : start;
    };

    const store = createLocaleStore(options.load, requestable(), {
      onError: options.onError,
    });
    // До подписки ниже: при снятии она снимается первой, и лицо остаётся как было, а последнее
    // уведомление хранилища получают только ждущие загрузки.
    ctx.onDispose(() => store.dispose());
    const state = signalFrom(store.getState, store.subscribe);

    /** Промис конца загрузки: язык показан или упал; без загрузки — `undefined`. */
    const whenIdle = (): Promise<void> | undefined =>
      store.getState().pending && !ctx.scope.disposed
        ? new Promise<void>((resolve) => {
            const stop = store.subscribe(() => {
              if (!store.getState().pending) {
                stop();
                resolve();
              }
            });
          })
        : undefined;

    const extensions = signal<readonly { readonly messages: Readonly<Record<string, Messages>> }[]>(
      []
    );
    const locale = computed(() => {
      const base = state.value.locale;
      const added = extensions.value;
      if (base === null || added.length === 0) return base;
      const primary = base.code.split('-')[0]!;
      let messages: Messages = {};
      for (const { messages: table } of added) {
        const pick = (key: string) => (hasOwn(table, key) ? table[key] : undefined);
        messages = { ...messages, ...(pick(base.code) ?? pick(primary)) };
      }
      return { ...base, messages: { ...messages, ...base.messages } };
    });
    const code = computed(() => state.value.locale?.code ?? DEFAULT_LOCALE.code);
    const i18n = computed(() => createI18n(locale.value ?? DEFAULT_LOCALE));
    const dir = computed(() => textDirection(code.value));
    const pending = computed(() => state.value.pending);
    const error = computed(() => state.value.error);
    const status = computed<AsyncStatus>(() => {
      const s = state.value;
      return s.error !== undefined ? 'error' : s.locale !== null ? 'ready' : 'loading';
    });
    // Сохраняется загрузившийся язык: язык, загрузка которого упала, не переживёт перезагрузку.
    const loaded = computed(() => {
      const s = state.value;
      return !s.pending && s.error === undefined && s.locale !== null ? s.lang : null;
    });

    // Выбор начального языка — своя команда: в трассе её не спутать с `restore` из хранилища.
    const choose = ctx.command('initial', (next: string) => {
      lang.write.value = next;
    });
    let started = false;
    // Начальный язык — один раз за жизнь уровня: перезапуск (StrictMode) не перебивает выбор,
    // сделанный после первого старта. Хранилище читает persistSignal ниже, и его язык главнее.
    ctx.onStart(() => {
      if (started) return;
      const current = lang.write.peek();
      // Язык уже выбран: значение поля из supported, а у своего сигнала — снимок или `set`.
      const chosen = (lang.bound ? usable(current) : given)
        ? current
        : ([options.initial].find(usable) ??
          [ctx.adapter(options.detect, () => browserLanguage({ supported }))?.()].find(usable) ??
          fallback);
      if (chosen !== current) choose(chosen);
      started = true;
    });
    // В хранилище — язык, который загрузился последним, то есть показанный. Пока идёт смена языка,
    // такое значение — прежний выбор, а не правка снаружи: повторный старт уровня перечитывает
    // хранилище (правку из другой вкладки, пока уровень стоял, нужно подхватить), и прежний язык
    // перебил бы запрос, который ещё грузится.
    persistSignal(
      ctx,
      lang.write,
      options.storageKey ?? 'reformer.lang',
      (raw) => {
        const shown = store.getState();
        return usable(raw) && !(shown.pending && raw === shown.locale?.code) ? raw : undefined;
      },
      { storage: options.storage, source: loaded }
    );
    // Документ — только с пришедшей локалью: до неё на корне язык, с которым страницу отдал сервер.
    ctx.target(
      toTarget(options.document),
      () => (state.value.locale === null ? null : ([code.value, dir.value] as const)),
      () => toTarget(ctx.env.document ? documentLang(ctx.env.document.documentElement) : null)
    );

    ctx.onLoad(() => {
      untracked(() => store.setLang(requestable()));
      // Запрошенный язык следует за полем: сверяется и смена поля, и смена запроса. `set`
      // запрашивает язык сразу; если в том же внешнем `batch` поле вернули к прежнему значению,
      // реакция на одно поле к концу batch не сработала бы (значение то же), и висел бы запрос,
      // которого в поле нет. Язык вне `supported` не запрашивается: на сервере код языка может
      // прийти из запроса, и каждый чужой код раздувал бы кэши загрузчика и форматтеров.
      (getCurrentScope() as Scope).effect(() => {
        const requested = lang.write.value;
        if (accepted(requested) && requested !== state.value.lang) {
          untracked(() => store.setLang(requested));
        }
      });
      watchField(lang.write, (requested) => {
        if (!accepted(requested)) warnUnsupported(requested);
      });
      ctx.settle(whenIdle);
      return whenIdle();
    });

    return {
      lang: lang.view,
      code,
      locale,
      i18n,
      pending,
      error,
      status,
      dir,
      t(key: string, values?: MessageValues, defaultMessage?: string): string {
        return i18n.value.t(key, values, defaultMessage);
      },
      set: ctx.command('set', (next: string): Promise<void> => {
        // После снятия уровень ничего не запрашивает: показать загруженный язык уже некому.
        if (ctx.scope.disposed) return Promise.resolve();
        if (!accepted(next)) {
          return Promise.reject(
            new RangeError(`[@reformer/core/language] язык «${String(next)}» не входит в supported`)
          );
        }
        given = true;
        // Запрос уходит в хранилище сразу, а не через реакцию на поле: внутри внешнего `batch` она
        // отложена до его конца, и промис ниже принял бы прежний язык за вытеснение. Если поле в том
        // же batch перепишут, реакция в его конце выровняет запрос по полю. Язык, загрузка которого
        // упала, хранилище запрашивает заново само.
        batch(() => {
          lang.write.value = next;
          untracked(() => store.setLang(next));
        });
        return new Promise<void>((resolve, reject) => {
          const settle = (): boolean => {
            const s = store.getState();
            if (s.lang !== next)
              resolve(); // вытеснен новым запросом
            else if (s.pending) return false;
            else if (s.error !== undefined) reject(s.error);
            else resolve();
            return true;
          };
          if (settle()) return;
          const unsubscribe = store.subscribe(() => {
            if (settle()) unsubscribe();
          });
        });
      }),
      retry: ctx.command('retry', (): void => untracked(() => store.retry())),
      extend: ctx.command('extend', (messages: Readonly<Record<string, Messages>>) => {
        const entry = { messages };
        extensions.value = [...extensions.peek(), entry];
        return (): void => {
          extensions.value = extensions.peek().filter((added) => added !== entry);
        };
      }),
    };
  },
});

/**
 * Создать уровень языка.
 *
 * Начальный язык — первый подходящий из: хранилища, привязанного поля, `initial`, `detect()`,
 * иначе `fallback`; он записывается и в привязанное поле. Дальше каждая запись в поле (формой,
 * кодом, `set`) запрашивает язык, если он из `supported`, а показанный язык попадает на
 * `<html lang dir>` и в хранилище.
 *
 * Это {@link languageLevel} вне приложения: уровень собирается и сразу стартует. Он принадлежит
 * текущей области (`createStore`) и снимается вместе с ней. В React — провайдер
 * `I18nProvider({ language })` из `@reformer/core/react`: компоненты cdk и ui-kit говорят этим языком.
 *
 * @param options - См. {@link LanguageOptions}.
 * @returns Уровень языка.
 *
 * @example
 * ```typescript
 * import { createModel, createStore } from '@reformer/core/model';
 * import { createLocaleLoader } from '@reformer/core/i18n';
 * import { createLanguage, webStorage } from '@reformer/core/language';
 * import { loadKitLocale } from '@reformer/ui-kit/locale';
 *
 * const app = createStore(() => {
 *   const model = createModel({ settings: { lang: 'ru' } });
 *   const language = createLanguage({
 *     lang: model.$.settings.lang,
 *     load: createLocaleLoader([loadKitLocale]),
 *     supported: ['ru', 'en'],
 *     storage: webStorage(),
 *   });
 *   return { model, language };
 * });
 *
 * await app.language.set('en'); // словарь загружен, <html lang="en">
 * ```
 *
 * @group Language
 */
export function createLanguage(options: LanguageOptions): Language {
  return createLevel(languageLevel(options));
}

/** Цель уровня для `ctx.target`: значение — код и направление, `null` — локали ещё нет. */
interface ShownTarget {
  apply(value: readonly [string, TextDirection] | null): void;
}

/** Цель уровня из цели языка; `null` и `undefined` — как есть (выключена, по умолчанию). */
function toTarget(target: LanguageTarget | null): ShownTarget | null;
function toTarget(target: LanguageTarget | null | undefined): ShownTarget | null | undefined;
function toTarget(target: LanguageTarget | null | undefined): ShownTarget | null | undefined {
  return target && { apply: (value) => value && target.apply(value[0], value[1]) };
}

/** Запись языка вне `supported` в привязанное поле пропущена — в режиме разработки сказать об этом. */
function warnUnsupported(code: unknown): void {
  if (/* @__PURE__ */ canReadNodeEnvironment() && process.env.NODE_ENV !== 'production') {
    console.warn(
      `[@reformer/core/language] язык «${String(code)}» не входит в supported — запрос ` +
        'пропущен, на экране прежний язык.'
    );
  }
}
