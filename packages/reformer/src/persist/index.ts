/**
 * `@reformer/core/persist` — помнить состояние в хранилище: настройки, черновик, список.
 *
 * - `persist(target, { key, storage?, version?, migrate?, parse?, debounce?, restore?, onError? })`
 *   — связь сигнала или ручки модели (группа, массив, лист) с ключом хранилища: конверт
 *   `{ v, data }` с версией и миграцией, синхронное и асинхронное восстановление (`ready`,
 *   `restored`), запись сразу или с задержкой (`flush`), удаление (`clear`), правка из другой
 *   вкладки, отказ хранилища — в `onError`. В коде уровня (`setup`, `onStart`, `onLoad`, команда)
 *   и в `rules` приложения работает по жизненному циклу уровня: хранилище окружения,
 *   восстановление при старте на клиенте, на сервере — ничего.
 * - `webStorage()` и тип `StorageAdapter` — хранилище над `localStorage` и контракт своих хранилищ
 *   (IndexedDB, AsyncStorage, cookie).
 *
 * @group Persist
 * @module persist
 */

export { persist } from './persist-binding';
export type { Persistence, PersistOptions } from './persist-binding';
export { webStorage } from '../levels/storage';
export type { StorageAdapter } from '../levels/storage';
