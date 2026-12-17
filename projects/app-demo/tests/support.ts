/**
 * Сборка приложения демо для тестов: история и хранилище в памяти, вход без задержки, без
 * канала вкладок. Каждое собранное приложение снимается после теста.
 */
import { afterEach } from 'vitest';
import { memoryHistory, type HistoryAdapter } from '@reformer/core/router';
import { createDemoApp, memoryStorage, type DemoApp, type DemoAppOptions } from '../src';

const apps: DemoApp[] = [];

afterEach(() => {
  for (const app of apps.splice(0)) app.dispose();
});

/** Хранилище, в котором «сервер» уже помнит вход администратора. */
export const signedIn = (login = 'admin') => memoryStorage({ 'app-demo:session': { login } });

/**
 * Приложение демо по адресу.
 *
 * @param url - Начальный адрес истории в памяти.
 * @param options - Настройки поверх тестовых.
 */
export function makeApp(
  url = '/',
  options: DemoAppOptions = {}
): { app: DemoApp; history: HistoryAdapter } {
  const history = options.history ?? memoryHistory(url);
  const app = createDemoApp({
    storage: memoryStorage(),
    latency: 0,
    authChannel: null,
    ...options,
    history,
  });
  apps.push(app);
  return { app, history };
}

/** Имена на странице таблицы. */
export const names = (app: DemoApp): string[] => app.users.rows.value.map((row) => row.value.name);

/** Тексты уведомлений на экране. */
export const notices = (app: DemoApp): string[] =>
  app.notifications.items.value.map((notice) => notice.text);
