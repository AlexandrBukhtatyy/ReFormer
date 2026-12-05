# Условные поля — видимость, доступность и валидация

## Purpose

«Показать поле X только если Y» решается тремя независимыми механизмами — выбирай по тому, что
именно должно быть условным:

1. **Видимость / доступность** (поле остаётся в модели, но выключается/включается и не валидируется)
   — behaviors: `enableWhen`, а для условной записи значения — `compute` / `copyFrom` с опцией `{ when }`.
2. **Условная валидация** (правила применяются только в истинной ветке) — оператор
   `validateWhen(() => cond, () => {…})` внутри схемы `defineValidation`; прогон — уровнем формы
   (`bundle.validate()` / `bundle.submission.submit`) либо раннером `validateModel`.
3. **Скрытие из разметки** (узел вообще не рендерится) — оператор
   `hideWhen(schema.node(selector), cond)` в поведении формы. Под рендерером узел прячет рендерер;
   при разметке в JSX — элементы кита с пропом `selector` внутри `FormBundleContext.Provider` (или
   хук `useNodeHidden`), либо `useFormControlValue` + условный рендер.

> Условная **валидация** — оператор `validateWhen` из `@reformer/core/validation`; старого branch-узла
> `{ when, children }` и хелпера `applyWhen` больше нет — см.
> [Anti-patterns удалённого контракта валидации](#anti-patterns-удалённого-контракта-валидации) и `17-nonexistent-api.md`.

## Видимость и доступность

`enableWhen(target, () => condition, { resetOnDisable })` из `@reformer/core/behaviors`
включает/выключает поле реактивно. При `disabled` поле не участвует в валидации; с
`resetOnDisable: true` его значение сбрасывается при выключении (иначе — сохраняется).

```typescript
import { defineFormBehavior, enableWhen, compute, copyFrom } from '@reformer/core/behaviors';

type CreditForm = {
  loanType: 'mortgage' | 'car' | 'consumer';
  propertyValue: number | null;
  initialPayment: number | null;
  sameEmail: boolean;
  email: string;
  emailAdditional: string;
};

export const creditBehavior = defineFormBehavior<CreditForm>(({ model }) => {
  // один или несколько таргетов; условие читает model.* реактивно
  enableWhen(
    [model.$.propertyValue, model.$.initialPayment],
    () => model.loanType === 'mortgage',
    { resetOnDisable: true },
  );

  // условная ЗАПИСЬ производного значения — compute с { when }
  compute(model.$.initialPayment, () => Math.round((model.propertyValue ?? 0) * 0.2), {
    when: () => model.loanType === 'mortgage',
  });

  // условное КОПИРОВАНИЕ из другого поля — copyFrom с { when }
  copyFrom(model.$.email, model.$.emailAdditional, { when: () => model.sameEmail === true });
});
```

Требования:

- **Все поля должны быть материализованы в модели** (`createModel`), даже те, что показываются
  только под условием. `enableWhen`/`compute`/`copyFrom` принимают сигналы `model.$.field`, а не
  строковые пути; сигнала для несуществующего поля нет.
- Поведение подключается к форме через `createForm({ …, behavior })` (или
  `createFormFromModel({ model, schema, behavior })`) — форма владеет жизненным циклом,
  DSL-операторы регистрируют свой cleanup сами (ручной массив cleanup'ов не нужен).
- Таргетом может быть и **группа**: `enableWhen(model.$.residenceAddress, () => model.sameAsRegistration === false)`
  проходит по поддереву; без `resetOnDisable` значение группы сохраняется (удобно, когда оно копируется
  из другого источника).

> `enableWhen` / `disableWhen` существуют только как операторы поведения
> (`@reformer/core/behaviors`): в корне `@reformer/core` и в `@reformer/core/model` их нет.

Скрыть узел разметки, когда форму рисует рендерер, — оператор узла схемы в том же поведении:

```typescript
import { defineFormBehavior, enableWhen, hideWhen } from '@reformer/core/behaviors';

export const mortgageBehavior = defineFormBehavior<CreditForm>(({ model, schema }) => {
  const isMortgage = () => model.loanType === 'mortgage';
  enableWhen([model.$.propertyValue, model.$.initialPayment], isMortgage, { resetOnDisable: true });
  hideWhen(schema.node('mortgage'), () => !isMortgage()); // узел с selector: 'mortgage'
});
```

`hideWhen` только записывает правило — исполняет его рендерер. При разметке в JSX правило читают
элементы со `selector` внутри `FormBundleContext.Provider` (см. раздел «Скрытие в JSX»); без них
оно ничего не делает.

**Скрытие — только видимость.** Поля скрытого узла (`hideWhen` или
`schema.node(sel).setHidden(true)`) остаются включёнными, и правила их проверяют: шаг с
незаполненным скрытым полем не пройдёт, а замечаний на экране не будет. Поэтому узел с полями
скрывают вместе с `enableWhen` по тому же условию — как в примере выше.

## Условная валидация

Правила, действующие только при выполнении условия, оборачиваются оператором
`validateWhen(() => cond, () => {…})` внутри схемы `defineValidation<T>(({ model }) => …)`.
Условие `cond` читает модель напрямую (`model.field` — снимок на момент прогона): при истинном условии
раннер применяет вложенные `validate`/`cross`/…, при ложном — правила ветки **гасятся** (поля,
затронутые ранее, получают `setIssues([])`). Прогон — уровнем формы (`createForm({ validation })`,
затем `bundle.validate()` / `bundle.submission.submit(handler)`) либо раннером
`validateModel(model, schema): Promise<boolean>`; замечания сами доезжают до нод формы.

```typescript
import {
  validate,
  validateWhen,
  defineValidation,
  validateModel,
} from '@reformer/core/validation';
import { required, min } from '@reformer/core/validators';

const schema = defineValidation<CreditForm>(({ model }) => {
  validate(model.$.loanType, [required()]);

  // ветка применяется только для ипотеки
  validateWhen(
    () => model.loanType === 'mortgage',
    () => {
      validate(model.$.propertyValue, [required(), min(1_000_000)]);
      validate(model.$.initialPayment, [required()]);
    },
  );
});

const ok: boolean = await validateModel(model, schema);
```

Переключение `loanType` с `mortgage` на другой тип автоматически снимает ошибки `required` с
`propertyValue`/`initialPayment` — при ложном условии ветка `validateWhen` гасит их (`setIssues([])`).
`validateWhen` управляет только **валидацией**; чтобы поля ещё и выпадали из состояния (сброс
значения), держи их под `enableWhen` из раздела выше — слои независимы.

Выключенное поле (`enableWhen`, `disable()`) в проверке **уровня формы** не участвует:
`bundle.validate`, `validateStep`, `submission.submit`, `flow.next()` и живая проверка гасят его
замечания, и статус прогона совпадает с `valid` формы. Значение выключенного поля при этом остаётся
в модели и уходит в обработчик отправки — модель передаётся целиком; убрать его из отправки —
забота обработчика либо `enableWhen(…, { resetOnDisable: true })`. `validateWhen` нужен, когда
поле остаётся доступным, но правило по условию не действует, — и в независимом раннере
`validateModel(model, rules)`, который о нодах не знает.

## Скрытие в JSX

### Условие в поведении: `hideWhen` + `selector`

Разметка в JSX («React руками») может следовать тому же `hideWhen`, что и рендерер: условие живёт в
поведении формы, а разметка только называет узел. Для этого:

1. У узла в схеме сборки есть `selector` — на него ссылается правило поведения.
2. Разметка обёрнута в `FormBundleContext.Provider value={bundle}` из `@reformer/core/react`.
3. Элемент, который рисует узел, получает тот же `selector`: `FormField`, `Section`,
   `FieldArraySection` из `@reformer/ui-kit`. Пока узел скрыт (`hideWhen`, `setHidden`), элемент не
   рисуется вместе с содержимым.

```tsx
import { createForm, type FormModel, type FormSchemaNode } from '@reformer/core';
import { defineFormBehavior, enableWhen, hideWhen } from '@reformer/core/behaviors';
import { FormBundleContext, useFormBundle } from '@reformer/core/react';
import { FormField, Input, RadioGroup, Section } from '@reformer/ui-kit';

type Order = { customerType: 'person' | 'company'; companyName: string; inn: string };

const orderSchema = (model: FormModel<Order>): FormSchemaNode => ({
  children: [
    {
      model: model.$.customerType,
      component: RadioGroup,
      componentProps: {
        label: 'Покупатель',
        options: [
          { value: 'person', label: 'Физлицо' },
          { value: 'company', label: 'Юрлицо' },
        ],
      },
    },
    {
      selector: 'company', // узел, который прячет поведение
      children: [
        { model: model.$.companyName, component: Input, componentProps: { label: 'Название' } },
        { model: model.$.inn, component: Input, componentProps: { label: 'ИНН' } },
      ],
    },
  ],
});

const orderBehavior = defineFormBehavior<Order>(({ model, schema }) => {
  const isCompany = () => model.customerType === 'company';
  // Скрытие — только видимость: поля узла выключаем тем же условием.
  enableWhen([model.$.companyName, model.$.inn], isCompany, { resetOnDisable: true });
  hideWhen(schema.node('company'), () => !isCompany());
});

function OrderForm() {
  const order = useFormBundle(() =>
    createForm<Order>({
      initial: { customerType: 'person', companyName: '', inn: '' },
      schema: orderSchema,
      behavior: orderBehavior,
    })
  );
  const { form } = order;

  return (
    <FormBundleContext.Provider value={order}>
      <FormField control={form.customerType} />
      <Section title="Компания" selector="company">
        <FormField control={form.companyName} />
        <FormField control={form.inn} />
      </Section>
    </FormBundleContext.Provider>
  );
}
```

- **Только корневая область.** Элемент ищет узел `bundle.render.node(selector)` — в корневом
  дереве сборки. Узлы строк массива и подформ живут в своих областях (модель строки): их
  `selector` в разметке не сработает. Строку прячут в компоненте строки — условным рендером.
- **Без провайдера** элемент со `selector` виден всегда, в dev — предупреждение в консоли.
- **Без `selector`** поведение элемента прежнее: он виден всегда и узлов не читает.
- Свой компонент — хук `useNodeHidden(node)` из `@reformer/core/react`:
  `useNodeHidden(bundle ? bundle.render.node('company') : null)` — `true`, пока узел скрыт;
  `null` — `false` без подписки. Вне React — `bundle.render.node('company').isHidden()`.
- Поле узла, у которого свой `selector` (`{ selector: 'inn', model: model.$.inn, … }`), прячется
  так же: `<FormField control={form.inn} selector="inn" />`.

### Условие в разметке: `useFormControlValue`

Чтобы условный блок вообще не рендерился, читай значение-триггер хуком `useFormControlValue(form.field)`
и делай ранний `return null`. Хук возвращает **только значение** (без деструктуризации `{ value }`).

```tsx
import type { FormGroup } from '@reformer/core';
import { useFormControlValue } from '@reformer/core/react';

function MortgageFields({ form }: { form: FormGroup<CreditForm> }) {
  const loanType = useFormControlValue(form.loanType);
  if (loanType !== 'mortgage') return null;

  return (
    <>
      <PropertyValueField form={form} />
      <InitialPaymentField form={form} />
    </>
  );
}
```

Скрытие в JSX — чисто визуальное: если поле должно ещё и **выпадать из валидации/состояния**,
сочетай его с `enableWhen({ resetOnDisable: true })` (доступность) или `validateWhen` (валидация).

## Anti-patterns удалённого контракта валидации

Условную валидацию раньше собирали иначе; эти формы удалены при переходе на `@reformer/core/validation`.
Ниже — **как НЕ надо** (чтобы не регрессировать); рабочий вариант — `validateWhen` из раздела выше.

- **Нет branch-узла `{ when, children }` в дереве схемы.** Старая схема была деревом
  `{ value, validators: [...] }` с ветками `{ when: (scope, root) => boolean, children: [...] }`,
  которое обходил `validateFormModel`. Теперь схема — функция `({ model, cross }) => void`, а условие —
  оператор `validateWhen(() => cond, () => {…})`; отдельного объекта-узла нет.

  ```typescript
  // УДАЛЕНО — так больше нельзя
  const schema = {
    children: [
      { value: model.$.loanType, validators: [required()] },
      { when: (_s, root) => root.loanType === 'mortgage', children: [ /* … */ ] },
    ],
  };
  await validateFormModel(model, schema); // символа нет
  ```

- **`applyWhen` не существует** — ни как экспорт, ни как локальный сахар: он эмитил branch-узел,
  которого больше нет. Оборачивай условные правила оператором `validateWhen`.

- **`ValidationSchemaFn` удалён** (тип старой path-схемы). Тип схемы — `ValidationDefinition<T>`
  (`(scope: { model: FormModel<T>; cross }) => void`), фабрика-обёртка — `defineValidation<T>(fn)`.

- **Cross-field — обычная функция над снимком, а не `ModelValidator (value, scope, root)`.**
  Правило значения — `Rule<T> = (value: T) => error | null`, параметров `scope` / `root` у него нет.
  Соседние поля читаются из снимка модели, а правило вешается оператором `cross(sig, check)` из
  аргумента схемы. Каноничное использование — каталог `validation/` формы `complex-multy-step-form`.

  ```typescript
  import { defineValidation } from '@reformer/core/validation';
  import type { ValidationIssue } from '@reformer/core';

  type Passwords = { password: string; confirmPassword: string };

  // (snapshot) => error — сравнение с соседним полем
  const passwordsMatch = (passwords: Passwords): ValidationIssue | null =>
    passwords.confirmPassword &&
    passwords.password &&
    passwords.confirmPassword !== passwords.password
      ? { code: 'confirmPassword.mismatch' } // текст кода — в словаре формы
      : null;

  // cross — из аргумента схемы; check получает снимок модели области:
  const passwordRules = defineValidation<Passwords>(({ model, cross }) => {
    cross(model.$.confirmPassword, passwordsMatch);
  });
  ```

## See also

- [03-api-signatures.md](./03-api-signatures.md) — сигнатуры `enableWhen`/`compute`/`copyFrom` (поведение) и `validate`/`validateWhen`/`cross`/`validateModel` (валидация)
- [17-nonexistent-api.md](./17-nonexistent-api.md) — полный список удалённого API (`applyWhen`, `ValidationSchemaFn`, `validateFormModel`, …)
- [25-reset-when.md](./25-reset-when.md) — `resetWhen` как альтернатива, когда поле остаётся enabled
- [19-reading-values.md](./19-reading-values.md) — `useFormControlValue` и чтение значений в React
- [35-unified-contract.md](./35-unified-contract.md) — операторы узлов схемы (`hideWhen`, `setHidden`, `isHidden`) и области
- `@reformer/ui-kit` — проп `selector` у `FormField`, `Section`, `FieldArraySection`
