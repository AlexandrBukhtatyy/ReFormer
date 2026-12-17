/**
 * Страж единственности рантайма: штампы копий пакетов в общем для страницы слоте.
 *
 * Две копии ядра на одной странице ломают всё молча: раздваиваются модульные `WeakMap`
 * (`derived-registry`, `signal-node-registry`, кэш ручек `$`), и модель одной копии для другой —
 * чужой объект. Юнит-тесты и dev-сервер видят одну копию, дубль появляется только в собранных
 * бандлах — например, когда два микрофронтенда принесли по своей копии `@reformer/core`.
 *
 * Поэтому ядро штампует себя при загрузке ({@link stampCoreRuntime}): каждая копия кладёт в слот
 * свой {@link CORE_RUNTIME_TOKEN} — объект, уникальный в пределах копии модуля. Вторая копия видит
 * чужой штамп и на странице браузера предупреждает в разработке.
 *
 * Слот — протокол, общий с guard'ом `@reformer/form-registry/guard`: ключ
 * `Symbol.for('reformer.runtime.v1')` в `globalThis` и форма `{ runtimes, strict }`. `Symbol.for`
 * живёт в общем реестре символов — это единственный ключ, совпадающий у независимо собранных копий.
 * Поэтому `checkRuntime()` guard'а видит штампы ядра, а `setRuntimeStrict(true)` guard'а делает
 * штамп второй копии ядра исключением. Менять ключ или форму слота можно только вместе с guard'ом.
 *
 * @module runtime-realm
 */

import { CORE_RUNTIME_TOKEN } from './runtime-token';
import { canReadNodeEnvironment } from './runtime-environment';

/** Ключ слота в `globalThis`; тот же у guard'а `@reformer/form-registry/guard`. */
const RUNTIME_REALM_KEY = Symbol.for('reformer.runtime.v1');

/** Имя пакета ядра в слоте — под ним штамп ищет и guard реестра форм. */
const CORE_PACKAGE = '@reformer/core';

/** Слот штампов: пакет → наблюдённые копии (по идентичности объекта-штампа). */
interface RuntimeRealmSlot {
  runtimes: Map<string, Set<unknown>>;
  /** Штамп второй копии бросает исключение; выставляет `setRuntimeStrict` guard'а. */
  strict: boolean;
}

/** Диагностика дубля: пакет, число копий и что с этим делать. @internal */
export interface RuntimeDiagnostic {
  pkg: string;
  copies: number;
  message: string;
}

/** Состояние слота: дубли и всё, что вообще штамповалось. @internal */
export interface RuntimeCheck {
  ok: boolean;
  duplicates: RuntimeDiagnostic[];
  /** Что штамповалось — чтобы отличить «дублей нет» от «никто не штамповался». */
  observed: { pkg: string; copies: number }[];
}

function realm(): RuntimeRealmSlot {
  const shared = globalThis as unknown as Record<symbol, RuntimeRealmSlot | undefined>;
  return (shared[RUNTIME_REALM_KEY] ??= { runtimes: new Map(), strict: false });
}

/**
 * Сообщение о дубле. Объяснение, чем дубль опасен и как его убрать, — только в разработке: в
 * production (исключение строгого режима) остаётся сам факт — пакет и число копий.
 */
function describeDuplicate(pkg: string, copies: number): string {
  const found = `копий "${pkg}": ${copies}`;
  return /* @__PURE__ */ canReadNodeEnvironment() && process.env.NODE_ENV !== 'production'
    ? `[@reformer/core] на странице загружено ${found}. Копии не видят друг друга: реактивность и ` +
        'реестры ядра раздваиваются, вычисляемые поля затираются, enableWhen молчит. Оставьте одну ' +
        'копию: общий модуль в Module Federation, import map либо externals.'
    : `[@reformer/core] ${found}`;
}

/**
 * Поставить штамп копии пакета в общий слот.
 *
 * Повторный штамп того же объекта дублем не считается: один бандл может инициализироваться
 * дважды (HMR). В строгом режиме слота штамп второй копии бросает исключение.
 *
 * @param pkg - Имя пакета, например `'@reformer/core'`.
 * @param token - Объект, единственный в пределах копии модуля.
 * @internal
 */
export function stampRuntime(pkg: string, token: object): void {
  const slot = realm();
  let copies = slot.runtimes.get(pkg);
  if (!copies) {
    copies = new Set();
    slot.runtimes.set(pkg, copies);
  }
  copies.add(token);
  if (slot.strict && copies.size > 1) throw new Error(describeDuplicate(pkg, copies.size));
}

/**
 * Состояние слота: какие пакеты штамповались и у каких больше одной копии. Ничего не бросает.
 *
 * @internal
 */
export function checkRuntime(): RuntimeCheck {
  const observed = [...realm().runtimes].map(([pkg, copies]) => ({ pkg, copies: copies.size }));
  const duplicates = observed
    .filter((entry) => entry.copies > 1)
    .map((entry) => ({ ...entry, message: describeDuplicate(entry.pkg, entry.copies) }));
  return { ok: duplicates.length === 0, duplicates, observed };
}

/**
 * Штамп ядра: вызывается при загрузке модуля, который входит в общий чанк рантайма, — так любой
 * сабпат штампует копию один раз. Вторая копия ядра на странице даёт предупреждение в разработке.
 *
 * Предупреждает только страница браузера (есть `document`) и не тестовое окружение. Вне браузера
 * две копии в одном процессе законны: SSR и React Server Components держат два графа модулей —
 * серверный и клиентский, — а тесты приложения с `vi.resetModules()` загружают ядро заново. Штамп
 * при этом ставится всегда: `checkRuntime()` guard'а видит обе копии, а его строгий режим делает
 * вторую копию исключением где угодно.
 *
 * @internal
 */
export function stampCoreRuntime(): void {
  stampRuntime(CORE_PACKAGE, CORE_RUNTIME_TOKEN);
  // Штамп ставится при загрузке модуля: в голом ESM без `process` проверка режима не должна
  // ронять импорт — без `process` режим считается production (см. runtime-environment). Счёт копий
  // — внутри ветки разработки: в production сборщик выбрасывает его вместе с ней.
  if (
    /* @__PURE__ */ canReadNodeEnvironment() &&
    process.env.NODE_ENV !== 'production' &&
    process.env.NODE_ENV !== 'test' &&
    typeof document !== 'undefined'
  ) {
    const copies = realm().runtimes.get(CORE_PACKAGE)!.size;
    if (copies > 1) console.warn(describeDuplicate(CORE_PACKAGE, copies));
  }
}
