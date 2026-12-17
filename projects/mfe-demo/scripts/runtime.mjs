/**
 * Рантайм ядра общим модулем: один список входов для сборок и import map.
 *
 * Хост и ремоуты вшивают свой фреймворк и мост к нему (`@reformer/core/react`, `/vue`,
 * `/angular`), а входы рантайма ядра и `@preact/signals-core` оставляют голыми импортами. Страница
 * разрешает их import map в один каталог `dist` ядра: относительные чанки рантайма у всех бандлов
 * совпадают по адресу, и каждый файл загружается один раз.
 *
 * Список строится из `exports` собранного ядра, поэтому новый вход рантайма попадает в import map
 * и во внешние зависимости Vite сам. Angular CLI берёт список из `angular.json` — его сверяет с этим
 * e2e (`e2e/bundles.spec.ts`).
 */
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

/** Входы-мосты к фреймворкам: каждый бандл вшивает свой, в import map их нет. */
export const BRIDGES = new Set(['./react', './vue', './angular']);

/** Голый спецификатор рантайма сигналов. */
export const SIGNALS = '@preact/signals-core';

/** URL каталога ядра и файла сигналов на странице. */
export const VENDOR = { core: '/vendor/reformer-core/', signals: '/vendor/signals-core.mjs' };

const here = dirname(fileURLToPath(import.meta.url));

/**
 * Каталог пакета ядра — тот, что разрешает сборщик проекта (`node_modules`).
 *
 * @returns {string} Абсолютный путь пакета `@reformer/core`.
 */
export function corePackageDir() {
  return dirname(
    createRequire(join(here, '..', 'package.json')).resolve('@reformer/core/package.json')
  );
}

/**
 * ESM-файл `@preact/signals-core` — той копии, которую видит ядро.
 *
 * @returns {string} Абсолютный путь `signals-core.mjs`.
 */
export function signalsFile() {
  const main = createRequire(join(corePackageDir(), 'package.json')).resolve(SIGNALS);
  return join(dirname(main), 'signals-core.mjs');
}

/**
 * Входы рантайма ядра: спецификатор → файл в `dist` (путь от `dist/`).
 *
 * @param {string} [coreDir] - Каталог пакета ядра.
 * @returns {Map<string, string>} Спецификатор (`@reformer/core/app`) → `app.js`.
 */
export function runtimeEntries(coreDir = corePackageDir()) {
  const { exports } = JSON.parse(readFileSync(join(coreDir, 'package.json'), 'utf8'));
  const entries = new Map();
  for (const [subpath, target] of Object.entries(exports)) {
    const file = typeof target === 'string' ? target : target.import;
    if (typeof file !== 'string' || !file.endsWith('.js') || BRIDGES.has(subpath)) continue;
    const specifier = subpath === '.' ? '@reformer/core' : `@reformer/core${subpath.slice(1)}`;
    entries.set(specifier, file.replace(/^\.\/dist\//, ''));
  }
  return entries;
}

/**
 * Внешние зависимости сборок Vite (хост, ремоут на Vue): входы рантайма и сигналы. Rollup
 * сравнивает спецификатор целиком, поэтому корень `@reformer/core` здесь безопасен — мосты он не
 * захватывает.
 *
 * @param {string} [coreDir] - Каталог пакета ядра.
 * @returns {string[]} Голые спецификаторы.
 */
export function runtimeExternals(coreDir) {
  return [SIGNALS, ...runtimeEntries(coreDir).keys()];
}

/**
 * Внешние зависимости Angular CLI (`externalDependencies`): те же входы без корня
 * `@reformer/core`. esbuild выносит пакет вместе со всеми его подпутями, и корень увёл бы из
 * бандла мост `/angular` — с голым `@angular/core`, которого в import map нет.
 *
 * @param {string} [coreDir] - Каталог пакета ядра.
 * @returns {string[]} Голые спецификаторы.
 */
export function angularExternals(coreDir) {
  return runtimeExternals(coreDir).filter((specifier) => specifier !== '@reformer/core');
}

/**
 * import map страницы: каждый вход рантайма → файл каталога ядра, сигналы → свой файл.
 *
 * @param {string} [coreDir] - Каталог пакета ядра.
 * @returns {{ imports: Record<string, string> }} Содержимое `<script type="importmap">`.
 */
export function importMap(coreDir) {
  /** @type {Record<string, string>} */
  const imports = { [SIGNALS]: VENDOR.signals };
  for (const [specifier, file] of runtimeEntries(coreDir)) imports[specifier] = VENDOR.core + file;
  return { imports };
}

/**
 * Тег import map для `<head>`: перед любым модулем страницы.
 *
 * @param {string} [coreDir] - Каталог пакета ядра.
 * @returns {string} `<script type="importmap">…</script>`.
 */
export function importMapTag(coreDir) {
  return `<script type="importmap">\n${JSON.stringify(importMap(coreDir), null, 2)}\n</script>`;
}
