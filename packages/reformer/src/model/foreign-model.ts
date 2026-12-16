/**
 * Объект модели другой копии ядра: фасад, ручка `$` или сигнал листа.
 *
 * Две копии ядра на странице (микрофронтенды без общего модуля) не видят реестров друг друга:
 * фасад модели одной копии для другой — обычный объект, и та молча строит над ним новую модель
 * или не находит узел поля. Поэтому у объектов модели есть метки из общего реестра символов
 * (`Symbol.for`): метка видна любой копии, а запись в реестре — только своей. Метка есть, записи
 * нет — объект создан другой копией.
 *
 * @module model/foreign-model
 */

import { ModelLeafNode, leafNodeOf } from './model-nodes';
import { containerNodeOf } from './model-signals-proxy';
import { MODEL_MARK, isModelFacade } from './model-value-proxy';

/**
 * Контейнерная ручка дерева `$` любой копии ядра — группа, массив или поле `nullable` — по
 * служебному ключу `__kind`. Поле `nullable` для форм и обходов — лист
 * (`isModelContainerSignal` его не узнаёт), но для границы рантайма это ручка модели.
 *
 * @param value - Проверяемый объект.
 * @returns `true` — контейнерная ручка `$`.
 *
 * @internal
 */
export function isContainerHandle(value: object): boolean {
  const kind = (value as { __kind?: unknown }).__kind;
  return kind === 'group' || kind === 'array' || kind === 'nullable';
}

/**
 * Создан ли объект модели другой копией ядра: фасад модели или массива, контейнерная ручка `$`
 * (в том числе поля `nullable`) или сигнал листа с меткой, которых нет в реестрах этой копии. Для
 * всего остального — `false`. Метки сверяются со значениями протокола (у листа — узел-объект):
 * объект, который отвечает на любой ключ (прокси-заглушка), объектом модели не считается.
 *
 * @param value - Проверяемый объект.
 * @returns `true` — объект модели другой копии ядра.
 *
 * @internal
 */
export function isForeignModelObject(value: object): boolean {
  if ((value as { [MODEL_MARK]?: unknown })[MODEL_MARK] === true) return !isModelFacade(value);
  if (isContainerHandle(value)) return containerNodeOf(value) === undefined;
  const leaf = leafNodeOf(value) as unknown;
  return typeof leaf === 'object' && leaf !== null && !(leaf instanceof ModelLeafNode);
}
