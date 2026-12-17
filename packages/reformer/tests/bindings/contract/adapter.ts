/**
 * Контракт привязки фреймворка к приложению `createApp`: что адаптер привязки отдаёт сценариям.
 *
 * Сценарии (`scenarios.ts`) о фреймворке не знают: они собирают приложение, просят адаптер
 * смонтировать зонд и смотрят в DOM и в само приложение (`app.inspect()`). Всё, что у фреймворков
 * разное, — в адаптере: провайдер приложения, чтение лица уровня, локальный уровень компонента,
 * монтирование, SSR и гидратация.
 *
 * **Зонд** — компонент под провайдером приложения (`AppProvider`, `provideApp`,
 * `provideReformerApp`) с разметкой:
 *
 * ```html
 * <div data-probe>
 *   <span data-count>{app.counter.count}</span>
 *   <span data-local>{локальный.count}</span>  <!-- только с options.local -->
 * </div>
 * ```
 *
 * - `[data-count]` — значение `count` лица `app.counter`, прочитанное привязкой лица уровня
 *   (`useLevel`, `injectLevel` и т. п.): смена сигнала обязана перерисовать зонд.
 * - `[data-local]` — значение `count` локального уровня, который создал дочерний компонент зонда
 *   привязкой локального уровня (`useAppLevel` и т. п.) из `options.local.spec` с ключом
 *   `options.local.key`. Дочерний компонент снимается и без зонда —
 *   {@link MountedProbe.unmountLocal}.
 *
 * Значения — текстом, а не атрибутами: о расхождении текста при гидратации сообщают все
 * фреймворки, а Vue `data-*`-атрибуты при гидратации не сверяет и не исправляет — расхождение
 * первого кадра в атрибуте прошло бы молча.
 *
 * **Как подключить привязку.** Адаптер — модуль `tests/bindings/adapters/<фреймворк>`, который
 * экспортирует {@link BindingAdapter} (образец — `adapters/react.tsx`). Тест
 * `tests/bindings/<фреймворк>.contract.dom.test.ts` зовёт `describeBindingContract(adapter)`.
 * Сценарий «одно приложение в нескольких привязках» (`describeSharedAppContract`) получает список
 * адаптеров: хост и ремоуты на одном фреймворке или на разных.
 *
 * @module tests/bindings/contract/adapter
 */

import type { AppState } from '../../../src/app/types';
import type { LevelSpec } from '../../../src/levels/define-level';
import type { CounterFace } from './fixture';

/** Что смонтировать в зонде сверх чтения `app.counter`. */
export interface ProbeOptions {
  /** Локальный уровень зонда: создаётся привязкой локального уровня и снимается с компонентом. */
  readonly local?: { readonly spec: LevelSpec<CounterFace>; readonly key?: string };
  /**
   * Наблюдатель отрисовки: зонд зовёт его в своей функции отрисовки с `count`, который
   * отрисовывает. По первому вызову сценарий видит первый кадр — значение и состояние приложения
   * в момент отрисовки — независимо от того, исправил ли фреймворк DOM позже. Вызовов может быть
   * больше, чем отрисовок (Angular в разработке повторяет проверку шаблона): сценарии смотрят
   * первый.
   */
  readonly onRender?: (count: number) => void;
}

/** Смонтированный зонд. */
export interface MountedProbe {
  /** Элемент `[data-probe]` в документе. */
  readonly root: HTMLElement;
  /** Дождаться перерисовки после записи в сигнал. */
  settle(): Promise<void>;
  /**
   * Размонтировать только компонент локального уровня (`options.local`): зонд, провайдер и
   * приложение остаются смонтированными. К возврату хуки снятия исполнены, а отложенные привязкой
   * действия — выполнены.
   */
  unmountLocal(): Promise<void>;
  /**
   * Размонтировать зонд с провайдером. К возврату хуки снятия исполнены, а отложенные привязкой
   * действия (снятие локального уровня микрозадачей) — выполнены.
   */
  unmount(): Promise<void>;
}

/** Адаптер привязки — по одному на фреймворк. */
export interface BindingAdapter {
  /** Имя в заголовках сценариев: `react`, `vue`, `angular`. */
  readonly name: string;
  /**
   * Смонтировать зонд под провайдером с готовым приложением. К возврату первая отрисовка
   * завершена, эффекты монтирования (старт приложения провайдером) исполнены.
   */
  mount(app: AppState, options?: ProbeOptions): Promise<MountedProbe>;
  /** SSR и гидратация — для привязок, которые их умеют. */
  readonly ssr?: {
    /** HTML зонда без локального уровня, отрисованного на сервере над приложением `ssr: true`. */
    render(app: AppState): Promise<string>;
    /**
     * Гидратировать зонд поверх HTML в `container` приложением со снимком сервера. Предупреждения
     * фреймворка о расхождении гидратации пишутся в `console.error` или `console.warn` —
     * сценарий их считает. Разметка — как у `render`: без локального уровня.
     */
    hydrate(
      container: HTMLElement,
      app: AppState,
      options?: Omit<ProbeOptions, 'local'>
    ): Promise<MountedProbe>;
  };
}
