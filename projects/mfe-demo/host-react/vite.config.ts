/**
 * Сборка хоста: `dist/index.html` с import map и бандл `dist/host/*`.
 *
 * React, мост `@reformer/core/react` и модуль приложения (`app-demo`) вшиты. Входы рантайма ядра и
 * `@preact/signals-core` — внешние (`runtimeExternals`, из `exports` ядра): страница разрешает их
 * import map в общий каталог `/vendor/`, тот же, что у ремоутов. Сервер разработки этой сборке не
 * нужен: проверка — на собранных бандлах (`npm run build`, `npm run serve`).
 */
import { resolve } from 'node:path';
import react from '@vitejs/plugin-react';
import { defineConfig, type Plugin } from 'vite';
import { importMap, runtimeExternals } from '../scripts/runtime.mjs';

/** import map — в `<head>` перед модулем хоста: до него страница не должна начать грузить модули. */
function importMapPlugin(): Plugin {
  return {
    name: 'mfe-import-map',
    transformIndexHtml: {
      order: 'pre',
      handler: () => [
        {
          tag: 'script',
          attrs: { type: 'importmap' },
          children: JSON.stringify(importMap(), null, 2),
          injectTo: 'head-prepend',
        },
      ],
    },
  };
}

export default defineConfig({
  root: __dirname,
  base: '/',
  plugins: [react(), importMapPlugin()],
  build: {
    outDir: resolve(__dirname, '../dist'),
    // Каталог dist очищает scripts/build.mjs: в нём же лежат ремоуты и общий каталог ядра.
    emptyOutDir: false,
    assetsDir: 'host',
    target: 'es2022',
    modulePreload: { polyfill: false },
    rollupOptions: {
      external: runtimeExternals(),
      onwarn(warning, warn) {
        // Мост /react импортирует из входов рантайма имена, которые хосту не понадобились: сборка
        // выбросила код, а импорт внешнего модуля остался — это не ошибка.
        if (warning.code === 'UNUSED_EXTERNAL_IMPORT') return;
        warn(warning);
      },
    },
  },
});
