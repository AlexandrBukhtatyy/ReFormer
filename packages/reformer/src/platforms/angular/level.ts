/**
 * `injectLevel` — лицо уровня для шаблонов Angular: сигналы ядра — сигналами Angular.
 *
 * Лицо уровня — объект с сигналами (`code`, `status`), командами (`set`) и функциями чтения
 * (`t`, `can`). Привязка отдаёт его вид: сигнал ядра — сигналом Angular (мост {@link fromCoreSignal},
 * эффект ядра заводится при первом чтении), команда — как есть (метка `ctx.command`), а функцию
 * без метки — обёрткой, которая подписывает читателя на все сигналы лица: что функция читает
 * внутри, привязке не видно.
 *
 * Классификация полей лица считается один раз и живёт в `WeakMap`: лицо собрано раз и навсегда,
 * поля у него не появляются. Мосты — свои у каждого вызова: их владелец — компонент.
 *
 * @module platforms/angular/level
 */

import { DestroyRef, inject, type Injector, type Signal } from '@angular/core';
import type { ReadonlySignal } from '@preact/signals-core';
// Значения рантайма — голым спецификатором входа ядра: мост не делит чанков с рантаймом.
import { assertOwnRuntime } from '@reformer/core/app';
import { isSignal } from '@reformer/core/signals';
import { fromCoreSignal } from './signals';

/**
 * Вид лица уровня для Angular: сигнал ядра — сигналом Angular, команда и прочее — как есть.
 *
 * @typeParam F - Лицо уровня.
 * @group Angular
 */
export type LevelSignals<F> = {
  readonly [K in keyof F]: F[K] extends ReadonlySignal<infer V> ? Signal<V> : F[K];
};

/** Метка команды уровня (`ctx.command`, `dispose` лица) — общая для копий ядра. */
const COMMAND_MARK = Symbol.for('reformer.command');

/** Поля лица по видам. */
interface LevelFields {
  /** Сигнальные поля. */
  readonly signals: readonly string[];
  /** Функции без метки команды: чтение подписывает на всё лицо. */
  readonly readers: readonly string[];
  /** Остальное — команды и простые поля: как есть. */
  readonly plain: readonly string[];
}

/** Лицо → его поля по видам. */
const fieldsCache = new WeakMap<object, LevelFields>();

/** Поля лица; первый раз — с проверкой границы рантайма. */
function fieldsOf(face: object): LevelFields {
  let fields = fieldsCache.get(face);
  if (fields === undefined) {
    assertOwnRuntime(face, 'injectLevel');
    const signals: string[] = [];
    const readers: string[] = [];
    const plain: string[] = [];
    // `dispose` лица неперечисляемый (`createLevel`, локальный уровень), но он — команда вида.
    const keys = Object.keys(face);
    if (
      typeof (face as { dispose?: unknown }).dispose === 'function' &&
      !keys.includes('dispose')
    ) {
      keys.push('dispose');
    }
    for (const key of keys) {
      const value = (face as Record<string, unknown>)[key];
      if (isSignal(value)) signals.push(key);
      else if (
        typeof value === 'function' &&
        (value as unknown as Record<symbol, unknown>)[COMMAND_MARK] !== true
      ) {
        readers.push(key);
      } else plain.push(key);
    }
    fields = { signals, readers, plain };
    fieldsCache.set(face, fields);
  }
  return fields;
}

/**
 * Лицо уровня для шаблона Angular: сигналы ядра — сигналами Angular, команды — как есть.
 *
 * - **Сигналы** — сигналы Angular только для чтения: шаблон и `computed` Angular подписываются на
 *   них обычным способом, смена сигнала ядра планирует перерисовку без зоны. Мост поля заводит
 *   эффект ядра при первом чтении — непрочитанное поле ничего не стоит.
 * - **Команды** (`ctx.command` и `dispose` лица) — те же функции, что у лица: стабильные ссылки для
 *   обработчиков событий.
 * - **Функции чтения** без `ctx.command` (`t`, `can`, `row`) — обёртки: вызов в шаблоне или
 *   `computed` подписывает на все сигналы лица, потому что что функция читает внутри, не видно.
 *   Вложенное лицо (`table.selection`) — своим вызовом `injectLevel`.
 * - **Владелец** мостов — контекст внедрения (компонент, директива, сервис) или `options.injector`:
 *   эффекты ядра снимаются вместе с ним.
 * - **Граница рантайма.** Лицо уровня другой копии ядра — ошибка `FOREIGN_RUNTIME`.
 *
 * Работает с любым лицом: уровня приложения (`app.theme`), локального ({@link injectAppLevel}) и
 * уровня вне приложения (`createLevel`).
 *
 * @typeParam F - Лицо уровня.
 * @param face - Лицо уровня.
 * @param options - `injector` — владелец вне контекста внедрения.
 * @returns Вид лица: сигналы Angular, команды и простые поля.
 *
 * @example
 * ```ts
 * import { injectApp, injectLevel } from '@reformer/core/angular';
 *
 * @Component({
 *   selector: 'app-theme-switch',
 *   template: `<button (click)="theme.toggle()">{{ theme.resolved() }}</button>`,
 * })
 * export class ThemeSwitch {
 *   protected readonly theme = injectLevel(injectApp().theme); // toggle — команда, как есть
 * }
 * ```
 *
 * @group Angular
 */
export function injectLevel<F extends object>(
  face: F,
  options: { readonly injector?: Injector } = {}
): LevelSignals<F> {
  const fields = fieldsOf(face);
  const owner = options.injector ? options.injector.get(DestroyRef) : inject(DestroyRef);
  const source = face as Record<string, unknown>;
  const view: Record<string, unknown> = {};
  for (const key of fields.signals) {
    view[key] = fromCoreSignal(() => (source[key] as ReadonlySignal<unknown>).value, owner);
  }
  if (fields.readers.length > 0) {
    // Все сигналы лица одним мостом: его чтение подписывает читателя функции на лицо целиком.
    const everything = fromCoreSignal(() => {
      for (const key of fields.signals) void (source[key] as ReadonlySignal<unknown>).value;
      return {};
    }, owner);
    for (const key of fields.readers) {
      const read = source[key] as (...args: unknown[]) => unknown;
      view[key] = (...args: unknown[]): unknown => {
        everything();
        return read.apply(face, args);
      };
    }
  }
  for (const key of fields.plain) view[key] = source[key];
  return Object.freeze(view) as LevelSignals<F>;
}
