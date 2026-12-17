/**
 * Приложение для тестов уровней ремоутов: своё приложение ремоута (те же уровни, что даёт хост) с
 * историей в памяти. Каждое собранное приложение снимается после теста.
 */
import { afterEach } from 'vitest';
import { memoryHistory, type HistoryAdapter } from '@reformer/core/router';
import type { RemoteName } from '../contract';
import { createStandaloneApp, type StandaloneApp } from '../standalone/app';

const apps: StandaloneApp[] = [];

afterEach(() => {
  for (const app of apps.splice(0)) app.dispose();
});

/**
 * Приложение по адресу, готовое к работе: язык загружен.
 *
 * @param remote - Ремоут: его раздел — маршрут приложения.
 * @param url - Начальный адрес истории в памяти.
 */
export async function makeApp(
  remote: RemoteName,
  url = '/'
): Promise<{ app: StandaloneApp; history: HistoryAdapter }> {
  const history = memoryHistory(url);
  const app = createStandaloneApp({ remote, history });
  apps.push(app);
  await app.settled();
  return { app, history };
}

/** Тексты уведомлений на экране. */
export const notices = (app: StandaloneApp): string[] =>
  app.notifications.items.value.map((notice) => notice.text);
