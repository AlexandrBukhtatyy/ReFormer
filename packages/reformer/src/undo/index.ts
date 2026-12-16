/**
 * `@reformer/core/undo` — отмена правок поддерева модели: стек снимков.
 *
 * - `createUndo(target, { limit?, coalesce?, app? })` — отмена над ручкой поддерева
 *   (`model.$.<группа | массив>`): `undo`, `redo`, сигналы `canUndo`, `canRedo`, `depth`,
 *   транзакция одним шагом (`transaction`), граница схлопывания (`breakMerge`), пауза (`pause`,
 *   `resume`), `clear` и `dispose`.
 * - Схлопывание записей в шаги (`UndoCoalesce`): `'tick'` — записи одного тика, `'command'` —
 *   одной команды уровня приложения, число — окно в миллисекундах по часам приложения.
 *
 * Снимок — значение агрегата поддерева со структурным шарингом: шаг — ссылка, а не копия.
 * Восстановление — запись снимка в поддерево: массив с ключом строки (`arrayOf(…, { key })`)
 * сохраняет узлы строк. Гидратация, сами отмена и возврат и правки на паузе в стек не попадают.
 *
 * @group Undo
 * @module undo
 */

export { createUndo } from './create-undo';
export type { Undo, UndoCoalesce, UndoOptions } from './create-undo';
