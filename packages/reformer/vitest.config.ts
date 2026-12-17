/// <reference types="vitest" />

import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { defineConfig, type Plugin } from 'vitest/config';

/** Голый спецификатор самого ядра: `@reformer/core` и любой его вход. */
const SELF_SPECIFIER = /^@reformer\/core(?:\/(.+))?$/;

/**
 * Самоссылки ядра → исходники. Мосты к фреймворкам (`src/platforms/*`) импортируют рантайм как
 * `@reformer/core/<вход>` (см. SELF_RUNTIME в vite.config.ts); без этого разрешения vitest нашёл
 * бы пакет в `node_modules` и взял бы собранный `dist`. Тот же файл, что у относительного импорта,
 * — один экземпляр модуля. Порядок поиска — как у `paths` в tsconfig.json: `src/<вход>`, затем
 * `src/form/<вход>` (входы формы: `validation`, `behaviors`, `validators/*`).
 */
function selfReference(): Plugin {
  // Прямые слэши, как у id модулей Vite: иначе на Windows файл получил бы второй id и второй
  // экземпляр модуля.
  const src = fileURLToPath(new URL('src/', import.meta.url)).replaceAll('\\', '/');
  return {
    name: 'reformer-core-self-reference',
    enforce: 'pre',
    resolveId(source) {
      const match = SELF_SPECIFIER.exec(source);
      if (!match) return null;
      const entry = match[1];
      if (entry === undefined) return `${src}index.ts`;
      for (const base of [entry, `form/${entry}`]) {
        for (const file of [`${base}.ts`, `${base}/index.ts`]) {
          if (existsSync(src + file)) return src + file;
        }
      }
      return null;
    },
  };
}

/**
 * Отдельный vitest config — без `vite-plugin-dts` из общего vite.config.ts.
 *
 * vite-plugin-dts оставляет fs-watcher активным после прогона; вынос
 * test-config в отдельный файл изолирует vitest от плагинов сборки.
 *
 * NB: Помимо этого, vitest 4 + node 20/24 имеет известный hanging-on-exit bug
 * (vitest-dev/vitest#8766). Скрипты `test` и `coverage` в package.json идут через обёртку
 * `scripts/run-vitest.mjs` — она завершает процесс после итогов прогона.
 *
 * Окружение по умолчанию — node. DOM-тесты (React-хуки) включают happy-dom комментарием
 * `// @vitest-environment happy-dom` в первой строке файла — см. tests/README.md.
 */
export default defineConfig({
  plugins: [selfReference()],
  test: {
    // `vi.stubEnv` (prod-ветки) откатывается после каждого теста сам.
    unstubEnvs: true,
    // Сценарии на заявке, свойства fast-check и 50 циклов сборки под покрытием идут до 3 с на
    // рабочей машине; на CI-раннере стандартных 5 с не хватает. Зависший тест всё равно упадёт.
    testTimeout: 30_000,
    coverage: {
      provider: 'v8',
      // json-summary — вход проверки минимума покрытия на файл.
      reporter: ['text', 'lcov', 'json-summary'],
      include: ['src/**/*.{ts,tsx}'],
      // Типовые модули после стирания типов пусты: на итоговый процент они не влияют
      // (0 statements), но занимают строки в отчёте. Барели (`index.ts`) больше не исключены:
      // чистые реэкспорты тоже дают 0 statements, а `locale/index.ts` с логикой попадает в отчёт.
      exclude: [
        'src/**/*.d.ts',
        // Compile-time проверки типов: исполняет их `tsc`, а не vitest.
        'src/**/*.type-test.ts',
        // Тесты рядом с исходником.
        'src/**/*.test.{ts,tsx}',
        'src/form/types/**',
        'src/platforms/react/hooks/types.ts',
        'src/model/types.ts',
      ],
      // Агрегатные пороги — храповик: после каждого этапа плана тестов
      // (docs/plans/core-tests-coverage.md) поднимаются до (замер − 1…2 п.п.). Задача — ловить
      // регресс. Замер до плана: 91.58 / 88.47 / 94.07 / 93.01; после этапа 0 (2026-10-10):
      // 92.25 / 88.73 / 94.67 / 93.79; после этапов 1, 2, 3 и 7: 95.70 / 95.12 / 95.74 / 96.27;
      // после этапов 4, 5, 6, 8 и 10a: 99.92 / 99.63 / 100 / 100; после этапов 9, 10b–10d и 11
      // (2026-10-11): 99.92 / 99.63 / 100 / 100 — не покрыты шесть защитных ветвей из 1642.
      // Минимум на файл — отдельный гейт: coverage.per-file.json.
      thresholds: {
        statements: 98,
        branches: 98,
        functions: 99,
        lines: 99,
      },
    },
  },
});
