/// <reference types="vitest" />
/// <reference types="vite/client" />

import { defineConfig, type Connect, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import path from 'path';
import tailwindcss from '@tailwindcss/vite';
import { mockServerPlugin } from './src/mocks/vite-plugin-mock-server';
import { swaggerUIPlugin } from './src/mocks/vite-plugin-swagger-ui';

// https://vite.dev/config/
const isStackBlitz = process.env.STACKBLITZ === 'true';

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

export default defineConfig({
  plugins: [
    react(),
    tailwindcss(),
    crossAppFallback(),
    // Swagger UI доступен по /api-docs
    swaggerUIPlugin(),
    // В режиме StackBlitz используем MSW middleware вместо Service Worker
    ...(isStackBlitz ? [mockServerPlugin()] : []),
  ],
  resolve: {
    // Дедупликация singleton-рантаймов при workspace-линке: одна копия React, Radix и
    // @preact/signals-core на всё дерево (иначе `instanceof Signal` / контекст Radix ломаются).
    dedupe: [
      'react',
      'react-dom',
      '@radix-ui/react-select',
      '@radix-ui/react-slot',
      '@preact/signals-core',
    ],
    alias: {
      // Исходники билдера: демо `debug/ui_builder` показывает ЕГО механизм компиляции
      // формы в браузере, и копия здесь разошлась бы с оригиналом на первой же правке.
      // Тот же приём, каким tsconfig уже включает исходники ui-kit.
      //
      // `@/shell` обязан стоять ВЫШЕ `@`: vite перебирает псевдонимы по порядку, а модули
      // билдера ходят друг к другу через собственный `@/…` — без этой записи первым совпал
      // бы `@` playground'а и увёл их в его src.
      '@/shell': path.resolve(__dirname, '../reformer-builder/src/shell'),
      // Помощники печати — в исходники тем же доводом. Данные формы (фикстура, мок, инспектор
      // модели) берутся из ядра домена ReFormer — оно живёт в каталоге плагинов проекта-образца
      // билдера: `@reformer-domain/core/…`.
      '@reformer/builder-toolkit': path.resolve(
        __dirname,
        '../../packages/reformer-builder-toolkit/src/index.ts'
      ),
      '@builder-src': path.resolve(__dirname, '../reformer-builder/src'),
      '@reformer-domain': path.resolve(
        __dirname,
        '../reformer-builder-playground/.ui_builder/plugins/reformer'
      ),
      '@': path.resolve(__dirname, './src'),
    },
  },
});
