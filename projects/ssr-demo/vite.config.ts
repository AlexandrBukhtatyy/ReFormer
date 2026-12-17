/**
 * Конфиг Vite демо SSR. Сервер (`server.ts`) поднимает Vite в режиме middleware для одного
 * фреймворка: `ssrDemoConfig('react')` или `ssrDemoConfig('vue')`. Конфиг по умолчанию — для
 * обоих сразу: его читают проверка типов и редактор.
 */
import react from '@vitejs/plugin-react';
import { defineConfig, type UserConfig } from 'vite';

/** Фреймворк страницы. */
export type Framework = 'react' | 'vue';

/** Порты серверов разработки: React и Vue — каждый на своём, у обоих сайт от корня. */
export const PORTS: Readonly<Record<Framework, number>> = { react: 4491, vue: 4492 };

/** Входы фреймворков: серверный грузит Vite (`ssrLoadModule`), клиентский — браузер. */
export const ENTRIES: Readonly<Record<Framework, { server: string; client: string }>> = {
  react: { server: '/src/react/entry-server.tsx', client: '/src/react/entry-client.tsx' },
  vue: { server: '/src/vue/entry-server.ts', client: '/src/vue/entry-client.ts' },
};

/**
 * Заглушка CSP-`nonce` в HTML, который собирает Vite (`html.cspNonce`): Vite ставит её на свои
 * теги (клиент разработки, преамбула React Refresh) и в `<meta property="csp-nonce">`, а сервер
 * на каждый запрос меняет её на свой `nonce`.
 */
export const NONCE_PLACEHOLDER = '__SSR_DEMO_NONCE__';

/** Зависимости клиента — оптимизируются при запуске, а не по первому запросу страницы. */
const CLIENT_DEPS: Readonly<Record<Framework, readonly string[]>> = {
  react: ['react', 'react-dom', 'react-dom/client', 'react/jsx-dev-runtime'],
  vue: ['vue'],
};

/**
 * Конфиг Vite для страниц фреймворка.
 *
 * @param framework - Фреймворк сервера; `all` — оба (проверка типов, тесты).
 * @returns Конфиг Vite.
 */
export function ssrDemoConfig(framework: Framework | 'all'): UserConfig {
  const frameworks: readonly Framework[] = framework === 'all' ? ['react', 'vue'] : [framework];
  return {
    // Компоненты Vue — `defineComponent` и `h()` в TS: плагин Vue не нужен. Плагин React — только
    // для каталога React: преамбула Refresh на странице Vue была бы лишней.
    plugins: frameworks.includes('react') ? [react({ include: /\/src\/react\/.*\.tsx?$/ })] : [],
    appType: 'custom',
    // Свой кэш зависимостей у каждого сервера: оба работают разом, и оптимизация одного сделала
    // бы устаревшими зависимости другого (ответ 504 «Outdated Optimize Dep»).
    cacheDir: `node_modules/.vite/${framework}`,
    html: { cspNonce: NONCE_PLACEHOLDER },
    // Флаги сборки Vue, которые обычно задаёт его плагин.
    define: {
      __VUE_OPTIONS_API__: 'true',
      __VUE_PROD_DEVTOOLS__: 'false',
      __VUE_PROD_HYDRATION_MISMATCH_DETAILS__: 'false',
    },
    resolve: {
      // Одна копия на всё дерево при ссылках воркспейса: вторая копия React или Vue рвёт
      // контекст, вторая копия сигналов — подписки ядра.
      dedupe: ['react', 'react-dom', 'vue', '@preact/signals-core'],
    },
    optimizeDeps: {
      // Своего index.html у Vite нет (HTML собирает сервер): входы для поиска зависимостей —
      // явно. Иначе новая зависимость нашлась бы на первой странице, и Vite перезагрузил бы её.
      entries: frameworks.map((name) => `.${ENTRIES[name].client}`),
      include: ['@preact/signals-core', ...frameworks.flatMap((name) => CLIENT_DEPS[name])],
    },
  };
}

export default defineConfig(ssrDemoConfig('all'));
