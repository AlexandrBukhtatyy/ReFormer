/**
 * `createModel` — публичная фабрика реактивной модели данных.
 *
 * Внутреннее представление — дерево узлов (`model-nodes`), зеркалящее форму данных. Наружу
 * отдаются два прокси: value-доступ (`model-value-proxy`) и `$`-сигналы (`model-signals-proxy`).
 *
 * @group Model
 * @module model/create-model
 */

import type { FormModel, PathAwareSignal } from './types';
import { type ModelNode, buildRootNode } from './model-nodes';
import { makeFormModel, rootByFacade } from './model-value-proxy';
import { signalsProxy } from './model-signals-proxy';

// ============================================================================
// Обход листьев модели
// ============================================================================

function walkLeaves(
  node: ModelNode,
  visit: (signal: PathAwareSignal<unknown>) => void,
  withArrays: boolean
): void {
  if (node.kind === 'leaf') {
    visit(node.signal);
    return;
  }
  if (node.kind === 'group') {
    for (const child of node.children.values()) walkLeaves(child, visit, withArrays);
    return;
  }
  // Поле `nullable` обходится как лист: его ручка — сигнал значения целиком, и подписка на неё
  // видит и правку полей группы, и смену `null` на объект. Группа появляется и снимается, поэтому
  // в её поля обход не спускается.
  if (node.kind === 'nullable') {
    visit(signalsProxy(node) as PathAwareSignal<unknown>);
    return;
  }
  if (withArrays) visit(signalsProxy(node) as PathAwareSignal<unknown>);
  // array: читаем `items.value` (а не `.peek()`) — внутри effect это подписка на СОСТАВ массива,
  // поэтому добавление/удаление элемента ретригерит обходчика (напр. реактивную стратегию валидации).
  // Длина — на начало обхода: `push` из `visit` дописывает в тот же массив узлов, и в этот обход
  // новая строка не попадает.
  const items = node.items.value;
  for (let index = 0, length = items.length; index < length; index++) {
    walkLeaves(items[index], visit, withArrays);
  }
}

/**
 * Обойти ВСЕ листовые сигналы модели (включая элементы массивов), вызвав `visit` на каждом.
 *
 * Внутри реактивного `effect` служит подпиской «любое поле изменилось»: `visit(sig => void sig.value)`
 * подписывает на значения листьев, а обход массивов через `items.value` — на их состав. Тот же
 * паттерн, что `revalidateWhen`, но без ручного перечисления зависимостей.
 *
 * Сами массивы обход не посещает — только их элементы. Поле, привязанное к массиву целиком
 * (мультивыбор), живёт на сигнале массива; чтобы увидеть и его, берите {@link eachValueSignal}.
 * Поле `nullable` обход посещает как лист — ручкой значения целиком, без спуска в поля группы.
 *
 * @group Model
 */
export function eachLeafSignal<T>(
  model: FormModel<T>,
  visit: (signal: PathAwareSignal<unknown>) => void
): void {
  const root = rootByFacade.get(model as unknown as object);
  if (root) walkLeaves(root, visit, false);
}

/**
 * Обойти ВСЕ ручки значений модели: листья (включая элементы массивов) И сами массивы.
 *
 * Отличие от {@link eachLeafSignal} — узлы-массивы: массив бывает одним значением поля
 * (`{ model: model.$.tags, component }`), и нода такого поля привязана к сигналу массива, а не
 * к сигналам элементов. Обходчику, которому нужна именно НОДА поля (стратегия `blur` подписывается
 * на её `touched`), одних листьев мало — он не увидел бы мультивыбор. Так строятся триггеры
 * `change`/`blur` стратегий валидации (см. `createFormValidation`).
 *
 * @group Model
 */
export function eachValueSignal<T>(
  model: FormModel<T>,
  visit: (signal: PathAwareSignal<unknown>) => void
): void {
  const root = rootByFacade.get(model as unknown as object);
  if (root) walkLeaves(root, visit, true);
}

// ============================================================================
// Публичная фабрика
// ============================================================================

/**
 * Создать реактивную модель данных формы.
 *
 * Имена полей лучше не брать из API модели: на фасаде это `$`, `get`, `set`, `patch`, `isDirty`,
 * `reset`, `captureInitial`, `signalAt`, `toString`, на ручке `$` группы — `value`, `peek`,
 * `subscribe`, `valueOf`, `toJSON`, `brand`, а также служебные `__path` и `__kind`. Поле с таким
 * именем затеняет член API — в dev об этом предупреждает консоль. Данные с циклом (объект, который
 * ссылается сам на себя, DOM-элемент) модель не принимает: в dev ошибка называет путь цикла, в
 * production остаётся переполнение стека.
 *
 * @group Model
 * @param initial Начальные значения (объект). Определяют форму данных и initial-снимок.
 * @returns {@link FormModel} с value-доступом, `$`-сигналами и API (get/set/patch/isDirty/reset/signalAt).
 * @throws TypeError если в начальном значении есть цикл (в production — RangeError переполнения).
 *
 * @example
 * ```typescript
 * const model = createModel<{ email: string; profile: { name: string }; tags: string[] }>({
 *   email: '',
 *   profile: { name: '' },
 *   tags: [],
 * });
 * model.email = 'a@b.c';
 * model.$.email.value;          // 'a@b.c' (сигнал)
 * // вложенная объект-группа — под-модель FormModel (value-доступ + `.$` + API):
 * model.profile.name = 'Ada';   // value-запись
 * model.$.profile.name.value;   // 'Ada' (сигнал; ≡ model.profile.$.name у под-модели)
 * model.profile.get();          // { name: 'Ada' }
 * model.tags.push('x');
 * model.get();                  // { email: 'a@b.c', profile: { name: 'Ada' }, tags: ['x'] }
 * ```
 */
export function createModel<T extends object>(initial: T): FormModel<T> {
  const root = buildRootNode(initial as Record<string, unknown>);
  return makeFormModel(root) as FormModel<T>;
}
