/**
 * Метка вида ноды формы — по ней гарды {@link isFormControl}, {@link isFormGroup},
 * {@link isFormArray} различают ноды, не перебирая их члены.
 *
 * `Symbol.for`: метка одна и та же у двух копий рантайма в одном приложении (дубликат пакета в
 * бандле), иначе нода одной копии не распознавалась бы гардом другой. По той же причине мост React
 * (`platforms/react/hooks/useFormControl.ts`) сверяет метку своей копией и не тянет корень ядра
 * ради гарда: ключ метки меняется только вместе с ним.
 *
 * @internal
 * @module form/nodes/node-kind
 */

import type { FormNode } from '../types/nodes';

export const NODE_KIND: unique symbol = Symbol.for('@reformer/core/form-node-kind') as never;

/** Сырой узел за прокси группы: внутренним вызовам нужен он, а не лицо с полями. */
export const RAW_NODE: unique symbol = Symbol.for('@reformer/core/form-node-raw') as never;

export type NodeKind = 'control' | 'group' | 'array';

/** Внутренние члены ноды: их зовут сборка, раннер валидации и массив строк. */
export interface InternalFormNode<T = unknown> extends FormNode<T> {
  readonly [NODE_KIND]: NodeKind;
  /** Раннер валидации: начало и конец async-правил; у группы и массива — ничего. */
  setPending(pending: boolean): void;
  /** Снять подписки ноды и её детей. */
  dispose(): void;
  /**
   * Двухфазная сборка: запустить синхронизацию строк массивов поддерева (подписку на модель).
   * Идемпотентно; у поля — ничего, поэтому метод необязателен.
   */
  start?(): void;
  /** Остановить синхронизацию строк массивов поддерева; строки остаются. Идемпотентно. */
  stop?(): void;
  /**
   * Сброс для `resetOnDisable`: вернуть значения создания и очистить состояние — в том числе у
   * целей `compute`. Выключенное поле не должно нести прежний расчёт (его `compute` обязан нести то
   * же условие `when`); публичный `reset()` без аргумента производное поле не пишет.
   */
  resetToCreation(): void;
  /**
   * Снять состояние ноды и детей без записи значения: замечания, касание и `dirty`. Так
   * сбрасывается производный массив: значением владеет поведение.
   */
  resetState(): void;
  /**
   * Включение каскадом от контейнера (`enable()` группы или массива). Отличается от `enable()` одним:
   * блокировку из схемы (`disabled: true` узла) не снимает — её снимает только явный `enable()`
   * самого поля.
   */
  enableFromParent(): void;
  /**
   * Производная ли нода: значением владеет поведение (`computeFrom`, `markDerived` на ручке
   * массива). Запись значений группы и её сброс такую ноду не пишут. Есть только у массива.
   */
  derived?(): boolean;
}

/** Вид ноды либо `undefined`, если значение — не нода формы. */
export function kindOf(value: unknown): NodeKind | undefined {
  if (typeof value !== 'object' || value === null) return undefined;
  const kind = (value as { [NODE_KIND]?: unknown })[NODE_KIND];
  return kind === 'control' || kind === 'group' || kind === 'array' ? kind : undefined;
}

/** Сырой узел: за прокси группы — её класс, у остальных — сама нода. */
export function rawNode<N extends object>(node: N): InternalFormNode {
  return ((node as { [RAW_NODE]?: unknown })[RAW_NODE] ?? node) as InternalFormNode;
}
