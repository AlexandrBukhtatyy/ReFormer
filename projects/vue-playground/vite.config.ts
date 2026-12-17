import { defineConfig, type Connect, type Plugin } from 'vite';
import { resolve } from 'node:path';

/**
 * Страница демо приложения (`/cross/app/`) ведёт адреса историей браузера под своей базой:
 * `/cross/app/users`, `/cross/app/users/7`. На такие адреса сервер отдаёт её HTML, как сервер
 * приложения — на любой путь своей страницы; иначе Vite искал бы `cross/app/users/index.html` и
 * отдал бы корневую страницу playground'а. Файлов с расширением под базой нет — правило их не
 * трогает.
 */
function crossAppFallback(): Plugin {
  const rewrite: Connect.NextHandleFunction = (request, _response, next) => {
    const path = request.url?.split('?')[0] ?? '';
    if (path.startsWith('/cross/app/') && !path.slice('/cross/app/'.length).includes('.')) {
      request.url = '/cross/app/index.html';
    }
    next();
  };
  return {
    name: 'cross-app-fallback',
    configureServer: (server) => void server.middlewares.use(rewrite),
    configurePreviewServer: (server) => void server.middlewares.use(rewrite),
  };
}

// Компоненты здесь — `defineComponent` и `h()` в чистом TS, без SFC: плагин Vue не нужен. Флаги
// сборки Vue, которые обычно задаёт плагин, объявлены явно.
export default defineConfig({
  plugins: [crossAppFallback()],
  define: {
    __VUE_OPTIONS_API__: 'true',
    __VUE_PROD_DEVTOOLS__: 'false',
    __VUE_PROD_HYDRATION_MISMATCH_DETAILS__: 'false',
  },
  resolve: {
    // Одна копия на всё дерево при workspace-линке: вторая копия Vue рвёт `provide` / `inject` и
    // реактивность, вторая копия сигналов — `instanceof Signal` и подписки ядра.
    dedupe: ['vue', '@preact/signals-core'],
  },
  build: {
    rollupOptions: {
      input: {
        index: resolve(__dirname, 'index.html'),
        registration: resolve(__dirname, 'cross/registration/index.html'),
        credit: resolve(__dirname, 'cross/credit/index.html'),
        app: resolve(__dirname, 'cross/app/index.html'),
      },
    },
  },
});
