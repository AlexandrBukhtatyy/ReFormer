/**
 * Приложение контрактных сценариев привязок: один уровень-счётчик с журналом жизни.
 *
 * Счётчик не трогает платформу: `onStart` только пишет в журнал и, если задано, «восстанавливает»
 * значение — так сценарий гидратации видит, что клиентская часть пришла после первого рендера.
 *
 * @module tests/bindings/contract/fixture
 */

import { signal, type Signal } from '@preact/signals-core';
import { createApp } from '../../../src/app/create-app';
import type { AppSnapshot } from '../../../src/app/types';
import { defineLevel } from '../../../src/levels/define-level';

/** Лицо уровня-счётчика. */
export interface CounterFace {
  readonly count: Signal<number>;
  readonly add: () => void;
}

/** Уровень-счётчик: `count` в снимке, журнал старта, остановки и снятия. */
export const counterLevel = defineLevel({
  id: 'contract/counter@1',
  setup(ctx, options: { log?: string[]; restored?: number }): CounterFace {
    const count = signal(0);
    ctx.state('count', count);
    ctx.onStart(() => {
      options.log?.push(`start ${ctx.key}`);
      if (options.restored !== undefined) count.value = options.restored;
      return () => options.log?.push(`stop ${ctx.key}`);
    });
    ctx.onDispose(() => options.log?.push(`dispose ${ctx.key}`));
    return { count, add: ctx.command('add', () => void count.value++) };
  },
});

/**
 * Приложение сценария: уровень `counter`; стартует только провайдер (`start: 'manual'`), чтобы
 * сценарии видели запуски привязок, а не собственный старт приложения.
 */
export const createContractApp = (
  options: { log?: string[]; restored?: number; ssr?: boolean; initialState?: AppSnapshot } = {}
) =>
  createApp({
    levels: () => ({ counter: counterLevel({ log: options.log, restored: options.restored }) }),
    env: { ssr: options.ssr ?? false },
    initialState: options.initialState,
    start: 'manual',
  });

export type ContractApp = ReturnType<typeof createContractApp>;
