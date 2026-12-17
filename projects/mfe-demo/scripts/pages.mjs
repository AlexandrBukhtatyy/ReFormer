/**
 * Страницы ремоутов, запущенных отдельно: `dist/standalone/<ремоут>/index.html`.
 *
 * Страница — тот же import map, что у хоста, и модуль ремоута: его `standalone(element)` собирает
 * своё приложение ремоута и монтирует ремоут той же точкой, что вызывает хост. Адреса модулей — те
 * же, что `REMOTES` контракта (`contract/index.ts`): хост грузит ремоуты по ним же.
 */
import { importMapTag } from './runtime.mjs';

/** @type {Readonly<Record<string, string>>} Модули ремоутов на странице. */
export const REMOTE_MODULES = {
  billing: '/remotes/billing/billing.js',
  reports: '/remotes/reports/main.js',
};

/** Ремоуты, у которых есть страница отдельного запуска. */
export const STANDALONE_PAGES = Object.keys(REMOTE_MODULES);

/** Оболочка отдельного запуска: тёмная тема — класс dark на <html> от уровня темы приложения. */
const CSS = `
:root { --bg: #ffffff; --fg: #1b1d21; --line: #dde1e7; --card: #f6f7f9; --accent: #1f6feb; color-scheme: light; font-family: system-ui, -apple-system, 'Segoe UI', Roboto, sans-serif; }
html.dark { --bg: #111317; --fg: #e8eaed; --line: #2c3038; --card: #1a1d23; --accent: #6ea8ff; color-scheme: dark; }
body { margin: 0; background: var(--bg); color: var(--fg); }
button { font: inherit; border: 1px solid var(--line); background: var(--card); color: inherit; border-radius: 6px; padding: 4px 10px; cursor: pointer; }
button[aria-pressed='true'] { background: var(--accent); border-color: var(--accent); color: var(--bg); }
.standalone { max-width: 720px; margin: 0 auto; padding: 16px 24px 96px; display: flex; flex-direction: column; gap: 16px; }
.standalone-header { display: flex; flex-direction: column; gap: 8px; border-bottom: 1px solid var(--line); padding-bottom: 12px; }
.standalone-controls { display: flex; flex-wrap: wrap; align-items: center; gap: 6px 10px; }
.standalone-hint { margin: 0; opacity: 0.75; font-size: 0.875rem; }
.standalone-notices { position: fixed; right: 16px; bottom: 16px; width: 320px; margin: 0; padding: 0; list-style: none; display: flex; flex-direction: column; gap: 8px; }
.standalone-notices li { display: flex; gap: 8px; align-items: flex-start; padding: 10px 12px; border: 1px solid var(--line); border-radius: 8px; background: var(--card); }
.standalone-notices li span { flex: 1; }
`;

/**
 * HTML страницы отдельного запуска ремоута.
 *
 * @param {string} name - Ремоут: `billing` или `reports`.
 * @returns {string} Документ страницы.
 */
export function standalonePage(name) {
  const module = REMOTE_MODULES[name];
  if (!module) throw new Error(`mfe-demo: нет ремоута ${name}`);
  return `<!doctype html>
<html lang="ru">
  <head>
    ${importMapTag()}
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <title>Ремоут ${name} отдельно</title>
    <style>${CSS}</style>
  </head>
  <body>
    <div id="root"></div>
    <script type="module">
      import { standalone } from '${module}';
      await standalone(document.getElementById('root'));
    </script>
  </body>
</html>
`;
}
