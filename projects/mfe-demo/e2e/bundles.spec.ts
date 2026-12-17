/**
 * Сборка: рантайм ядра у всех бандлов — внешний, мост к фреймворку — свой.
 *
 * Проверки по собранным файлам, без браузера: import map страницы и внешние зависимости сборок
 * построены из одного списка входов ядра, Angular CLI вшил только мост `/angular`, а голые импорты
 * бандлов разрешает import map.
 */
import { expect, test } from '@playwright/test';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { angularExternals, importMap } from '../scripts/runtime.mjs';
import { DIST } from './support';

const ROOT = fileURLToPath(new URL('../', import.meta.url));

/** Голые импорты ES-модуля. */
function bareImports(source: string): string[] {
  const found = new Set<string>();
  for (const match of source.matchAll(/(?:import|from)\s*["']([^"'./][^"']*)["']/g)) {
    found.add(match[1]!);
  }
  return [...found].sort();
}

/** import map, который стоит на странице. */
function pageImportMap(html: string): { imports: Record<string, string> } {
  const match = /<script type="importmap">([\s\S]*?)<\/script>/.exec(html);
  if (!match) throw new Error('на странице нет import map');
  return JSON.parse(match[1]!);
}

test('import map хоста и страниц отдельного запуска — из входов рантайма ядра', () => {
  const expected = importMap();
  expect(pageImportMap(readFileSync(join(DIST, 'index.html'), 'utf8'))).toEqual(expected);
  for (const name of ['billing', 'reports']) {
    const html = readFileSync(join(DIST, 'standalone', name, 'index.html'), 'utf8');
    expect(pageImportMap(html)).toEqual(expected);
  }
  // Мостов в import map нет: каждый бандл вшивает свой.
  for (const bridge of ['react', 'vue', 'angular']) {
    expect(expected.imports).not.toHaveProperty(`@reformer/core/${bridge}`);
  }
});

test('голые импорты бандлов хоста и ремоутов разрешает import map', () => {
  const { imports } = importMap();
  const bundles = [
    ...readdirSync(join(DIST, 'host'))
      .filter((file) => file.endsWith('.js'))
      .map((file) => join('host', file)),
    'remotes/billing/billing.js',
    'remotes/reports/main.js',
  ];
  for (const bundle of bundles) {
    const bare = bareImports(readFileSync(join(DIST, bundle), 'utf8'));
    expect(bare.length, bundle).toBeGreaterThan(0);
    for (const specifier of bare)
      expect(imports, `${bundle}: ${specifier}`).toHaveProperty([specifier]);
  }
});

test('Angular CLI выносит явный список входов рантайма и вшивает только мост', () => {
  const angular = JSON.parse(readFileSync(join(ROOT, 'remote-angular/angular.json'), 'utf8'));
  const externals: string[] =
    angular.projects['remote-angular'].architect.build.options.externalDependencies;
  // Список angular.json сверяется с входами ядра: новый вход рантайма — новая строка в нём.
  expect([...externals].sort()).toEqual([...angularExternals()].sort());
  // Корень пакета целиком esbuild вынес бы вместе с мостом /angular.
  expect(externals).not.toContain('@reformer/core');

  const stats = JSON.parse(readFileSync(join(DIST, 'remotes/reports/stats.json'), 'utf8'));
  const [, main] = Object.entries<{
    inputs: Record<string, unknown>;
    imports: { path: string; external?: boolean }[];
  }>(stats.outputs).find(([file]) => file.endsWith('main.js'))!;
  const fromCore = Object.keys(main.inputs)
    .map((input) => input.replace(/\\/g, '/'))
    .map((input) => /(?:packages\/reformer|@reformer\/core)\/dist\/(.+)$/.exec(input)?.[1])
    .filter((file): file is string => file !== undefined);
  expect(fromCore).toContain('angular.js');
  for (const file of fromCore) expect(file).toMatch(/^(angular|environment-[\w-]+)\.js$/);
  expect(Object.keys(main.inputs).some((input) => input.includes('signals-core'))).toBe(false);
  for (const entry of main.imports) {
    expect(entry.external, entry.path).toBe(true);
    expect(externals).toContain(entry.path);
  }
});
