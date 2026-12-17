/**
 * Контрактные сценарии привязок фреймворков к приложению `createApp`: одни для React, Vue и Angular.
 *
 * - {@link describeBindingContract} — сценарии одной привязки:
 *   1. смена сигнала лица уровня перерисовывает зонд;
 *   2. локальный уровень компонента подключается после монтирования и снимается с компонентом —
 *      и когда провайдер с приложением остаются, и с размонтированием всего дерева;
 *   3. приложение стартует после монтирования (в первом кадре оно ещё не запущено), готовое
 *      приложение привязка не снимает;
 *   4. гидратация без расхождений: первый кадр — по снимку сервера, клиентская часть — после.
 * - {@link describeSharedAppContract} — одно приложение смонтировано несколькими привязками сразу
 *   (хост и ремоуты микрофронтенда): смена сигнала видна всем, размонтирование одной не снимает
 *   уровни других и не останавливает `onStart`, готовый экземпляр ни одна не снимает: после всех
 *   размонтирований новая точка снова его запускает.
 *
 * Где что лежит: сценарии — здесь, приложение сценариев — `fixture.ts`, контракт адаптера —
 * `adapter.ts`, адаптеры фреймворков — `../adapters/<фреймворк>`. Прогоны:
 * `../<фреймворк>.contract.dom.test.*` — одна привязка и пары точек монтирования на одном или двух
 * фреймворках; `../shared.contract.dom.test.ts` — React, Vue и Angular над одним приложением.
 *
 * @module tests/bindings/contract/scenarios
 */

import { afterEach, describe, expect, it, vi } from 'vitest';
import type { AppInspection, AppState } from '../../../src/app/types';
import type { BindingAdapter, MountedProbe } from './adapter';
import { counterLevel, createContractApp } from './fixture';

/** Текст элемента зонда; `null` — элемента нет. */
const textOf = (probe: MountedProbe, selector: string): string | null =>
  probe.root.querySelector(selector)?.textContent ?? null;

const countOf = (probe: MountedProbe): string | null => textOf(probe, '[data-count]');
const localOf = (probe: MountedProbe): string | null => textOf(probe, '[data-local]');

/** Локальные уровни приложения в обзоре. */
const localsOf = (app: { inspect(): AppInspection }) =>
  app.inspect().levels.filter((level) => level.local);

/** Остановки и снятия локальных уровней точек монтирования (`remote-<номер>`) в журнале. */
const endsOfLocals = (log: readonly string[]): string[] =>
  log.filter((entry) => /^(stop|dispose) remote-/.test(entry));

/** Сообщения о расхождении гидратации в консоли: React, Vue и Angular пишут их по-разному. */
const HYDRATION_WARNING = /hydrat|mismatch/i;

/**
 * Сценарии одной привязки.
 *
 * @param adapter - Адаптер привязки.
 */
export function describeBindingContract(adapter: BindingAdapter): void {
  describe(`контракт привязки ${adapter.name}`, () => {
    afterEach(() => {
      vi.restoreAllMocks();
    });

    it('1. смена сигнала лица уровня перерисовывает зонд', async () => {
      const app = createContractApp();
      const probe = await adapter.mount(app as unknown as AppState);
      expect(countOf(probe)).toBe('0');

      app.counter.add();
      await probe.settle();
      expect(countOf(probe)).toBe('1');

      app.counter.count.value = 10;
      await probe.settle();
      expect(countOf(probe)).toBe('10');
      await probe.unmount();
      app.dispose();
    });

    it('2. локальный уровень подключается после монтирования и снимается с компонентом', async () => {
      const log: string[] = [];
      const app = createContractApp();
      const probe = await adapter.mount(app as unknown as AppState, {
        local: { spec: counterLevel({ log }), key: 'probe' },
      });
      expect(localsOf(app)).toEqual([expect.objectContaining({ key: 'probe', local: true })]);
      expect(log).toEqual(['start probe']);
      expect(localOf(probe)).toBe('0');
      expect(app.snapshot().local).toEqual({ probe: { count: 0 } });

      // Уходит только компонент локального уровня: зонд, провайдер и приложение остаются.
      await probe.unmountLocal();
      expect(log).toEqual(['start probe', 'stop probe', 'dispose probe']);
      expect(localsOf(app)).toEqual([]);
      expect(localOf(probe)).toBeNull();
      expect(app.snapshot().local ?? {}).toEqual({});
      expect(app.inspect()).toMatchObject({ status: 'running', starts: 1 });
      app.counter.add();
      await probe.settle();
      expect(countOf(probe)).toBe('1');

      await probe.unmount();
      expect(log).toEqual(['start probe', 'stop probe', 'dispose probe']);
      expect(app.inspect()).toMatchObject({ status: 'idle', starts: 0 });
      app.dispose();
    });

    it('2. локальный уровень снимается и с размонтированием всего дерева', async () => {
      const log: string[] = [];
      const app = createContractApp();
      const probe = await adapter.mount(app as unknown as AppState, {
        local: { spec: counterLevel({ log }), key: 'probe' },
      });
      expect(log).toEqual(['start probe']);

      await probe.unmount();
      expect(log).toEqual(['start probe', 'stop probe', 'dispose probe']);
      expect(localsOf(app)).toEqual([]);
      app.dispose();
    });

    it('3. старт после монтирования; размонтирование останавливает запуск, но не снимает', async () => {
      const log: string[] = [];
      const app = createContractApp({ log });
      expect(app.inspect().status).toBe('idle');

      // Состояние приложения в отрисовке зонда: старт в setup или в рендере провайдера дал бы
      // запущенное приложение уже в первом кадре.
      const statuses: string[] = [];
      const probe = await adapter.mount(app as unknown as AppState, {
        onRender: () => statuses.push(`${app.inspect().status} ${app.inspect().starts}`),
      });
      expect(statuses[0]).toBe('idle 0');
      expect(app.inspect()).toMatchObject({ status: 'running', starts: 1 });
      expect(log).toEqual(['start counter']);

      await probe.unmount();
      expect(log).toEqual(['start counter', 'stop counter']);
      // Готовый экземпляр снимает тот, кто его создал, а не привязка.
      expect(app.inspect().status).toBe('idle');
      expect(log).not.toContain('dispose counter');
      app.dispose();
      expect(log.at(-1)).toBe('dispose counter');
    });

    const ssr = adapter.ssr;
    (ssr ? it : it.skip)(
      '4. гидратация без расхождений: первый кадр — по снимку сервера',
      async () => {
        const server = createContractApp({ ssr: true });
        server.counter.count.value = 5;
        const html = await ssr!.render(server as unknown as AppState);
        expect(html).toMatch(/data-count[^>]*>5</);
        const state = server.snapshot();
        server.dispose();

        const container = document.createElement('div');
        container.innerHTML = html;
        document.body.append(container);
        const warnings: unknown[] = [];
        const collect = (...args: unknown[]) => {
          if (args.some((arg) => HYDRATION_WARNING.test(String(arg)))) warnings.push(args);
        };
        vi.spyOn(console, 'error').mockImplementation(collect);
        vi.spyOn(console, 'warn').mockImplementation(collect);

        const log: string[] = [];
        // Клиент восстанавливает своё значение в onStart: первый кадр обязан быть серверным.
        const client = createContractApp({ log, restored: 7, initialState: state });
        // Первый кадр — по наблюдению зонда, а не по DOM: фреймворк мог не исправить разметку.
        const frames: Array<{ count: number; status: string }> = [];
        const probe = await ssr!.hydrate(container, client as unknown as AppState, {
          onRender: (count) => frames.push({ count, status: client.inspect().status }),
        });
        expect(warnings).toEqual([]);
        expect(frames[0]).toEqual({ count: 5, status: 'idle' });
        expect(log).toEqual(['start counter']);
        await probe.settle();
        expect(countOf(probe)).toBe('7');
        await probe.unmount();
        client.dispose();
        container.remove();
      }
    );
  });
}

/**
 * Одно приложение, смонтированное несколькими привязками сразу (хост и ремоуты микрофронтенда).
 *
 * @param adapters - Привязки — по одной на точку монтирования; можно одну и ту же дважды.
 */
export function describeSharedAppContract(adapters: readonly BindingAdapter[]): void {
  const names = adapters.map((adapter) => adapter.name).join(' + ');
  describe(`одно приложение в нескольких привязках: ${names}`, () => {
    it('5. сигнал виден всем; размонтирование одной не трогает уровни и onStart других', async () => {
      const log: string[] = [];
      const app = createContractApp({ log });
      const probes: MountedProbe[] = [];
      for (const [index, adapter] of adapters.entries()) {
        probes.push(
          await adapter.mount(app as unknown as AppState, {
            local: { spec: counterLevel({ log }), key: `remote-${index}` },
          })
        );
      }
      expect(app.inspect().starts).toBe(adapters.length);

      app.counter.add();
      for (const probe of probes) await probe.settle();
      expect(probes.map(countOf)).toEqual(adapters.map(() => '1'));

      // Размонтирование первой точки: её локальный уровень снят, остальное живо.
      await probes[0]!.unmount();
      expect(endsOfLocals(log)).toEqual(['stop remote-0', 'dispose remote-0']);
      expect(log).not.toContain('stop counter');
      expect(app.inspect()).toMatchObject({ status: 'running', starts: adapters.length - 1 });
      expect(app.inspect().levels.map((level) => level.key)).toEqual([
        'counter',
        ...adapters.slice(1).map((_, index) => `remote-${index + 1}`),
      ]);

      app.counter.add();
      for (const probe of probes.slice(1)) await probe.settle();
      expect(probes.slice(1).map(countOf)).toEqual(adapters.slice(1).map(() => '2'));
      expect(probes.slice(1).map(localOf)).toEqual(adapters.slice(1).map(() => '0'));

      for (const probe of probes.slice(1)) await probe.unmount();
      // Последняя точка остановила запуск; приложение никто, кроме создателя, не снял.
      expect(log.filter((entry) => entry.endsWith(' counter'))).toEqual([
        'start counter',
        'stop counter',
      ]);
      expect(app.inspect().status).toBe('idle');
      expect(app.inspect().levels.map((level) => level.key)).toEqual(['counter']);
      expect(endsOfLocals(log)).toEqual(
        adapters.flatMap((_, index) => [`stop remote-${index}`, `dispose remote-${index}`])
      );

      // Приложение живо: новая точка монтирования снова его запускает и видит прежнее значение.
      const again = await adapters[0]!.mount(app as unknown as AppState);
      expect(countOf(again)).toBe('2');
      expect(app.inspect()).toMatchObject({ status: 'running', starts: 1 });
      await again.unmount();
      expect(log.filter((entry) => entry.startsWith('start counter'))).toHaveLength(2);
      app.dispose();
      expect(log.at(-1)).toBe('dispose counter');
    });
  });
}
