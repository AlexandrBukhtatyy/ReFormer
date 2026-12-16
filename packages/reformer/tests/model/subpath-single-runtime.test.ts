/**
 * Cross-entry single-runtime гарантия для subpath `@reformer/core/model`.
 *
 * Проверяет на СОБРАННОМ dist, что зонтичный barrel `.` (`dist/index.js`), subpath `/model`
 * (`dist/model.js`) и рантайм `/signals` (`dist/signals.js`) резолвятся в ОДИН module-инстанс:
 * единая идентичность класса `Signal` и общий `derived`-WeakMap. Если бы бандлер продублировал
 * код в разные чанки, `markDerived` из `/model` не влиял бы на bulk-set модели, созданной через `.`
 * (или `Signal` из `/signals` не совпал бы с сигналом модели) — и тест бы упал.
 *
 * `Signal` живёт в `/signals` (не в `/model`: субстрат рантайм не реэкспортирует).
 *
 * Второй блок — мосты к фреймворкам (`./react`, `./vue`, `./angular`): рантайм ядра они берут
 * голым спецификатором, и в dist у них нет общих с рантаймом чанков.
 *
 * Тест работает против dist (именно там возможна дупликация чанков; на уровне src оба entry
 * тривиально ссылаются на один модуль). Пропускается, если пакет не собран (`npm run build`).
 */
import { describe, it, expect } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

// Локальные структурные типы: тест не привязан к .d.ts из dist (может отсутствовать при typecheck).
interface Sig {
  peek(): unknown;
  value: unknown;
}
interface Model {
  $: Record<string, Sig>;
  set(v: Record<string, unknown>): void;
  get(): Record<string, unknown>;
}
interface CoreEntry {
  createModel(init: Record<string, unknown>): Model;
}
interface ModelEntry {
  markDerived(s: unknown): void;
  isDerived(s: unknown): boolean;
}
interface SignalsEntry {
  Signal: new (...args: never[]) => unknown;
}

const distIndex = resolve(__dirname, '../../dist/index.js');
const distModel = resolve(__dirname, '../../dist/model.js');
const distSignals = resolve(__dirname, '../../dist/signals.js');
const built = existsSync(distIndex) && existsSync(distModel) && existsSync(distSignals);

(built ? describe : describe.skip)(
  '@reformer/core/model — single-runtime across entries (dist)',
  () => {
    it('./ /model / /signals делят Signal-идентичность и один derived-реестр', async () => {
      const core = (await import(pathToFileURL(distIndex).href)) as unknown as CoreEntry;
      const modelSubpath = (await import(pathToFileURL(distModel).href)) as unknown as ModelEntry;
      const signals = (await import(pathToFileURL(distSignals).href)) as unknown as SignalsEntry;

      const model = core.createModel({ x: '', y: 0 });
      const sig = model.$.x;

      // 1. Единая идентичность класса Signal: сигнал модели (из `.`) — instanceof Signal из `/signals`.
      expect(sig instanceof signals.Signal).toBe(true);

      // 2. Общий derived-реестр: пометка через /model видна через /model.
      modelSubpath.markDerived(sig);
      expect(modelSubpath.isDerived(sig)).toBe(true);

      // 3. Ключевое: bulk-set модели, созданной через `.`, консультирует ТОТ ЖЕ реестр —
      //    производное поле не затирается, обычное — обновляется.
      model.set({ x: 'CHANGED', y: 42 });
      expect(model.get().x).toBe(''); // derived skip (пометка из /model уважается '.'-путём)
      expect(model.get().y).toBe(42); // обычное поле записалось
    });

    it('входы с состоянием штампуют одну копию ядра — штамп едет в общем чанке', async () => {
      // Слот штампов — протокол, общий с guard'ом `@reformer/form-registry/guard`.
      const slot = () =>
        (globalThis as unknown as Record<symbol, { runtimes: Map<string, Set<unknown>> }>)[
          Symbol.for('reformer.runtime.v1')
        ];
      const core = (await import(pathToFileURL(distIndex).href)) as unknown as {
        CORE_RUNTIME_TOKEN: object;
      };
      const entries = [
        'model',
        'resource',
        'theme',
        'language',
        'table',
        'notifications',
        'permissions',
        'auth',
        'router',
        'app',
        'persist',
        'undo',
        'devtools',
        'app/form',
        'render',
      ];
      for (const entry of entries) {
        await import(pathToFileURL(resolve(__dirname, `../../dist/${entry}.js`)).href);
      }

      expect([...(slot()?.runtimes.get('@reformer/core') ?? [])]).toEqual([
        core.CORE_RUNTIME_TOKEN,
      ]);
    });

    it('/app/form собирает форму на модулях корня: реестр нод и модель — общие', async () => {
      const core = (await import(pathToFileURL(distIndex).href)) as unknown as CoreEntry & {
        getNodeForSignal(handle: unknown): unknown;
      };
      const app = (await import(pathToFileURL(resolve(__dirname, '../../dist/app.js')).href)) as {
        createLevel(spec: unknown): { form: Record<string, unknown>; dispose(): void };
      };
      const formEntry = (await import(
        pathToFileURL(resolve(__dirname, '../../dist/app/form.js')).href
      )) as { formBundleLevel(config: unknown): unknown };

      const model = core.createModel({ email: '' });
      const level = app.createLevel(formEntry.formBundleLevel({ model }));
      // Нода формы-уровня занимает узел модели корня: один реестр «ручка → нода».
      expect(core.getNodeForSignal(model.$.email)).toBe(level.form.email);
      level.dispose();
      expect(core.getNodeForSignal(model.$.email)).toBeUndefined();
    });
  }
);

// ─── Мосты к фреймворкам: рантайм ядра — общим модулем ──────────────────────────────────────
//
// Ремоут микрофронтенда вшивает мост к своему фреймворку (`@reformer/core/react`, `/vue`,
// `/angular`), а рантайм ядра берёт общим модулем хоста (import map, Module Federation). Если бы
// мост в dist делил с рантаймом относительный чанк (`react.js` → `./model-core-*.js`), сборщик
// ремоута вшил бы и этот чанк — вторую копию модульного состояния ядра: области, реестры, счётчик
// отложенных записей. Поэтому ядро для мостов само себе внешнее (SELF_RUNTIME в vite.config.ts), и
// мост ссылается на рантайм голым спецификатором входа.

/** Входы-мосты: вшиваются в сборку потребителя, рантайм ядра берут голым спецификатором. */
const BRIDGES = new Set(['./react', './vue', './angular']);

/** Голый спецификатор ядра: `@reformer/core` и его входы. */
const SELF = /^@reformer\/core(?:\/.*)?$/;

const PACKAGE_JSON = resolve(__dirname, '../../package.json');

/** Вход `exports` → файл dist (только JS-входы). */
function distEntries(): Map<string, string> {
  const exports = (
    JSON.parse(readFileSync(PACKAGE_JSON, 'utf8')) as {
      exports: Record<string, string | { import?: string }>;
    }
  ).exports;
  const entries = new Map<string, string>();
  for (const [subpath, target] of Object.entries(exports)) {
    const file = typeof target === 'string' ? target : target.import;
    if (file?.endsWith('.js')) entries.set(subpath, resolve(dirname(PACKAGE_JSON), file));
  }
  return entries;
}

/** Спецификаторы модуля в собранном файле: `from '…'`, `import '…'`, `import('…')`. */
function specifiers(file: string): string[] {
  const source = readFileSync(file, 'utf8');
  return [...source.matchAll(/(?:\bfrom|\bimport)\s*\(?\s*["']([^"']+)["']/g)].map(
    (match) => match[1]!
  );
}

/** Замыкание входа по относительным импортам и голые спецификаторы, встреченные по пути. */
function closure(entry: string): { files: Set<string>; bare: Set<string> } {
  const files = new Set<string>();
  const bare = new Set<string>();
  const queue = [entry];
  while (queue.length > 0) {
    const file = queue.pop()!;
    if (files.has(file)) continue;
    files.add(file);
    for (const specifier of specifiers(file)) {
      if (specifier.startsWith('.')) queue.push(resolve(dirname(file), specifier));
      else bare.add(specifier);
    }
  }
  return { files, bare };
}

/** Путь файла dist для сообщения. */
const shown = (file: string): string => file.slice(file.lastIndexOf('dist')).split('\\').join('/');

(built ? describe : describe.skip)(
  'мосты к фреймворкам — рантайм ядра общим модулем (dist)',
  () => {
    const entries = distEntries();
    /** Файлы замыкания всех входов рантайма. */
    const runtimeFiles = new Set<string>();
    for (const [subpath, file] of entries) {
      if (BRIDGES.has(subpath) || !existsSync(file)) continue;
      for (const runtimeFile of closure(file).files) runtimeFiles.add(runtimeFile);
    }

    it('входы рантайма не импортируют ядро голым спецификатором — иначе external задел бы их', () => {
      const selfImports: string[] = [];
      for (const [subpath, file] of entries) {
        if (BRIDGES.has(subpath) || !existsSync(file)) continue;
        for (const specifier of closure(file).bare) {
          if (SELF.test(specifier)) selfImports.push(`${subpath} → ${specifier}`);
        }
      }
      expect(selfImports).toEqual([]);
    });

    it('у мостов нет относительных чанков, которые импортирует хотя бы один вход рантайма', () => {
      const shared: string[] = [];
      let checked = 0;
      for (const subpath of BRIDGES) {
        const file = entries.get(subpath);
        if (file === undefined || !existsSync(file)) continue;
        checked++;
        for (const bridgeFile of closure(file).files) {
          if (bridgeFile !== file && runtimeFiles.has(bridgeFile)) {
            shared.push(`${subpath} → ${shown(bridgeFile)}`);
          }
        }
      }
      expect(shared).toEqual([]);
      // Контроль: мосты найдены и собраны — иначе проверка прошла бы на пустом месте.
      expect(checked).toBe(BRIDGES.size);
    });

    it('каждый голый спецификатор ядра у моста — объявленный вход рантайма, а не мост', () => {
      const unknown: string[] = [];
      const used = new Set<string>();
      for (const subpath of BRIDGES) {
        const file = entries.get(subpath);
        if (file === undefined || !existsSync(file)) continue;
        for (const specifier of closure(file).bare) {
          if (!SELF.test(specifier)) continue;
          const key =
            specifier === '@reformer/core' ? '.' : `.${specifier.slice('@reformer/core'.length)}`;
          used.add(key);
          if (!entries.has(key) || BRIDGES.has(key)) unknown.push(`${subpath} → ${specifier}`);
        }
      }
      expect(unknown).toEqual([]);
      // Контроль: мост React берёт рантайм голым спецификатором (модель, локализация, привязка поля).
      expect([...used]).toEqual(expect.arrayContaining(['./model', './i18n', './render']));
    });

    it('мосты не импортируют корень @reformer/core: корень — форма целиком', () => {
      // Ремоут выносит общим модулем ровно те входы, которые импортирует мост. Корень потянул бы
      // форму целиком и в ремоут без форм.
      const root: string[] = [];
      for (const subpath of BRIDGES) {
        const file = entries.get(subpath);
        if (file !== undefined && existsSync(file) && closure(file).bare.has('@reformer/core')) {
          root.push(subpath);
        }
      }
      expect(root).toEqual([]);
    });
  }
);
