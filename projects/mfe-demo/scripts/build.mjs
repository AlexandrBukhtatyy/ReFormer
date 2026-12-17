/**
 * Сборка демо микрофронтенда в `dist/` — то, что отдаёт статический сервер (`scripts/serve.mjs`):
 *
 *   index.html                       хост: import map рантайма ядра первым тегом <head>
 *   host/                            бандл хоста (React, мост /react, модуль приложения)
 *   remotes/billing/billing.js       ремоут счетов (Vue, мост /vue)
 *   remotes/reports/main.js          ремоут отчётов (Angular CLI, мост /angular, без зоны)
 *   vendor/reformer-core/            рантайм ядра: копия `dist` пакета `@reformer/core`
 *   vendor/signals-core.mjs          `@preact/signals-core`
 *   standalone/{billing,reports}/    ремоуты отдельно: своя страница с тем же import map
 *
 * Ядро собирается заранее (`npm run build -w @reformer/core`): каталог `vendor/reformer-core` —
 * его `dist`, и из его же `exports` строятся import map и внешние зависимости сборок.
 */
import { spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'vite';
import { STANDALONE_PAGES, standalonePage } from './pages.mjs';
import { corePackageDir, signalsFile } from './runtime.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const dist = join(root, 'dist');
const require = createRequire(join(root, 'package.json'));

const coreDist = join(corePackageDir(), 'dist');
if (!existsSync(join(coreDist, 'app.js'))) {
  console.error(
    `mfe-demo: нет собранного ядра (${coreDist}). Сначала: npm run build -w @reformer/core`
  );
  process.exit(1);
}

/** @param {string} title - Шаг сборки. */
const step = (title) => console.log(`\n▸ ${title}`);

rmSync(dist, { recursive: true, force: true });

step('хост на React');
await build({ configFile: join(root, 'host-react/vite.config.ts'), logLevel: 'warn' });

step('ремоут счетов на Vue');
await build({ configFile: join(root, 'remote-vue/vite.config.ts'), logLevel: 'warn' });

step('ремоут отчётов на Angular');
const ng = join(dirname(require.resolve('@angular/cli/package.json')), 'bin/ng.js');
const angular = spawnSync(process.execPath, [ng, 'build'], {
  cwd: join(root, 'remote-angular'),
  stdio: 'inherit',
  env: { ...process.env, NG_CLI_ANALYTICS: 'false' },
});
if (angular.status !== 0) process.exit(angular.status ?? 1);

step('рантайм ядра — общим каталогом');
const vendor = join(dist, 'vendor');
cpSync(coreDist, join(vendor, 'reformer-core'), {
  recursive: true,
  // Только модули: типы и карты исходников странице не нужны.
  filter: (source) => statSync(source).isDirectory() || source.endsWith('.js'),
});
cpSync(signalsFile(), join(vendor, 'signals-core.mjs'));

step('ремоуты отдельно');
for (const name of STANDALONE_PAGES) {
  const directory = join(dist, 'standalone', name);
  mkdirSync(directory, { recursive: true });
  writeFileSync(join(directory, 'index.html'), standalonePage(name));
}

console.log(`\nmfe-demo: собрано в ${dist}`);
