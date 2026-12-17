/**
 * `useLevel` — лицо уровня как ссылки Vue: сигнал — `shallowRef` с его значением, остальное — как
 * есть.
 *
 * Лицо уровня — объект с сигналами (`code`, `status`), командами (`set`) и функциями чтения
 * (`t`, `can`). Ссылка на сигнал заводится лениво, при первом чтении поля: компонент подписан
 * только на то, что прочитал. Команды отдаются как есть (метка `ctx.command`), а вызов другой
 * функции подписывает текущий рендер на все сигналы лица: что она читает внутри, мосту не видно.
 *
 * Карта сигнальных полей лица считается один раз и живёт в `WeakMap`: лицо собрано раз и навсегда,
 * поля у него не появляются.
 *
 * @module platforms/vue/use-level
 */

import type { ReadonlySignal } from '@preact/signals-core';
import type { ShallowRef } from 'vue';
// Значения рантайма — голым спецификатором входа ядра: мост не делит чанков с рантаймом.
import { assertOwnRuntime } from '@reformer/core/app';
import { isSignal } from '@reformer/core/signals';
import { bridgeSignals, isServerRender, readOnce, requireScope } from './signals';

/**
 * Лицо уровня для Vue: сигнал — ссылка только для чтения с его значением, команда и прочее — как
 * есть.
 *
 * @typeParam F - Лицо уровня.
 * @group Vue
 */
export type LevelRefs<F> = {
  readonly [K in keyof F]: F[K] extends ReadonlySignal<infer V> ? Readonly<ShallowRef<V>> : F[K];
};

/** Метка команды уровня (`ctx.command`) — общая для копий ядра. */
const COMMAND_MARK = Symbol.for('reformer.command');

/** Сигнальные поля лица и цель прокси. */
interface LevelFields {
  readonly signals: ReadonlyMap<string, ReadonlySignal<unknown>>;
  /** Цель прокси: перечисляемые ключи лица, значения берёт ловушка `get`. */
  readonly shape: Readonly<Record<string, undefined>>;
}

/** Лицо → его сигнальные поля. */
const fieldsCache = new WeakMap<object, LevelFields>();

/** Сигнальные поля лица; первый раз — с проверкой границы рантайма. */
function fieldsOf(face: object): LevelFields {
  let fields = fieldsCache.get(face);
  if (fields === undefined) {
    assertOwnRuntime(face, 'useLevel');
    const signals = new Map<string, ReadonlySignal<unknown>>();
    const shape: Record<string, undefined> = {};
    for (const key of Object.keys(face)) {
      const value = (face as Record<string, unknown>)[key];
      if (isSignal(value)) signals.set(key, value);
      shape[key] = undefined;
    }
    fields = { signals, shape };
    fieldsCache.set(face, fields);
  }
  return fields;
}

/** Функция лица, объявленная без `ctx.command`: её вызов читает неизвестно что. */
const isReader = (value: unknown): value is (...args: unknown[]) => unknown =>
  typeof value === 'function' &&
  (value as unknown as Record<symbol, unknown>)[COMMAND_MARK] !== true;

/**
 * Лицо уровня в компоненте Vue: сигналы — ссылками, команды — как есть. Вызывается в `setup`.
 *
 * - **Подписка по прочитанному.** Ссылка на сигнал заводится при первом чтении поля, и компонент
 *   перерисовывается только от сигналов, которые прочитал. Поля можно разобрать в `setup`
 *   (`const { code, set } = useLevel(app.language)`) — ссылки от этого не теряют реактивности, а
 *   из `setup` шаблон разворачивает их сам.
 * - **Команды** (`ctx.command` и `dispose` лица) — те же функции, что у лица: стабильные ссылки.
 * - **Функция без `ctx.command`** (`t`, `can`, `row`) отдаётся обёрткой: её вызов подписывает
 *   текущий рендер на все сигналы лица — что она читает внутри, мосту не видно.
 * - **Снятие.** Подписки живут в области, где вызван `useLevel` (`setup` компонента), и снимаются с
 *   ней. Вызов вне области в разработке — ошибка.
 * - **Сервер.** При рендере на сервере ссылки — текущие значения, без подписок.
 * - **Граница рантайма.** Лицо уровня другой копии ядра — ошибка `FOREIGN_RUNTIME`.
 *
 * Работает с любым лицом: уровня приложения (`app.theme`), локального (`useAppLevel`) и уровня вне
 * приложения (`createLevel`). Вложенное лицо (`table.selection`) — своим вызовом `useLevel`.
 *
 * @typeParam F - Лицо уровня.
 * @param face - Лицо уровня.
 * @returns Вид лица для Vue: только для чтения.
 * @throws LevelError `FOREIGN_RUNTIME` — лицо уровня другой копии ядра.
 * @throws Error — в разработке, если вызван вне области Vue.
 *
 * @example
 * ```ts
 * import { defineComponent, h } from 'vue';
 * import { useApp, useLevel } from '@reformer/core/vue';
 *
 * export const ThemeSwitch = defineComponent({
 *   setup() {
 *     const { resolved, set } = useLevel(useApp().theme);
 *     return () =>
 *       h(
 *         'button',
 *         { onClick: () => set(resolved.value === 'dark' ? 'light' : 'dark') },
 *         resolved.value
 *       );
 *   },
 * });
 * ```
 *
 * @group Vue
 */
export function useLevel<F extends object>(face: F): LevelRefs<F> {
  const fields = fieldsOf(face);
  const server = isServerRender();
  const scope = server ? undefined : requireScope('useLevel');
  const refs = new Map<string, Readonly<ShallowRef<unknown>>>();
  const readers = new Map<string, (...args: unknown[]) => unknown>();
  /** Ссылка, которая меняется со сменой любого сигнала лица: на неё подписывает вызов функции. */
  let whole: Readonly<ShallowRef<unknown>> | undefined;

  /**
   * Ссылка на значение из сигналов в области `useLevel`: поле читают и в рендере, где своей
   * области нет. Снятая область (компонент размонтирован) и сервер — значение без подписки.
   */
  const refOf = <T>(read: () => T): Readonly<ShallowRef<T>> => {
    if (server || (scope !== undefined && !scope.active)) return readOnce(read);
    return scope === undefined ? bridgeSignals(read) : scope.run(() => bridgeSignals(read))!;
  };

  const signalRef = (key: string, signal: ReadonlySignal<unknown>) => {
    let ref = refs.get(key);
    if (ref === undefined) refs.set(key, (ref = refOf(() => signal.value)));
    return ref;
  };

  const reader = (key: string) => {
    let wrapped = readers.get(key);
    if (wrapped === undefined) {
      wrapped = (...args: unknown[]) => {
        if (!server) {
          whole ??= refOf(() => {
            for (const signal of fields.signals.values()) void signal.value;
            return {};
          });
          void whole.value;
        }
        return ((face as Record<string, unknown>)[key] as (...a: unknown[]) => unknown)(...args);
      };
      readers.set(key, wrapped);
    }
    return wrapped;
  };

  return new Proxy(fields.shape, {
    get(_, key) {
      // Символы лица — метки ядра (копия рантайма): вид — не лицо, и граница рантайма не должна
      // принять его за лицо другой копии.
      if (typeof key !== 'string') return undefined;
      const signal = fields.signals.get(key);
      if (signal !== undefined) return signalRef(key, signal);
      const value = (face as Record<string, unknown>)[key];
      return isReader(value) ? reader(key) : value;
    },
    // Вид только для чтения: запись ушла бы в общую цель прокси, а не в уровень.
    set: () => false,
    deleteProperty: () => false,
    defineProperty: () => false,
  }) as unknown as LevelRefs<F>;
}
