# Отмена правок — createUndo

## Purpose

`createUndo` из `@reformer/core/undo` даёт отмену и возврат правок поддерева модели: документа,
строк таблицы, черновика формы. Отмена следит за значением поддерева и складывает его смены в шаги;
`undo()` возвращает поддерево к состоянию до шага, `redo()` — после. Кнопки «Отменить» и
«Вернуть» подписываются на сигналы `canUndo` и `canRedo`.

Шаг хранит снимок — значение агрегата поддерева (`model.$.<группа | массив>.value`). Агрегат
собирается со структурным шарингом: запись листа пересобирает только уровни на пути к нему, а
нетронутые ветки и строки остаются теми же объектами. Поэтому шаг — ссылка на прежнее значение, а
не копия, и сто шагов над таблицей в тысячу строк делят почти всё.

## Key Concepts

- **Поддерево** — ручка модели: `model.$.<группа>`, `model.$.<массив>`, поле `nullable`, вся модель
  (`model.$`) или лист. Правки вне поддерева отмену не касаются. Вешайте отмену на то, что правит
  пользователь, а не на всю модель приложения: иначе отмена вернёт и тему, и язык, и страницу
  таблицы.
- **Шаг** — смены поддерева, слитые схлопыванием (`coalesce`):
  - `'tick'` (по умолчанию) — записи до ближайшей микрозадачи: обработчик события, команда,
    `batch` — один шаг;
  - `'command'` — записи одной внешней команды уровня приложения (`ctx.command`) — один шаг, даже
    если две команды вызваны в одном тике. Вложенная команда — часть внешней. Вне команд — как
    `'tick'`. Шаг команды — её синхронная часть: запись после `await` внутри асинхронной команды —
    свой шаг (контекст вызова через `await` не переносится, как и родитель вложенной команды), а
    запись сразу после вызова асинхронной команды, в том же тике, — уже не её шаг;
  - число — окно в миллисекундах: запись позже предыдущей меньше чем на окно сливается с ней, окно
    скользит (набор текста — один шаг, пока пользователь печатает). Время — по часам окружения
    приложения (`env.clock`), без приложения — `Date.now()`.
- **Явные шаги.** `transaction(fn)` — все записи `fn` одним шагом, при любом `coalesce`; шаг
  транзакции не сливается с соседними. `breakMerge()` — граница: следующая запись начнёт новый шаг
  (уход фокуса с поля, отправка). Границы шагов — команда, транзакция, `breakMerge`, пауза —
  действуют и внутри внешнего `batch`: две команды в одном `batch` — два шага.
- **Реакции правил — в шаге правки.** Правила модели пишут отложенно, на микрозадаче:
  нормализация `transformValue`, копия `syncFields` и цепочки таких записей. Отмена кладёт их в шаг
  той правки, на которую правило ответило, при любом `coalesce`: команда `setCode('cd')` с
  `transformValue(code, toUpperCase)` — один шаг, и первая же отмена вернёт прежний код. Реакции
  приходят после всех записей такта, поэтому реакции двух команд одного такта входят в шаг второй.
  Реакция на правку, которая в стек не пишется (пауза, гидратация), шагом не становится, как и
  нормализация правила, созданного в одном такте с отменой (в `setup` уровня): это начальное
  состояние.
- **Что не попадает в стек:** запись снимка при гидратации (`initialState`, `app.hydrate` — флаг
  воспроизведения), сами `undo` и `redo`, правки на паузе (`pause()` … `resume()`, счётчик). После
  `resume()` следующий шаг вернёт к состоянию на момент возобновления.
- **Гидратация шагов не стирает.** Стек после `app.hydrate` прежний: `undo()` вернёт поддерево к
  состоянию до последнего шага, записанного до гидратации, а гидрированное значение уйдёт в возврат.
  Перемотка в devtools и загрузка документа заменяют поддерево целиком, и прошлые шаги к нему не
  относятся — очистите стек: `history.clear()` сразу после `app.hydrate` или в плагине по событию
  `hydrate` (пример ниже).
- **Восстановление** — запись снимка в поддерево (`set` группы, присваивание массива). Производные
  поля (`computeFrom`, `compute`) не пишутся, а пересчитываются. Массив с ключом строки
  (`arrayOf(blank, items, { key: 'id' })`) сверяет строки по ключу: строки, которые шаг не трогал, —
  прежние узлы, с их сигналами, под-моделью и формой строки (`touched`, замечания). Без ключа
  отмена пересобирает все строки массива.
- **Правила модели на восстановление.** Восстановление — обычная запись: `watchField`,
  `transformValue`, `syncFields` и `onChange` формы отвечают на него, как на правку, а хранилище
  (`persist`) и devtools её видят. Записи правил, и отложенные тоже, выполняются сразу, до возврата
  из `undo()`, и входят в восстановление, а не в новый шаг — возврат не обрезается. Правило, которое стирает поле при
  смене другого (`watchField(country, () => (city = ''))`), сотрёт его и при отмене: город
  вернётся пустым. Гидратация (`app.hydrate`) правила не будит, а отмена — будит.
- **Приложение** отмена находит сама, если создана в `setup` или `onStart` уровня, в правилах
  (`rules`) или в плагине приложения. В остальных местах — опция `app`. Приложение нужно для
  `'command'` (события команд) и окна по времени (часы окружения); `'command'` без приложения в
  режиме разработки предупреждает и работает как `'tick'`.
- **Время жизни.** Отмена, созданная в области (`setup` уровня, `scope.run`, `createStore`),
  снимается вместе с ней; иначе — `dispose()`.
- **Цена.** На поддереве из 1 000 листьев (100 строк по 10 полей с ключом) снимок при записи листа
  стоит доли микросекунды, а отмена или возврат — около 0.2–0.3 мс в production-сборке (обход
  строк при сверке по ключу). Это далеко от порога 2 мс, но обход растёт с размером поддерева:
  отмена на всю модель большого приложения платит за все её листья.

## API Reference

```typescript
createUndo(
  target: model.$.<группа | массив | поле> | model.$ | Signal<T>,
  options?: {
    limit?: number;                              // шагов в стеке, ≥ 1; по умолчанию 200
    coalesce?: 'tick' | 'command' | number;      // по умолчанию 'tick'; число — окно, мс
    app?: AppState;                              // приложение: команды и часы окружения
  }
): Undo;

interface Undo {
  canUndo: ReadonlySignal<boolean>;
  canRedo: ReadonlySignal<boolean>;
  depth: ReadonlySignal<number>;                 // сколько шагов можно отменить
  undo(): boolean;                               // false — отменять нечего
  redo(): boolean;                               // false — возвращать нечего
  transaction<R>(fn: () => R): R;                // fn в batch, один шаг; fn синхронная
  breakMerge(): void;
  pause(): void;                                 // счётчик: сколько pause, столько resume
  resume(): void;
  clear(): void;
  dispose(): void;
}
```

Ошибки: `target` — не ручка модели и не сигнал, `app` — не приложение `createApp` этой копии ядра —
`TypeError`; `limit` меньше 1 или `NaN` — `RangeError` (`Infinity` — без предела). В production
сообщения короткие: `createUndo: target`, `createUndo: app`, `createUndo: limit`. `undo()` и
`redo()` внутри `effect` или `computed` в режиме разработки предупреждают.

## Examples

### Отмена над строками таблицы

```typescript
import { arrayOf, createModel } from '@reformer/core/model';
import { createUndo } from '@reformer/core/undo';

interface Row {
  id: string;
  text: string;
}
const blankRow = (): Row => ({ id: '', text: '' });

const model = createModel({ title: '', rows: arrayOf(blankRow, [] as Row[], { key: 'id' }) });
const history = createUndo(model.$.rows, { limit: 100 });

model.rows.push({ id: 'a', text: 'Первая' });
await Promise.resolve(); // следующий тик — следующий шаг
model.rows.at(0).text = 'Правка';

history.undo(); // text — 'Первая', строка 'a' — тот же узел
history.undo(); // строк нет
history.redo(); // строка вернулась
```

### Уровень документа: шаг на команду

```typescript
import { defineLevel } from '@reformer/core/app';
import { modelOf, type ModelGroupSignals } from '@reformer/core/model';
import { createUndo } from '@reformer/core/undo';

interface Doc {
  title: string;
  body: string;
}

export const documentLevel = defineLevel({
  id: 'acme/document@1',
  setup(ctx, options: { doc: ModelGroupSignals<Doc> }) {
    const doc = modelOf(options.doc);
    // В setup отмена находит приложение сама: шаги — по командам уровня.
    const history = createUndo(options.doc, { coalesce: 'command' });
    return {
      canUndo: history.canUndo,
      canRedo: history.canRedo,
      undo: ctx.command('undo', history.undo),
      redo: ctx.command('redo', history.redo),
      rename: ctx.command('rename', (title: string) => {
        doc.title = title;
      }),
      replace: ctx.command('replace', (next: Doc) => {
        doc.title = next.title; // две записи — один шаг отмены
        doc.body = next.body;
      }),
    };
  },
});

const app = createApp({
  model: { doc: { title: '', body: '' } },
  levels: (model) => ({ document: documentLevel({ doc: model.$.doc }) }),
});
app.document.rename('Отчёт');
app.document.replace({ title: 'Итог', body: 'Текст' });
app.document.undo(); // { title: 'Отчёт', body: '' }
```

### Набор текста одним шагом и кнопки в React

```tsx
import { useSignalSnapshot } from '@reformer/core/react';

const history = createUndo(model.$.doc, { app, coalesce: 500 }); // пауза больше 0.5 с — новый шаг

function UndoButtons() {
  const canUndo = useSignalSnapshot(history.canUndo);
  const canRedo = useSignalSnapshot(history.canRedo);
  return (
    <>
      <button disabled={!canUndo} onClick={() => history.undo()}>
        Отменить
      </button>
      <button disabled={!canRedo} onClick={() => history.redo()}>
        Вернуть
      </button>
    </>
  );
}

<textarea onBlur={() => history.breakMerge()} />; // уход с поля закрывает шаг
```

### Транзакция и загрузка без шага

```typescript
history.transaction(() => {
  model.rows.removeAt(0);
  model.rows.push({ id: 'z', text: 'Последняя' });
}); // одна отмена вернёт обе правки

history.pause();
model.$.rows.value = await api.loadRows(); // загрузка — не правка пользователя
history.resume();
history.clear(); // и прошлые шаги к новым данным не относятся
```

### Отмена в плагине: стек чистится при перемотке

```typescript
import { createApp, type AppPlugin } from '@reformer/core/app';
import { createModel, type ModelGroupSignals } from '@reformer/core/model';

const undoPlugin = (doc: ModelGroupSignals<Doc>): AppPlugin => ({
  name: 'undo',
  setup(_app, on) {
    // В плагине отмена находит приложение сама: шаги — по его командам.
    const history = createUndo(doc, { coalesce: 'command' });
    const off = on((event) => {
      if (event.type === 'hydrate') history.clear(); // шаги до перемотки к снимку не относятся
    });
    return () => {
      off();
      history.dispose();
    };
  },
});

const model = createModel({ doc: { title: '', body: '' } });
const app = createApp({ model, plugins: [undoPlugin(model.$.doc)] });
```

## Anti-patterns

### Отмена на всю модель приложения

```typescript
// ❌ createUndo(app.model.$) — отмена вернёт тему, язык, страницу таблицы и черновики всех форм
// ✅ createUndo(app.model.$.doc) — только то, что правит пользователь
```

### Значение вместо ручки

```typescript
// ❌ createUndo(model.rows) — value-фасад, а не ручка: TypeError
// ✅ createUndo(model.$.rows)
```

### Массив без ключа строки

```typescript
// ❌ rows: [] as Row[] — отмена пересобирает все строки: формы строк теряют touched и замечания
// ✅ rows: arrayOf(blankRow, [] as Row[], { key: 'id' }) — строки с тем же id остаются узлами
```

### Асинхронная команда как один шаг

```typescript
// ❌ ждать, что записи до и после await в команде — один шаг: после await — уже другой шаг
// ✅ все записи — после await, одной транзакцией
const load = ctx.command('load', async () => {
  const next = await fetchDoc();
  history.transaction(() => {
    doc.title = next.title;
    doc.body = next.body;
  });
});
```

### Отмена, которую некому снять

```typescript
// ❌ createUndo(...) в компоненте при каждом рендере — эффект и стек на каждый рендер
// ✅ в setup уровня (снимается с уровнем) или в useMemo/onMounted с dispose() при размонтировании
```

### Отмена внутри эффекта

```typescript
// ❌ effect(() => { if (shortcut.value === 'mod+z') history.undo(); })
//    отмена пишет модель и выполняет записи правил в чужом эффекте; эффект, читающий поддерево,
//    сработает снова (в разработке — предупреждение)
// ✅ onKeyDown={(event) => isUndo(event) && history.undo()} или команда уровня
```

## See also

- `40-app-state-store.md` — модель как стор приложения, агрегат `model.$` и структурный шаринг.
- `47-custom-level.md` — свой уровень: `setup`, команды, `onStart`.
- `48-app.md` — приложение: команды, события плагинов, гидратация.
