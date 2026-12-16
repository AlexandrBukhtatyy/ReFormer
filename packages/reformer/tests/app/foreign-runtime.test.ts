/**
 * Контейнер приложения — граница рантайма: объекты другой копии ядра (`FOREIGN_RUNTIME`).
 *
 * Две копии ядра на странице (микрофронтенд без общего модуля) не видят реестров друг друга, и
 * приложение молча ломается: модель другой копии становится значением новой модели, приложение —
 * обычным объектом, поле — сигналом без узла. Поэтому `createApp` (модель, родитель, опции
 * уровней), `app.create` (опции уровня) и проверка для привязок фреймворков бросают
 * `FOREIGN_RUNTIME`: метка `Symbol.for` у объекта есть, а в реестре этой копии его нет.
 *
 * Вторая копия здесь настоящая: `vi.resetModules()` и повторный импорт модулей ядра, а если пакет
 * собран — ещё и `dist` (отдельный граф модулей). Штамп второй копии — в общем слоте, который
 * читает и `checkRuntime()` guard'а реестра форм. Устаревший `dist` — собранный до меток
 * рантайма или с прежними метками приложения — проверку пропускает с причиной в имени теста, а не
 * падает: его объекты не несут меток, которые граница узнаёт, и их не отличить от своих.
 */

import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { createApp } from '../../src/app/create-app';
import { assertOwnRuntime as publicCheck } from '../../src/app/index';
import { assertOwnRuntime, markOwn } from '../../src/app/runtime-check';
import { defineLevel } from '../../src/levels/define-level';
import { createModel } from '../../src/model/create-model';
import { checkRuntime, stampRuntime } from '../../src/runtime-realm';
import { CORE_RUNTIME_TOKEN } from '../../src/runtime-token';
import { forgetRuntimeStamps, runtimeRealm } from '../test-utils/runtime-realm';

/** Вторая копия ядра: модули загружены заново. */
interface SecondCopy {
  readonly app: typeof import('../../src/app/index');
  readonly model: typeof import('../../src/model/index');
}
let copy: SecondCopy;

beforeAll(async () => {
  vi.resetModules();
  copy = {
    app: await import('../../src/app/index'),
    model: await import('../../src/model/index'),
  };
});

afterEach(() => {
  vi.restoreAllMocks();
});

afterAll(() => {
  // Слот штампов общий для процесса: следующий файл начинает с одной копии.
  forgetRuntimeStamps();
  stampRuntime('@reformer/core', CORE_RUNTIME_TOKEN);
});

/** Уровень, опции которого — ручки и фасады модели. */
const boundLevel = defineLevel({
  id: 'test/bound@1',
  setup: (_ctx, options: Record<string, unknown>) => ({ options }),
});

/** Модель второй копии ядра со всеми видами объектов: группа, массив, лист, поле nullable. */
const foreignModel = () =>
  copy.model.createModel({
    user: { name: 'Ann' },
    tags: ['a'],
    page: 0,
    owner: copy.model.nullable(() => ({ name: '' })),
  }) as unknown as {
    user: object;
    tags: object;
    $: { page: object; user: object; tags: object; owner: object };
  };

describe('FOREIGN_RUNTIME — createApp', () => {
  it('модель другой копии ядра — ошибка, а не новая модель над её фасадом', () => {
    expect(() => createApp({ model: foreignModel() })).toThrow(
      /FOREIGN_RUNTIME: createApp: model: модель из другой копии @reformer\/core/
    );
    // Своя модель — как есть.
    const own = createModel({ page: 1 });
    expect(createApp({ model: own }).model).toBe(own);
  });

  it('родитель из другой копии ядра — ошибка', () => {
    const foreignApp = copy.app.createApp({ start: 'manual' });
    expect(() => createApp({ parent: foreignApp as never })).toThrow(
      /FOREIGN_RUNTIME: createApp: parent: приложение из другой копии/
    );
    // И наоборот: вторая копия не принимает приложение этой.
    const own = createApp({ start: 'manual' });
    expect(() => copy.app.createApp({ parent: own as never })).toThrow(/FOREIGN_RUNTIME/);
  });

  it('ручка, фасад или лист модели другой копии в опциях уровня — ошибка с путём опции', () => {
    const model = foreignModel();
    const cases: Array<[Record<string, unknown>, RegExp]> = [
      [{ page: model.$.page }, /levels\.bound\.page: модель/],
      [{ user: model.$.user }, /levels\.bound\.user: модель/],
      [{ tags: model.$.tags }, /levels\.bound\.tags: модель/],
      [{ owner: model.$.owner }, /levels\.bound\.owner: модель/],
      [{ profile: model.user }, /levels\.bound\.profile: модель/],
      [{ list: model.tags }, /levels\.bound\.list: модель/],
      [{ state: { pageIndex: model.$.page } }, /levels\.bound\.state\.pageIndex: модель/],
    ];
    for (const [options, message] of cases) {
      expect(() => createApp({ levels: () => ({ bound: boundLevel(options) }) })).toThrow(message);
    }
    // Своя модель, данные в массивах и чужое глубже второго уровня — без проверки.
    const own = createModel({ page: 0, user: { name: '' } });
    const app = createApp({
      levels: () => ({
        bound: boundLevel({
          page: own.$.page,
          user: own.user,
          rows: [model.$.page],
          deep: { nested: { handle: model.$.page } },
        }),
      }),
    });
    expect(app.bound.options.page).toBe(own.$.page);
  });

  it('лицо уровня или приложение другой копии в опциях — ошибка; ошибка не оборачивается', () => {
    const foreignApp = copy.app.createApp({
      levels: () => ({ bound: copy.app.defineLevel({ id: 'x@1', setup: () => ({}) })() }),
    }) as unknown as { bound: object };
    // Ошибка опций — сама FOREIGN_RUNTIME, а не LEVEL_SETUP_FAILED с ней в cause.
    expect(() =>
      createApp({ levels: () => ({ bound: boundLevel({ face: foreignApp.bound }) }) })
    ).toThrow(/^\[@reformer\/core\] FOREIGN_RUNTIME: levels\.bound\.face: лицо уровня из другой/);
    expect(() => createApp({ levels: () => ({ bound: boundLevel({ app: foreignApp }) }) })).toThrow(
      /levels\.bound\.app: приложение из другой копии/
    );
  });
});

describe('FOREIGN_RUNTIME — app.create и привязки', () => {
  it('app.create: опции с объектом другой копии — ошибка, уровень не собран', () => {
    const app = createApp();
    expect(() => app.create(boundLevel({ page: foreignModel().$.page }), { key: 'page' })).toThrow(
      /FOREIGN_RUNTIME: app\.create\(page\)\.page: модель/
    );
    expect(app.inspect().levels).toEqual([]);
    // Своё лицо — проходит.
    const face = app.create(boundLevel({}));
    expect(() => assertOwnRuntime(face, 'useLevel')).not.toThrow();
  });

  it('проверка для привязок: своё приложение и не объекты ядра проходят, чужое — ошибка', () => {
    const own = createApp({ start: 'manual' });
    expect(() => assertOwnRuntime(own, 'AppProvider')).not.toThrow();
    for (const value of [undefined, null, 1, 'app', {}, [], () => {}]) {
      expect(() => assertOwnRuntime(value, 'AppProvider')).not.toThrow();
    }
    const foreignApp = copy.app.createApp({ start: 'manual' });
    expect(() => assertOwnRuntime(foreignApp, 'AppProvider')).toThrow(
      /FOREIGN_RUNTIME: AppProvider: приложение из другой копии/
    );
    // Своей привязке и точке монтирования проверку отдаёт вход @reformer/core/app.
    expect(publicCheck).toBe(assertOwnRuntime);
  });

  it('объект, который отвечает на любой ключ (прокси-заглушка), — не объект ядра', () => {
    // Заглушка отвечает и на символы меток: признак чужого — только значения протокола.
    const stubs = [
      new Proxy({}, { get: () => () => undefined }),
      new Proxy({}, { get: () => 'stub' }),
      new Proxy({}, { get: () => null }),
    ];
    for (const stub of stubs) {
      expect(() => assertOwnRuntime(stub, 'useLevel')).not.toThrow();
      const app = createApp({ levels: () => ({ bound: boundLevel({ client: stub }) }) });
      expect(app.bound.options.client).toBe(stub);
      app.dispose();
    }
  });

  it('замороженное лицо не метится — и не считается чужим', () => {
    const frozen = Object.freeze({ value: 1 });
    markOwn(frozen, 'level');
    expect(() => assertOwnRuntime(frozen, 'useLevel')).not.toThrow();
  });

  it('в production — короткое сообщение: код и место', () => {
    vi.stubEnv('NODE_ENV', 'production');
    expect(() => createApp({ model: foreignModel() })).toThrow(
      /^\[@reformer\/core\] FOREIGN_RUNTIME: createApp: model$/
    );
  });
});

describe('штамп второй копии', () => {
  it('вторая копия поставила свой штамп в общий слот — дубль видит checkRuntime()', () => {
    // Слот `Symbol.for('reformer.runtime.v1')` — протокол, общий с guard'ом реестра форм: его
    // checkRuntime() читает тот же слот (совместимость со штампом ядра проверяет тест guard'а).
    expect(runtimeRealm()?.runtimes.get('@reformer/core')?.size).toBe(2);
    const check = checkRuntime();
    expect(check.ok).toBe(false);
    expect(check.duplicates).toEqual([
      expect.objectContaining({ pkg: '@reformer/core', copies: 2 }),
    ]);
  });
});

const distModel = resolve(__dirname, '../../dist/model.js');
const distApp = resolve(__dirname, '../../dist/app.js');

/** Метки рантайма, по которым граница узнаёт объекты другой копии: приложение, фасад, лист. */
const RUNTIME_MARKS = ['reformer.app', 'reformer.model', 'reformer.model-leaf'];

/**
 * Метка лица уровня прежней сборки: тогда у приложения и лица были отдельные метки со значением
 * `true`, а теперь метка одна, и её значение — что это.
 */
const EARLIER_FACE_MARK = 'reformer.app-level';

/** Текст модуля `dist` и его статических импортов из `dist` (чанки). */
function bundleText(entry: string): string {
  const seen = new Set<string>();
  const parts: string[] = [];
  const visit = (file: string): void => {
    if (seen.has(file) || !existsSync(file)) return;
    seen.add(file);
    const text = readFileSync(file, 'utf8');
    parts.push(text);
    for (const [, path] of text.matchAll(/(?:from|import)\s*["'](\.\/[^"']+)["']/g)) {
      visit(resolve(dirname(file), path!));
    }
  };
  visit(entry);
  return parts.join('\n');
}

/** Есть ли в тексте модулей метка `Symbol.for(<ключ>)` — в любых кавычках. */
const hasMark = (text: string, key: string): boolean =>
  text.includes(`Symbol.for("${key}")`) || text.includes(`Symbol.for('${key}')`);

/**
 * Почему `dist` не годится второй копией: не собран или собран до меток рантайма (по содержимому
 * его модулей). `undefined` — годится.
 */
function distSkipReason(): string | undefined {
  if (!existsSync(distModel) || !existsSync(distApp)) return 'dist не собран';
  const text = bundleText(distApp) + bundleText(distModel);
  const missing = RUNTIME_MARKS.filter((mark) => !hasMark(text, mark));
  if (missing.length > 0) {
    return `dist собран до меток рантайма (${missing.join(', ')}) — пересоберите пакет`;
  }
  return hasMark(text, EARLIER_FACE_MARK)
    ? 'dist собран с прежними метками приложения — пересоберите пакет'
    : undefined;
}

const skipDist = distSkipReason();
const DIST_TITLE = 'модель и приложение из dist для исходников — другая копия ядра';

describe('FOREIGN_RUNTIME — собранный dist как вторая копия', () => {
  it.skipIf(skipDist !== undefined)(
    skipDist === undefined ? DIST_TITLE : `${DIST_TITLE} (пропуск: ${skipDist})`,
    async () => {
      const dist = {
        model: (await import(/* @vite-ignore */ pathToFileURL(distModel).href)) as {
          createModel(value: object): { $: { page: object } };
        },
        app: (await import(/* @vite-ignore */ pathToFileURL(distApp).href)) as {
          createApp(options: object): object;
        },
      };
      expect(() => createApp({ model: dist.model.createModel({ page: 0 }) })).toThrow(
        /FOREIGN_RUNTIME/
      );
      const model = dist.model.createModel({ page: 0 });
      expect(() =>
        createApp({ levels: () => ({ bound: boundLevel({ page: model.$.page }) }) })
      ).toThrow(/FOREIGN_RUNTIME/);
      expect(() => createApp({ parent: dist.app.createApp({ start: 'manual' }) as never })).toThrow(
        /FOREIGN_RUNTIME/
      );
    }
  );
});
