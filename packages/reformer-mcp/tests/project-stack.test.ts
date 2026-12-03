/**
 * Проект каталога формы: стек по пакетам приложения и настройка `REFORMER_TARGET`.
 *
 * @module @reformer/mcp/tests/project-stack
 */

import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { stackOfPackages } from '../src/contract/workspace.js';
import { createLocalHost } from '../src/host/local.js';
import { createCliFormWorkspace, TARGET_ENV } from '../src/local/form-workspace.js';

describe('stackOfPackages', () => {
  it('рендерер в зависимостях — его стек', () => {
    expect(stackOfPackages(['@reformer/core', '@reformer/renderer-json'])).toEqual({
      target: 'renderer-json',
    });
    expect(stackOfPackages(['@reformer/core', '@reformer/renderer-react'])).toEqual({
      target: 'renderer-react',
    });
  });

  it('без рендереров — core, если установлена библиотека', () => {
    expect(stackOfPackages(['@reformer/core', '@reformer/ui-kit'])).toEqual({ target: 'core' });
    expect(stackOfPackages(['@reformer/ui-kit'])).toEqual({ target: 'core' });
  });

  it('оба рендерера — выбор за пользователем', () => {
    expect(
      stackOfPackages(['@reformer/core', '@reformer/renderer-json', '@reformer/renderer-react'])
    ).toEqual({ ambiguous: ['renderer-react', 'renderer-json'] });
  });

  it('ни библиотеки, ни рендереров — ничего; клиент MCP о формах не говорит', () => {
    expect(stackOfPackages([])).toEqual({ none: true });
    expect(stackOfPackages(['@reformer/mcp'])).toEqual({ none: true });
  });
});

describe('проект каталога формы', () => {
  let project = '';
  const savedTarget = process.env[TARGET_ENV];

  afterEach(() => {
    if (project) rmSync(project, { recursive: true, force: true });
    if (savedTarget === undefined) delete process.env[TARGET_ENV];
    else process.env[TARGET_ENV] = savedTarget;
  });

  function makeProject(dependencies: Record<string, string>): string {
    const dir = mkdtempSync(join(tmpdir(), 'reformer-mcp-project-'));
    writeFileSync(join(dir, 'package.json'), JSON.stringify({ dependencies }));
    return dir;
  }

  it('пакеты @reformer/* приложения и путь его package.json', () => {
    project = makeProject({
      react: '19',
      '@reformer/core': '1',
      '@reformer/renderer-json': '1',
    });
    const opened = createCliFormWorkspace(project, { configuredTarget: '' }).open('form');
    expect(opened.ok).toBe(true);
    if (!opened.ok) return;
    expect(opened.directory.project?.()).toEqual({
      reformer: ['@reformer/core', '@reformer/renderer-json'],
      manifest: 'package.json',
    });
  });

  it('приложение монорепо — своё, а не корня рабочего каталога', () => {
    project = mkdtempSync(join(tmpdir(), 'reformer-mcp-project-'));
    writeFileSync(join(project, 'package.json'), JSON.stringify({ dependencies: { react: '19' } }));
    const app = join(project, 'apps', 'web');
    mkdirSync(app, { recursive: true });
    writeFileSync(
      join(app, 'package.json'),
      JSON.stringify({ dependencies: { '@reformer/renderer-react': '1' } })
    );
    const opened = createCliFormWorkspace(project, { configuredTarget: '' }).open(
      'apps/web/src/order'
    );
    if (!opened.ok) throw new Error(opened.reason);
    expect(opened.directory.project?.()).toMatchObject({
      reformer: ['@reformer/renderer-react'],
      manifest: 'apps/web/package.json',
    });
  });

  it('настройка REFORMER_TARGET — как есть; пустая — настройки нет', () => {
    project = makeProject({ '@reformer/core': '1' });
    process.env[TARGET_ENV] = ' renderer-json ';
    const set = createCliFormWorkspace(project).open('form');
    if (!set.ok) throw new Error(set.reason);
    expect(set.directory.project?.().configured).toBe('renderer-json');

    process.env[TARGET_ENV] = '';
    const unset = createCliFormWorkspace(project).open('form');
    if (!unset.ok) throw new Error(unset.reason);
    expect(unset.directory.project?.()).not.toHaveProperty('configured');
  });

  it('клиент кладёт проект в каталог формы вызова', () => {
    project = makeProject({ '@reformer/core': '1', '@reformer/renderer-react': '1' });
    process.env[TARGET_ENV] = 'core';
    const directory = createLocalHost(project).directory('form');
    expect(directory).toMatchObject({
      ok: true,
      project: {
        configured: 'core',
        reformer: ['@reformer/core', '@reformer/renderer-react'],
        manifest: 'package.json',
      },
    });
  });
});
