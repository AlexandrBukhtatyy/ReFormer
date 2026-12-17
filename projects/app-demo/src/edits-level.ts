/**
 * Отмена правок справочника как уровень приложения: `app.edits.undo()`, `app.edits.canUndo`.
 *
 * Отмену `createUndo` создаёт `setup` уровня: так она живёт и снимается вместе с приложением, а
 * хост читает её лицо тем же `useLevel`, что и остальные уровни. Шаг — правки одного такта
 * (`coalesce: 'tick'`): удаление строки или сохранение формы строки — один шаг. Гидратация и
 * перемотка devtools в стек не пишут.
 *
 * Шаги принадлежат вошедшему: смена пользователя забывает их, каким бы путём она ни пришла, —
 * выход, выход в другой вкладке (канал уровня входа), истёкшая сессия, вход другого. Иначе
 * наблюдатель, вошедший после администратора, вернул бы его удаление через `undo()`.
 */
import { defineLevel, optional } from '@reformer/core/app';
import { AuthToken } from '@reformer/core/auth';
import { untracked } from '@reformer/core/signals';
import { createUndo } from '@reformer/core/undo';

/** Настройки уровня отмены. */
export interface EditsOptions {
  /** Поддерево модели — ручка `model.$.<массив | группа>`. */
  readonly target: { peek(): unknown };
  /** Шагов в стеке. По умолчанию — 100. */
  readonly limit?: number;
  /**
   * Чьи шаги: ключ владельца, читается реактивно. Смена ключа забывает шаги. По умолчанию —
   * пользователь уровня входа (`auth.user` по токену), без уровня входа — шаги общие. Ключ лучше
   * давать примитивом (имя для входа): обновление сессии, вернувшее новый объект того же
   * пользователя, тогда шаги не забывает.
   */
  readonly owner?: () => unknown;
}

/** Ключ владельца до первого чтения. */
const UNREAD: unique symbol = Symbol('unread');

/** Определение уровня отмены правок. */
export const editsLevel = defineLevel({
  id: 'app-demo/edits@1',
  deps: { auth: optional(AuthToken) },
  setup(ctx, options: EditsOptions) {
    const history = createUndo(options.target, { limit: options.limit ?? 100 });
    const owner = options.owner ?? (() => ctx.deps.auth?.user.value ?? null);
    let current: unknown = UNREAD;
    // Смена владельца забывает шаги и при перемотке devtools: шаги прежнего владельца не должны
    // её пережить.
    ctx.scope.effect(() => {
      const next = owner();
      if (current !== UNREAD && !Object.is(next, current)) untracked(() => history.clear());
      current = next;
    });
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
      /** Забыть шаги: загрузка другого набора данных. */
      clear: ctx.command('clear', (): void => history.clear()),
    };
  },
});
