import * as React from 'react';
import { type FormControl } from '@reformer/core';
import { hasInlineLabel, useLocalized } from '@reformer/core/react';
import { FormField as CdkFormField, useFormFieldContext } from '@reformer/cdk/form-field';

import { Field, FieldContent } from '@/components/field';
import { InfoHint } from '@/components/info-hint';
import { useKitMessages } from '@/i18n/messages';
import { useSelectorHidden } from '@/lib/selector-hidden';
import { cn } from '@/lib/utils';

/** Раскладка подписи относительно контрола: `col` — над ним, `row` — слева от него. */
export type FormFieldDirection = 'col' | 'row';

/** Props компонента {@link FormField}. */
export interface FormFieldProps {
  /**
   * Поле формы. Из него берутся `component` (тип контрола), `componentProps`, `value`, `issues`,
   * `shouldShowIssues`, `pending`; ввод идёт в `setValue`, уход фокуса — в `markAsTouched`.
   * Контрол инстанцируется автоматически через `CdkFormField.Control`.
   */
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  control: FormControl<any>;
  /**
   * Узел схемы, который рисует поле, — его `selector`. Внутри `FormBundleContext` поле следует
   * видимости узла корневой области сборки (`hideWhen` поведения, `setHidden`): скрыт — не
   * рисуется. Вне контекста поле видно, в dev — предупреждение. Узлы строк массива и подформ
   * (своя область — модель строки) так не адресуются. Без `selector` поле видно всегда.
   */
  selector?: string;
  /** Дополнительный CSS-класс корневого `Field`. */
  className?: string;
  /**
   * Префикс `data-testid` (`field-<id>`, `label-<id>`, `input-<id>`, `error-<id>`).
   * Если опущен — берётся `componentProps.testId`, иначе `'unknown'`.
   */
  testId?: string;
  /**
   * Раскладка подписи и контрола: `'col'` — подпись над контролом, `'row'` — слева от него.
   * Описание, ошибка и «Проверка…» в обоих случаях остаются под контролом. У inline-контролов
   * (Checkbox/Switch) верхней подписи нет — для них раскладка не меняется.
   *
   * @default 'col'
   */
  direction?: FormFieldDirection;
  /**
   * Кастомный input — оборачивается в `CdkFormField.Control asChild` (нестандартный контрол,
   * не зарегистрированный в `control.component`).
   */
  children?: React.ReactNode;
}

/**
 * Поправки к `orientation="horizontal"` shadcn `Field` — тот рассчитан на пару «чекбокс + текст»,
 * а здесь справа стоит колонка «контрол → описание → ошибка»:
 * - подпись не растягивается (у shadcn — `flex-auto`) и занимает не больше половины ряда: длинная
 *   переносится, а не выдавливает контрол;
 * - выравнивание по базовой линии первой строки контрола (у shadcn — `items-start`): подпись стоит
 *   на уровне текста в поле при любой его высоте, а не у верхнего края.
 */
const ROW_CLASS =
  'gap-3 has-[>[data-slot=field-content]]:items-baseline [&>[data-slot=field-label]]:flex-none [&>[data-slot=field-label]]:max-w-1/2 [&>[data-slot=field-label-row]]:max-w-1/2';

// Контролы с inline-раскладкой (CheckboxWithLabel/SwitchWithLabel — сами рисуют подпись рядом с
// контролом) объявляют маркер `reformerLayout = 'inline-label'` (`defineFieldControl`), его читает
// `hasInlineLabel` ядра. Для них FormField НЕ рендерит верхнюю подпись (иначе она задвоится), а
// `bindFieldProps` отдаёт им `label` и `required`.
//
// ⚠️ ИНВАРИАНТ: каждый контрол, рисующий подпись сам, ОБЯЗАН объявить `layout: 'inline-label'`.
// Маркер — неэнфорсимая конвенция: если inline-контрол его не выставит, верхняя подпись задвоится
// молча, а сам контрол останется без подписи (`label` обёртка ему не отдаст).

interface FormFieldInnerProps {
  className?: string;
  testIdProp?: string;
  direction: FormFieldDirection;
  inlineLabel: boolean;
  description?: string;
  labelTooltip?: string;
  customChildren?: React.ReactNode;
}

/**
 * Читает контекст `CdkFormField.Root`: `componentProps` (fallback testId) и `pending`.
 * Визуал — shadcn `Field`/`FieldContent`; данные и a11y-wiring (htmlFor/id/aria-*) — из CDK-слотов.
 */
function FormFieldInner({
  className,
  testIdProp,
  direction,
  inlineLabel,
  description,
  labelTooltip,
  customChildren,
}: FormFieldInnerProps) {
  const { componentProps, pending, ids, label, disabled } = useFormFieldContext();
  const t = useKitMessages();
  const testId = testIdProp ?? (componentProps as { testId?: string })?.testId ?? 'unknown';

  // Иконка-подсказка живёт снаружи <label>: внутри него клик активировал бы контрол. Скрытый дубль
  // текста (ids.hintId) — цель aria-describedby контрола, см. hasHint у Root.
  const hint = labelTooltip ? (
    <InfoHint
      content={labelTooltip}
      descriptionId={ids.hintId}
      aria-label={label ? t('kit.formField.hintLabel', { label }) : undefined}
      data-testid={`label-tooltip-${testId}`}
    />
  ) : null;

  // CdkFormField.Label остаётся нативным <label> (htmlFor→controlId): asChild уронил бы htmlFor.
  // shadcn-вид даём классами field-label.
  const fieldLabel = (
    <CdkFormField.Label
      data-slot="field-label"
      className="flex w-fit items-center gap-2 text-sm leading-snug font-medium select-none group-data-[disabled=true]/field:opacity-50"
      data-testid={`label-${testId}`}
    />
  );

  // Верхней подписи у inline-контрола нет, поэтому `aria-labelledby` на её id повис бы в пустоту:
  // доступное имя такому контролу даёт его собственная `<label htmlFor>`.
  const fieldControl = customChildren ? (
    <CdkFormField.Control asChild>{customChildren}</CdkFormField.Control>
  ) : (
    <CdkFormField.Control
      data-testid={`input-${testId}`}
      {...(inlineLabel ? { 'aria-labelledby': undefined } : {})}
    />
  );

  const row = direction === 'row';

  return (
    <Field
      orientation={row ? 'horizontal' : 'vertical'}
      className={row ? cn(ROW_CLASS, className) : className}
      data-testid={`field-${testId}`}
      // Маркер для `group-data-[disabled=true]/field:*` (shadcn Field): без него подпись выключенного
      // поля оставалась яркой. Атрибут ставится только у выключенного поля — иначе DOM прежний.
      data-disabled={disabled ? true : undefined}
    >
      {/* Ряды-обёртки добавляются ТОЛЬКО при подсказке — без неё DOM прежний. */}
      {!inlineLabel &&
        (hint ? (
          <div data-slot="field-label-row" className="flex items-center gap-1.5">
            {fieldLabel}
            {hint}
          </div>
        ) : (
          fieldLabel
        ))}

      <FieldContent>
        {/* Inline-контрол (Checkbox/Switch) рисует подпись сам — иконка встаёт справа от него. */}
        {inlineLabel && hint ? (
          <div data-slot="field-control-row" className="flex items-center gap-1.5">
            {fieldControl}
            {hint}
          </div>
        ) : (
          fieldControl
        )}

        {description && (
          <CdkFormField.Description
            data-slot="field-description"
            className="text-sm leading-normal font-normal text-muted-foreground"
          >
            {description}
          </CdkFormField.Description>
        )}

        {/* Предупреждение (`severity: 'warning'`) слот помечает `data-severity` — у него свой цвет:
            поле при этом валидно, рамки ошибки и `aria-invalid` у контрола нет. */}
        <CdkFormField.Error
          data-slot="field-error"
          className="text-sm font-normal text-destructive data-[severity=warning]:text-warning"
          data-testid={`error-${testId}`}
        />

        {pending && (
          <span role="status" aria-live="polite" className="text-sm text-muted-foreground">
            {t('kit.formField.validating')}
          </span>
        )}
      </FieldContent>
    </Field>
  );
}

const FormFieldComponent: React.FC<FormFieldProps> = ({
  control,
  selector,
  className,
  testId,
  direction = 'col',
  children,
}) => {
  // Без `selector` (обёртка поля в рендерере) — ни вычисления, ни подписки.
  const hidden = useSelectorHidden(selector, 'FormField');
  const inlineLabel = hasInlineLabel(control.component);
  // peek: structural, без подписки — hasDescription нужен ДО Root. Ограничение: `description`
  // фиксируется первым рендером (компонент memo'ится по control). Динамическая смена description
  // через updateComponentProps не подхватится (в отличие от реактивных label/required из контекста).
  // Допущение осознанное: description поля статичен, как и раскладка. Нужна динамика — пересоздать поле.
  // labelTooltip читается так же: hasHint обязан совпадать с фактом рендера скрытого текста подсказки,
  // иначе aria-describedby получит висячий id. Пустая строка = подсказки нет.
  // Описатели `msg()` раскрываются по локали: подпись и пропсы контрола раскрывает `useFormControl`,
  // а эти два значения читаются мимо него. Поле без описателей смену языка не замечает.
  const own = useLocalized(control.componentProps.peek()) as {
    description?: string;
    labelTooltip?: string;
  };
  const description = own?.description;
  const labelTooltip = own?.labelTooltip || undefined;

  if (hidden) return null;

  return (
    <CdkFormField.Root
      control={control}
      hasDescription={Boolean(description)}
      hasHint={Boolean(labelTooltip)}
    >
      <FormFieldInner
        className={className}
        testIdProp={testId}
        direction={direction}
        inlineLabel={inlineLabel}
        description={description}
        labelTooltip={labelTooltip}
        customChildren={children}
      />
    </CdkFormField.Root>
  );
};

/**
 * Готовый wrapper поля на визуальной базе shadcn `Field`, поверх headless
 * `@reformer/cdk/form-field`: `Label` → `Control` → `Error` (+ опц. `Description`, pending).
 * Подключается `<FormField control={…} />` или как `fieldWrapper` для `FormRenderer`.
 *
 * - `direction` — подпись над контролом (`'col'`, по умолчанию) или слева от него (`'row'`).
 * - Для inline-контролов (Checkbox/Switch — `reformerLayout='inline-label'`) верхняя подпись не рендерится.
 * - `componentProps.labelTooltip` — иконка (i) с тултипом после подписи (у inline-контролов — справа от
 *   контрола). Подсказка внутри самого контрола — отдельный проп `tooltip`.
 * - При `pending` (async-валидация) под полем показывается «Проверка…».
 * - `selector` — узел схемы поля: внутри `FormBundleContext` поле прячется вместе с узлом
 *   корневой области (`hideWhen` поведения, `setHidden`).
 * - `React.memo` по ссылке `control` — критично для больших форм.
 */
export const FormField = React.memo(
  FormFieldComponent,
  (prev, next) =>
    prev.control === next.control &&
    prev.selector === next.selector &&
    prev.className === next.className &&
    prev.testId === next.testId &&
    prev.direction === next.direction &&
    prev.children === next.children
);
