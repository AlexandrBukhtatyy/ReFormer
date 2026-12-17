/**
 * Среда исполнения без `process` (`src/runtime-environment.ts`).
 *
 * Ядро, загруженное голым ESM (CDN, import map, Deno, часть сборок Angular), исполняет
 * `process.env.NODE_ENV` как есть: сборщика, который подставил бы строку, нет. Без `process` такое
 * чтение — `ReferenceError` посреди работы: в `set` модели, в сборке формы, внутри `computed`
 * снимка группы. Поэтому каждая ветка разработки сначала спрашивает `canReadNodeEnvironment()`, а
 * второе условие — `process.env.NODE_ENV !== 'production'` — остаётся статически заменяемым, чтобы
 * сборщик приложения по-прежнему вырезал ветку в production.
 *
 * Проверяется:
 * - сам хелпер — с `process`, без него и с `process` без `env`; так же — его копия у мостов к
 *   фреймворкам (`src/platforms/environment.ts`): мост не делит модулей с рантаймом;
 * - сцены ядра в среде, где `process` нет вовсе (глобаль удалена, а не равна `undefined`): они не
 *   бросают, молчат и дают тот же итог, что в production;
 * - контракт исходников: каждое чтение `process.env.NODE_ENV` в `src` записано идиомой ветки
 *   разработки — с хелпером перед ним и пометкой `@__PURE__`, без которой минификатор не выбросит
 *   вызов и ветку с ранним `return`.
 */

import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { canReadNodeEnvironment as coreReadsEnvironment } from '../../../src/runtime-environment';
import { canReadNodeEnvironment as bridgeReadsEnvironment } from '../../../src/platforms/environment';
import { createModel } from '../../../src/model/create-model';
import { createStore, onScopeDispose } from '../../../src/model/scope';
import { createForm } from '../../../src/form/form-bundle';
import { defineFormBehavior, hideWhen } from '../../../src/form/behaviors';
import { createI18n } from '../../../src/i18n/translator';
import { InputStub, SectionStub } from '../../test-utils/stubs';
import type { FormModel } from '../../../src/model/types';

const SOURCE_ROOT = fileURLToPath(new URL('../../../src/', import.meta.url));

/**
 * Выполнить сцену так, будто `process` нет вовсе: глобаль удаляется, и обращение к ней — тот же
 * `ReferenceError`, что в голом ESM. Только синхронно: между удалением и возвратом свой код не
 * исполняет и сам vitest.
 */
function withoutProcess<R>(scene: () => R): R {
  const descriptor = Object.getOwnPropertyDescriptor(globalThis, 'process');
  if (descriptor === undefined) throw new Error('process уже отсутствует');
  Reflect.deleteProperty(globalThis, 'process');
  try {
    return scene();
  } finally {
    Object.defineProperty(globalThis, 'process', descriptor);
  }
}

/** Сцена и счёт диагностики: предупреждения и ошибки консоли. */
function observe<R>(scene: () => R): { outcome: R; warn: number; error: number } {
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
  const error = vi.spyOn(console, 'error').mockImplementation(() => {});
  try {
    const outcome = scene();
    return { outcome, warn: warn.mock.calls.length, error: error.mock.calls.length };
  } finally {
    warn.mockRestore();
    error.mockRestore();
  }
}

/** Сцена без `process` и та же сцена в production: итог один, консоль молчит. */
function expectLikeProduction<R>(scene: () => R): void {
  const missing = observe(() => withoutProcess(scene));
  vi.stubEnv('NODE_ENV', 'production');
  const production = observe(scene);

  expect({ warn: missing.warn, error: missing.error }).toEqual({ warn: 0, error: 0 });
  expect(missing.outcome).toEqual(production.outcome);
}

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe.each([
  ['ядро', coreReadsEnvironment],
  ['мосты к фреймворкам', bridgeReadsEnvironment],
])('runtime-environment — canReadNodeEnvironment (%s)', (_, canReadNodeEnvironment) => {
  it('с process (Node, SSR, тесты) чтение NODE_ENV безопасно', () => {
    expect(canReadNodeEnvironment()).toBe(true);
  });

  it('без process (голый ESM) — false, а не ReferenceError', () => {
    const seen = withoutProcess(() => ({
      process: typeof process,
      readable: canReadNodeEnvironment(),
    }));

    // Контроль: глобали действительно нет — иначе тест ничего не доказывает.
    expect(seen).toEqual({ process: 'undefined', readable: false });
  });

  it('process без env (заглушка окружения) — false, а не TypeError', () => {
    vi.stubGlobal('process', {});

    expect(canReadNodeEnvironment()).toBe(false);
  });

  it('в NODE_ENV не строка (подменённое окружение) — false: режим считается production', () => {
    vi.stubGlobal('process', { env: { NODE_ENV: 1 } });

    expect(canReadNodeEnvironment()).toBe(false);
  });

  it('без NODE_ENV в env чтение всё равно безопасно — режим разработки, как раньше', () => {
    vi.stubEnv('NODE_ENV', undefined);

    expect(canReadNodeEnvironment()).toBe(true);
  });
});

describe('runtime-environment — ядро без process ведёт себя как в production', () => {
  it('модель: снимок группы внутри computed и set с неполным объектом', () => {
    expectLikeProduction(() => {
      const model = createModel({ name: 'Анна', address: { city: 'Москва', street: '' } });
      const snapshot = model.$.address.value as { city: string };
      model.set({ name: 'Борис' } as never);
      return {
        snapshot: { ...snapshot },
        // В разработке снимок заморожен, в production — нет.
        frozen: Object.isFrozen(snapshot),
        value: model.get(),
      };
    });
  });

  it('область: createStore и onScopeDispose вне области', () => {
    expectLikeProduction(() => {
      const store = createStore(() => ({ answer: 42 }));
      onScopeDispose(() => {});
      store.dispose();
      return store.answer;
    });
  });

  it('createForm: правило на узел вне дерева, шаг потока без узла и лишний ключ схемы', () => {
    expectLikeProduction(() => {
      interface Shape {
        email: string;
        kind: string;
      }
      const form = createForm<Shape>({
        initial: { email: '', kind: '' },
        schema: (model: FormModel<Shape>) => ({
          component: SectionStub,
          children: [
            { selector: 'contacts', component: SectionStub, children: [] },
            { model: model.$.email, component: InputStub, value: 1 } as never,
            { model: model.$.kind, component: InputStub },
          ],
        }),
        behavior: defineFormBehavior<Shape>(({ schema }) => {
          hideWhen(schema.node('нет-такого-узла'), () => true);
        }),
        flow: { steps: [{ id: 'contacts' }, { id: 'нет-такого-шага' }] },
      });
      const outcome = { steps: form.flow?.steps.length, root: form.render.tree?.root.kind };
      form.dispose();
      return outcome;
    });
  });

  it('i18n: ключ без перевода показан как есть', () => {
    expectLikeProduction(() => {
      const i18n = createI18n({ code: 'ru', messages: {} });
      return i18n.t('app.missing');
    });
  });
});

// ─── Контракт исходников ────────────────────────────────────────────────────────────────────

/** Исходники пакета без тестов и compile-time проверок. */
function sourceFiles(directory: string): string[] {
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) return sourceFiles(path);
    return /\.tsx?$/.test(entry.name) && !/\.(test|type-test)\.tsx?$/.test(entry.name)
      ? [path]
      : [];
  });
}

/** Пометка чистого вызова переживает вырезание комментариев — по ней проверяется идиома. */
const PURE_MARK = '__PURE_MARK__';

/** Код без комментариев: упоминание `process.env.NODE_ENV` в документации не в счёт. */
function codeOf(source: string): string {
  return source
    .replaceAll('/* @__PURE__ */', PURE_MARK)
    .replace(/\/\*[\s\S]*?\*\//g, (comment) => comment.replace(/[^\n]/g, ' '))
    .replace(/(^|[^:'"`])\/\/.*$/gm, '$1');
}

/**
 * Идиома ветки разработки: хелпер с пометкой, затем статически заменяемое сравнение. Сразу за ним
 * может идти второе сравнение — «и не тестовое окружение»: оно исполняется, только если первое
 * чтение уже удалось, и сборщик заменяет его так же.
 */
const GUARDED_READ = new RegExp(
  `${PURE_MARK}\\s+canReadNodeEnvironment\\(\\)\\s+&&\\s+process\\.env\\.NODE_ENV\\s+!==\\s+'production'` +
    `(\\s+&&\\s+process\\.env\\.NODE_ENV\\s+!==\\s+'test')?`,
  'g'
);

describe('runtime-environment — контракт исходников', () => {
  it('каждое чтение process.env.NODE_ENV в src — после canReadNodeEnvironment() с @__PURE__', () => {
    const unguarded: string[] = [];
    let guarded = 0;
    for (const file of sourceFiles(SOURCE_ROOT)) {
      const name = relative(SOURCE_ROOT, file).split('\\').join('/');
      // Сам хелпер и его копия у мостов читают выражение под try — это и есть проверка.
      if (name === 'runtime-environment.ts' || name === 'platforms/environment.ts') continue;
      const code = codeOf(readFileSync(file, 'utf8'));
      const reads = [...code.matchAll(/process\.env\.NODE_ENV/g)].length;
      // Идиома с проверкой тестового окружения читает выражение дважды.
      const safe = [...code.matchAll(GUARDED_READ)].reduce(
        (count, match) => count + (match[1] === undefined ? 1 : 2),
        0
      );
      guarded += safe;
      if (reads !== safe) unguarded.push(`${name}: ${reads - safe} из ${reads}`);
    }

    expect(unguarded).toEqual([]);
    // Контроль обхода: ветки разработки найдены — иначе проверка прошла бы на пустом месте.
    expect(guarded).toBeGreaterThanOrEqual(20);
  });
});
