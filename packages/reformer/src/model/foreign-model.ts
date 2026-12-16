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
import { containerNodeOf, isModelContainerSignal } from './model-signals-proxy';
import { MODEL_MARK, isModelFacade } from './model-value-proxy';

/**
 * Создан ли объект модели другой копией ядра: фасад модели или массива, контейнерная ручка `$`
 * или сигнал листа с меткой, которых нет в реестрах этой копии. Для всего остального — `false`.
 *
 * @param value - Проверяемый объект.
 * @returns `true` — объект модели другой копии ядра.
 *
 * @internal
 */
export function isForeignModelObject(value: object): boolean {
  if ((value as { [MODEL_MARK]?: unknown })[MODEL_MARK] === true) return !isModelFacade(value);
  if (isModelContainerSignal(value)) return containerNodeOf(value) === undefined;
  const leaf = leafNodeOf(value);
  return leaf !== undefined && !(leaf instanceof ModelLeafNode);
}
