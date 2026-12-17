import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { REMOTES } from '../contract';
import { REMOTE_MODULES, STANDALONE_PAGES, standalonePage } from '../scripts/pages.mjs';
import {
  BRIDGES,
  VENDOR,
  angularExternals,
  corePackageDir,
  importMap,
  importMapTag,
  runtimeEntries,
  runtimeExternals,
  signalsFile,
} from '../scripts/runtime.mjs';

const dirs: string[] = [];
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

/** Пакет ядра с заданными `exports`. */
function fakeCore(exports: Record<string, unknown>): string {
  const dir = mkdtempSync(join(tmpdir(), 'mfe-core-'));
  dirs.push(dir);
  writeFileSync(join(dir, 'package.json'), JSON.stringify({ name: '@reformer/core', exports }));
  return dir;
}

describe('входы рантайма ядра', () => {
  const core = () =>
    fakeCore({
      '.': { types: './dist/index.d.ts', import: './dist/index.js' },
      './app': { import: './dist/app.js' },
      './app/form': { import: './dist/app/form.js' },
      './react': { import: './dist/react.js' },
      './vue': { import: './dist/vue.js' },
      './angular': { import: './dist/angular.js' },
      './locale/ru.json': './dist/locale/ru.json',
      './raw': './dist/raw.js',
      './package.json': './package.json',
    });

  it('все входы-модули, кроме мостов', () => {
    expect([...runtimeEntries(core())]).toEqual([
      ['@reformer/core', 'index.js'],
      ['@reformer/core/app', 'app.js'],
      ['@reformer/core/app/form', 'app/form.js'],
      ['@reformer/core/raw', 'raw.js'],
    ]);
    expect([...BRIDGES]).toEqual(['./react', './vue', './angular']);
  });

  it('внешние зависимости: Vite — с корнем, Angular CLI — без корня', () => {
    const dir = core();
    expect(runtimeExternals(dir)).toEqual([
      '@preact/signals-core',
      '@reformer/core',
      '@reformer/core/app',
      '@reformer/core/app/form',
      '@reformer/core/raw',
    ]);
    expect(angularExternals(dir)).not.toContain('@reformer/core');
    expect(angularExternals(dir)).toHaveLength(4);
  });

  it('import map: входы — в общий каталог ядра, сигналы — свой файл', () => {
    const dir = core();
    expect(importMap(dir)).toEqual({
      imports: {
        '@preact/signals-core': VENDOR.signals,
        '@reformer/core': '/vendor/reformer-core/index.js',
        '@reformer/core/app': '/vendor/reformer-core/app.js',
        '@reformer/core/app/form': '/vendor/reformer-core/app/form.js',
        '@reformer/core/raw': '/vendor/reformer-core/raw.js',
      },
    });
    expect(importMapTag(dir)).toMatch(/^<script type="importmap">\n\{[\s\S]+\}\n<\/script>$/);
  });

  it('настоящее ядро: пакет из node_modules и ESM-файл сигналов', () => {
    expect(runtimeEntries(corePackageDir()).get('@reformer/core/app')).toBe('app.js');
    expect(signalsFile()).toMatch(/signals-core\.mjs$/);
  });
});

describe('страницы отдельного запуска', () => {
  it('адреса модулей — те же, по которым хост грузит ремоуты', () => {
    expect(REMOTE_MODULES).toEqual(
      Object.fromEntries(Object.entries(REMOTES).map(([name, remote]) => [name, remote.url]))
    );
  });

  it('import map и модуль ремоута', () => {
    expect(STANDALONE_PAGES).toEqual(['billing', 'reports']);
    const html = standalonePage('reports');
    expect(html).toContain('<script type="importmap">');
    expect(html).toContain("import { standalone } from '/remotes/reports/main.js';");
    expect(html.indexOf('importmap')).toBeLessThan(html.indexOf('type="module"'));
  });

  it('неизвестный ремоут — ошибка', () => {
    expect(() => standalonePage('orders')).toThrow(/нет ремоута orders/);
  });
});
