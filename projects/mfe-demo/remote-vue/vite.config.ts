/**
 * Сборка ремоута счетов: один ES-модуль `dist/remotes/billing/billing.js` с `mount` и
 * `standalone`.
 *
 * Vue и мост `@reformer/core/vue` вшиты. Наружу — `@preact/signals-core` и явный список входов
 * рантайма ядра (`runtimeExternals`, из `exports` ядра): их разрешает import map страницы. Корень
 * пакета целиком наружу не выносится — мост остаётся в бандле.
 */
import { resolve } from 'node:path';
import { defineConfig } from 'vite';
import { runtimeExternals } from '../scripts/runtime.mjs';

export default defineConfig({
  root: __dirname,
  // Компоненты — `defineComponent` и `h()`, без SFC: плагин Vue не нужен. Флаги сборки Vue и
  // режим окружения, которые обычно задаёт плагин и приложение, объявлены явно: бандл ремоута
  // исполняется в браузере как есть.
  define: {
    'process.env.NODE_ENV': JSON.stringify('production'),
    __VUE_OPTIONS_API__: 'false',
    __VUE_PROD_DEVTOOLS__: 'false',
    __VUE_PROD_HYDRATION_MISMATCH_DETAILS__: 'false',
  },
  build: {
    outDir: resolve(__dirname, '../dist/remotes/billing'),
    emptyOutDir: true,
    target: 'es2022',
    lib: {
      entry: resolve(__dirname, 'src/index.ts'),
      formats: ['es'],
      fileName: () => 'billing.js',
    },
    rollupOptions: {
      external: runtimeExternals(),
    },
  },
});
