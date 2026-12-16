/**
 * Область жизни (scope) реакций модели и стор приложения поверх неё.
 *
 * Операторы модели (`computeFrom`, `copyFrom`, `watchField`, …) возвращают функцию отписки. В форме
 * их снимает сама форма, а в состоянии приложения отписок набирается много, и держать их вручную
 * неудобно. Область собирает их в одно место: всё, что создано внутри {@link Scope.run}, снимается
 * одним {@link Scope.dispose}.
 *
 * Захватывается только то, что создано синхронно внутри `run` (и в `setup` у {@link createStore}).
 * Реакции, созданные позже — в колбэке эффекта, после `await`, — в область не попадают: их снимает
 * тот, кто создал (например, очистка, которую возвращает колбэк эффекта).
 *
 * @module model/scope
 */

import { effect as preactEffect } from '@preact/signals-core';
import { isModelFacade } from './model-value-proxy';
import { canReadNodeEnvironment } from '../runtime-environment';

/**
 * Область жизни реакций: собирает отписки и снимает их разом.
 *
 * @group Model
 */
export interface Scope {
  /**
   * Выполнить `fn` с этой областью как текущей: операторы модели, эффекты области и вложенные
   * области, созданные внутри, будут сняты её {@link Scope.dispose}.
   *
   * `fn` — синхронная: область захватывает только созданное до возврата из неё. Промис из `fn`
   * (async-функция) в dev — ошибка: реакции после `await` области не принадлежат, и их очистка
   * потерялась бы молча.
   */
  run<R>(fn: () => R): R;
  /**
   * Добавить очистку. Если область уже снята, очистка выполняется сразу.
   *
   * @returns Функция, которая убирает очистку из области, не вызывая её.
   */
  add(cleanup: () => void): () => void;
  /**
   * Реактивный эффект, принадлежащий области. Колбэк может вернуть очистку — она вызывается перед
   * повторным запуском и при снятии.
   *
   * @returns Функция, которая снимает эффект досрочно.
   */
  effect(fn: () => void | (() => void)): () => void;
  /** Снята ли область. */
  readonly disposed: boolean;
  /**
   * Снять область: выполнить очистки в обратном порядке (последняя добавленная — первой). Повторный
   * вызов ничего не делает. Ошибки очисток не прерывают снятие: после всех очисток бросается первая
   * (или `AggregateError`, если их несколько).
   */
  dispose(): void;
}

/**
 * Владелец отписок операторов модели вне области: принимает отписку и возвращает функцию, которая
 * убирает её у владельца, не вызывая. Так модель отдаёт отписки слою выше, не зная о нём: поведение
 * формы передаёт их форме через {@link runWithOwner}.
 *
 * @internal
 */
export type CleanupOwner = (cleanup: () => void) => () => void;

/** Текущая область — та, внутри `run` которой идёт выполнение. */
let active: ScopeImpl | undefined;

/** Владелец отписок операторов модели, когда области нет; см. {@link runWithOwner}. */
let owner: CleanupOwner | undefined;

class ScopeImpl implements Scope {
  disposed = false;
  /** Очистки в порядке добавления. Запись — объект, чтобы одну функцию можно было добавить дважды. */
  private readonly cleanups = new Set<{ fn: () => void }>();
  private detach: (() => void) | undefined;

  constructor(parent: ScopeImpl | undefined) {
    // Вложенная область снимается вместе с родителем, а снятая раньше — убирает себя из родителя,
    // чтобы долгоживущий родитель не копил ссылки на снятых детей.
    if (parent) this.detach = parent.add(() => this.dispose());
  }

  run<R>(fn: () => R): R {
    const result = withActive(this, undefined, fn);
    if (
      /* @__PURE__ */ canReadNodeEnvironment() &&
      process.env.NODE_ENV !== 'production' &&
      isThenable(result)
    ) {
      silenceRejection(result);
      throw new TypeError(
        '[@reformer/core] scope.run(fn): fn вернула промис (async-функция?). Реакции после await ' +
          'области не принадлежат, и dispose() их не снимет: создавайте их до первого await.'
      );
    }
    return result;
  }

  add(cleanup: () => void): () => void {
    if (this.disposed) {
      cleanup();
      return noop;
    }
    const entry = { fn: cleanup };
    this.cleanups.add(entry);
    return () => {
      this.cleanups.delete(entry);
    };
  }

  effect(fn: () => void | (() => void)): () => void {
    // Колбэк эффекта — не часть `run`: реакции, созданные в нём, области не принадлежат (иначе
    // первый запуск захватывал бы их, а повторные — нет).
    const stop = preactEffect(() => runWithoutScope(fn));
    const remove = this.add(stop);
    return () => {
      remove();
      stop();
    };
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.detach?.();
    this.detach = undefined;
    const entries = [...this.cleanups].reverse();
    this.cleanups.clear();
    const errors: unknown[] = [];
    for (const entry of entries) {
      try {
        entry.fn();
      } catch (error) {
        errors.push(error);
      }
    }
    if (errors.length === 1) throw errors[0];
    if (errors.length > 1)
      throw new AggregateError(errors, '[@reformer/core] ошибки при снятии области');
  }
}

const noop = (): void => {};

/** Промис или другой thenable — результат async-функции. */
const isThenable = (value: unknown): boolean =>
  value !== null &&
  (typeof value === 'object' || typeof value === 'function') &&
  typeof (value as { then?: unknown }).then === 'function';

/**
 * Погасить отказ промиса, который область отбросила: об этом промисе уже сообщает ошибка, и его
 * поздний отказ не должен всплыть вторым сбоем — `unhandledRejection` без связи с причиной.
 *
 * Только у промиса: `unhandledRejection` бывает лишь у него. Чужой thenable `then` не вызывается —
 * «ленивый» (построитель запроса) запустил бы на нём работу уже после ошибки разработчика.
 */
function silenceRejection(thenable: unknown): void {
  if (thenable instanceof Promise) thenable.then(undefined, noop);
}

/**
 * Создать область жизни реакций. Созданная внутри другой области становится её дочерней и
 * снимается вместе с ней.
 *
 * @example
 * ```typescript
 * const scope = createScope();
 * scope.run(() => {
 *   computeFrom([model.$.price, model.$.qty], model.$.total, (p, q) => p * q);
 *   watchField(model.$.country, () => (model.city = ''));
 * });
 * scope.dispose(); // оба оператора сняты
 * ```
 *
 * @group Model
 */
export function createScope(): Scope {
  return new ScopeImpl(active);
}

/**
 * Текущая область — та, внутри `run` которой идёт выполнение; `undefined` вне области.
 *
 * @group Model
 */
export function getCurrentScope(): Scope | undefined {
  return active;
}

/**
 * Добавить очистку в текущую область. Вне области очистку некому вызвать — в режиме разработки
 * выводится предупреждение.
 *
 * @example
 * ```typescript
 * createStore(() => {
 *   const timer = setInterval(tick, 1000);
 *   onScopeDispose(() => clearInterval(timer));
 *   return {};
 * });
 * ```
 *
 * @group Model
 */
export function onScopeDispose(cleanup: () => void): void {
  if (active) {
    active.add(cleanup);
    return;
  }
  if (/* @__PURE__ */ canReadNodeEnvironment() && process.env.NODE_ENV !== 'production') {
    console.warn(
      '[@reformer/core] onScopeDispose вызван вне области: очистку некому вызвать. ' +
        'Вызывайте его внутри scope.run(...) или setup у createStore.'
    );
  }
}

/**
 * Привязать отписку оператора к текущей области, а вне области — к владельцу из
 * {@link runWithOwner} (поведение формы). Ручной вызов возвращённой функции снимает оператор и
 * убирает его у владельца. Без области и владельца отписку держит только вызвавший.
 *
 * @internal
 */
export function ownedByScope(stop: () => void): () => void {
  const remove = active ? active.add(stop) : owner?.(stop);
  if (!remove) return stop;
  return () => {
    remove();
    stop();
  };
}

/**
 * Выполнить `fn` без текущей области и без владельца: созданное внутри никому не принадлежит. Так
 * выполняется колбэк `scope.effect` — его повторные запуски идут вне `run`, и первый не должен
 * отличаться от них. Так же собирается локальный уровень в две фазы (`app.prepare`): до
 * подключения его не держит ни одна область.
 *
 * @internal
 */
export function runWithoutScope<R>(fn: () => R): R {
  return withActive(undefined, undefined, fn);
}

/**
 * Выполнить `fn` без текущей области, отдавая отписки операторов модели, созданных внутри,
 * владельцу `cleanupOwner`. Так подключается поведение формы: примитивы модели в нём
 * (`computeFrom`, `watchField`, …) снимает форма, а не область, в которой форму собрали.
 * Область, открытая внутри `fn` (`scope.run`), главнее: созданное в ней принадлежит ей.
 *
 * @internal
 */
export function runWithOwner<R>(cleanupOwner: CleanupOwner, fn: () => R): R {
  return withActive(undefined, cleanupOwner, fn);
}

/**
 * Выполнить `fn` с `scope` как текущей областью и `nextOwner` как владельцем отписок, затем вернуть
 * прежние.
 */
function withActive<R>(
  scope: ScopeImpl | undefined,
  nextOwner: CleanupOwner | undefined,
  fn: () => R
): R {
  const previousScope = active;
  const previousOwner = owner;
  active = scope;
  owner = nextOwner;
  try {
    return fn();
  } finally {
    active = previousScope;
    owner = previousOwner;
  }
}

/**
 * Стор — объект API, который вернул `setup`, плюс `dispose()`, снимающий всё, что `setup` создал.
 *
 * @group Model
 */
export type Store<T> = T & { dispose(): void };

/**
 * Собрать стор: `setup` выполняется в новой области, и всё, что в нём создано (операторы модели,
 * `scope.effect`, вложенные области, `onScopeDispose`), снимается `store.dispose()`.
 *
 * `setup` возвращает обычный объект — API стора: модель, вычисляемые значения, команды. Если у него
 * уже есть свой `dispose`, он вызывается первым, затем снимается область.
 *
 * `setup` — синхронный. Промис из него (`createStore(async () => …)`) в dev — ошибка: созданное
 * после `await` области не принадлежит, и `dispose()` его бы молча не снял.
 *
 * @example
 * ```typescript
 * const cart = createStore((scope) => {
 *   const model = createModel({ items: arrayOf(blankItem), coupon: '' });
 *   const total = computed(() => model.$.items.value.reduce((s, i) => s + i.price * i.qty, 0));
 *   watchField(model.$.coupon, (code) => checkCoupon(code));
 *   scope.effect(() => {
 *     document.title = `Корзина: ${model.$.items.value.length}`;
 *   });
 *   return { model, total, add: (item: Item) => model.items.push(item) };
 * });
 *
 * cart.add(item);
 * cart.dispose(); // watchField и эффект сняты
 * ```
 *
 * @group Model
 */
export function createStore<T extends object>(setup: (scope: Scope) => T): Store<T> {
  const scope = new ScopeImpl(active);
  let api: T;
  try {
    // Не `scope.run`: о промисе из `setup` сообщает своя ошибка — с советом для стора.
    api = withActive(scope, undefined, () => setup(scope));
  } catch (error) {
    scope.dispose();
    throw error;
  }
  if (
    /* @__PURE__ */ canReadNodeEnvironment() &&
    process.env.NODE_ENV !== 'production' &&
    isThenable(api)
  ) {
    silenceRejection(api);
    scope.dispose();
    throw new TypeError(
      '[@reformer/core] createStore: setup вернул промис (async-функция?). Созданное после await ' +
        'области стора не принадлежит, и store.dispose() его не снимет: верните API сразу, а ' +
        'загрузку запускайте без await — через resource или scope.effect.'
    );
  }
  if (!isExtensibleObject(api)) {
    scope.dispose();
    let message = '[@reformer/core] createStore: setup должен вернуть обычный объект — API стора.';
    // Подсказка — сообщение разработчику: в production ошибка без неё.
    if (/* @__PURE__ */ canReadNodeEnvironment() && process.env.NODE_ENV !== 'production') {
      message +=
        ' Например { model, total, add }; модель или замороженный объект оберните: ' +
        'return { model }.';
    }
    throw new TypeError(message);
  }
  const own = (api as { dispose?: unknown }).dispose;
  Object.defineProperty(api, 'dispose', {
    configurable: true,
    enumerable: false,
    writable: true,
    value: (): void => {
      try {
        if (typeof own === 'function') own.call(api);
      } finally {
        scope.dispose();
      }
    },
  });
  return api as Store<T>;
}

/**
 * Обычный изменяемый объект: не модель и не её массив (их фасады не принимают новых полей) и не
 * заморожен.
 */
function isExtensibleObject(value: unknown): value is object {
  return (
    value !== null &&
    typeof value === 'object' &&
    Object.isExtensible(value) &&
    !isModelFacade(value)
  );
}

/**
 * Поверхностное равенство: значения по `Object.is`; массивы — поэлементно, объекты — по тем же
 * собственным ключам. Для селекторов, которые каждый раз собирают новый объект или массив.
 *
 * @example
 * ```typescript
 * shallowEqual({ a: 1, b: 'x' }, { a: 1, b: 'x' }); // true
 * shallowEqual([1, 2], [1, 2]); // true
 * shallowEqual({ a: {} }, { a: {} }); // false — вложенные сравниваются по ссылке
 * ```
 *
 * @group Model
 */
export function shallowEqual(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) return true;
  if (a === null || b === null || typeof a !== 'object' || typeof b !== 'object') return false;
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  if (Array.isArray(a) && Array.isArray(b)) {
    if (a.length !== b.length) return false;
    for (let i = 0; i < a.length; i++) if (!Object.is(a[i], b[i])) return false;
    return true;
  }
  const left = a as Record<string, unknown>;
  const right = b as Record<string, unknown>;
  const keys = Object.keys(left);
  if (keys.length !== Object.keys(right).length) return false;
  return keys.every(
    (key) => Object.prototype.hasOwnProperty.call(right, key) && Object.is(left[key], right[key])
  );
}
