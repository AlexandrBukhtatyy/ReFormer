/**
 * Токен и лицо уровня входа: статус, пользователь, сессия и запросы от имени пользователя.
 *
 * Уровень не знает протокола сервера: вход, обновление, выход и восстановление сессии делает
 * транспорт ({@link AuthTransport}), уровень отвечает за порядок — один общий `refresh` на все
 * запросы, обновление сессии заранее, повтор запроса после 401, синхронизацию вкладок.
 * Токены сессии по умолчанию живут только в памяти и в снимок SSR не попадают — туда уходит
 * пользователь.
 *
 * Здесь только контракт — лицо, типы и токен; другие уровни (права, маршрутизатор) берут вход
 * зависимостью по {@link AuthToken}, не вшивая код уровня.
 *
 * @module auth/token
 */

import type { ReadonlySignal } from '@preact/signals-core';
import { defineToken, type Token } from '../levels/token';

/**
 * Состояние входа.
 *
 * - `restoring` — сессия восстанавливается (`transport.restore`): вошёл ли пользователь, ещё не
 *   известно. Так начинается уровень без снимка: на клиенте — до конца восстановления при старте
 *   приложения, на сервере — до конца первой загрузки; без `transport.restore` — сразу
 *   `anonymous`. После гидратации статус даёт снимок ({@link AuthState}): `restoring` остаётся,
 *   только если снимок снят посреди восстановления на сервере;
 * - `anonymous` — никто не вошёл;
 * - `authenticating` — идёт вход (`login`);
 * - `authenticated` — пользователь вошёл;
 * - `refreshing` — сессия обновляется, пользователь по-прежнему вошёл.
 *
 * @group Auth
 */
export type AuthStatus =
  | 'restoring'
  | 'anonymous'
  | 'authenticating'
  | 'authenticated'
  | 'refreshing';

/**
 * Сессия: то, что транспорт выдал при входе. Свои поля сессии — расширением интерфейса.
 *
 * @group Auth
 */
export interface AuthSession {
  /** Токен доступа: `auth.fetch` ставит его в заголовок `Authorization: Bearer …`. */
  readonly accessToken?: string;
  /** Токен обновления — если обновление идёт не через cookie с `HttpOnly`. */
  readonly refreshToken?: string;
  /** Когда сессия истекает, мс с начала эпохи: уровень обновляет её заранее. */
  readonly expiresAt?: number;
}

/**
 * Ответ транспорта на вход, обновление и восстановление.
 *
 * @typeParam User - Пользователь.
 * @typeParam Session - Сессия.
 * @group Auth
 */
export interface AuthResult<User = unknown, Session extends AuthSession = AuthSession> {
  /** Сессия. */
  readonly session: Session;
  /** Пользователь, если сервер отдал его сразу; иначе уровень спросит `transport.user`. */
  readonly user?: User;
}

/**
 * Окружение вызова транспорта.
 *
 * @group Auth
 */
export interface AuthCall {
  /** Отмена: снятие уровня, вытеснение вызова новым. */
  readonly signal: AbortSignal;
  /** Сеть окружения приложения (`env.fetch`): на сервере — с cookie запроса. */
  readonly fetch: typeof fetch;
}

/**
 * Транспорт входа: протокол сервера. Обязателен только `login`.
 *
 * Вызовы получают {@link AuthCall}: сигнал отмены и сеть окружения. Отказ — отклонённый промис;
 * отменённый вызов уровень не учитывает.
 *
 * @typeParam User - Пользователь.
 * @typeParam Credentials - Данные входа: логин и пароль, код OAuth.
 * @typeParam Session - Сессия.
 *
 * @example
 * ```typescript
 * const transport: AuthTransport<User, { login: string; password: string }> = {
 *   async login(credentials, { fetch, signal }) {
 *     const response = await fetch('/api/login', {
 *       method: 'POST',
 *       body: JSON.stringify(credentials),
 *       signal,
 *     });
 *     if (!response.ok) throw new Error('login');
 *     return response.json();
 *   },
 * };
 * ```
 *
 * @group Auth
 */
export interface AuthTransport<
  User = unknown,
  Credentials = unknown,
  Session extends AuthSession = AuthSession,
> {
  /**
   * Войти.
   *
   * @param credentials - Данные входа.
   * @param call - Сигнал отмены и сеть.
   * @returns Сессия и, если есть, пользователь.
   */
  login(credentials: Credentials, call: AuthCall): PromiseLike<AuthResult<User, Session>>;
  /**
   * Обновить сессию. Без него сессия не обновляется: истёкшая или отклонённая сервером (401)
   * завершает вход. Любой отказ — и сетевой сбой — тоже завершает вход: что делать с сетевой
   * ошибкой, решает транспорт. Офлайн-приложение может дождаться сети и повторить запрос внутри
   * `refresh` (статус пока `refreshing`), а отклонять только отказ сервера.
   *
   * @param session - Текущая сессия.
   * @param call - Сигнал отмены и сеть.
   * @returns Новая сессия и, если есть, пользователь.
   */
  refresh?(session: Session, call: AuthCall): PromiseLike<AuthResult<User, Session>>;
  /**
   * Выйти на сервере. Отказ не мешает выйти в приложении.
   *
   * @param session - Сессия, из которой выходят; `null` — сессии в памяти нет, она только в cookie
   *   (после гидратации без `restore`, во время восстановления или входа).
   * @param call - Сигнал отмены и сеть.
   */
  logout?(session: Session | null, call: AuthCall): PromiseLike<void>;
  /**
   * Восстановить сессию при старте — например, по cookie с `HttpOnly`. На сервере идёт в первой
   * загрузке уровня (с cookie запроса), на клиенте — при старте.
   *
   * @param call - Сигнал отмены и сеть.
   * @returns Сессия или `null` — никто не вошёл.
   */
  restore?(call: AuthCall): PromiseLike<AuthResult<User, Session> | null>;
  /**
   * Пользователь по сессии — если вход, обновление или восстановление его не вернули.
   *
   * @param session - Сессия.
   * @param call - Сигнал отмены и сеть.
   * @returns Пользователь.
   */
  user?(session: Session, call: AuthCall): PromiseLike<User>;
}

/**
 * Лицо уровня входа.
 *
 * `user` и `session` — свои сигналы уровня. В снимок SSR попадают пользователь и признак входа
 * (статус: вошёл пользователь или нет): сессия (токены) остаётся там, где её получили. Признак
 * нужен отдельно от пользователя: транспорт может не отдавать пользователя, а вход при этом есть.
 * Привязать пользователя к полю модели можно только к полю, начатому с `null` (или помеченному
 * `nullable()`): в группу и массив модель `null` при выходе не примет, а в поле `opaque()`, начатое
 * с объекта, он попал бы мимо типа поля.
 *
 * После гидратации на клиенте пользователь — из снимка, `status` — `authenticated` или
 * `anonymous`, как на сервере, `session` — `null`. При старте уровень восстанавливает сессию
 * (`transport.restore`) и статус на `restoring` не меняет: разметка клиента совпадает с серверной,
 * а вошедший пользователь не мелькает анонимом. Снимок, снятый посреди восстановления на сервере
 * (`settled({ timeout })`), оставляет `restoring` до конца восстановления на клиенте. `ready` и
 * запросы `fetch` ждут конца этого восстановления; вернуло `null` или отказало — вход завершается
 * (`anonymous`). Без `transport.restore` сессии на клиенте нет: запросы идут без заголовка
 * `Authorization` (сессия в cookie), а `ready` выполняется сразу.
 *
 * @typeParam User - Пользователь.
 * @typeParam Credentials - Данные входа.
 * @typeParam Session - Сессия.
 * @typeParam E - Ошибка: чем отказал транспорт.
 * @group Auth
 */
export interface AuthState<
  User = unknown,
  Credentials = unknown,
  Session extends AuthSession = AuthSession,
  E = unknown,
> {
  /** Состояние входа. */
  readonly status: ReadonlySignal<AuthStatus>;
  /** Пользователь; `null` — никто не вошёл. */
  readonly user: ReadonlySignal<User | null>;
  /** Сессия; `null` — нет. Только в памяти: в снимок SSR не попадает. */
  readonly session: ReadonlySignal<Session | null>;
  /** Пользователь вошёл: статус `authenticated` или `refreshing`. */
  readonly isAuthenticated: ReadonlySignal<boolean>;
  /**
   * Ошибка последнего входа, обновления или восстановления — отказ транспорта; `null` — ошибки
   * нет. Соглашение уровней — `E | null`; при `E = unknown` (лицо токена) тип `null` не
   * показывает, но значение без ошибки — именно `null`, не `undefined`.
   */
  readonly error: ReadonlySignal<E | null>;
  /**
   * Идёт любая операция: восстановление, вход, обновление, выход. Отменённая (новым входом,
   * выходом, снятием уровня) не в счёт, даже если транспорт ещё не ответил.
   */
  readonly pending: ReadonlySignal<boolean>;
  /**
   * Состояние входа известно: восстановление сессии закончилось — успехом или нет — либо
   * отменено входом, выходом или снятием уровня (ответа транспорта `ready` тогда не ждёт). Не
   * отклоняется. Без `transport.restore` выполняется сразу; после гидратации — когда закончилось
   * восстановление сессии на клиенте. Его ждёт навигация к защищённым маршрутам.
   */
  readonly ready: Promise<void>;
  /**
   * Войти. Промис выполняется, когда пользователь вошёл, и отклоняется ошибкой транспорта (она
   * же — в `error`, а состояние входа возвращается к прежнему).
   *
   * @param credentials - Данные входа.
   */
  login(credentials: Credentials): Promise<void>;
  /**
   * Выйти: сессия и пользователь сбрасываются сразу, сервер оповещается транспортом, другие
   * вкладки — тоже выходят. Не отклоняется.
   */
  logout(): Promise<void>;
  /**
   * Обновить сессию. Одновременные вызовы (и 401 параллельных запросов `fetch`) делят одно
   * обновление. Не удалось — вход завершается (`anonymous`, ошибка в `error`).
   *
   * @returns `true` — сессия обновлена; `false` — обновить нечем или не удалось.
   */
  refresh(): Promise<boolean>;
  /**
   * Запрос от имени пользователя: сеть окружения с заголовком `Authorization` из сессии. Ответ
   * 401 — одно общее обновление сессии и один повтор; не обновилась — возвращается ответ 401.
   * Запрос, начатый во время восстановления сессии, ждёт его конца. Без сессии — запрос как есть.
   *
   * @param input - Адрес или запрос, как у `fetch`.
   * @param init - Настройки запроса, как у `fetch`.
   * @returns Ответ сервера.
   */
  fetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response>;
}

/**
 * Токен уровня входа: ключ `reformer/auth@1`, лицо — {@link AuthState}.
 *
 * @example
 * ```typescript
 * import { computed } from '@reformer/core/signals';
 * import { defineLevel, optional } from '@reformer/core/app';
 * import { AuthToken } from '@reformer/core/auth';
 *
 * const greetingLevel = defineLevel({
 *   id: 'acme/greeting@1',
 *   deps: { auth: optional(AuthToken) },
 *   setup: (ctx) => ({
 *     signedIn: computed(() => ctx.deps.auth?.isAuthenticated.value ?? false),
 *   }),
 * });
 * ```
 *
 * @group Auth
 */
export const AuthToken: Token<AuthState> =
  /* @__PURE__ */ defineToken<AuthState>('reformer/auth@1');
