/**
 * Оболочка ремоута, запущенного отдельно: своё приложение ({@link createStandaloneApp}), шапка с
 * входом разработчика, языком и темой, уведомления — и ремоут той же точкой монтирования, что в
 * хосте. Оболочка — без фреймворка: эффекты ядра пишут в DOM сами, поэтому её код один у ремоутов
 * на Vue и на Angular и не тянет в их бандлы чужой фреймворк.
 */
import { webStorage } from '@reformer/core/app';
import { effect } from '@reformer/core/signals';
import { REMOTES, type RemoteMount, type RemoteName, type Unmount } from '../contract';
import { createStandaloneApp, type StandaloneApp } from './app';
import { STANDALONE_LANGUAGES } from './messages';

/** Элемент с атрибутами и детьми. */
function element(
  tag: string,
  attributes: Readonly<Record<string, string>> = {},
  children: readonly Node[] = []
): HTMLElement {
  const node = document.createElement(tag);
  for (const [name, value] of Object.entries(attributes)) node.setAttribute(name, value);
  node.append(...children);
  return node;
}

/** Кнопка с обработчиком. */
function button(testId: string, onClick: () => void): HTMLButtonElement {
  const node = element('button', { type: 'button', 'data-testid': testId }) as HTMLButtonElement;
  node.addEventListener('click', onClick);
  return node;
}

/** Шапка: заголовок, язык, тема, вход. Эффекты пишут тексты и состояние кнопок. */
function header(app: StandaloneApp, name: RemoteName): { node: HTMLElement; stop: () => void } {
  const title = element('strong', { 'data-testid': 'standalone-title' });
  const hint = element('p', { class: 'standalone-hint' });
  const user = element('span', { 'data-testid': 'standalone-user' });
  const languages = STANDALONE_LANGUAGES.map((code) => {
    const node = button(`standalone-language-${code}`, () => void app.language.set(code));
    node.textContent = code.toUpperCase();
    return node;
  });
  const theme = button('standalone-theme', () => app.theme.toggle());
  const signIn = button('standalone-signin', () => void app.auth.login({ role: 'admin' }));
  const signInViewer = button(
    'standalone-signin-viewer',
    () => void app.auth.login({ role: 'viewer' })
  );
  const signOut = button('standalone-signout', () => void app.auth.logout());
  const node = element('header', { class: 'standalone-header' }, [
    title,
    element('div', { class: 'standalone-controls' }, [
      ...languages,
      theme,
      user,
      signIn,
      signInViewer,
      signOut,
    ]),
    hint,
  ]);
  const stop = effect(() => {
    const t = app.language.t;
    const account = app.auth.user.value;
    title.textContent = t('standalone.title', { name });
    hint.textContent = t('standalone.hint');
    theme.textContent = t('standalone.theme');
    signIn.textContent = t('standalone.signin', { role: t('standalone.role.admin') });
    signInViewer.textContent = t('standalone.signin', { role: t('standalone.role.viewer') });
    signOut.textContent = t('standalone.signout');
    user.textContent = account ? `${account.name} (${t(`standalone.role.${account.role}`)})` : '';
    signIn.hidden = signInViewer.hidden = account !== null;
    signOut.hidden = account === null;
    for (const [index, code] of STANDALONE_LANGUAGES.entries()) {
      languages[index]!.setAttribute('aria-pressed', String(app.language.lang.value === code));
    }
  });
  return { node, stop };
}

/** Уведомления: список целиком перерисовывается — их на экране не больше трёх. */
function notices(app: StandaloneApp): { node: HTMLElement; stop: () => void } {
  const node = element('ol', { class: 'standalone-notices', 'data-testid': 'standalone-notices' });
  const stop = effect(() => {
    const t = app.language.t;
    node.setAttribute('aria-label', t('standalone.notices'));
    node.replaceChildren(
      ...app.notifications.items.value.map((notice) => {
        const dismiss = button('standalone-notice-dismiss', () =>
          app.notifications.dismiss(notice.id)
        );
        dismiss.textContent = '×';
        dismiss.setAttribute('aria-label', t('standalone.dismiss'));
        const text = element('span', { 'data-testid': 'standalone-notice-text' });
        text.textContent = notice.text;
        return element('li', { 'data-testid': 'standalone-notice', 'data-kind': notice.kind }, [
          text,
          dismiss,
        ]);
      })
    );
  });
  return { node, stop };
}

/** Настройки {@link startStandalone}. */
export interface StandaloneShellOptions {
  /** Ремоут: имя в заголовке и раздел в адресе. */
  readonly name: RemoteName;
  /** Точка монтирования ремоута — та же, что вызывает хост. */
  readonly mount: RemoteMount;
}

/**
 * Запустить ремоут отдельно: своё приложение, оболочка и ремоут в ней. Приложение — на
 * `window.__app`, как у хоста: e2e ждёт `await window.__app.settled()`.
 *
 * @param container - Куда рисовать.
 * @param options - Ремоут и его точка монтирования.
 * @returns Снятие: ремоут, оболочка и своё приложение.
 *
 * @example
 * ```typescript
 * export const standalone = (element: HTMLElement) =>
 *   startStandalone(element, { name: 'billing', mount });
 * ```
 */
export async function startStandalone(
  container: HTMLElement,
  options: StandaloneShellOptions
): Promise<Unmount> {
  const app = createStandaloneApp({ remote: options.name, storage: webStorage() });
  (globalThis as { __app?: unknown }).__app = app;
  // Первые загрузки (словари языка) — до отрисовки: иначе первый кадр показал бы ключи.
  await app.ready;
  const top = header(app, options.name);
  const list = notices(app);
  const slot = element('div', { class: 'standalone-remote', 'data-testid': 'standalone-remote' });
  const root = element(
    'div',
    { class: 'standalone', 'data-testid': 'standalone-root', 'data-remote': options.name },
    [top.node, slot, list.node]
  );
  container.append(root);
  const stopAuth = effect(() => {
    root.setAttribute('data-auth', app.auth.status.value);
  });
  // Если адрес вне раздела ремоута — в раздел: страница ремоута открыта по базе.
  const base = REMOTES[options.name].base;
  if (!app.router.isActive(base)) await app.router.navigate(base, { replace: true });
  let unmount: Unmount;
  try {
    unmount = await options.mount(slot, { app });
  } catch (error) {
    slot.setAttribute('data-state', 'error');
    slot.textContent = String(error);
    throw error;
  }
  slot.setAttribute('data-state', 'mounted');
  return () => {
    unmount();
    stopAuth();
    top.stop();
    list.stop();
    root.remove();
    app.dispose();
    delete (globalThis as { __app?: unknown }).__app;
  };
}
