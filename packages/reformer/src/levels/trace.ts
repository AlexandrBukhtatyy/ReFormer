/**
 * Трассировка команд уровней для плагинов приложения (devtools, отмена).
 *
 * Строитель уровня сам событий не шлёт: `ctx.command` отдаёт вызов хозяину (`LevelHost`),
 * если тот подключил трассировку. Так счётчик вызовов, родитель вложенной команды и итог
 * асинхронной команды живут здесь — у контейнера приложения, — а не в общем чанке набора, который
 * грузит каждый уровень, в том числе вне приложения, где событий не ждёт никто.
 *
 * @module levels/trace
 */

import type { CommandCall, CommandTrace } from './context';
import { reportListenerError } from './report-error';
import { isThenable } from './thenable';

/**
 * Событие команды уровня.
 *
 * - `start` — вызов начался. Пока идёт его синхронная часть, вложенные команды получают его `id`
 *   в `parent`.
 * - `end` — команда завершилась: синхронная — по возврату, асинхронная (вернула промис) — когда
 *   промис выполнился.
 * - `error` — команда бросила или её промис отклонился; `error` — причина.
 *
 * Команда, вызванная после `await` внутри другой, родителя не получает: без `AsyncContext`
 * контекст вызова через `await` не переносится.
 *
 * @group App
 */
export interface CommandEvent {
  readonly type: 'command';
  /** Ключ уровня в приложении (у правил приложения — `app`). */
  readonly level: string;
  /** Имя команды. */
  readonly name: string;
  /** Аргументы вызова. */
  readonly args: readonly unknown[];
  /** Номер вызова, уникальный в рантайме. */
  readonly id: number;
  /** Номер внешней команды, в синхронной части которой вызвана эта. */
  readonly parent: number | undefined;
  readonly phase: 'start' | 'end' | 'error';
  /** Для `error`: ошибка команды или причина отказа её промиса. */
  readonly error?: unknown;
}

/** Номер последнего вызова команды в рантайме. */
let commandCount = 0;
/** Номер команды, синхронная часть которой выполняется сейчас: родитель вложенных. */
let activeCommand: number | undefined;

/**
 * Трассировка команд со стоком событий — то, что контейнер приложения передаёт строителю уровня
 * как `trace`.
 *
 * Команда, вернувшая промис, отдаёт вызывающему промис, который выполняется и отклоняется так же,
 * но уже после события `end` или `error`: вызывающий продолжает, когда плагины узнали итог.
 * Неперехваченный отказ остаётся неперехваченным — трассировка его не глотает. Поэтому промис
 * вызывающего — новый, а не тот, что вернуло тело команды: обработчик трассировки на исходном
 * промисе пометил бы отказ перехваченным.
 *
 * Исключение стока (упавший плагин) итог команды не меняет: команда выполняется, вызывающий
 * получает её результат или ошибку, а исключение стока уходит в обработчик ошибок страницы
 * (`reportError`). Друг от друга плагины изолирует сам сток: здесь один вызов `emit` на событие,
 * и плагин, бросивший внутри него, лишит событие плагинов после себя.
 *
 * @param emit - Сток событий: плагины приложения.
 * @returns Обёртка вызова команды.
 *
 * @internal
 */
export function commandTracer(emit: (event: CommandEvent) => void): CommandTrace {
  /** Сообщить плагинам: их исключение не доходит до вызывающего команду. */
  const send = (event: CommandEvent): void => {
    try {
      emit(event);
    } catch (error) {
      reportListenerError(error);
    }
  };
  return <R>(call: CommandCall, run: () => R): R => {
    const id = ++commandCount;
    const parent = activeCommand;
    const event = { type: 'command', id, parent, ...call } as const;
    send({ ...event, phase: 'start' });
    activeCommand = id;
    let result: R;
    try {
      result = run();
    } catch (error) {
      activeCommand = parent;
      send({ ...event, phase: 'error', error });
      throw error;
    }
    activeCommand = parent;
    if (!isThenable(result)) {
      send({ ...event, phase: 'end' });
      return result;
    }
    return Promise.resolve(result).then(
      (value) => {
        send({ ...event, phase: 'end' });
        return value;
      },
      (error: unknown) => {
        send({ ...event, phase: 'error', error });
        throw error;
      }
    ) as R;
  };
}
