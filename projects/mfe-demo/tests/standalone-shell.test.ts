// @vitest-environment happy-dom
import { afterEach, describe, expect, it } from 'vitest';
import type { HostApp, RemoteMount } from '../contract';
import { startStandalone, type StandaloneApp } from '../standalone';

const ready = (): StandaloneApp => (globalThis as { __app?: StandaloneApp }).__app!;
const byTestId = (id: string): HTMLElement =>
  document.querySelector<HTMLElement>(`[data-testid="${id}"]`)!;

afterEach(() => {
  document.body.replaceChildren();
  document.documentElement.className = '';
  localStorage.clear();
});

describe('оболочка ремоута, запущенного отдельно', () => {
  it('своё приложение, шапка и уведомления; ремоут — той же точкой монтирования', async () => {
    window.history.replaceState(null, '', '/standalone/');
    const container = document.body.appendChild(document.createElement('div'));
    let given: HostApp | undefined;
    let unmounted = 0;
    const mount: RemoteMount = (element, { app }) => {
      given = app;
      element.textContent = 'ремоут';
      return () => {
        unmounted++;
      };
    };

    const stop = await startStandalone(container, { name: 'billing', mount });
    const app = ready();
    await app.settled();
    expect(given).toBe(app);
    // Адрес вне раздела ремоута — переход в раздел.
    expect(window.location.pathname).toBe('/standalone/billing');
    expect(byTestId('standalone-remote').dataset.state).toBe('mounted');
    expect(byTestId('standalone-remote').textContent).toBe('ремоут');
    expect(byTestId('standalone-title').textContent).toBe('Ремоут «billing» отдельно');
    expect(byTestId('standalone-signout').hidden).toBe(true);

    byTestId('standalone-signin').click();
    await app.settled();
    expect(byTestId('standalone-root').dataset.auth).toBe('authenticated');
    expect(byTestId('standalone-user').textContent).toBe('Dev (администратор)');
    expect(byTestId('standalone-signin').hidden).toBe(true);

    app.notifications.info('готово');
    expect(byTestId('standalone-notice-text').textContent).toBe('готово');
    byTestId('standalone-notice-dismiss').click();
    expect(document.querySelectorAll('[data-testid="standalone-notice"]')).toHaveLength(0);

    byTestId('standalone-language-en').click();
    await app.settled();
    expect(byTestId('standalone-language-en').getAttribute('aria-pressed')).toBe('true');
    expect(byTestId('standalone-signout').textContent).toBe('Sign out');

    const before = app.theme.resolved.value;
    byTestId('standalone-theme').click();
    expect(app.theme.resolved.value).not.toBe(before);

    byTestId('standalone-signout').click();
    await app.settled();
    expect(byTestId('standalone-user').textContent).toBe('');

    stop();
    expect(unmounted).toBe(1);
    expect(container.children).toHaveLength(0);
    expect((globalThis as { __app?: unknown }).__app).toBeUndefined();
    expect(app.inspect().status).toBe('disposed');
  });

  it('ошибка монтирования — на месте ремоута и отказом запуска', async () => {
    window.history.replaceState(null, '', '/standalone/reports/');
    const container = document.body.appendChild(document.createElement('div'));
    const failure = new Error('нет моста');
    await expect(
      startStandalone(container, {
        name: 'reports',
        mount: () => {
          throw failure;
        },
      })
    ).rejects.toBe(failure);
    expect(byTestId('standalone-remote').dataset.state).toBe('error');
    expect(byTestId('standalone-remote').textContent).toBe('Error: нет моста');
    ready().dispose();
  });
});
