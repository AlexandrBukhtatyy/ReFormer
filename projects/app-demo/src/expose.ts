/**
 * Приложение страницы для e2e: `window.__app`. Сценарии e2e ждут покоя приложения —
 * `await window.__app.settled()` — и читают его состояние, не зная фреймворка хоста.
 */
import type { DemoApp } from './app';

declare global {
  interface Window {
    /** Приложение демо на странице хоста (`exposeApp`). */
    __app?: DemoApp;
  }
}

/**
 * Опубликовать приложение страницы в `window.__app`.
 *
 * @param app - Приложение демо.
 * @returns Снятие публикации (если там всё ещё это приложение).
 */
export function exposeApp(app: DemoApp): () => void {
  const target = globalThis as { __app?: DemoApp };
  target.__app = app;
  return () => {
    if (target.__app === app) delete target.__app;
  };
}
