/**
 * Проверка: в собранных браузерных бандлах нет node-глобалей.
 *
 * `process.env.NODE_ENV` — самый частый способ отличить dev от prod, и в приложении со сборщиком
 * он работает: бандлер его подставляет. Но пакет, загруженный как ГОЛЫЙ ESM (import map,
 * web-component, Module Federation без прогона через define) получает `ReferenceError:
 * process is not defined` — то есть падает не там, где ошибка, и не с тем сообщением.
 *
 * Проверка узкая намеренно: она смотрит только те пакеты, которые обязаны работать без сборщика.
 *
 * Проверок две. Пакеты из `TARGETS` не должны упоминать node-глобали вовсе — их ищут по тексту.
 * Пакеты из `IMPORT_TARGETS` читают `process.env.NODE_ENV` намеренно, под проверкой среды, — их
 * dist импортируется в Node, из которого убран `process`.
 *
 * Модуль же отдаёт саму проверку (`checkNoNodeGlobals`) другим наборам каталогов.
 */
import { readFileSync, existsSync, readdirSync, statSync } from 'node:fs';
import { createRequire } from 'node:module';
import { spawnSync } from 'node:child_process';
import { join, relative, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

/**
 * Пакеты и каталоги, обязанные работать без Node.
 *
 * `@reformer/form-registry` — потому что его грузят голым ESM (import map, web-component,
 * Module Federation), где `process` не определён.
 *
 * `@reformer/form-intent` — потому что печать правил вкладывается в плагины билдера, а они
 * исполняются в браузере.
 *
 * `@reformer/mcp` — клиент MCP, он запускается под Node, и проверяется только его `dist/contract`:
 * контракт протокола и типы рабочей области обязаны оставаться чистыми — их импортирует сторона
 * сервиса, в том числе собранная в браузер.
 */
const TARGETS = [
  { name: '@reformer/form-registry', dir: 'packages/reformer-form-registry/dist' },
  { name: '@reformer/form-intent', dir: 'packages/reformer-form-intent/dist' },
  { name: '@reformer/mcp (contract)', dir: 'packages/reformer-mcp/dist/contract' },
];

/**
 * Пакеты, чей dist проверяется импортом в Node без `process`, а не поиском по тексту.
 *
 * `@reformer/core` — ветки разработки ядра читают `process.env.NODE_ENV` намеренно: сборщик
 * приложения подставляет строку и вырезает их в production. Поэтому текст `process.env` в dist
 * есть, но читается выражение только после `canReadNodeEnvironment()`. Проверяется обещанное
 * голому ESM (CDN, import map, Deno): импорт каждого модуля dist и сценарий на модели и форме без
 * `process` не бросают. Сценарий нужен потому, что импорт веток разработки не исполняет: они
 * срабатывают в `set` модели, в сборке формы, внутри `computed`.
 *
 * Внешние зависимости (`react`, мост `use-sync-external-store`) загружаются заранее, пока `process`
 * есть: в голом ESM их приносит хост — import map на сборки CDN, где `NODE_ENV` уже подставлен.
 * Проверяется собственный код пакета.
 */
const IMPORT_TARGETS = [
  {
    name: '@reformer/core',
    dir: 'packages/reformer/dist',
    async scenario(load) {
      const { createModel } = await load('model.js');
      const model = createModel({ user: { name: 'Анна', city: 'Москва' } });
      // Снимок группы считает computed; в разработке он заморожен.
      if (model.$.user.value.name !== 'Анна') throw new Error('снимок группы не совпал с моделью');
      model.set({ user: { name: 'Борис' } }); // неполный объект: в разработке — предупреждение
      const { createForm } = await load('index.js');
      const form = createForm({
        initial: { email: '' },
        schema: (formModel) => ({ children: [{ model: formModel.$.email, unknownKey: true }] }),
      });
      form.dispose();
    },
  },
];

/** Что ищем. Строки в комментариях не в счёт — комментарии вырезаются заранее. */
const FORBIDDEN = [
  { re: /\bprocess\s*\.\s*env\b/, what: 'process.env' },
  { re: /\bprocess\s*\.\s*(cwd|platform|version)\b/, what: 'process.*' },
  { re: /\b__dirname\b/, what: '__dirname' },
  { re: /\brequire\s*\(/, what: 'require()' },
];

const stripComments = (s) => s.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/.*$/gm, '$1');

/** Все `.js` каталога, рекурсивно и в стабильном порядке. */
function collectJsFiles(dir) {
  const files = [];
  const walk = (d) => {
    for (const e of readdirSync(d)) {
      const p = join(d, e);
      if (statSync(p).isDirectory()) walk(p);
      else if (e.endsWith('.js')) files.push(p);
    }
  };
  walk(dir);
  return files.sort();
}

/**
 * Проверить каталоги собранных бандлов. `dir` — относительно `base` или абсолютный.
 *
 * @returns {boolean} есть ли node-глобали хоть в одном каталоге
 */
export function checkNoNodeGlobals(targets, base = process.cwd()) {
  let failed = false;
  for (const { name, dir: target } of targets) {
    const dir = resolve(base, target);
    if (!existsSync(dir)) {
      console.log(`⏭  ${name}: dist/ нет, пропуск (соберите пакет)`);
      continue;
    }
    // Обход рекурсивный: у ядра MCP вложенные каталоги (core/docs, core/index, core/tools),
    // и плоский readdirSync проверял бы один верхний уровень, молча пропуская всё остальное.
    const files = collectJsFiles(dir);

    const hits = [];
    for (const f of files) {
      const code = stripComments(readFileSync(f, 'utf8'));
      for (const { re, what } of FORBIDDEN) {
        if (re.test(code)) hits.push(`${relative(dir, f).split('\\').join('/')}: ${what}`);
      }
    }
    if (hits.length) {
      failed = true;
      console.error(`✗ ${name}: node-глобали в браузерном бандле:`);
      hits.forEach((h) => console.error(`    ${h}`));
      console.error(
        `    В голом ESM это даёт ReferenceError. Замените на рантайм-флаг (см. setRuntimeStrict).`
      );
    } else {
      console.log(`✓ ${name}: ${files.length} файлов dist/ без node-глобалей`);
    }
  }
  return failed;
}

/** Флаг дочернего процесса: импорт dist одного пакета из `IMPORT_TARGETS` без `process`. */
const IMPORT_WITHOUT_PROCESS = '--import-without-process';

/** Внешние спецификаторы модуля: `from 'x'`, `import 'x'` и `import('x')`, кроме относительных. */
function bareSpecifiers(code) {
  return [...code.matchAll(/(?:\bfrom|\bimport)\s*\(?\s*["']([^"'./][^"']*)["']/g)].map(
    (m) => m[1]
  );
}

/**
 * Импортировать dist пакетов из `targets` в Node без `process` — каждый в своём дочернем процессе:
 * удалённую глобаль не вернуть так, чтобы она не повлияла на остальные проверки.
 *
 * @returns {boolean} упал ли импорт или сценарий хоть одного пакета
 */
export function checkImportWithoutProcess(targets, base = process.cwd()) {
  let failed = false;
  for (const { name, dir: target } of targets) {
    if (!existsSync(resolve(base, target))) {
      console.log(`⏭  ${name}: dist/ нет, пропуск (соберите пакет)`);
      continue;
    }
    const child = spawnSync(
      process.execPath,
      [fileURLToPath(import.meta.url), IMPORT_WITHOUT_PROCESS, name, base],
      { stdio: 'inherit' }
    );
    if (child.status !== 0) failed = true;
  }
  return failed;
}

/**
 * Дочерний процесс: заранее загрузить внешние зависимости dist, убрать `process` и импортировать
 * каждый модуль dist, затем выполнить сценарий пакета.
 *
 * @returns {Promise<boolean>} упал ли импорт или сценарий
 */
async function importWithoutProcess(name, base) {
  const target = IMPORT_TARGETS.find((candidate) => candidate.name === name);
  if (!target) throw new Error(`неизвестный пакет проверки импорта: ${name}`);
  const dir = resolve(base, target.dir);
  const files = collectJsFiles(dir);

  // Зависимости грузятся от каталога пакета — так же, как их найдёт dist. CommonJS-модули
  // (`react`, мост) попадают в кэш, и импорт из dist получает уже исполненный модуль.
  const requireFromPackage = createRequire(join(dir, '..', 'package.json'));
  const externals = new Set(files.flatMap((file) => bareSpecifiers(readFileSync(file, 'utf8'))));
  for (const specifier of externals) {
    try {
      requireFromPackage(specifier);
    } catch {
      // Только ESM без варианта для require: dist загрузит её сам, и если она читает `process`
      // при импорте, проверка это покажет.
    }
  }

  const failures = [];
  const descriptor = Object.getOwnPropertyDescriptor(globalThis, 'process');
  Reflect.deleteProperty(globalThis, 'process');
  try {
    if (typeof globalThis.process !== 'undefined') failures.push('process не удалось убрать');
    for (const file of files) {
      try {
        await import(pathToFileURL(file).href);
      } catch (error) {
        failures.push(`${relative(dir, file).split('\\').join('/')}: ${error?.message ?? error}`);
      }
    }
    if (target.scenario) {
      try {
        await target.scenario((path) => import(pathToFileURL(join(dir, path)).href));
      } catch (error) {
        failures.push(`сценарий: ${error?.stack ?? error}`);
      }
    }
  } finally {
    Object.defineProperty(globalThis, 'process', descriptor);
  }

  if (failures.length > 0) {
    console.error(`✗ ${name}: dist/ без process падает:`);
    failures.forEach((failure) => console.error(`    ${failure}`));
    console.error(
      '    В голом ESM (CDN, import map, Deno) это ReferenceError. Читайте NODE_ENV после ' +
        'проверки среды или вынесите зависимость в external.'
    );
    return true;
  }
  console.log(
    `✓ ${name}: ${files.length} файлов dist/ импортируются без process` +
      (target.scenario ? ', сценарий проходит' : '')
  );
  return false;
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const repoRoot = resolve(fileURLToPath(import.meta.url), '..', '..');
  const childAt = process.argv.indexOf(IMPORT_WITHOUT_PROCESS);
  if (childAt !== -1) {
    const [name, base] = process.argv.slice(childAt + 1);
    process.exit((await importWithoutProcess(name, base)) ? 1 : 0);
  }
  const textFailed = checkNoNodeGlobals(TARGETS, repoRoot);
  const importFailed = checkImportWithoutProcess(IMPORT_TARGETS, repoRoot);
  process.exit(textFailed || importFailed ? 1 : 0);
}
