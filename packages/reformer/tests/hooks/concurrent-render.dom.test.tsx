// @vitest-environment happy-dom
/**
 * Конкурентный рендер React и подписка по прочитанному (`useLevel` → `useSignalSubscription` в режиме
 * `tracked`): нет «разрыва» (tearing) — в одном коммите все компоненты видят одно состояние уровня.
 *
 * Снимок подписки по прочитанному — `Proxy` над общим объектом значений: непрочитанное поле
 * обновляется в том же снимке, новый снимок появляется только при смене прочитанного. Разрыва это
 * не даёт, пока смена прочитанного меняет снимок: тогда React замечает расхождение хранилища с
 * отрисованным и перерисовывает переход синхронно до коммита. Сценарии ставят запись ровно туда,
 * где разрыв возможен:
 *
 * - **Квант времени.** Переход рисуется по кускам (`startTransition`, медленные компоненты — React
 *   отдаёт поток каждые ~5 мс), запись в уровень приходит в паузе между кусками: часть компонентов
 *   прохода уже отрисована старым значением, часть рисуется новым. Читатели берут разные сигналы
 *   лица (`count`, производное `double`, `label`), а лист читает поле, которое не читал его родитель,
 *   из вида родителя — непрочитанное поле снимка.
 * - **Suspense.** Переход ждёт приостановленную границу; запись, пришедшая за время ожидания,
 *   перерисовывает уже показанное дерево, а граница после загрузки видит то же значение.
 *
 * Здесь нет `act`: он сам доводит работу до конца и не отдаёт поток, а нужны настоящие паузы
 * планировщика React. Каждый коммит проверяется из `useLayoutEffect`: к нему DOM коммита уже готов.
 */

import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { Suspense, startTransition, use, useLayoutEffect, useState, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { computed, signal } from '@preact/signals-core';
import { createApp } from '../../src/app/create-app';
import { defineLevel } from '../../src/levels/define-level';
import { AppProvider, useApp } from '../../src/platforms/react/app/app-provider';
import { useLevel, type LevelValues } from '../../src/platforms/react/app/use-level';
import { tick } from '../test-utils/async';

/** Счётчик с производным и меткой: согласованное состояние — `double = 2·count`, `label = L<count>`. */
const counterLevel = defineLevel({
  id: 'test/concurrent-counter@1',
  setup(ctx) {
    const count = signal(0);
    const label = signal('L0');
    return {
      count,
      double: computed(() => count.value * 2),
      label,
      bump: ctx.command(
        'bump',
        () => {
          count.value++;
          label.value = `L${count.value}`;
        },
        { batch: true }
      ),
    };
  },
});

const createCounterApp = () =>
  createApp({ levels: () => ({ counter: counterLevel() }), start: 'manual' });

type CounterApp = ReturnType<typeof createCounterApp>;
type CounterView = LevelValues<CounterApp['counter']>;

/** Что читает компонент — и какое значение `count` из этого следует. */
const READS = {
  count: (view: CounterView) => view.count,
  double: (view: CounterView) => view.double / 2,
  label: (view: CounterView) => Number(view.label.slice(1)),
} as const;

type Read = keyof typeof READS;

/** Медленный рендер: React не успевает за квант и отдаёт поток между компонентами. */
function busy(milliseconds = 1.5): void {
  const until = performance.now() + milliseconds;
  while (performance.now() < until) {
    /* ждём */
  }
}

/** Журнал сценария: рендеры, запись и состояния DOM в коммитах. */
interface Journal {
  readonly events: string[];
  /** Состояние DOM в каждом коммите: значения `count` всех читателей и тик. */
  readonly commits: string[];
  /** Вызывается из рендера читателя с номером: сценарий решает, когда записать. */
  onRender?: (index: number) => void;
}

let container: HTMLElement;
let root: Root | null = null;

/** Состояние DOM: тик дерева и `count`, который показывает каждый читатель. */
const domState = (): string => {
  const tickOf = container.querySelector('[data-tick]')?.getAttribute('data-tick') ?? '-';
  const values = [...container.querySelectorAll('[data-n]')].map((node) =>
    node.getAttribute('data-n')
  );
  return `${tickOf}|${values.join(',')}`;
};

/** Запомнить состояние коммита — из `useLayoutEffect` любого перерисованного читателя. */
function useCommitProbe(journal: Journal): void {
  useLayoutEffect(() => {
    const state = domState();
    if (journal.commits.at(-1) !== state) journal.commits.push(state);
  });
}

/** Лист: читает поле из вида родителя — то, что родитель сам мог и не читать. */
function Leaf({ view, read, journal }: { view: CounterView; read: Read; journal: Journal }) {
  busy();
  const n = READS[read](view);
  journal.events.push(`render leaf ${n}`);
  useCommitProbe(journal);
  return <i data-n={n} />;
}

/** Читатель: свой `useLevel`, своё поле лица и лист, читающий другое поле из его вида. */
function Reader(props: { index: number; read: Read; leaf: Read; tick: number; journal: Journal }) {
  const { index, read, leaf, tick: treeTick, journal } = props;
  busy();
  const view = useLevel(useApp<CounterApp>().counter);
  const n = READS[read](view);
  journal.events.push(`render ${index} tick ${treeTick} n ${n}`);
  journal.onRender?.(index);
  useCommitProbe(journal);
  return (
    <span data-n={n}>
      <Leaf view={view} read={leaf} journal={journal} />
    </span>
  );
}

const ORDER: readonly Read[] = ['count', 'double', 'label'];

/** Читатели дерева: поля лица по кругу, у листа — следующее поле. */
function readers(count: number, treeTick: number, journal: Journal): ReactNode[] {
  return Array.from({ length: count }, (_, index) => (
    <Reader
      key={index}
      index={index}
      read={ORDER[index % 3]!}
      leaf={ORDER[(index + 1) % 3]!}
      tick={treeTick}
      journal={journal}
    />
  ));
}

/** Дождаться условия, отдавая поток планировщику React. */
async function until(condition: () => boolean, what: string): Promise<void> {
  const deadline = performance.now() + 5_000;
  while (!condition()) {
    if (performance.now() > deadline) throw new Error(`не дождались: ${what}`);
    await tick(1);
  }
}

/** Значения `count` в состоянии коммита. */
const valuesOf = (state: string): string[] => state.split('|')[1]!.split(',');

/** В каждом коммите все читатели и листы видят одно значение. */
function expectNoTearing(journal: Journal): void {
  expect(journal.commits.length).toBeGreaterThan(0);
  for (const state of journal.commits) {
    expect(new Set(valuesOf(state)), `коммит ${state}`).toHaveProperty('size', 1);
  }
}

let actEnvironment: unknown;

beforeAll(() => {
  // Без `act`: настоящие кванты планировщика, а не работа, доведённая до конца за один раз.
  const scope = globalThis as { IS_REACT_ACT_ENVIRONMENT?: unknown };
  actEnvironment = scope.IS_REACT_ACT_ENVIRONMENT;
  scope.IS_REACT_ACT_ENVIRONMENT = false;
});

afterAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: unknown }).IS_REACT_ACT_ENVIRONMENT = actEnvironment;
});

afterEach(async () => {
  root?.unmount();
  root = null;
  container?.remove();
  await tick();
});

function mount(): Root {
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
  return root;
}

const READERS = 9;

describe('конкурентный рендер: подписка по прочитанному без разрыва', () => {
  it('монтирование переходом: запись между квантами не даёт разорванного коммита', async () => {
    const app = createCounterApp();
    const journal: Journal = { events: [], commits: [] };
    let scheduled = false;
    journal.onRender = (index) => {
      // Запись — в первой паузе планировщика после второго читателя прохода.
      if (index !== 1 || scheduled) return;
      scheduled = true;
      queueMicrotask(() => {
        journal.events.push('write');
        app.counter.bump();
      });
    };
    const target = mount();
    startTransition(() =>
      target.render(
        <AppProvider app={app}>
          <div data-tick={0}>{readers(READERS, 0, journal)}</div>
        </AppProvider>
      )
    );
    await until(() => journal.commits.length > 0, 'коммит перехода');

    const write = journal.events.indexOf('write');
    // Запись пришла посреди прохода: до неё отрисованы не все читатели, после — проход продолжился
    // новым значением. Это и есть разорванный рендер, который React обязан не закоммитить.
    expect(write).toBeGreaterThan(0);
    const before = journal.events.slice(0, write);
    expect(before.length).toBeLessThan(READERS * 2);
    expect(before.every((event) => event.endsWith(' 0'))).toBe(true);
    expect(journal.events.slice(write + 1).some((event) => event.endsWith(' 1'))).toBe(true);

    expectNoTearing(journal);
    expect(journal.commits).toEqual([
      `0|${Array(READERS * 2)
        .fill('1')
        .join(',')}`,
    ]);
    app.dispose();
  });

  it('обновление переходом: запись между квантами прерывает переход, коммиты согласованы', async () => {
    const app = createCounterApp();
    const journal: Journal = { events: [], commits: [] };
    const controls: { setTick?: (next: number) => void } = {};
    function Tree(): ReactNode {
      const [treeTick, set] = useState(0);
      useLayoutEffect(() => void (controls.setTick = set), [set]);
      return <div data-tick={treeTick}>{readers(READERS, treeTick, journal)}</div>;
    }
    const target = mount();
    target.render(
      <AppProvider app={app}>
        <Tree />
      </AppProvider>
    );
    await until(() => journal.commits.length > 0, 'первый коммит');
    expect(journal.commits).toEqual([
      `0|${Array(READERS * 2)
        .fill('0')
        .join(',')}`,
    ]);
    // Подписки читателей заведены и приложение запущено — пассивные эффекты после коммита.
    await until(() => app.inspect().status === 'running', 'старт приложения');

    let scheduled = false;
    journal.onRender = (index) => {
      if (index !== 1 || scheduled) return;
      scheduled = true;
      queueMicrotask(() => {
        journal.events.push('write');
        app.counter.bump();
      });
    };
    journal.events.length = 0;
    startTransition(() => controls.setTick!(1));
    await until(() => domState().startsWith('1|'), 'коммит перехода');

    const write = journal.events.indexOf('write');
    // Переход уже рисовался, когда пришла запись.
    expect(write).toBeGreaterThan(0);
    expect(journal.events.slice(0, write).some((event) => event.includes('tick 1'))).toBe(true);
    expectNoTearing(journal);
    expect(journal.commits.at(-1)).toBe(
      `1|${Array(READERS * 2)
        .fill('1')
        .join(',')}`
    );
    app.dispose();
  });

  it('Suspense: запись, пока переход ждёт границу, видна и показанному, и загруженному', async () => {
    const app = createCounterApp();
    const journal: Journal = { events: [], commits: [] };
    let release!: () => void;
    const loaded = new Promise<void>((resolve) => (release = resolve));
    const controls: { show?: (next: boolean) => void } = {};
    /** Граница: приостанавливается до загрузки, затем рисует своих читателей. */
    function Gate(): ReactNode {
      use(loaded);
      return readers(2, 1, journal);
    }
    function Tree(): ReactNode {
      const [shown, set] = useState(false);
      useLayoutEffect(() => void (controls.show = set), [set]);
      return (
        <div data-tick={shown ? 1 : 0}>
          {readers(2, 0, journal)}
          <Suspense fallback={<b data-fallback="" />}>
            {readers(1, 0, journal)}
            {shown ? <Gate /> : null}
          </Suspense>
        </div>
      );
    }
    const target = mount();
    target.render(
      <AppProvider app={app}>
        <Tree />
      </AppProvider>
    );
    await until(() => app.inspect().status === 'running', 'монтирование и старт');

    startTransition(() => controls.show!(true));
    await tick(20);
    // Переход приостановлен: показано прежнее дерево, запасного содержимого нет.
    expect(domState()).toBe(`0|${Array(6).fill('0').join(',')}`);
    expect(container.querySelector('[data-fallback]')).toBeNull();

    app.counter.bump();
    await until(() => domState() === `0|${Array(6).fill('1').join(',')}`, 'перерисовка записи');

    release();
    await until(() => domState().startsWith('1|'), 'коммит перехода после загрузки');
    expect(domState()).toBe(`1|${Array(10).fill('1').join(',')}`);
    expect(container.querySelector('[data-fallback]')).toBeNull();
    expectNoTearing(journal);
    app.dispose();
  });
});
