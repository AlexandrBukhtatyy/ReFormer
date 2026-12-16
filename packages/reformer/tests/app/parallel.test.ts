/**
 * Контейнер приложения — два приложения в одном рантайме не мешают друг другу.
 *
 * На сервере на каждый запрос — свой экземпляр приложения из одних определений, и запросы идут
 * параллельно: у каждого своя модель, свои загрузки, свой снимок, свои плагины. Готовность и
 * ожидание одного не ждут работы другого, снятие одного не трогает другое, гидратация одного не
 * пишет в другое.
 */

import { describe, expect, it } from 'vitest';
import { signal } from '@preact/signals-core';
import { createApp } from '../../src/app/create-app';
import type { AppEvent } from '../../src/app/types';
import { defineLevel } from '../../src/levels/define-level';
import { deferred, flushMicrotasks, type Deferred } from '../test-utils/async';

/**
 * Уровень профиля: загрузка через `env.fetch`, данные — в снимке, ошибка загрузки — в своём
 * состоянии, команда переименования.
 */
const profileLevel = defineLevel({
  id: 'test/profile@1',
  setup(ctx, options: { userId: () => number }) {
    const name = signal<string | null>(null);
    const error = signal<unknown>(null);
    ctx.state('name', name);
    ctx.onLoad(({ signal: abort }) =>
      ctx.env
        .fetch(`/users/${options.userId()}`, { signal: abort })
        .then((response) => response.text())
        .then(
          (text) => void (name.value = text),
          (reason: unknown) => void (error.value = reason)
        )
    );
    return { name, error, rename: ctx.command('rename', (next: string) => (name.value = next)) };
  },
});

/** Сеть запроса: ответ на каждый адрес — когда тест решит. */
function requestFetch() {
  const calls = new Map<string, Deferred<string>>();
  const fetch = ((url: string, init: RequestInit) => {
    const answer = deferred<string>();
    calls.set(url, answer);
    init.signal?.addEventListener('abort', () => answer.reject(init.signal!.reason));
    return answer.promise.then((text) => ({ text: () => Promise.resolve(text) }));
  }) as unknown as typeof globalThis.fetch;
  return { fetch, calls };
}

/** Приложение запроса: своя модель, своя сеть, свой журнал команд. */
function createRequestApp(userId: number) {
  const network = requestFetch();
  const events: AppEvent[] = [];
  const app = createApp({
    model: { userId },
    levels: (model) => ({ profile: profileLevel({ userId: () => model.userId }) }),
    env: { ssr: true, fetch: network.fetch },
    plugins: [{ name: 'log', setup: (_app, on) => on((event) => void events.push(event)) }],
  });
  return { app, network, events };
}

describe('два приложения параллельно', () => {
  it('свои загрузки, готовность и снимки; ready одного не ждёт другого', async () => {
    const first = createRequestApp(1);
    const second = createRequestApp(2);
    expect([...first.network.calls.keys()]).toEqual(['/users/1']);
    expect([...second.network.calls.keys()]).toEqual(['/users/2']);

    let secondReady = false;
    void second.app.ready.then(() => (secondReady = true));
    first.network.calls.get('/users/1')!.resolve('Ann');
    await first.app.ready;
    await first.app.settled();
    expect(secondReady).toBe(false);
    expect(first.app.snapshot()).toEqual({
      v: 1,
      model: { userId: 1 },
      levels: { profile: { name: 'Ann' } },
      local: {},
    });
    expect(second.app.profile.name.value).toBeNull();

    second.network.calls.get('/users/2')!.resolve('Bob');
    await second.app.ready;
    expect(second.app.snapshot().levels).toEqual({ profile: { name: 'Bob' } });
    expect(first.app.snapshot().levels).toEqual({ profile: { name: 'Ann' } });
  });

  it('снятие одного отменяет только его загрузку; события — только своим плагинам', async () => {
    const first = createRequestApp(1);
    const second = createRequestApp(2);
    first.app.profile.rename('Zed');
    expect(first.events.map((event) => event.type === 'command' && event.level)).toEqual([
      'profile',
      'profile',
    ]);
    expect(second.events).toEqual([]);

    first.app.dispose();
    second.network.calls.get('/users/2')!.resolve('Bob');
    first.network.calls.get('/users/1')!.resolve('Ann');
    await second.app.ready;
    await flushMicrotasks(5);
    expect(second.app.profile.name.value).toBe('Bob');
    // Ответ снятому приложению не применяется: его загрузка отменена.
    expect(first.app.profile.name.value).toBe('Zed');
    expect(first.app.profile.error.value).toMatchObject({ name: 'AbortError' });
    expect(second.app.profile.error.value).toBeNull();
    expect(first.app.inspect().status).toBe('disposed');
    expect(second.app.inspect().status).toBe('idle');
  });

  it('гидратация одного не пишет в другое; клиенты из одного снимка не делят значений', () => {
    const snapshot = {
      v: 1 as const,
      model: { userId: 7, tags: ['a'] },
      levels: { profile: { name: 'Ann' } },
    };
    const levels = () => ({ profile: profileLevel({ userId: () => 0 }) });
    const left = createApp({
      model: { userId: 0, tags: [] as string[] },
      levels,
      initialState: snapshot,
    });
    const right = createApp({
      model: { userId: 0, tags: [] as string[] },
      levels,
      initialState: snapshot,
    });
    left.model.tags.push('b');
    expect(right.model.get().tags).toEqual(['a']);
    expect(snapshot.model.tags).toEqual(['a']);

    left.hydrate({ v: 1, model: { userId: 9 }, levels: { profile: { name: 'Zoe' } } });
    expect(left.profile.name.value).toBe('Zoe');
    expect(right.profile.name.value).toBe('Ann');
    expect(right.model.userId).toBe(7);
  });
});
