# Cycle Detection — предотвращение «Cycle detected»

## Как устроено

Behaviors на сигналах уже защищены от типичных циклов:

- `compute`/`computeFrom` пишут в цель только если значение изменилось (**peek-guard**), а цель
  не входит в источники → сходящийся пересчёт не зацикливается;
- `transformValue`/`resetWhen`/`syncFields`/`enableWhen` откладывают запись состояния вне
  effect-контекста (`runOutsideEffect` / микротаск) — эффект «читает и пишет один сигнал» не падает;
- `onChange`-колбэк выполняется вне effect-контекста, поэтому в нём можно свободно писать сигналы/ноды.

Тебе НЕ нужно вручную ставить `{ immediate: false }`, guard'ить `disabled.value` перед
`disable()` или сравнивать значения перед записью — это делается внутри операторов.

## Когда всё-таки возникает «Cycle detected»

### 1. Расходящийся взаимный compute

Два вычисления, которые бесконечно гоняют значение друг у друга без стабилизации:

```typescript
// ❌ расходится → preact бросает «Cycle detected»
compute(model.$.a, () => model.b + 1);
compute(model.$.b, () => model.a + 1);
```

DSL перехватывает это и заменяет понятной ошибкой с именем поля и подсказкой. Решение —
однонаправленная зависимость или стабилизирующее условие `when`:

```typescript
// ✅ одно направление
compute(model.$.total, () => model.price * model.qty);

// ✅ стабилизация условием
compute(model.$.a, () => model.b + 1, { when: () => model.a !== model.b + 1 });
```

### 2. Неидемпотентный transformValue

`transformValue` пишет обратно в то же поле. Если `f(f(x)) !== f(x)` — цикл:

```typescript
// ❌ f(f(x)) = "prefix-prefix-x" ≠ f(x)
transformValue(model.$.field, (v) => `prefix-${v}`);

// ✅ guard «уже преобразовано»
transformValue(model.$.field, (v) => (v?.startsWith('prefix-') ? v : `prefix-${v}`));
```

### 3. Условие `resetWhen`/`copyFrom`, читающее собственную цель

Если условие зависит от значения целевого поля — сброс/копия триггерит своё же условие:

```typescript
// ❌ самотриггер — условие читает cardNumber (цель)
resetWhen(model.$.cardNumber, () => model.cardNumber !== '');

// ✅ условие зависит только от независимого поля
resetWhen(model.$.cardNumber, () => model.paymentType !== 'card', { resetValue: '' });
```

### 4. Отложенные записи, которые пишут друг другу по кругу

Отложенные записи (`transformValue`, `resetWhen`, `syncFields`, `enableWhen`, `onChange`, `defer`)
идут на микротасках, поэтому «Cycle detected» не возникает, — но правила с несовместимыми
значениями могут переписывать поле бесконечно. Ядро считает цепочку: запись, поставленная во время
отложенной записи, — следующий раунд. Цепочку, которая не затихла за 1000 раундов подряд,
ширится раунд за раундом сверх 10 000 записей или продолжает записи сверх общего потолка, ядро
обрывает: её записи больше не ставятся и не выполняются, `deferredWritesSettled()` (и с ним
отправка формы и переход шага) завершается, а в разработке в `console.error` уходит ошибка с
полями-участниками. Бюджет записей — для спора трёх и больше правил: каждая запись будит два других
правила, цепочка растёт вдвое за раунд и повесила бы вкладку задолго до тысячного раунда. Широкая,
но сходящаяся запись (массив на тысячи строк с нормализацией в каждой) под бюджет не попадает: её
раунды не ширятся, а сужаются, и она затихает сама. Цепочка обрывается бюджетом, только когда
поставила больше 10 000 записей и восемь раз становилась шире всех своих прежних раундов.

Общий потолок — 200 000 записей, поставленных отложенными записями после последней записи кода
приложения, всеми цепочками вместе. Он обрывает то, что бюджет не ловит: спор восьми правил
(каждая запись будит семь других, и восьмое расширение пришлось бы на миллионы записей), цикл
постоянной ширины и один цикл в сотне строк массива, где у каждой строки своя цепочка. Запись из
кода приложения начинает свою цепочку и обнуляет счёт потолка: цикл правил крутится без кода
приложения, а приложение, которое пишет в цикле по микротаскам (импорт через async-функцию с
`await` между записями), потолок не набирает, хотя отложенные записи между итерациями не затихают.

```typescript
// ❌ нормализации спорят: 'AB' → 'ab' → 'AB' → … — цепочка оборвана, ошибка называет «code»
transformValue(model.$.code, (v) => v.toUpperCase());
transformValue(model.$.code, (v) => v.toLowerCase());

// ❌ три нормализации: каждая запись будит две другие — цепочка ширится, её обрывает бюджет
transformValue(model.$.code, (v) => v.toUpperCase());
transformValue(model.$.code, (v) => v.toLowerCase());
transformValue(model.$.code, (v) => v.charAt(0).toUpperCase() + v.slice(1).toLowerCase());

// ✅ одна нормализация на поле
transformValue(model.$.code, (v) => v.trim().toUpperCase());
```

Сбои отложенных записей (исключение, отклонённый промис, обрыв цепочки) без обработчика уходят в
`console.error` только в разработке, а в production молчат. Обработчик `onDeferredWriteError` из
`@reformer/core/model` получает их в любом режиме — например, для мониторинга в production:

```typescript
import { onDeferredWriteError } from '@reformer/core/model';

const stop = onDeferredWriteError((error) => reportToMonitoring(error));
```

## Prefer built-in operators over manual logic

Вместо ручной сборки reset-on-disable через `onChange` — используй `enableWhen({ resetOnDisable })`:

```typescript
// ✅ SIMPLE — enableWhen с resetOnDisable (рекомендуется)
enableWhen(model.$.vehicleVin, () => model.insuranceType === 'casco', { resetOnDisable: true });
enableWhen(model.$.vehicleBrand, () => model.insuranceType === 'casco', { resetOnDisable: true });
```

`enableWhen` принимает и **массив** целей, и группу — можно включать несколько полей одним условием:

```typescript
enableWhen([model.$.propertyValue, model.$.initialPayment], () => model.loanType === 'mortgage', {
  resetOnDisable: true,
});
```

## Key Rules

1. Производные значения — через `compute`/`computeFrom` (peek-guard встроен), не ручным `onChange` + запись.
2. `transformValue`-трансформер должен быть идемпотентным (`f(f(x)) === f(x)`).
3. Условие `resetWhen`/`copyFrom`/`enableWhen` НЕ должно читать собственную цель.
4. Расходящийся взаимный `compute` — разорви однонаправленной зависимостью или `when`.
5. Ошибка «Цикл отложенных записей» в разработке называет поля цикла — оставь у каждого поля одно
   правило, которое приводит его значение к своему виду. В production сообщение короткое, без полей.
