/**
 * Определение уровня и уровень вне приложения: `defineLevel`, `createLevel`, токены и окружение.
 *
 * Определение — токен с ключом `id`; вызов с опциями и `with` дают спецификацию. `createLevel`
 * собирает уровень и сразу стартует его — так прежние фабрики уровней сохраняют поведение. Сборка
 * проверяет зависимости до `setup`, снимает собранное, если `setup` бросил, и в режиме разработки
 * не принимает асинхронный `setup`.
 */

import { afterEach, describe, expect, it, vi } from 'vitest';
import { computed, signal } from '@preact/signals-core';
import { createScope, createStore } from '../../src/model/scope';
import { runReplaying } from '../../src/model/replay';
import { createLevel, defineLevel } from '../../src/levels/define-level';
import { persistSignal } from '../../src/levels/persist-signal';
import { defineToken, optional, tokenOf } from '../../src/levels/token';
import { resolveEnv } from '../../src/levels/env';

afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
});

const counterLevel = defineLevel({
  id: 'test/counter@1',
  setup(ctx, options: { start?: number }) {
    const count = ctx.owned(options.start ?? 0);
    return {
      count: count.view,
      add: ctx.command('add', (step: number = 1) => count.set(count.view.peek() + step)),
    };
  },
});

describe('defineLevel — определение и спецификация', () => {
  it('определение — замороженный токен с id, зависимостями и setup', () => {
    const provides = defineToken<{ count: unknown }>('test/countable@1');
    const def = defineLevel({ id: 'test/x@1', provides, setup: () => ({ count: 1 }) });
    expect(def.id).toBe('test/x@1');
    expect(def.deps).toEqual({});
    expect(def.provides).toBe(provides);
    expect(typeof def.setup).toBe('function');
    expect(Object.isFrozen(def)).toBe(true);
  });

  it('вызов с опциями — спецификация; без опций — пустой объект', () => {
    const spec = counterLevel({ start: 3 });
    expect(spec.def).toBe(counterLevel);
    expect(spec.deps).toEqual({});
    expect(spec.options({})).toEqual({ start: 3 });
    expect(counterLevel().options({})).toEqual({});
  });

  it('with — зависимости определения и опций вместе, опции из лиц зависимостей', () => {
    const LocaleToken = defineToken<{ code: string }>('test/locale@1');
    const level = defineLevel({
      id: 'test/with@1',
      deps: { counter: counterLevel },
      setup: (ctx, options: { label: string }) => ({ label: options.label, deps: ctx.deps }),
    });
    const spec = level.with({ locale: LocaleToken }, ({ locale }) => ({ label: locale.code }));
    expect(spec.deps).toEqual({ counter: counterLevel, locale: LocaleToken });
    expect(spec.options({ locale: { code: 'ru' } })).toEqual({ label: 'ru' });

    const face = createLevel(spec, { deps: { counter: { count: 0 }, locale: { code: 'en' } } });
    expect(face.label).toBe('en');
    expect(face.deps).toEqual({ counter: { count: 0 }, locale: { code: 'en' } });
  });

  it('with: опции не вернулись — пустой объект', () => {
    const spec = counterLevel.with({}, () => undefined as never);
    expect(spec.options({})).toEqual({});
  });

  it('with: имя, занятое в определении другим токеном, — предупреждение в режиме разработки', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const LocaleToken = defineToken<{ code: string }>('test/locale@1');
    const OtherToken = defineToken<{ code: string }>('test/other@1');
    const level = defineLevel({
      id: 'test/collide@1',
      deps: { locale: optional(LocaleToken) },
      setup: () => ({}),
    });
    // with перекрывает зависимость определения: setup получит лицо из with.
    expect(level.with({ locale: OtherToken }, () => undefined as never).deps).toEqual({
      locale: OtherToken,
    });
    expect(warn).toHaveBeenCalledTimes(1);
    expect(warn.mock.calls[0][0]).toContain(
      '«test/collide@1»: зависимость «locale» из with (test/other@1) перекрывает зависимость ' +
        'определения (test/locale@1)'
    );
    // Тот же токен под тем же именем — не конфликт: with делает зависимость обязательной.
    expect(level.with({ locale: LocaleToken }, () => undefined as never).deps).toEqual({
      locale: LocaleToken,
    });
    expect(warn).toHaveBeenCalledTimes(1);

    vi.stubEnv('NODE_ENV', 'production');
    level.with({ locale: OtherToken }, () => undefined as never);
    expect(warn).toHaveBeenCalledTimes(1);
  });
});

describe('токены', () => {
  it('defineToken — замороженный ключ; optional — метка, tokenOf снимает её', () => {
    const token = defineToken<object>('acme/auth@1');
    expect(token).toEqual({ id: 'acme/auth@1' });
    expect(Object.isFrozen(token)).toBe(true);
    const maybe = optional(token);
    expect(maybe).toEqual({ optional: token });
    expect(tokenOf(maybe)).toBe(token);
    expect(tokenOf(counterLevel)).toBe(counterLevel);
  });
});

describe('createLevel — уровень вне приложения', () => {
  it('собирается и сразу стартует; dispose снимает клиентскую часть и область', () => {
    const started = vi.fn();
    const stopped = vi.fn();
    const disposed = vi.fn();
    const level = defineLevel({
      id: 'test/life@1',
      setup(ctx) {
        ctx.onStart(() => {
          started();
          return stopped;
        });
        ctx.onDispose(disposed);
        return {};
      },
    });
    const face = createLevel(level());
    expect(started).toHaveBeenCalledTimes(1);
    face.dispose();
    expect(stopped).toHaveBeenCalledTimes(1);
    expect(disposed).toHaveBeenCalledTimes(1);
    face.dispose();
    expect(disposed).toHaveBeenCalledTimes(1);
  });

  it('команды и состояние лица работают как у прежних фабрик', () => {
    const counter = createLevel(counterLevel({ start: 1 }));
    counter.add();
    counter.add(2);
    expect(counter.count.value).toBe(4);
    counter.dispose();
  });

  it('своё dispose лица вызывается первым, затем снимается уровень', () => {
    const order: string[] = [];
    const level = defineLevel({
      id: 'test/own-dispose@1',
      setup(ctx) {
        ctx.onDispose(() => order.push('level'));
        return { dispose: () => order.push('own') };
      },
    });
    createLevel(level()).dispose();
    expect(order).toEqual(['own', 'level']);
  });

  it('внутри createStore уровень снимается вместе со стором', () => {
    const disposed = vi.fn();
    const level = defineLevel({
      id: 'test/nested@1',
      setup(ctx) {
        ctx.onDispose(disposed);
        return {};
      },
    });
    const store = createStore(() => ({ level: createLevel(level()) }));
    store.dispose();
    expect(disposed).toHaveBeenCalledTimes(1);
  });

  it('замороженное лицо — ошибка, собранное снимается', () => {
    const disposed = vi.fn();
    const level = defineLevel({
      id: 'test/frozen@1',
      setup(ctx) {
        ctx.onDispose(disposed);
        return Object.freeze({});
      },
    });
    expect(() => createLevel(level())).toThrow(
      'уровень «test/frozen@1»: setup вернул замороженное'
    );
    expect(disposed).toHaveBeenCalledTimes(1);

    // В production проверки нет: dispose на замороженное лицо не встаёт — исходный TypeError.
    vi.stubEnv('NODE_ENV', 'production');
    expect(() => createLevel(level())).toThrow(TypeError);
    expect(disposed).toHaveBeenCalledTimes(2);
  });

  it('onStart бросил — уровень снимается, ошибка всплывает', () => {
    const disposed = vi.fn();
    const level = defineLevel({
      id: 'test/start-fails@1',
      setup(ctx) {
        ctx.onDispose(disposed);
        ctx.onStart(() => {
          throw new Error('старт');
        });
        return {};
      },
    });
    expect(() => createLevel(level())).toThrow('старт');
    expect(disposed).toHaveBeenCalledTimes(1);
  });

  it('окружение по умолчанию: клиент, без хранилища, системные часы', () => {
    let seen: unknown;
    const level = defineLevel({
      id: 'test/env@1',
      setup(ctx) {
        seen = ctx.env;
        return {};
      },
    });
    createLevel(level()).dispose();
    expect(seen).toMatchObject({ ssr: false, storage: null, document: null });
  });

  it('ssr: true — onStart не вызывается', () => {
    const started = vi.fn();
    const level = defineLevel({
      id: 'test/ssr@1',
      setup(ctx) {
        ctx.onStart(started);
        return {};
      },
    });
    createLevel(level(), { env: { ssr: true } }).dispose();
    expect(started).not.toHaveBeenCalled();
  });

  it('первая загрузка: на клиенте — после onStart, с ssr: true — без onStart', () => {
    const order: string[] = [];
    const level = defineLevel({
      id: 'test/load@1',
      setup(ctx) {
        ctx.onStart(() => void order.push('start'));
        ctx.onLoad(() => void order.push('load'));
        return {};
      },
    });
    createLevel(level()).dispose();
    expect(order).toEqual(['start', 'load']);
    order.length = 0;
    createLevel(level(), { env: { ssr: true } }).dispose();
    expect(order).toEqual(['load']);
  });

  it('ctx.replaying — флаг воспроизведения модели: запись снимка видна и вне приложения', () => {
    const writes: string[] = [];
    const storage = {
      get: () => undefined,
      set: (_key: string, value: unknown) => void writes.push(String(value)),
    };
    const colorLevel = defineLevel({
      id: 'test/color@1',
      setup(ctx) {
        const color = signal('red');
        persistSignal(ctx, color, 'color', (raw) => (typeof raw === 'string' ? raw : undefined));
        return { color, replaying: () => ctx.replaying };
      },
    });
    const level = createLevel(colorLevel(), { env: { storage } });
    expect(level.replaying()).toBe(false);

    // Гидратация пишет снимок под флагом: уровень видит его и не записывает значение в хранилище.
    runReplaying(() => {
      expect(level.replaying()).toBe(true);
      level.color.value = 'blue';
    });
    expect(level.replaying()).toBe(false);
    expect(writes).toEqual([]);
    level.color.value = 'green';
    expect(writes).toEqual(['green']);
    level.dispose();
  });
});

describe('сборка — зависимости и ошибки setup', () => {
  const AuthToken = defineToken<{ user: string }>('test/auth@1');
  const profileSetup = vi.fn();
  const profileLevel = defineLevel({
    id: 'test/profile@1',
    deps: { auth: AuthToken, counter: optional(counterLevel) },
    setup(ctx) {
      profileSetup();
      return { user: ctx.deps.auth.user, counter: ctx.deps.counter };
    },
  });

  it('обязательной зависимости нет — MISSING_DEP до setup, с именем и ключом', () => {
    profileSetup.mockClear();
    expect(() => createLevel(profileLevel())).toThrow(
      expect.objectContaining({
        code: 'MISSING_DEP',
        message: expect.stringContaining('«auth» (test/auth@1)'),
      })
    );
    expect(profileSetup).not.toHaveBeenCalled();
  });

  it('MISSING_DEP в production — короткое сообщение с кодом, ключом уровня и именем', () => {
    vi.stubEnv('NODE_ENV', 'production');
    expect(() => createLevel(profileLevel())).toThrow(
      expect.objectContaining({
        code: 'MISSING_DEP',
        message: '[@reformer/core] MISSING_DEP: test/profile@1 ← auth',
      })
    );
  });

  it('необязательной нет — undefined; переданные — лица по именам', () => {
    const face = createLevel(profileLevel(), { deps: { auth: { user: 'ann' } } });
    expect(face.user).toBe('ann');
    expect(face.counter).toBeUndefined();
  });

  it('setup бросил — собранное снимается в обратном порядке, ошибка всплывает как есть', () => {
    const order: string[] = [];
    const failure = new RangeError('плохие опции');
    const level = defineLevel({
      id: 'test/fails@1',
      setup(ctx) {
        ctx.onDispose(() => order.push('first'));
        ctx.onDispose(() => order.push('second'));
        throw failure;
      },
    });
    expect(() => createLevel(level())).toThrow(failure);
    expect(order).toEqual(['second', 'first']);
  });

  it('ASYNC_SETUP: setup вернул промис — ошибка, собранное снимается', () => {
    const disposed = vi.fn();
    const level = defineLevel({
      id: 'test/async@1',
      // @ts-expect-error — setup обязан вернуть лицо, а не промис
      async setup(ctx) {
        ctx.onDispose(disposed);
        return {};
      },
    });
    expect(() => createLevel(level())).toThrow(expect.objectContaining({ code: 'ASYNC_SETUP' }));
    expect(disposed).toHaveBeenCalledTimes(1);
  });

  it('в production асинхронный setup не проверяется', () => {
    vi.stubEnv('NODE_ENV', 'production');
    const level = defineLevel({
      id: 'test/async-prod@1',
      // @ts-expect-error — setup обязан вернуть лицо, а не промис
      setup: () => Promise.resolve({}),
    });
    const face = createLevel(level());
    expect(face).toBeInstanceOf(Promise);
    face.dispose();
  });

  it('уровень собирается в текущей области и снимается с ней', () => {
    const disposed = vi.fn();
    const level = defineLevel({
      id: 'test/scope@1',
      setup(ctx) {
        ctx.onDispose(disposed);
        return { doubled: computed(() => 2) };
      },
    });
    const scope = createScope();
    scope.run(() => createLevel(level()));
    scope.dispose();
    expect(disposed).toHaveBeenCalledTimes(1);
  });
});

describe('resolveEnv — окружение с умолчаниями', () => {
  it('заданные поля сохраняются, документ на сервере — null', () => {
    const storage = { get: () => undefined, set: () => {} };
    const clock = { now: () => 1, setTimeout: () => () => {} };
    const env = resolveEnv({ ssr: true, storage, clock });
    expect(env).toMatchObject({ ssr: true, storage, clock, document: null });
    expect(Object.isFrozen(env)).toBe(true);
    const doc = {} as Document;
    expect(resolveEnv({ document: doc }).document).toBe(doc);
  });

  it('системные часы: now и отменяемый таймер', () => {
    vi.useFakeTimers({ now: 1000 });
    const { clock } = resolveEnv();
    expect(clock.now()).toBe(1000);
    const fired = vi.fn();
    clock.setTimeout(fired, 10);
    const cancel = clock.setTimeout(fired, 20);
    cancel();
    vi.advanceTimersByTime(30);
    expect(fired).toHaveBeenCalledTimes(1);
  });

  it('системные часы: задержка дольше 2^31 − 1 мс — частями, без срабатывания раньше срока', () => {
    // Таймеры vitest, как и среда, ставят 1 мс вместо задержки дольше предела.
    vi.useFakeTimers({ now: 0 });
    const { clock } = resolveEnv();
    const month = 30 * 24 * 60 * 60 * 1000;
    const fired = vi.fn();
    clock.setTimeout(fired, month);
    vi.advanceTimersByTime(2 ** 31 - 1);
    expect(fired).not.toHaveBeenCalled();
    vi.advanceTimersByTime(month - 2 ** 31);
    expect(fired).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(fired).toHaveBeenCalledTimes(1);

    // Отмена после первой части снимает и оставшуюся.
    const late = vi.fn();
    const cancel = clock.setTimeout(late, 3 * 2 ** 31);
    vi.advanceTimersByTime(2 ** 31);
    cancel();
    vi.advanceTimersByTime(4 * 2 ** 31);
    expect(late).not.toHaveBeenCalled();
    expect(vi.getTimerCount()).toBe(0);
  });

  it('fetch по умолчанию — глобальный на момент вызова', async () => {
    const env = resolveEnv();
    const fetchStub = vi.fn(async () => new Response('ok'));
    vi.stubGlobal('fetch', fetchStub);
    try {
      await env.fetch('/x', { method: 'POST' });
      expect(fetchStub).toHaveBeenCalledWith('/x', { method: 'POST' });
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('документ страницы, если он есть', () => {
    const doc = {} as Document;
    vi.stubGlobal('document', doc);
    try {
      expect(resolveEnv().document).toBe(doc);
      expect(resolveEnv({ ssr: true }).document).toBeNull();
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
