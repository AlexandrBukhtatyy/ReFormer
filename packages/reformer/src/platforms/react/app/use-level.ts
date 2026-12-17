/**
 * `useLevel` — значения лица уровня в рендере React, с подпиской по прочитанному.
 *
 * Лицо уровня — объект с сигналами (`code`, `status`), командами (`set`) и функциями чтения
 * (`t`, `can`). Хук отдаёт вид лица: сигнал — его значением, остальное — как есть. Подписка — только
 * на прочитанные сигналы; команды отдаются как есть (метка `ctx.command`), а чтение другой функции
 * подписывает компонент на лицо целиком: что она читает внутри, хуку не видно.
 *
 * Карта сигнальных полей лица считается один раз и живёт в `WeakMap`: лицо собрано раз и навсегда,
 * поля у него не появляются.
 *
 * **Гидратация.** Значения, которые нарисовал сервер, у лица уровня приложения — это значения до
 * старта: со снимком приложение ждёт `start()` провайдера, и до него `setup` чист, а состояние —
 * из снимка. `AppProvider` перед стартом запоминает значения лиц уровней, и серверный снимок
 * `useSyncExternalStore` собирается из них. Так граница `Suspense`, которая гидратируется после
 * старта (восстановление из хранилища уже сменило значение), рисует первый кадр тем же, что прислал
 * сервер, и React не выбрасывает её разметку.
 *
 * @module platforms/react/app/use-level
 */

import type { ReadonlySignal } from '@preact/signals-core';
// Значения рантайма — голым спецификатором входа ядра: мост не делит чанков с рантаймом.
import { assertOwnRuntime } from '@reformer/core/app';
import { isSignal } from '@reformer/core/signals';
import type { AppApi } from '../../../app/types';
import {
  useSignalSubscription,
  type SignalConfig,
  type SignalMap,
} from '../hooks/useSignalSubscription';

/**
 * Вид лица уровня для рендера: сигнал — его значение, команда и прочее — как есть.
 *
 * @typeParam F - Лицо уровня.
 * @group React Hooks
 */
export type LevelValues<F> = {
  readonly [K in keyof F]: F[K] extends ReadonlySignal<infer V> ? V : F[K];
};

/** Метка команды уровня (`ctx.command`) — общая для копий ядра. */
const COMMAND_MARK = Symbol.for('reformer.command');

/** Сигнальные поля лица и то, что нужно подписке. */
interface LevelFields {
  readonly signals: SignalMap;
  /** Ключи сигнальных полей. */
  readonly keys: ReadonlySet<string>;
  readonly configs: SignalConfig<string>[];
  /** Цель вида: перечисляемые ключи лица, значения берёт ловушка `get`. */
  readonly shape: Readonly<Record<string, undefined>>;
}

/** Лицо → его сигнальные поля. */
const fieldsCache = new WeakMap<object, LevelFields>();

/** Лицо уровня → значения его сигналов до старта приложения: то, что нарисовал сервер. */
const serverValues = new WeakMap<object, Readonly<Record<string, unknown>>>();

/** Вид лица по снимку подписки: снимок меняется, когда сменился прочитанный сигнал. */
const views = new WeakMap<object, object>();

/** Сигнальные поля лица; первый раз — с проверкой границы рантайма. */
function fieldsOf(face: object): LevelFields {
  let fields = fieldsCache.get(face);
  if (fields === undefined) {
    assertOwnRuntime(face, 'useLevel');
    const signals: SignalMap = {};
    const shape: Record<string, undefined> = {};
    for (const key of Object.keys(face)) {
      const value = (face as Record<string, unknown>)[key];
      if (isSignal(value)) signals[key] = value as SignalMap[string];
      shape[key] = undefined;
    }
    const keys = Object.keys(signals);
    fields = { signals, keys: new Set(keys), configs: keys.map((key) => ({ key })), shape };
    fieldsCache.set(face, fields);
  }
  return fields;
}

/** Текущие значения сигнальных полей лица. */
function peekValues(fields: LevelFields): Record<string, unknown> {
  const values: Record<string, unknown> = {};
  for (const key in fields.signals) values[key] = fields.signals[key]!.peek();
  return values;
}

/**
 * Запомнить значения лиц уровней приложения до старта — то, что нарисовал сервер. Только у
 * приложения со снимком (`initialState`) на клиенте и только до первого старта; лицо, уже
 * запомненное, не перезаписывается (`StrictMode` останавливает и снова запускает приложение).
 *
 * @param app - Приложение провайдера.
 * @internal
 */
export function rememberServerValues(app: AppApi): void {
  const inspection = app.inspect();
  if (!inspection.hydrated || inspection.status !== 'idle') return;
  for (const level of inspection.levels) {
    // Лица локальных уровней у приложения по ключу нет. Уровень с ключом собирается по снимку и
    // после старта, пока ключ не взял подключённый уровень: до подключения его значения — серверные.
    if (level.local) continue;
    const face = (app as unknown as Record<string, object>)[level.key]!;
    if (!serverValues.has(face)) serverValues.set(face, peekValues(fieldsOf(face)));
  }
}

/** Не-сигнальное поле лица из вида: команда — как есть, другая функция — чтение всего лица. */
function passThrough(face: object, key: PropertyKey, snapshot: Record<string, unknown>): unknown {
  const value = (face as Record<PropertyKey, unknown>)[key];
  if (
    typeof value === 'function' &&
    (value as unknown as Record<symbol, unknown>)[COMMAND_MARK] !== true
  ) {
    // Что функция читает внутри (`t` — словарь и язык), не видно: подписка на все сигналы лица.
    for (const name in snapshot) void snapshot[name];
  }
  return value;
}

/**
 * Значения лица уровня в рендере: сигналы — значениями, команды — как есть.
 *
 * - **Подписка по прочитанному.** Компонент перерисовывается, только когда сменился сигнал, который
 *   он прочитал в рендере. Чтение функции лица, объявленной без `ctx.command` (`t`, `can`), —
 *   подписка на все сигналы лица: что она читает внутри, хуку не видно.
 * - **Команды** (`ctx.command` и `dispose` лица) — те же функции, что у лица: стабильные ссылки
 *   для зависимостей эффектов и обработчиков.
 * - **Гидратация.** Первый рендер гидратации рисует значения сервера, даже если приложение уже
 *   стартовало (граница `Suspense`, гидратированная позже): их запоминает {@link AppProvider} перед
 *   стартом. Затем React перерисовывает компонент текущими значениями.
 * - **Граница рантайма.** Лицо уровня другой копии ядра — ошибка `FOREIGN_RUNTIME`.
 *
 * Работает с любым лицом: уровня приложения (`app.theme`), локального (`useAppLevel`) и уровня вне
 * приложения (`createLevel`). Набор полей лица берётся при первом вызове с этим лицом.
 *
 * @typeParam F - Лицо уровня.
 * @param face - Лицо уровня.
 * @returns Вид лица: тот же объект, пока не сменился прочитанный сигнал.
 *
 * @example
 * ```tsx
 * import { useApp, useLevel } from '@reformer/core/react';
 *
 * function ThemeSwitch() {
 *   const app = useApp();
 *   const theme = useLevel(app.theme); // перерисовка — только при смене прочитанного
 *   return (
 *     <button onClick={() => theme.set(theme.resolved === 'dark' ? 'light' : 'dark')}>
 *       {theme.resolved}
 *     </button>
 *   );
 * }
 * ```
 *
 * @group React Hooks
 */
export function useLevel<F extends object>(face: F): LevelValues<F> {
  const fields = fieldsOf(face);
  const snapshot = useSignalSubscription(fields.signals, fields.configs, identity, face, true, () =>
    serverValues.get(face)
  ) as Record<string, unknown>;
  let view = views.get(snapshot);
  if (view === undefined) {
    view = new Proxy(fields.shape, {
      get: (_, key) =>
        typeof key === 'string' && fields.keys.has(key)
          ? snapshot[key]
          : passThrough(face, key, snapshot),
    });
    views.set(snapshot, view);
  }
  return view as LevelValues<F>;
}

const identity = <T>(values: T): T => values;
