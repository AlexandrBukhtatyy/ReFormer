# Сохранение в хранилище — persist

## Purpose

`persist(target, { key, … })` из `@reformer/core/persist` помнит сигнал или ручку модели в
хранилище: настройки, черновик формы, список. Значение восстанавливается при старте, каждое
изменение пишется (сразу или серией), правка из другой вкладки возвращается в цель. Формат
версионирован: конверт `{ v, data }` и миграция старых данных.

Один вызов работает и вне приложения, и в нём. В коде уровня — `setup`, `onStart`, `onLoad`,
команда — и в `rules(app, ctx)` приложения `persist` живёт по жизненному циклу уровня: хранилище
окружения с префиксом `storageKey`, восстановление — при старте на клиенте (после гидратации SSR),
на сервере хранилище не трогается.

## Key Concepts

- **Цель** — сигнал или ручка модели: лист (`model.$.settings.theme`), группа (`model.$.settings`),
  массив (`model.$.users`). Сигнал, лист и массив восстанавливаются целиком (ключевой `arrayOf`
  сохраняет узлы строк по ключу), группа — `modelOf(target).patch(data)`: поля, которых нет в
  данных, остаются. `restore: 'set'` — группа целиком через `set`. Сигнал только для чтения
  (`computed`, `view` уровня) целью быть не может — в него не записать восстановленное значение:
  в режиме разработки `persist` сразу бросает `TypeError`. Сохраняйте источник производного.
- **Конверт `{ v, data }`.** `version` пишется в `v`. Данные другой версии проходят
  `migrate(from, data)` → данные текущей версии; без `migrate` они не читаются. Затем `parse`
  проверяет данные: `undefined` — не годятся, цель не меняется. Значение не в конверте не читается.
- **Хранилище.** По умолчанию вне приложения — `webStorage()` (`localStorage`, JSON), в коде
  уровня и в `rules` — хранилище окружения приложения (`env.storage`; `null` — ничего не помнить).
  Своё хранилище — `StorageAdapter`: `get`, `set`, необязательные `remove` и `subscribe`. `get` может
  вернуть промис (IndexedDB, AsyncStorage).
- **Асинхронное восстановление.** `ready` (промис) и `restored` (сигнал) — восстановление
  закончено. Пока хранилище отвечает, изменения цели не пишутся; ответ главнее них (так же, как у
  синхронного хранилища, которое отвечает до любых изменений), а то, что получилось, записывается
  после. В приложении восстановление — вклад в `app.ready`. Ввод пользователя до ответа тоже
  уступает: черновик в IndexedDB открывайте для ввода после `restored` (пример ниже).
- **Запись.** Каждое изменение цели — в хранилище; восстановленное значение обратно не пишется.
  `debounce` (мс) пишет серию изменений одной записью; `flush()` — сейчас. Отложенную запись пишут
  и остановка, и `dispose()`, и скрытие страницы (`visibilitychange`). Запись гидратации
  (`app.hydrate`, флаг воспроизведения модели) пропускается.
- **Другая вкладка.** Правка ключа снаружи (`subscribe` хранилища; у `webStorage` — общий слушатель
  события `storage` на рантайм) восстанавливает значение и отменяет отложенную запись. Ответ
  асинхронного хранилища на правку снаружи уступает изменению цели, сделанному за время ответа:
  оно уже записано, и старый ответ развёл бы цель и хранилище.
- **Отказ хранилища** (квота, сеть), ошибка `migrate` и `parse` — в `onError`; без обработчика — в
  `reportError` страницы, а не в тишину. Квоту `webStorage` сообщает отклонённым промисом `set`.
- **Коллизия ключей.** В режиме разработки два живых сохранения с одним ключом одного физического
  хранилища — предупреждение: два `webStorage()` над одним `localStorage` — одно хранилище,
  `persistSignal` уровней и `persist` учитываются вместе. Ключ в приложении — `${storageKey}:${key}`.
- **Владелец.** В `setup` уровня и в `rules` — уровень: остановка снимает связь, повторный старт
  читает хранилище снова, снятие уровня — `dispose`. В `onStart` — запуск: остановка снимает
  сохранение целиком, следующий старт заведёт его заново. В `onLoad` и в команде — область вызова,
  без неё — уровень; если уровень уже запущен, восстановление идёт сразу. Вне приложения связь
  снимается с текущей областью (`createStore`, `scope.run`) или своим `dispose()`.
- **Код уровня — только синхронный вызов.** Колбэк реакции (`watchField`, `effect`) и код после
  `await` — уже не код уровня: там `persist` самостоятельный, как вне приложения (`webStorage()`,
  ключ без `storageKey`). Сохранение объявляйте в `setup` или `onStart`, а в остальных местах
  передавайте `storage` явно.

## API Reference

```typescript
import { persist, webStorage, type Persistence, type StorageAdapter } from '@reformer/core/persist';

persist<T>(target: ReadonlySignal<T>, options: {
  key: string;                                   // в приложении — storageKey:key
  storage?: StorageAdapter | null;               // вне приложения — webStorage(), в нём — env.storage
  version?: number;                              // 0; пишется в конверт { v, data }
  migrate?: (from: number, data: unknown) => unknown; // данные другой версии → текущей
  parse?: (data: unknown) => T | undefined;      // undefined — данные не годятся
  debounce?: number;                             // мс; 0 — писать сразу
  restore?: 'patch' | 'set';                     // группа: patch (по умолчанию) или set
  onError?: (error: unknown) => void;            // без него — reportError
}): Persistence;

interface Persistence {
  readonly ready: Promise<void>;                 // восстановление закончено; не отклоняется
  readonly restored: ReadonlySignal<boolean>;    // то же — флагом
  flush(): Promise<void>;                        // записать отложенное сейчас
  clear(): Promise<void>;                        // удалить сохранённое (remove или set(key, undefined))
  dispose(): void;                               // перестать сохранять; отложенное пишется
}

interface StorageAdapter {
  get(key: string): unknown;                     // undefined — ничего; промис — асинхронное
  set(key: string, value: unknown): void | Promise<void>; // отказ — исключение или промис
  remove?(key: string): void | Promise<void>;
  subscribe?(key: string, onChange: () => void): () => void;
}
```

| Где вызван                                       | Хранилище по умолчанию        | Восстановление                                  | Сервер (`env.ssr`)    | Снятие                               |
| ------------------------------------------------ | ----------------------------- | ----------------------------------------------- | --------------------- | ------------------------------------ |
| вне приложения, колбэк реакции, после `await`    | `webStorage()`                | сразу                                           | —                     | текущая область или `dispose`        |
| `setup` уровня, `rules`                          | `env.storage` (`storageKey:`) | при старте, командой `restore`                  | ничего, `ready` сразу | остановка и снятие уровня            |
| `onStart` уровня                                 | `env.storage` (`storageKey:`) | сразу (уровень запущен)                         | `onStart` не идёт     | остановка                            |
| `onLoad`, команда уровня                         | `env.storage` (`storageKey:`) | при старте; уровень уже запущен — сразу         | ничего, `ready` сразу | область вызова, без неё — уровень    |

## Examples

### Настройки приложения

```typescript
import { createApp, webStorage } from '@reformer/core/app';
import { persist } from '@reformer/core/persist';

interface Settings {
  theme: 'light' | 'dark';
  pageSize: number;
}
const parseSettings = (data: unknown): Settings | undefined =>
  typeof data === 'object' && data !== null && 'pageSize' in data ? (data as Settings) : undefined;

export const createDemoApp = () =>
  createApp({
    model: { settings: { theme: 'light', pageSize: 20 } as Settings },
    env: { storage: webStorage() },
    storageKey: 'shop',
    rules: (app) => {
      // Ключ в localStorage — 'shop:settings'; восстановление — при старте на клиенте.
      persist(app.model.$.settings, {
        key: 'settings',
        version: 2,
        // Версия 1 хранила { dark: boolean }.
        migrate: (from, data) =>
          from === 1 ? { theme: (data as { dark: boolean }).dark ? 'dark' : 'light', pageSize: 20 } : undefined,
        parse: parseSettings,
        debounce: 300,
      });
    },
  });
```

### Черновик формы вне приложения

```typescript
import { createModel, createStore } from '@reformer/core/model';
import { persist } from '@reformer/core/persist';

const store = createStore(() => {
  const model = createModel({ title: '', body: '' });
  // Снимается вместе со стором; хранилище — webStorage().
  const draft = persist(model.$, { key: 'post-draft', debounce: 500, onError: showSaveError });
  return { model, draft };
});

await store.draft.flush(); // перед отправкой — записать отложенное
await store.draft.clear(); // после отправки — черновик больше не нужен
store.dispose();
```

### Асинхронное хранилище

```typescript
import { persist, type StorageAdapter } from '@reformer/core/persist';

// Любое хранилище с промисами: IndexedDB (idb-keyval), AsyncStorage в React Native.
const indexedStorage: StorageAdapter = {
  get: (key) => idbGet(key),
  set: (key, value) => idbSet(key, value),
  remove: (key) => idbDel(key),
};

const cart = persist(model.$.cart, { key: 'cart', storage: indexedStorage });
cart.restored.value; // false, пока IndexedDB не ответила
await cart.ready; // корзина восстановлена (или её не было)
```

### Черновик в асинхронном хранилище: ввод — после восстановления

Сохранённое значение главнее изменений, сделанных, пока хранилище отвечает: текст, набранный до
ответа IndexedDB, заменится сохранённым черновиком. Поэтому поле ввода открывается, когда
восстановление закончено.

```tsx
import { useSignalSnapshot } from '@reformer/core/react';

const draft = persist(model.$.post, { key: 'post-draft', storage: indexedStorage, debounce: 500 });

function Editor() {
  const restored = useSignalSnapshot(draft.restored);
  // До ответа хранилища — только чтение: ввод не потеряется.
  return <textarea readOnly={!restored} /* … */ />;
}
```

### Свой уровень, который помнит значение

```typescript
import { signal } from '@reformer/core/signals';
import { defineLevel } from '@reformer/core/app';
import { persist } from '@reformer/core/persist';

export const recentLevel = defineLevel({
  id: 'acme/recent@1',
  setup(ctx) {
    const items = signal<string[]>([]);
    // В setup: хранилище окружения, восстановление в onStart, на сервере — ничего.
    const saved = persist(items, {
      key: 'recent',
      parse: (data) => (Array.isArray(data) ? (data as string[]) : undefined),
    });
    return {
      items,
      restored: saved.restored,
      add: ctx.command('add', (item: string) => {
        items.value = [item, ...items.value.filter((x) => x !== item)].slice(0, 10);
      }),
    };
  },
});
```

### Тесты

```typescript
// Хранилище в памяти — без localStorage и без чужих ключей.
const data = new Map<string, unknown>();
const storage: StorageAdapter = { get: (key) => data.get(key), set: (key, value) => void data.set(key, value) };

const color = signal('red');
const saved = persist(color, { key: 'color', storage });
color.value = 'blue';
data.get('color'); // { v: 0, data: 'blue' }
saved.dispose();
```

## Anti-patterns

### Чтение хранилища в setup

```typescript
// ❌ setup(ctx) { model.settings = JSON.parse(localStorage.getItem('settings')!) } — на сервере
//    хранилища нет, а на клиенте значение разойдётся с HTML гидратации
// ✅ persist(model.$.settings, { key: 'settings' }) в setup или rules — восстановление в onStart
```

### persist в колбэке реакции приложения

```typescript
// ❌ rules: (app) => watchField(app.model.$.mode, () => persist(app.model.$.draft, { key: 'draft' }))
//    — колбэк реакции не код уровня: webStorage() вместо env.storage, ключ без storageKey
// ✅ rules: (app) => { persist(app.model.$.draft, { key: 'draft' }) } — или в onStart уровня
```

### Данные без версии

```typescript
// ❌ persist(model.$.settings, { key: 'settings' }) — а через релиз поменяли форму настроек
// ✅ persist(model.$.settings, { key: 'settings', version: 2, migrate, parse })
```

### Тишина вместо отказа

```typescript
// ❌ storage.set = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)) } catch {} }
// ✅ отказ — исключением или отклонённым промисом; persist отдаст его в onError
```

### Один ключ на два сохранения

```typescript
// ❌ два приложения на странице без storageKey, каждое — persist(…, { key: 'settings' })
// ✅ createApp({ storageKey: 'billing', … }) — ключ станет 'billing:settings'
```

### Отложенная запись без flush перед уходом

`debounce` экономит записи, но последнее изменение ждёт таймера. Скрытие страницы и `dispose()`
пишут отложенное сами; перед отправкой формы или переходом без снятия — `await saved.flush()`.

## See also

- `48-app.md` — приложение: `env.storage`, `storageKey`, `rules`, гидратация и старт.
- `47-custom-level.md` — `persistSignal(ctx, …)`: хранилище выбора уровня (тема, язык) без
  конверта — тот же механизм и тот же хаб.
- `40-app-state-store.md` — модель, ручки `model.$`, `modelOf`, ключевой `arrayOf`.
