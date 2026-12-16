/**
 * Сохранение сигнала уровня в хранилище: `persistSignal(ctx, …)`.
 *
 * Отдельный модуль от контекста `setup`, а не метод `ctx.persist`: хранилище нужно уровням,
 * которые помнят выбор (тема, язык), а не всем (таблица, загрузка). Метод контекста попал бы в
 * общий чанк набора, и связь с хранилищем грузил бы каждый уровень.
 *
 * Механизм тот же, что у `persist` (`@reformer/core/persist`): связь с ключом `bindStorage` и
 * общий хаб хранилищ (один слушатель события `storage`, учёт ключей в режиме разработки). Значение
 * пишется как есть, без конверта `persist`: его читает и встроенный скрипт темы.
 *
 * @module levels/persist-signal
 */

import type { ReadonlySignal, Signal } from '@preact/signals-core';
import { bindStorage } from './bind-storage';
import type { LevelContext } from './context';
import type { StorageAdapter } from './storage';

/**
 * Настройки {@link persistSignal}.
 *
 * @typeParam T - Значение сигнала.
 * @group Levels
 */
export interface PersistSignalOptions<T> {
  /** Хранилище вместо `ctx.env.storage`; `null` — не помнить. */
  readonly storage?: StorageAdapter | null;
  /**
   * Что сохранять вместо сигнала: например, язык, который загрузился, а не запрошенный. `null` —
   * сохранять нечего.
   */
  readonly source?: ReadonlySignal<T | null>;
}

/**
 * Помнить сигнал уровня в хранилище. Вызывается в `setup`, работает в `ctx.onStart`:
 *
 * - при старте сохранённое значение восстанавливается командой уровня `restore` (её видит
 *   трассировка); значение асинхронного хранилища — когда оно ответит, это вклад в `ctx.track`;
 * - каждое изменение сигнала (или `source`) пишется в хранилище, кроме изменений во время
 *   гидратации (флаг воспроизведения модели — в приложении это `ctx.replaying`);
 * - правка ключа снаружи (другая вкладка) возвращается в сигнал;
 * - в режиме разработки второе живое сохранение с тем же ключом того же физического хранилища
 *   (другое приложение без своего `storageKey`, `persist` с тем же ключом) — предупреждение.
 *
 * На сервере ничего не делает, без хранилища (опция `storage` и `ctx.env.storage` — `null`) — тоже.
 * Объявляйте до `ctx.target`: тогда к цели сразу применяется восстановленное значение.
 *
 * @typeParam T - Значение сигнала.
 * @param ctx - Контекст `setup` уровня.
 * @param source - Сигнал: свой сигнал уровня или `write` из `ctx.bind` (поле модели).
 * @param key - Ключ в хранилище.
 * @param parse - Проверка сохранённого значения; `undefined` — значение не годится.
 * @param options - Хранилище и источник записи.
 *
 * @example
 * ```typescript
 * import type { Signal } from '@reformer/core/signals';
 * import { defineLevel, persistSignal, type StorageAdapter } from '@reformer/core/app';
 *
 * type Density = 'compact' | 'comfortable';
 * const parseDensity = (raw: unknown): Density | undefined =>
 *   raw === 'compact' || raw === 'comfortable' ? raw : undefined;
 *
 * export const densityLevel = defineLevel({
 *   id: 'acme/density@1',
 *   setup(ctx, options: { density?: Signal<Density>; storage?: StorageAdapter | null }) {
 *     const density = ctx.bind<Density>(options.density, 'comfortable', { parse: parseDensity });
 *     persistSignal(ctx, density.write, 'acme.density', parseDensity, { storage: options.storage });
 *     return { density: density.view };
 *   },
 * });
 * ```
 *
 * @group Levels
 */
export function persistSignal<T>(
  ctx: LevelContext<unknown>,
  source: Signal<T>,
  key: string,
  parse: (raw: unknown) => T | undefined,
  options: PersistSignalOptions<T> = {}
): void {
  const storage = options.storage !== undefined ? options.storage : ctx.env.storage;
  if (!storage) return;
  const restore = ctx.command('restore', (value: T) => {
    source.value = value;
  });
  ctx.onStart(() => {
    const restoring = bindStorage(source, storage, key, parse, {
      source: options.source,
      write: restore,
    });
    if (restoring) ctx.track(restoring);
  });
}
