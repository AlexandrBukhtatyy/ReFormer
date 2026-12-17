/**
 * Страж единственности рантайма в самом ядре (`src/runtime-realm.ts`).
 *
 * Ядро штампует себя при загрузке: каждая копия кладёт свой `CORE_RUNTIME_TOKEN` в слот
 * `globalThis[Symbol.for('reformer.runtime.v1')]`, вторая копия на странице браузера
 * предупреждает в разработке; вне браузера (SSR) и в тестовом окружении — молчит. Слот — протокол,
 * общий с guard'ом `@reformer/form-registry/guard`: ключ и форма `{ runtimes, strict }` совпадают,
 * поэтому guard видит штампы ядра, а его строгий режим делает штамп второй копии исключением.
 *
 * Вторая копия здесь настоящая: `vi.resetModules()` и повторный импорт модулей ядра.
 */

import { afterEach, describe, expect, it, vi } from 'vitest';
import { CORE_RUNTIME_TOKEN } from '../../../src/runtime-token';
import { checkRuntime, stampCoreRuntime, stampRuntime } from '../../../src/runtime-realm';
import { createModel } from '../../../src/model/create-model';
import { leafNodeOf } from '../../../src/model/model-nodes';
import {
  RUNTIME_REALM_KEY,
  forgetRuntimeStamps,
  runtimeRealm,
  type RuntimeRealmSlot,
} from '../../test-utils/runtime-realm';

/** Штампы ядра в слоте. */
const coreStamps = (): Set<unknown> | undefined => runtimeRealm()?.runtimes.get('@reformer/core');

/** Вторая копия ядра: модули загружаются заново и штампуют свой объект. */
async function loadSecondCopy(): Promise<typeof import('../../../src/model/model-nodes')> {
  vi.resetModules();
  return import('../../../src/model/model-nodes');
}

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  // Слот общий для файла: следующий тест начинает с копии, загруженной статическим импортом.
  forgetRuntimeStamps();
  stampRuntime('@reformer/core', CORE_RUNTIME_TOKEN);
});

describe('runtime-realm — штамп ядра при загрузке', () => {
  it('загрузка ядра ставит один штамп — CORE_RUNTIME_TOKEN этой копии', () => {
    expect([...(coreStamps() ?? [])]).toEqual([CORE_RUNTIME_TOKEN]);
    expect(checkRuntime()).toEqual({
      ok: true,
      duplicates: [],
      observed: [{ pkg: '@reformer/core', copies: 1 }],
    });
  });

  it('повторный штамп той же копии дублем не считается', () => {
    stampCoreRuntime();
    stampCoreRuntime();
    expect(coreStamps()?.size).toBe(1);
  });

  it('вторая копия ядра на странице браузера — предупреждение в разработке', async () => {
    vi.stubEnv('NODE_ENV', 'development');
    vi.stubGlobal('document', {});
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});

    await loadSecondCopy();

    expect(coreStamps()?.size).toBe(2);
    expect(warn).toHaveBeenCalledTimes(1);
    expect(String(warn.mock.calls[0]![0])).toMatch(/копий "@reformer\/core": 2/);
    expect(checkRuntime().duplicates.map((duplicate) => duplicate.pkg)).toEqual(['@reformer/core']);
  });

  it('на странице браузера одна копия — без предупреждения', () => {
    vi.stubEnv('NODE_ENV', 'development');
    vi.stubGlobal('document', {});
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});

    stampCoreRuntime();

    expect(coreStamps()?.size).toBe(1);
    expect(warn).not.toHaveBeenCalled();
  });

  it('вне браузера (SSR, React Server Components) вторая копия законна и молчит', async () => {
    vi.stubEnv('NODE_ENV', 'development');
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});

    await loadSecondCopy();

    expect(typeof document).toBe('undefined');
    expect(warn).not.toHaveBeenCalled();
    // Штамп есть: guard реестра форм видит обе копии.
    expect(coreStamps()?.size).toBe(2);
  });

  it('в тестах приложения (NODE_ENV=test, vi.resetModules) вторая копия молчит и в браузере', async () => {
    vi.stubEnv('NODE_ENV', 'test');
    vi.stubGlobal('document', {});
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});

    await loadSecondCopy();

    expect(warn).not.toHaveBeenCalled();
    expect(coreStamps()?.size).toBe(2);
  });

  it('в production вторая копия не предупреждает, но штамп в слоте есть', async () => {
    vi.stubEnv('NODE_ENV', 'production');
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});

    await loadSecondCopy();

    expect(warn).not.toHaveBeenCalled();
    expect(coreStamps()?.size).toBe(2);
  });

  it('без process (голый ESM) штамп второй копии не роняет загрузку и молчит', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    coreStamps()!.add({ runtime: 'reformer-core', v: 1 }); // штамп другой копии
    let thrown: unknown;
    vi.stubGlobal('process', undefined);
    try {
      stampCoreRuntime();
    } catch (error) {
      thrown = error;
    } finally {
      vi.unstubAllGlobals();
    }

    expect(thrown).toBeUndefined();
    expect(warn).not.toHaveBeenCalled();
  });

  it('строгий режим слота: штамп второй копии бросает', () => {
    runtimeRealm()!.strict = true;
    coreStamps()!.add({ runtime: 'reformer-core', v: 1 });

    expect(() => stampCoreRuntime()).toThrow(/копий "@reformer\/core": 2\. Копии не видят/);
  });

  it('строгий режим в production: исключение называет пакет и число копий, без объяснения', () => {
    vi.stubEnv('NODE_ENV', 'production');
    runtimeRealm()!.strict = true;
    coreStamps()!.add({ runtime: 'reformer-core', v: 1 });

    expect(() => stampCoreRuntime()).toThrow(
      new Error('[@reformer/core] копий "@reformer/core": 2')
    );
  });
});

describe('runtime-realm — протокол слота, общий с guard реестра форм', () => {
  it('слот — globalThis[Symbol.for("reformer.runtime.v1")] формы { runtimes, strict }', () => {
    const slot = (globalThis as unknown as Record<symbol, RuntimeRealmSlot>)[
      Symbol.for('reformer.runtime.v1')
    ];
    expect(slot).toBe(runtimeRealm());
    expect(slot.runtimes).toBeInstanceOf(Map);
    expect(slot.strict).toBe(false);
    expect(slot.runtimes.get('@reformer/core')).toBeInstanceOf(Set);
  });

  it('слот, заведённый guardом до загрузки ядра, ядро дополняет, а не заменяет', async () => {
    forgetRuntimeStamps();
    const guardSlot: RuntimeRealmSlot = { runtimes: new Map(), strict: false };
    guardSlot.runtimes.set('@preact/signals-core', new Set([class Signal {}]));
    (globalThis as unknown as Record<symbol, RuntimeRealmSlot>)[RUNTIME_REALM_KEY] = guardSlot;

    await loadSecondCopy();

    expect(runtimeRealm()).toBe(guardSlot);
    expect([...guardSlot.runtimes.keys()]).toEqual(['@preact/signals-core', '@reformer/core']);
    expect(guardSlot.runtimes.get('@reformer/core')?.size).toBe(1);
  });

  it('checkRuntime: дубль любого пакета с объяснением, что делать', () => {
    stampRuntime('@preact/signals-core', class Signal {});
    stampRuntime('@preact/signals-core', class Signal {});

    const result = checkRuntime();

    expect(result.ok).toBe(false);
    expect(result.observed).toEqual([
      { pkg: '@reformer/core', copies: 1 },
      { pkg: '@preact/signals-core', copies: 2 },
    ]);
    expect(result.duplicates).toHaveLength(1);
    expect(result.duplicates[0]!.message).toMatch(/Module Federation, import map либо externals/);
  });
});

describe('метка листа модели — из общего реестра символов', () => {
  it('лист модели узнаёт и другая копия ядра', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const model = createModel({ name: 'Анна' });

    const copy = await loadSecondCopy();

    expect(copy.leafNodeOf).not.toBe(leafNodeOf);
    expect(copy.leafNodeOf(model.$.name)?.path).toBe('name');
    expect(copy.leafNodeOf(model.$.name)).toBe(leafNodeOf(model.$.name));
  });
});
