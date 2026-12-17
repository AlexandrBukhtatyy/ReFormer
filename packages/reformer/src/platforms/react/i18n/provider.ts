/**
 * Провайдер локализации.
 *
 * Три режима:
 * - `lang` + `load` — провайдер грузит локаль сам (основной путь);
 * - `language` — уровень языка `@reformer/core/language`: язык меняют сигналом, вне React;
 * - `locale` — готовый объект, синхронно (SSR, тесты, приложение со своей загрузкой).
 *
 * Файл без JSX намеренно: `react/jsx-runtime` не входит во внешние зависимости сборки ядра.
 *
 * @module platforms/react/i18n/provider
 */

import {
  createElement,
  Fragment,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactElement,
  type ReactNode,
} from 'react';
import { useSyncExternalStore } from 'use-sync-external-store/shim';
import { DEFAULT_LOCALE, createI18n, createLocaleStore } from '@reformer/core/i18n';
import type { FormLocale } from '../../../i18n/locale';
import type { LocaleLoad } from '../../../i18n/locale-store';
import type { Language } from '../../../language/create-language';
import { useComputed } from '../hooks/useComputed';
import {
  contextValue,
  createI18nSource,
  I18nContext,
  I18nSourceContext,
  type I18nContextValue,
} from './context';

/** На сервере эффектов нет, а `useLayoutEffect` там предупреждает: берём обычный. */
const useIsomorphicLayoutEffect = typeof window === 'undefined' ? useEffect : useLayoutEffect;

/**
 * Дети провайдера: значение контекста языка плюс стабильный источник для адресных подписчиков
 * (`useLocalized`). Источник узнаёт новую ручку до отрисовки кадра — поля с описателями `msg()`
 * перерисуются в том же кадре, что и остальные потребители языка.
 */
function provide(value: I18nContextValue, children: ReactNode): ReactElement {
  return createElement(
    I18nContext.Provider,
    { value },
    createElement(SourceProvider, { value }, children)
  );
}

function SourceProvider({
  value,
  children,
}: {
  value: I18nContextValue;
  children?: ReactNode;
}): ReactElement {
  const [source] = useState(() => createI18nSource(value));
  useIsomorphicLayoutEffect(() => {
    source.set(value);
  }, [source, value]);
  return createElement(I18nSourceContext.Provider, { value: source }, children);
}

/** Режим «готовая локаль». */
export interface I18nStaticProviderProps {
  /** Локаль. Смена объекта переключает язык сразу. */
  locale: FormLocale;
  children?: ReactNode;
}

/** Режим «провайдер грузит сам». */
export interface I18nLoadingProviderProps {
  /** Код языка. Смена кода запускает загрузку; до её конца на экране прежний язык. */
  lang: string;
  /**
   * Загрузчик локалей — обычно результат `createLocaleLoader`. Нужна СТАБИЛЬНАЯ ссылка (модульная
   * константа, `useMemo`): новый загрузчик — новое хранилище, и язык запрашивается у него заново.
   * На экране тем временем остаётся прежняя локаль, но инлайн-стрелка гоняла бы запрос на каждый
   * рендер родителя.
   */
  load: LocaleLoad;
  /**
   * Что показать, пока не загружена самая первая локаль. По умолчанию — ничего: иначе на кадр
   * мелькнул бы встроенный английский. Если локаль уже в кэше загрузчика (`load.preload(lang)`
   * до монтирования), первый рендер синхронный и `fallback` не показывается. Упала первая
   * загрузка — дети показываются на встроенном английском, ошибка — в `useI18n().error`,
   * повторить — `useI18n().retry()`.
   */
  fallback?: ReactNode;
  /** Отказ загрузки. Язык на экране при этом не меняется. */
  onError?: (error: unknown, lang: string) => void;
  children?: ReactNode;
}

/**
 * Режим «уровень языка»: язык живёт в уровне языка (`createLanguage` или `app.language`),
 * провайдер его только показывает.
 */
export interface I18nLanguageProviderProps {
  /**
   * Уровень языка: `createLanguage` из `@reformer/core/language` или лицо `app.language` приложения
   * `createApp` (у него нет `dispose` — уровнем владеет приложение). Язык меняют им самим или
   * полем модели, к которому он привязан, — перерисовки родителя для этого не нужно.
   */
  language: Omit<Language, 'dispose'>;
  /** Что показать, пока не загружена самая первая локаль. Как у режима `lang` + `load`. */
  fallback?: ReactNode;
  children?: ReactNode;
}

export type I18nProviderProps =
  | I18nStaticProviderProps
  | I18nLoadingProviderProps
  | I18nLanguageProviderProps;

function StaticProvider({ locale, children }: I18nStaticProviderProps): ReactElement {
  const value = useMemo(() => contextValue(createI18n(locale), false, undefined), [locale]);
  return provide(value, children);
}

function LoadingProvider({
  lang,
  load,
  fallback,
  onError,
  children,
}: I18nLoadingProviderProps): ReactElement | null {
  // Колбэк читается через ref: смена его идентичности не должна пересоздавать хранилище.
  const onErrorRef = useRef(onError);
  onErrorRef.current = onError;
  // Локаль на экране — её получает хранилище нового загрузчика, чтобы не вернуться к `fallback`.
  const shownRef = useRef<FormLocale | null>(null);
  // Дети уже показаны: дальше провайдер их не размонтирует, даже если локали всё ещё нет.
  const childrenShownRef = useRef(false);

  // Хранилище создаётся в рендере, но запрос при этом не уходит: начальное состояние берётся из
  // кэша загрузчика, а загрузку запускает эффект ниже. `lang` в зависимости не входит — язык
  // хранилищу сообщает тот же эффект.
  const store = useMemo(
    () =>
      createLocaleStore(load, lang, {
        onError: (error, code) => onErrorRef.current?.(error, code),
        previous: shownRef.current ?? undefined,
      }),
    [load]
  );

  useEffect(() => {
    store.setLang(lang);
  }, [store, lang]);

  const state = useSyncExternalStore(store.subscribe, store.getState, store.getState);
  const { locale, pending, error } = state;
  if (locale !== null) shownRef.current = locale;
  // Первая загрузка упала — показать детей на встроенном английском, а не держать `fallback`.
  const builtin = locale === null && (error !== undefined || childrenShownRef.current);

  const value = useMemo(
    () =>
      locale === null && !builtin
        ? null
        : contextValue(createI18n(locale ?? DEFAULT_LOCALE), pending, error, store.retry),
    [locale, builtin, pending, error, store]
  );

  if (value === null)
    return fallback === undefined ? null : createElement(Fragment, null, fallback);
  childrenShownRef.current = true;
  return provide(value, children);
}

function LanguageProvider({
  language,
  fallback,
  children,
}: I18nLanguageProviderProps): ReactElement | null {
  // Дети уже показаны: дальше провайдер их не размонтирует, даже если локали всё ещё нет
  // (повтор упавшей первой загрузки).
  const childrenShownRef = useRef(false);
  // Одна подписка на все поля уровня: значение пересобирается только при смене локали, загрузки
  // или ошибки. Упала первая загрузка — дети на встроенном английском, как в режиме `lang` + `load`.
  const state = useComputed(() => {
    const error = language.error.value;
    return {
      ready: language.locale.value !== null || error !== undefined,
      value: contextValue(language.i18n.value, language.pending.value, error, language.retry),
    };
  }, [language]);
  if (!state.ready && !childrenShownRef.current)
    return fallback === undefined ? null : createElement(Fragment, null, fallback);
  childrenShownRef.current = true;
  return provide(state.value, children);
}

/**
 * Провайдер локализации для подписей компонентов, ошибок валидации и авторских подписей формы.
 * Без провайдера компоненты говорят встроенным английским.
 *
 * При смене `lang` на экране остаётся прежний язык, пока новый не загрузится (`useI18n().pending`
 * — для индикатора). При быстром переключении применяется только последний запрос. Вложенный
 * провайдер заменяет локаль для своего поддерева целиком.
 *
 * @example Провайдер грузит локаль сам
 * ```tsx
 * const [lang, setLang] = useState('ru');
 *
 * <I18nProvider lang={lang} load={loadLocale}>
 *   <LangSwitch value={lang} onChange={setLang} />
 *   <CreditForm />
 * </I18nProvider>
 * ```
 *
 * @example Уровень языка — язык меняют вне React
 * ```tsx
 * import { createLanguage } from '@reformer/core/language';
 *
 * const language = createLanguage({ load: loadLocale, supported: ['ru', 'en'] });
 *
 * <I18nProvider language={language} fallback={<Spinner />}>
 *   <CreditForm />
 * </I18nProvider>;
 *
 * language.set('en'); // компоненты переключатся, когда словарь загрузится
 * ```
 *
 * @example Язык приложения `createApp`
 * ```tsx
 * const app = createApp({ levels: () => ({ language: languageLevel({ load: loadLocale }) }) });
 *
 * <AppProvider app={app}>
 *   <I18nProvider language={app.language}>
 *     <CreditForm />
 *   </I18nProvider>
 * </AppProvider>;
 * ```
 *
 * @example Готовая локаль — SSR и тесты
 * ```tsx
 * import { ru } from '@reformer/ui-kit/locale/ru';
 *
 * <I18nProvider locale={ru}><CreditForm /></I18nProvider>
 * ```
 */
export function I18nProvider(props: I18nProviderProps): ReactElement | null {
  if ('language' in props) return createElement(LanguageProvider, props);
  return 'locale' in props
    ? createElement(StaticProvider, props)
    : createElement(LoadingProvider, props);
}
