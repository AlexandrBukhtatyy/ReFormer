/**
 * Слот штампов копий рантайма (`globalThis[Symbol.for('reformer.runtime.v1')]`) в тестах.
 *
 * Ядро штампует себя при загрузке, и вторая копия даёт предупреждение в разработке. Тест, который
 * загружает модули ядра заново (`vi.resetModules()` + динамический импорт), получает именно вторую
 * копию — намеренно, а не по аварии. Такой тест забывает штампы перед загрузкой, чтобы
 * предупреждение о дубле не смешивалось с тем, что он проверяет.
 *
 * @module test-utils/runtime-realm
 */

/** Ключ слота — тот же, что у ядра и у guard'а реестра форм. */
export const RUNTIME_REALM_KEY = Symbol.for('reformer.runtime.v1');

/** Слот штампов, как его видят ядро и guard. */
export interface RuntimeRealmSlot {
  runtimes: Map<string, Set<unknown>>;
  strict: boolean;
}

/** Текущий слот; `undefined` — никто ещё не штамповался. */
export function runtimeRealm(): RuntimeRealmSlot | undefined {
  return (globalThis as unknown as Record<symbol, RuntimeRealmSlot | undefined>)[RUNTIME_REALM_KEY];
}

/** Забыть все штампы: следующая загрузка ядра — снова первая копия. */
export function forgetRuntimeStamps(): void {
  delete (globalThis as unknown as Record<symbol, unknown>)[RUNTIME_REALM_KEY];
}
