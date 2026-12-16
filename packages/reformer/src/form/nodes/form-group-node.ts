/**
 * FormGroupNode — реализация группы полей; лицо группы для прикладного кода — её прокси
 * ({@link FormGroup}): члены {@link FormNode} плюс ноды полей по именам.
 *
 * @internal
 * @module form/nodes/form-group-node
 */

import { batch, computed, type ReadonlySignal } from '@preact/signals-core';
import type { ValidationIssue } from '../types/contracts';
import type { FormGroup, FormNode } from '../types/nodes';
import { createAggregateSignals } from '../aggregate-signals';
import { buildFormProxy } from '../form-proxy-builder';
import { isDerived } from '../../model/derived-registry';
import { NODE_KIND, rawNode, type InternalFormNode } from './node-kind';
import { createAvailability, createIssues, createPending } from './state';
import { isLazyLeaf, type LazyLeaf } from './lazy-leaf';

/** Ребёнок группы: готовая нода либо ленивый лист (нода поля создаётся при первом обращении). */
export type GroupChild = InternalFormNode | LazyLeaf;

/** Нода ребёнка; ленивый лист её создаёт. */
const nodeOf = (child: GroupChild): InternalFormNode => (isLazyLeaf(child) ? child.node : child);

export class FormGroupNode<T> implements InternalFormNode<T> {
  readonly [NODE_KIND] = 'group' as const;

  readonly value: ReadonlySignal<T>;
  readonly valid: ReadonlySignal<boolean>;
  readonly invalid: ReadonlySignal<boolean>;
  readonly pending: ReadonlySignal<boolean>;
  readonly disabled: ReadonlySignal<boolean>;
  readonly touched: ReadonlySignal<boolean>;
  readonly dirty: ReadonlySignal<boolean>;
  readonly issues: ReadonlySignal<readonly ValidationIssue[]>;
  readonly ownIssues: ReadonlySignal<readonly ValidationIssue[]>;

  /** Дети по именам полей данных: ноды и ленивые листья. */
  private readonly children: ReadonlyMap<string, GroupChild>;
  /** Ноды всех детей — для сводных сигналов; создаются при первом их вычислении. */
  private allNodes: readonly InternalFormNode[] | undefined;
  /** Замечания самой группы (ответ сервера на форму целиком). */
  private readonly own = createIssues();
  private readonly availability = createAvailability();
  /** Ожидание async-правила на ручке самой группы. */
  private readonly ownPending = createPending();
  private behaviorCleanup: (() => void) | undefined;
  /** Что сделать перед сбросом — у корня сборки: вернуть живую проверку в тихую фазу. */
  private beforeReset: (() => void) | undefined;
  /** Что сделать после снятия — у корня формы: освободить узлы модели от её нод. */
  private afterDispose: (() => void) | undefined;
  private face: FormGroup<T> | undefined;
  /** Поля-массивы модели без ноды (схема их не привязала) — о них предупреждает прокси. */
  private readonly unbound: ReadonlySet<string>;

  /**
   * @param children - Дети по именам полей данных: готовые ноды либо ленивые листья. Вид ребёнка
   *   задан нодой: по именам и значениям группа ничего не угадывает.
   * @param unbound - Имена полей-массивов модели, для которых сборка ноду не построила.
   */
  constructor(children: Iterable<readonly [string, GroupChild]>, unbound: Iterable<string> = []) {
    this.children = new Map(children);
    this.unbound = new Set(unbound);

    this.value = computed(() => {
      const result: Record<string, unknown> = {};
      // Значение ленивого листа — из сигнала модели: ноду ради чтения не строим.
      this.children.forEach((child, key) => {
        result[key] = isLazyLeaf(child) ? child.signal.value : child.value.value;
      });
      return result as T;
    });
    const { disabled } = this.availability;
    const aggregate = createAggregateSignals({
      // Сводное состояние читает каждого ребёнка: при первом вычислении строятся все ноды.
      getChildren: () => (this.allNodes ??= [...this.children.values()].map(nodeOf)),
      ownIssues: this.own.list,
      ownPending: computed(() => !disabled.value && this.ownPending.active.value),
      disabled,
    });
    this.valid = aggregate.valid;
    this.invalid = aggregate.invalid;
    this.pending = aggregate.pending;
    this.touched = aggregate.touched;
    this.dirty = aggregate.dirty;
    this.issues = aggregate.issues;
    this.ownIssues = this.own.list;
    this.disabled = this.availability.disabled;
  }

  /** Ребёнок по имени поля — нода либо ленивый лист, без создания ноды. @internal */
  childAt(key: string): GroupChild | undefined {
    return this.children.get(key);
  }

  /** Лицо группы: прокси с нодами полей. Строится один раз. */
  get proxy(): FormGroup<T> {
    this.face ??= buildFormProxy<T>(this, this.children, this.unbound);
    return this.face;
  }

  getValue(): T {
    const result: Record<string, unknown> = {};
    this.children.forEach((child, key) => {
      result[key] = isLazyLeaf(child) ? child.signal.peek() : child.getValue();
    });
    return result as T;
  }

  /**
   * Производный ли ребёнок: значением владеет поведение. Лист узнаёт цель `compute` и пометку
   * `markDerived` по своему сигналу модели (не по computed-обёртке `value` ноды), массив — по
   * своему фасаду модели (`computeFrom`, `markDerived(model.$.<массив>)`).
   */
  private derivedChild(child: GroupChild): boolean {
    return isLazyLeaf(child) ? isDerived(child.signal) : child.derived?.() === true;
  }

  /**
   * Записать значения полей; производные поля и массивы (цели `compute` и `computeFrom`, пометка
   * `markDerived`) пропускаются — ими владеет поведение. Одной
   * транзакцией (`batch`): подписчики группы и модели узнают о записи один раз, а не на каждое поле.
   * Синхронные эффекты модели (`copyFrom`, `computeFrom`, `watchField`) тоже срабатывают после всей
   * записи, а не между полями: эффект над двумя полями видит оба новых значения сразу.
   */
  setValue(value: T): void {
    // Не объект (`null` на месте вложенной группы `{…} | null`) — группа остаётся прежней, как
    // при `model.patch`: обход ключей не начинается, частичной записи нет.
    if (value === null || typeof value !== 'object') return;
    batch(() => {
      for (const [key, fieldValue] of Object.entries(value as Record<string, unknown>)) {
        const child = this.children.get(key);
        if (!child) continue;
        if (this.derivedChild(child)) continue;
        (nodeOf(child) as FormNode<unknown>).setValue(fieldValue);
      }
    });
  }

  /**
   * Сбросить группу: замечания группы и всех полей, `touched`, `dirty` и значения. Без аргумента —
   * к точке отсчёта модели, той же, к которой возвращает `model.reset()` (значения создания модели
   * либо последнего `captureInitial()`), — и форма после сброса не изменена.
   * Производные поля и массивы значения не получают, как и в `setValue`: ими владеет поведение.
   *
   * Корень сборки `createForm` сначала возвращает живую проверку в исходную фазу — до записи
   * значений: иначе каждая запись разбудила бы прогон `afterFirstSubmit` по сброшенной форме.
   * Сам сброс — одна транзакция (`batch`): подписчики и синхронные эффекты модели (`copyFrom` и
   * т.п.) видят сброшенную группу целиком, а не каждое поле по очереди.
   */
  reset(value?: T): void {
    this.beforeReset?.();
    batch(() => {
      this.own.clear();
      this.children.forEach((child, key) => {
        const next = this.derivedChild(child)
          ? undefined
          : (value as Record<string, unknown> | undefined)?.[key];
        nodeOf(child).reset(next);
      });
    });
  }

  /** Снять состояние без записи значений: замечания, касание и `dirty` группы и детей. @internal */
  resetState(): void {
    this.own.clear();
    this.children.forEach((child) => {
      // Лист без ноды и так в исходном состоянии.
      const node = isLazyLeaf(child) ? child.peek() : child;
      if (node) rawNode(node).resetState();
    });
  }

  /** Сброс всех полей группы к значениям создания, у целей `compute` тоже. @internal */
  resetToCreation(): void {
    batch(() => {
      this.own.clear();
      this.children.forEach((child) => rawNode(nodeOf(child)).resetToCreation());
    });
  }

  markAsTouched(): void {
    this.children.forEach((child) => nodeOf(child).markAsTouched());
  }

  /** Лист без ноды и так не тронут. */
  markAsUntouched(): void {
    this.children.forEach((child) => {
      const node = isLazyLeaf(child) ? child.peek() : child;
      node?.markAsUntouched();
    });
  }

  disable(): void {
    this.availability.setDisabled(true);
    // Как у поля: выключенная нода замечаний не держит.
    this.own.clear();
    this.children.forEach((child) => nodeOf(child).disable());
  }

  /** Включить группу и детей; поля с блокировкой из схемы (`disabled: true`) остаются выключенными. */
  enable(): void {
    this.availability.setDisabled(false);
    // Лист без ноды не выключен: выключение строит ноду.
    this.children.forEach((child) => {
      const node = isLazyLeaf(child) ? child.peek() : child;
      if (node) rawNode(node).enableFromParent();
    });
  }

  /** Каскад от контейнера — то же, что `enable()`: своей блокировки из схемы у группы нет. @internal */
  enableFromParent(): void {
    this.enable();
  }

  setIssues(issues: readonly ValidationIssue[]): void {
    this.own.set(issues);
  }

  clearIssues(): void {
    this.own.clear();
    this.children.forEach((child) => {
      const node = isLazyLeaf(child) ? child.peek() : child;
      node?.clearIssues();
    });
  }

  /** Своё ожидание async-правила на ручке группы; ожидание детей агрегат добавит сам. @internal */
  setPending(pending: boolean): void {
    this.ownPending.mark(pending);
  }

  /** Прикрепить cleanup поведения формы (`createForm({ behavior })`). @internal */
  attachBehaviorCleanup(cleanup: () => void): void {
    this.behaviorCleanup = cleanup;
  }

  /** Действие перед сбросом группы — его задаёт сборка своему корню. @internal */
  attachResetHook(hook: () => void): void {
    this.beforeReset = hook;
  }

  /** Действие после снятия группы — его задаёт сборка корню формы и строки. @internal */
  attachDisposeHook(hook: () => void): void {
    this.afterDispose = hook;
  }

  /** Запустить синхронизацию строк массивов поддерева (двухфазная сборка). @internal */
  start(): void {
    this.children.forEach((child) => {
      if (!isLazyLeaf(child)) child.start?.();
    });
  }

  /** Остановить синхронизацию строк массивов поддерева. @internal */
  stop(): void {
    this.children.forEach((child) => {
      if (!isLazyLeaf(child)) child.stop?.();
    });
  }

  /** Снять поведение и подписки всех детей. @internal */
  dispose(): void {
    this.behaviorCleanup?.();
    this.behaviorCleanup = undefined;
    this.children.forEach((child) => {
      const node = isLazyLeaf(child) ? child.peek() : child;
      node?.dispose();
    });
    this.afterDispose?.();
  }
}
