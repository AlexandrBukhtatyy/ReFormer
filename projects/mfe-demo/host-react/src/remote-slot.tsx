/**
 * Место ремоута в хосте: модуль ремоута грузится по адресу (`REMOTES`), монтируется в свой элемент
 * по контракту `mount(element, { app }) → unmount` и размонтируется вместе с местом.
 *
 * Хост передаёт ремоуту своё приложение готовым экземпляром: ремоут запускает его после монтирования
 * и останавливает свой запуск, но не снимает. Модуль ремоута хост не собирает: это отдельный бандл
 * со своим фреймворком, а общий у них — рантайм ядра по import map страницы.
 */
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { useApp } from '@reformer/core/react';
import { REMOTES, type HostApp, type RemoteModule, type RemoteName } from '../../contract';

/** Загруженные модули ремоутов: повторное монтирование не грузит модуль заново. */
const modules = new Map<RemoteName, Promise<RemoteModule>>();

/** Модуль ремоута по имени. */
function loadRemote(name: RemoteName): Promise<RemoteModule> {
  let loading = modules.get(name);
  if (!loading) {
    // Адрес — бандл ремоута на странице: сборка хоста его не разрешает и не вшивает.
    loading = import(/* @vite-ignore */ REMOTES[name].url) as Promise<RemoteModule>;
    loading.catch(() => modules.delete(name));
    modules.set(name, loading);
  }
  return loading;
}

/** Состояние места: грузится, смонтирован, ошибка. */
type SlotState =
  | { readonly status: 'loading' }
  | { readonly status: 'mounted' }
  | { readonly status: 'error'; readonly message: string };

/**
 * Ремоут в хосте.
 *
 * @param props - `name` — ремоут; `loading`, `error` — подписи состояний.
 */
export function RemoteSlot({
  name,
  loading,
  error,
}: {
  name: RemoteName;
  loading: string;
  error: (message: string) => string;
}): ReactNode {
  // Приложение хоста — по контракту ремоута: тип проверяет, что хост даёт всё, что ремоут ждёт.
  const app: HostApp = useApp();
  const element = useRef<HTMLDivElement>(null);
  const [state, setState] = useState<SlotState>({ status: 'loading' });

  useEffect(() => {
    const target = element.current;
    if (!target) return;
    let cancelled = false;
    let unmount: (() => void) | undefined;
    loadRemote(name)
      .then((remote) => remote.mount(target, { app }))
      .then(
        (done) => {
          if (cancelled) done();
          else {
            unmount = done;
            setState({ status: 'mounted' });
          }
        },
        (reason: unknown) => {
          if (cancelled) return;
          console.error(reason);
          setState({
            status: 'error',
            message: reason instanceof Error ? reason.message : String(reason),
          });
        }
      );
    return () => {
      cancelled = true;
      unmount?.();
    };
  }, [app, name]);

  return (
    <div data-testid={`remote-${name}-slot`} data-state={state.status}>
      {state.status === 'loading' && <p className="mfe-muted">{loading}</p>}
      {state.status === 'error' && (
        <p role="alert" data-testid={`remote-${name}-error`}>
          {error(state.message)}
        </p>
      )}
      {/* Содержимое этого элемента — ремоута: React в нём ничего не рисует. */}
      <div ref={element} />
    </div>
  );
}
