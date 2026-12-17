/**
 * Отмена правок справочника как уровень приложения: `app.edits.undo()`, `app.edits.canUndo`.
 *
 * Отмену `createUndo` создаёт `setup` уровня: так она живёт и снимается вместе с приложением, а
 * хост читает её лицо тем же `useLevel`, что и остальные уровни. Шаг — правки одного такта
 * (`coalesce: 'tick'`): удаление строки или сохранение формы строки — один шаг. Гидратация и
 * перемотка devtools в стек не пишут.
 */
import { defineLevel } from '@reformer/core/app';
import { createUndo } from '@reformer/core/undo';

/** Настройки уровня отмены. */
export interface EditsOptions {
  /** Поддерево модели — ручка `model.$.<массив | группа>`. */
  readonly target: { peek(): unknown };
  /** Шагов в стеке. По умолчанию — 100. */
  readonly limit?: number;
}

/** Определение уровня отмены правок. */
export const editsLevel = defineLevel({
  id: 'app-demo/edits@1',
  setup(ctx, options: EditsOptions) {
    const history = createUndo(options.target, { limit: options.limit ?? 100 });
    return {
      /** Есть что отменить. */
      canUndo: history.canUndo,
      /** Есть что вернуть. */
      canRedo: history.canRedo,
      /** Сколько шагов можно отменить. */
      depth: history.depth,
      /** Отменить последний шаг; `false` — отменять нечего. */
      undo: ctx.command('undo', (): boolean => history.undo()),
      /** Вернуть отменённый шаг; `false` — возвращать нечего. */
      redo: ctx.command('redo', (): boolean => history.redo()),
      /** Забыть шаги: выход, загрузка другого набора данных. */
      clear: ctx.command('clear', (): void => history.clear()),
    };
  },
});
