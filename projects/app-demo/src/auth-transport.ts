/**
 * Поддельный сервер входа: учётные записи `admin` и `viewer`, ответ с задержкой, «cookie сессии» —
 * ключ хранилища.
 *
 * Настоящий сервер держит сессию в cookie с `HttpOnly`, а `restore` по ней отдаёт пользователя.
 * Здесь ту же роль играет ключ хранилища окружения: вход его пишет, выход стирает, восстановление
 * читает. Поэтому вход переживает перезагрузку страницы, а на сервере (SSR) с хранилищем на cookie
 * запроса пользователь известен ещё до разметки. Токены уровень входа держит только в памяти.
 */
import type { Clock, StorageAdapter } from '@reformer/core/app';
import type { AuthSession, AuthTransport } from '@reformer/core/auth';
import { DEMO_ACCOUNTS, type DemoAccount, type DemoCredentials } from './data';

/** Сессия демо: токен доступа и имя вошедшего. */
export interface DemoSession extends AuthSession {
  readonly login: string;
}

/** Отказ входа: неверные имя или пароль. */
export class DemoAuthError extends Error {
  readonly code = 'INVALID_CREDENTIALS';

  constructor() {
    super('app-demo: неверный логин или пароль');
    this.name = 'DemoAuthError';
  }
}

/** Настройки поддельного сервера входа. */
export interface DemoAuthOptions {
  /** Где «сервер» помнит сессию; `null` — вход не переживает перезагрузку. */
  readonly storage: StorageAdapter | null;
  /** Ключ сессии в хранилище. */
  readonly key: string;
  /** Задержка ответа, мс. */
  readonly latency: number;
  /** Часы задержки; по умолчанию — таймеры среды. */
  readonly clock?: Clock;
}

/** Подождать `ms` мс; отмена — отклонение причиной сигнала. */
function wait(ms: number, signal: AbortSignal, clock: Clock | undefined): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal.aborted) {
      reject(signal.reason);
      return;
    }
    const onAbort = (): void => {
      cancel();
      reject(signal.reason);
    };
    const done = (): void => {
      signal.removeEventListener('abort', onAbort);
      resolve();
    };
    let cancel: () => void;
    if (clock) {
      cancel = clock.setTimeout(done, ms);
    } else {
      const timer = setTimeout(done, ms);
      cancel = () => clearTimeout(timer);
    }
    signal.addEventListener('abort', onAbort, { once: true });
  });
}

/** Учётная запись по имени для входа; чужие ключи (`constructor`) — не учётные записи. */
function accountOf(login: unknown): DemoAccount | undefined {
  return typeof login === 'string' && Object.hasOwn(DEMO_ACCOUNTS, login)
    ? DEMO_ACCOUNTS[login]!.account
    : undefined;
}

/** Ответ «сервера» для учётной записи. */
const resultFor = (account: DemoAccount) => ({
  session: { accessToken: `demo-token-${account.login}`, login: account.login },
  user: account,
});

/**
 * Транспорт уровня входа поверх поддельного сервера.
 *
 * @param options - Хранилище сессии, ключ, задержка и часы.
 * @returns Транспорт для `authLevel({ transport })`.
 */
export function demoAuthTransport(
  options: DemoAuthOptions
): AuthTransport<DemoAccount, DemoCredentials, DemoSession> {
  const { storage, key, latency, clock } = options;
  return {
    async login(credentials, { signal }) {
      await wait(latency, signal, clock);
      const entry = Object.hasOwn(DEMO_ACCOUNTS, credentials.login)
        ? DEMO_ACCOUNTS[credentials.login]
        : undefined;
      if (!entry || entry.password !== credentials.password) throw new DemoAuthError();
      await storage?.set(key, { login: entry.account.login });
      return resultFor(entry.account);
    },
    async restore({ signal }) {
      await wait(latency, signal, clock);
      const stored: unknown = await storage?.get(key);
      const account = accountOf((stored as { login?: unknown } | null | undefined)?.login);
      return account ? resultFor(account) : null;
    },
    async logout() {
      // Сессию «сервер» забывает сразу: перезагрузка после выхода не вернёт вход.
      if (storage?.remove) await storage.remove(key);
      else await storage?.set(key, undefined);
    },
  };
}
