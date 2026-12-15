/**
 * Ядро штампует свою копию рантайма само — guard видит его без ручного `stampRuntime`.
 *
 * Кода друг у друга ядро и guard не берут: у guard нет зависимостей, он грузится раньше всего
 * остального. Совместимость держится только на общем протоколе слота (ключ
 * `Symbol.for('reformer.runtime.v1')` в globalThis), поэтому проверить её можно лишь вместе с
 * собранным ядром — юнит-тесты каждой стороны видят только свою половину протокола.
 */
import { describe, it, expect } from 'vitest';
import { CORE_RUNTIME_TOKEN } from '@reformer/core';
import { checkRuntime } from './realm';

type RealmSlot = { runtimes: Map<string, Set<unknown>> };

describe('guard — штамп собранного ядра', () => {
  it('загрузка @reformer/core ставит один штамп, и guard его видит', () => {
    const check = checkRuntime();
    expect(check.ok).toBe(true);
    expect(check.observed).toContainEqual({ pkg: '@reformer/core', copies: 1 });

    const slot = (globalThis as unknown as Record<symbol, RealmSlot>)[
      Symbol.for('reformer.runtime.v1')
    ];
    expect([...(slot.runtimes.get('@reformer/core') ?? [])]).toEqual([CORE_RUNTIME_TOKEN]);
  });
});
