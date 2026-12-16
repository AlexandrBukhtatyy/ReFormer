## 17. COMPUTE vs ONCHANGE

Поведение работает на сигналах модели. Писать его можно двумя способами:

- **декларативный DSL из `@reformer/core/behaviors`** — `defineFormBehavior(...)` + операторы,
  cleanup управляется формой, передаётся в `createForm({ behavior })`. Это способ для формы;
- **примитивы из `@reformer/core/model`** — принимают сигналы, возвращают cleanup, вызываются
  императивно (например, в `useEffect`), cleanup складывается в массив. Нужны вне формы; в корне
  `@reformer/core` их нет. Примитив, созданный синхронно в setup поведения (`defineFormBehavior`),
  снимается вместе с формой, даже если его cleanup никто не взял; внутри `scope.run` его снимает
  область. Созданный позже — после `await`, в колбэке `onChange` или таймере — форме не
  принадлежит: его cleanup держит тот, кто его вызвал.

Для производных значений — `compute`/`computeFrom`. Для side-эффектов на изменение (async,
обновление componentProps) — `onChange` (DSL) или примитив `watchField`.

### compute — auto-tracking (DSL)

`compute(target, read)` подписывается на сигналы, прочитанные внутри `read()`, и пишет
результат в `target`. Цель не входит в источники → цикла нет; запись идемпотентна (peek-guard).
Кросс-уровневые вычисления работают так же — читай любые поля модели. Тип результата задаёт поле:
`compute(model.$.total, () => model.amount)` при `amount: number | null` и `total: number` не
компилируется — вычисление писало бы `null` в число (то же у `computeFrom`).

```typescript
import { defineFormBehavior, compute } from '@reformer/core/behaviors';

const behavior = defineFormBehavior<MyForm>(({ model }) => {
  // same-level
  compute(model.$.total, () => (model.price ?? 0) * (model.quantity ?? 0));

  // nested-to-nested / cross-level — просто читаем нужные поля
  compute(model.$.fullName, () =>
    [model.personalData.firstName, model.personalData.lastName].filter(Boolean).join(' ')
  );

  // условный пересчёт
  compute(model.$.initialPayment, () => model.propertyValue * 0.2, {
    when: () => model.loanType === 'mortgage',
  });
});
```

> **Не читай `model.get()` внутри `compute`/`when`** — это нереактивный снимок, зависимость не
> отследится и пересчёта не будет. Читай поля по отдельности (`model.field` или `model.$.field.value`).
> `model.get()` — только вне реактивного контекста (в `onChange`, обработчиках событий).

### Computed sum over a FieldArray

Агрегат по массиву (сумма доходов созаёмщиков и т.п.) считается **реактивно** через value-proxy
массива — `model.<array>.map(...)`:

```typescript
compute(model.$.coBorrowersIncome, () =>
  model.coBorrowers.map((cb) => cb.monthlyIncome ?? 0).reduce((s, v) => s + v, 0)
);
```

Почему реактивно: `.map` читает сигнал самого массива (трекает `push`/`removeAt`/reorder) **и**
внутри колбэка читает каждый `cb.<field>` (трекает правки элементов) → пересчёт срабатывает на оба
вида изменений.

Ключевой нюанс — **на каком proxy** живёт `.map`/`.reduce`(-via-`.map`):

- **value-proxy `model.coBorrowers`** — есть `.map`/`.forEach`/`.at`/индексы (обходит элементы как
  значения). Именно его читай в `compute`.
- **signals-proxy `model.$.coBorrowers`** — только индексный доступ и `.length`, без `.map`. Для
  агрегата не подходит.

Если нужен только **счётчик** (пересчёт лишь на изменение длины, без чтения полей элементов) —
читай `model.<array>.length`: длина value-proxy массива реактивна сама, значения элементов не
читаются:

```typescript
// зависит только от КОЛИЧЕСТВА элементов, не от их полей
compute(model.$.interestRate, () => computeRate(model.properties.length));
```

> **Не агрегируй через `model.get()` / `model.<array>.peek()`** в `compute` — это нереактивный
> снапшот массива, зависимость не отследится и сумма не пересчитается. Читай массив только через
> value-proxy `model.<array>.map(...)`.

### computeFrom — явный список источников

Когда нужен явный контроль зависимостей — `computeFrom(sources, target, fn)`. Значения
источников приходят в `fn` позиционно.

```typescript
import { computeFrom } from '@reformer/core/behaviors'; // примитив — из '@reformer/core/model'

computeFrom(
  [model.$.loanAmount, model.$.loanTerm, model.$.interestRate],
  model.$.monthlyPayment,
  (amount, term, rate) => annuityMonthly(amount ?? 0, term ?? 0, rate ?? 0)
);
```

> Примитив `computeFrom` из `@reformer/core/model` имеет ту же сигнатуру и возвращает cleanup-функцию.
> Цель он помечает производной (`markDerived`), как и оператор из `@reformer/core/behaviors`:
> `model.set` / `patch` / `reset` и гидратация её не перезаписывают, `isDirty()` её не учитывает.
> Цель может быть и массивом целиком (`model.$.items`) — массив помечается так же. Cleanup снимает
> пометку. В поведении формы — оператор: он ещё и защищён от расходящихся циклов.

### onChange — реакция на изменение (async, side-effects)

`onChange(source, cb, { debounce, immediate })` вызывает `cb(value, { signal })` при изменении.
Колбэк выполняется ВНЕ effect-контекста — можно писать сигналы/ноды. `signal` (AbortSignal)
аннулируется при следующей смене значения.

```typescript
import { defineFormBehavior, onChange } from '@reformer/core/behaviors';

const behavior = defineFormBehavior<MyForm>(({ model, form }) => {
  onChange(
    model.$.country,
    async (country, { signal }) => {
      const cities = await fetchCities(country, { signal });
      form.city.updateComponentProps({ options: cities });
    },
    { debounce: 300 }
  );
});
```

### Примитив watchField

Низкоуровневая подписка из `@reformer/core/model` (без debounce/AbortSignal). `onChange` построен
поверх неё. Для простых синхронных реакций:

```typescript
import { watchField } from '@reformer/core/model';
const stop = watchField(model.$.country, () => { model.city = ''; });
```

Источником может быть не только поле: узлы-контейнеры дерева `$` (корень, группы, массивы) — тоже
`ReadonlySignal`, поэтому за поддеревом целиком следят без перечисления полей.

```typescript
watchField(model.$.address, (addr) => geocode(addr));  // любое поле address
watchField(model.$, (all) => autosave(all));           // любое поле формы
```

### Гидратация: реакции молчат, вычисления пересчитываются

Гидратация приложения (снимок SSR, перемотка состояния в devtools) пишет в модель значения, в
которых итог реакций уже учтён. Поэтому реакции на неё не отвечают: `watchField` и `onChange`,
`copyFrom`, `transformValue` и `syncFields` — и примитивы модели, и операторы поведения.
`watchField(model.$.country, () => { model.city = ''; })` не стирает город, пришедший из снимка
вместе со страной. Вычисления (`compute`, `computeFrom`), доступность поля (`enableWhen`) и
инвариант `resetWhen` работают как обычно: цель вычисления запись снимка не трогает, она
пересчитывается из гидрированных источников. Следующая правка после гидратации будит реакции как
обычно.

### Rule of Thumb

| Scenario | Use |
|----------|-----|
| Производное значение (любой уровень) | `compute` (auto-tracking) |
| Производное с явными зависимостями | `computeFrom` |
| Async-реакция, обновление componentProps | `onChange` (debounce + AbortSignal) |
| Простая синхронная реакция (примитив) | `watchField` |
| Реакция на любое изменение группы/формы | `watchField(model.$.<группа>)` или `.subscribe` |

### Chained computeds

Если несколько вычислений зависят друг от друга (`interestRate` → `monthlyPayment` →
`paymentToIncomeRatio`), объяви каждое отдельным `compute` — они выстроятся в правильном
порядке через реактивный граф (цель одного = источник другого). Расходящиеся взаимные
`compute` без стабилизации бросят понятную ошибку (см. `22-cycle-detection.md`).
