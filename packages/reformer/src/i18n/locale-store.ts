/**
 * Хранилище активной локали для провайдера, который грузит язык сам.
 *
 * Вся логика загрузки собрана здесь и не знает про React: провайдер только подписывается на
 * состояние. Так поведение проверяется обычными юнит-тестами, без рендера.
 *
 * Правила:
 * - **прежний язык остаётся на экране**, пока новый не загрузится: `locale` меняется только на
 *   готовую локаль, а на время ожидания взводится `pending`;
 * - **применяется только последний запрос**: ответ для языка, с которого уже ушли, отбрасывается;
 * - **ошибка язык не меняет**: `locale` остаётся прежней, ошибка кладётся в `error`;
 * - **локаль из кэша загрузчика применяется синхронно** — без кадра ожидания;
 * - **отказ можно повторить**: {@link LocaleStore.retry} снова запрашивает тот же язык;
 * - **ненужный запрос отменяется**: загрузчик получает `AbortSignal`, который срабатывает, когда с
 *   языка ушли или хранилище сняли ({@link LocaleStore.dispose}).
 *
 * @module i18n/locale-store
 */

import type { FormLocale } from './locale';

/** Функция загрузки локали. `peek` — необязательный синхронный кэш (есть у `createLocaleLoader`). */
export interface LocaleLoad {
  /**
   * @param code - Код языка.
   * @param options - `signal` срабатывает, когда запрос больше не нужен: с языка ушли или хранилище
   *   сняли. Загрузчик может прервать по нему сетевой запрос; ответ такого запроса хранилище и так
   *   не применяет.
   */
  (code: string, options?: { readonly signal?: AbortSignal }): Promise<FormLocale>;
  peek?(code: string): FormLocale | undefined;
}

/** Состояние хранилища. Объект неизменяемый: новая ссылка — новое состояние. */
export interface LocaleStoreState {
  /** Запрошенный язык. Пока `pending`, может отличаться от языка `locale`. */
  readonly lang: string;
  /** Локаль, которая сейчас на экране; `null` — ни одна ещё не загружена. */
  readonly locale: FormLocale | null;
  /** Идёт загрузка запрошенного языка. */
  readonly pending: boolean;
  /** Ошибка последней загрузки; сбрасывается следующей удачной. */
  readonly error: unknown;
}

/** Хранилище активной локали. */
export interface LocaleStore {
  getState(): LocaleStoreState;
  subscribe(listener: () => void): () => void;
  /** Запросить язык. Повторный запрос того же языка, пока он грузится или уже показан, — no-op. */
  setLang(lang: string): void;
  /** Повторить запрос языка, загрузка которого упала. Без ошибки — no-op. */
  retry(): void;
  /**
   * Снять хранилище: идущий запрос отменяется (`signal` загрузчика), его поздний ответ и отказ уже
   * ничего не меняют — `onError` не вызывается. `setLang` и `retry` после снятия ничего не делают.
   * Если запрос шёл, последнее уведомление снимает `pending`: ждущим его больше нечего ждать.
   */
  dispose(): void;
}

/** Настройки хранилища. */
export interface LocaleStoreOptions {
  /** Вызывается при отказе загрузки языка, который всё ещё запрошен. */
  readonly onError?: (error: unknown, lang: string) => void;
  /**
   * Локаль, которая уже на экране (прежнее хранилище провайдера с другим загрузчиком). Пока новый
   * загрузчик не отдал язык, на экране остаётся она, а не «ничего не загружено».
   */
  readonly previous?: FormLocale;
}

/**
 * Создаёт хранилище. Загрузка при создании НЕ начинается: начальное состояние считается чисто —
 * из кэша загрузчика, если локаль там уже есть, — а запрос уходит на первый {@link LocaleStore.setLang}.
 * Это позволяет создавать хранилище прямо в рендере.
 *
 * @param load - Загрузчик локалей.
 * @param lang - Начальный язык.
 * @param options - См. {@link LocaleStoreOptions}.
 */
export function createLocaleStore(
  load: LocaleLoad,
  lang: string,
  options: LocaleStoreOptions = {}
): LocaleStore {
  const listeners = new Set<() => void>();
  const cached = load.peek?.(lang);
  let state: LocaleStoreState = {
    lang,
    locale: cached ?? options.previous ?? null,
    pending: cached === undefined,
    error: undefined,
  };
  /** Запрос в пути: язык и его отмена; `undefined` — запросов нет. */
  let inFlight: { readonly lang: string; readonly controller: AbortController } | undefined;
  /**
   * Язык, чья локаль сейчас на экране. Отдельно от `locale.code`: свой загрузчик вправе вернуть
   * локаль с другим кодом (`ru` на запрос `ru-RU`), и сравнение по коду перезагружало бы её.
   */
  let shown: string | null = cached === undefined ? null : lang;
  let disposed = false;

  const set = (next: LocaleStoreState): void => {
    state = next;
    for (const listener of [...listeners]) listener();
  };
  /** Отменить запрос в пути: его ответ больше не нужен. */
  const cancel = (): void => {
    inFlight?.controller.abort();
    inFlight = undefined;
  };

  return {
    getState: () => state,

    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },

    setLang(next) {
      if (disposed || inFlight?.lang === next) return;

      if (shown === next) {
        // Вернулись к языку, который на экране: идущий запрос другого языка больше не нужен.
        cancel();
        if (state.lang !== next || state.pending || state.error !== undefined) {
          set({ ...state, lang: next, pending: false, error: undefined });
        }
        return;
      }

      const ready = load.peek?.(next);
      if (ready !== undefined) {
        cancel();
        shown = next;
        set({ lang: next, locale: ready, pending: false, error: undefined });
        return;
      }

      request(next);
    },

    retry() {
      if (disposed || state.error === undefined || inFlight !== undefined) return;
      request(state.lang);
    },

    dispose() {
      if (disposed) return;
      disposed = true;
      const loading = inFlight !== undefined;
      cancel();
      if (loading) set({ ...state, pending: false });
      listeners.clear();
    },
  };

  function request(next: string): void {
    cancel();
    const own = (inFlight = { lang: next, controller: new AbortController() });
    set({ ...state, lang: next, pending: true, error: undefined });
    load(next, { signal: own.controller.signal }).then(
      (locale) => {
        if (inFlight !== own) return; // с этого языка ушли или хранилище сняли
        inFlight = undefined;
        shown = next;
        set({ lang: next, locale, pending: false, error: undefined });
      },
      (error: unknown) => {
        if (inFlight !== own) return;
        inFlight = undefined;
        set({ ...state, pending: false, error });
        options.onError?.(error, next);
      }
    );
  }
}
