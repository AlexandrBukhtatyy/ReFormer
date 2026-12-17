/**
 * Демо приложения на каждом стеке: защита маршрутов, права, уведомления, тема, страницы таблицы в
 * адресе, отмена правок и вкладки. Состояние у стеков одно — `createDemoApp` из `app-demo`, вид
 * свой, поэтому сценарии знают только DOM-контракт (../DOM-CONTRACT.md, раздел «Приложение») и
 * `window.__app`. Стек задаёт проект Playwright (`app:<стек>`) — адресом хоста.
 *
 * Готовность — появление `window.__app` и его покой (`settled()`). Вид после действия Angular без
 * зоны дорисовывает в следующей макрозадаче, поэтому DOM проверяется только ожидающими
 * утверждениями (`expect(locator)…`, `expect.poll`), а не однократным чтением.
 */
import { expect, test, type Locator, type Page } from '@playwright/test';
import { pageSegment, type StackId } from '../stacks';

interface AppWindow {
  __app?: {
    settled(): Promise<unknown>;
    /** Отмена правок справочника: есть ли что отменить. */
    edits: { canUndo: { readonly value: boolean } };
  };
  /** Пробник темы: был ли у `<html>` класс `dark`, когда парсер дошёл до `<body>`. */
  __darkAtBody?: boolean;
}

/** Страница демо приложения: адреса под базой страницы и роли элементов по DOM-контракту. */
class AppPage {
  readonly root: Locator;

  constructor(
    readonly page: Page,
    /** База страницы: `/cross/app`. */
    private readonly base: string
  ) {
    this.root = page.getByTestId('app-root');
  }

  /** Открыть адрес приложения (`/users?page=2`) и дождаться покоя. */
  async open(path = '/'): Promise<void> {
    await this.page.goto(`${this.base}${path}`);
    await this.settled();
  }

  async reload(): Promise<void> {
    await this.page.reload();
    await this.settled();
  }

  /** Приложение опубликовано и спокойно: словарь, восстановление входа, переход защиты. */
  async settled(): Promise<void> {
    await this.page.waitForFunction(() => Boolean((window as AppWindow).__app));
    await this.page.evaluate(() => (window as AppWindow).__app!.settled().then(() => undefined));
  }

  /** Адрес приложения без базы, строка запроса раскодирована: `/login?next=/users?page=2`. */
  path(): string {
    const url = new URL(this.page.url());
    return decodeURIComponent(url.pathname.slice(this.base.length) + url.search);
  }

  async expectPath(path: string): Promise<void> {
    await expect.poll(() => this.path()).toBe(path);
  }

  async expectRoute(name: string): Promise<void> {
    await expect(this.root).toHaveAttribute('data-route', name);
  }

  async expectAuth(status: 'anonymous' | 'authenticated'): Promise<void> {
    await expect(this.root).toHaveAttribute('data-auth', status);
  }

  /** Войти формой страницы входа; пароль учётных записей демо совпадает с именем. */
  async signIn(login: string, password = login): Promise<void> {
    await this.page.getByTestId('input-login').fill(login);
    await this.page.getByTestId('input-password').fill(password);
    await this.page.getByTestId('btn-login').click();
  }

  byTestId(id: string): Locator {
    return this.page.getByTestId(id);
  }

  /** Строки таблицы пользователей текущей страницы. */
  rows(): Locator {
    return this.page.locator('[data-testid^="user-row-"]');
  }

  /** Номера пользователей в строках таблицы — по порядку. */
  rowIds(): Promise<string[]> {
    return this.rows().evaluateAll((rows) => rows.map((row) => row.getAttribute('data-user-id')!));
  }

  /** Есть ли что отменить — по состоянию приложения, а не по кнопке: её видят не все роли. */
  canUndo(): Promise<boolean> {
    return this.page.evaluate(() => (window as AppWindow).__app!.edits.canUndo.value);
  }

  /** Текст последнего (самого нового) уведомления. */
  lastNotice(): Locator {
    return this.page.getByTestId('notice-text').last();
  }
}

test.describe('приложение', () => {
  /** База страницы на стеке проекта: `/cross/app`. */
  let base: string;
  let app: AppPage;

  test.beforeEach(async ({ page }, testInfo) => {
    base = `/${pageSegment(testInfo.project.metadata.stack as StackId)}/app`;
    app = new AppPage(page, base);
  });

  test('защита маршрута уводит на вход, вход возвращает на next', async () => {
    await app.open('/users?page=2');
    await app.expectAuth('anonymous');
    await app.expectRoute('login');
    await app.expectPath('/login?next=/users?page=2');
    await expect(app.byTestId('page-users')).toHaveCount(0);

    // Отказ сервера входа: ошибка на форме, страница та же.
    await app.signIn('admin', 'wrong');
    await expect(app.byTestId('login-error')).toBeVisible();
    await app.expectRoute('login');

    await app.signIn('admin');
    await app.expectAuth('authenticated');
    await app.expectRoute('users');
    await app.expectPath('/users?page=2');
    await expect(app.byTestId('users-page')).toHaveAttribute('data-page', '2');
    await expect(app.byTestId('user-name')).toContainText('Ada');
    await expect(app.byTestId('login-error')).toHaveCount(0);
  });

  test('viewer не видит удаления и отмены, страница правки ему закрыта', async () => {
    await app.open('/login');
    await app.signIn('viewer');
    await app.expectRoute('users');
    await expect(app.byTestId('user-name')).toContainText('Victor');
    await expect(app.rows()).toHaveCount(5);
    await expect(app.byTestId('users-readonly')).toBeVisible();
    await expect(app.page.locator('[data-testid^="user-delete-"]')).toHaveCount(0);
    await expect(app.page.locator('[data-testid^="user-edit-"]')).toHaveCount(0);
    await expect(app.byTestId('btn-undo')).toHaveCount(0);
    await expect(app.byTestId('btn-redo')).toHaveCount(0);

    // Правка требует права update User: защита уводит наблюдателя к списку.
    await app.open('/users/7');
    await app.expectAuth('authenticated');
    await app.expectRoute('users');
    await app.expectPath('/users');
    await expect(app.byTestId('page-user')).toHaveCount(0);
  });

  test('уведомление переводится при смене языка', async () => {
    await app.open('/login');
    const html = app.page.locator('html');
    await expect(html).toHaveAttribute('lang', 'ru');
    await app.signIn('admin');
    await app.expectRoute('users');
    await expect(app.lastNotice()).toHaveText('Здравствуйте, Ada!');

    await app.byTestId('language-en').click();
    await expect(app.byTestId('language-en')).toHaveAttribute('aria-pressed', 'true');
    await expect(app.byTestId('language-ru')).toHaveAttribute('aria-pressed', 'false');
    await expect(html).toHaveAttribute('lang', 'en');
    await expect(app.lastNotice()).toHaveText('Welcome, Ada!');
    await expect(app.byTestId('nav-users')).toHaveText('Users');

    await app.byTestId('language-ru').click();
    await expect(html).toHaveAttribute('lang', 'ru');
    await expect(app.lastNotice()).toHaveText('Здравствуйте, Ada!');
  });

  test('тема переживает перезагрузку', async () => {
    // Скрипт в <head> ставит тему до старта приложения: пробник ловит класс <html> в момент, когда
    // парсер дошёл до <body>, — раньше кода приложения.
    await app.page.addInitScript(() => {
      new MutationObserver((_, observer) => {
        if (!document.body) return;
        (window as AppWindow).__darkAtBody = document.documentElement.classList.contains('dark');
        observer.disconnect();
      }).observe(document, { childList: true, subtree: true });
    });
    const html = app.page.locator('html');
    const darkAtBody = () => app.page.evaluate(() => (window as AppWindow).__darkAtBody);

    await app.open('/');
    await expect(app.byTestId('theme-system')).toHaveAttribute('aria-pressed', 'true');
    await expect(html).not.toHaveClass(/(^|\s)dark(\s|$)/);
    expect(await darkAtBody()).toBe(false);

    await app.byTestId('theme-dark').click();
    await expect(app.byTestId('theme-dark')).toHaveAttribute('aria-pressed', 'true');
    await expect(html).toHaveClass(/(^|\s)dark(\s|$)/);

    await app.reload();
    expect(await darkAtBody()).toBe(true);
    await expect(html).toHaveClass(/(^|\s)dark(\s|$)/);
    await expect(app.byTestId('theme-dark')).toHaveAttribute('aria-pressed', 'true');
    await expect(app.byTestId('theme-system')).toHaveAttribute('aria-pressed', 'false');
  });

  test('?page=2 переживает перезагрузку и кнопку «назад»', async () => {
    await app.open('/login');
    await app.signIn('admin');
    await app.expectRoute('users');
    const pageInfo = app.byTestId('users-page');
    await expect(pageInfo).toHaveAttribute('data-page', '1');
    await expect(pageInfo).toHaveAttribute('data-page-count', '3');
    await expect(app.byTestId('users-prev')).toBeDisabled();
    await expect(app.rows()).toHaveCount(5);
    const first = await app.rowIds();

    await app.byTestId('users-next').click();
    await expect(pageInfo).toHaveAttribute('data-page', '2');
    await app.expectPath('/users?page=2');
    await expect.poll(() => app.rowIds()).not.toEqual(first);
    const second = await app.rowIds();
    expect(second).toHaveLength(5);
    expect(second.filter((id) => first.includes(id))).toEqual([]);

    await app.reload();
    await app.expectRoute('users');
    await expect(pageInfo).toHaveAttribute('data-page', '2');
    await app.expectPath('/users?page=2');
    await expect.poll(() => app.rowIds()).toEqual(second);

    await app.page.goBack();
    await expect(pageInfo).toHaveAttribute('data-page', '1');
    await app.expectPath('/users');
    await expect.poll(() => app.rowIds()).toEqual(first);
  });

  test('правка строки, затем undo и redo', async () => {
    await app.open('/login');
    await app.signIn('admin');
    await app.expectRoute('users');
    const undo = app.byTestId('btn-undo');
    const redo = app.byTestId('btn-redo');
    const name = app.byTestId('user-name-3');
    await expect(undo).toBeDisabled();
    await expect(redo).toBeDisabled();
    await expect(name).toHaveText('Борис Орлов');

    await app.byTestId('user-edit-3').click();
    await app.expectRoute('user');
    await app.expectPath('/users/3');
    const input = app.byTestId('input-name');
    await expect(input).toHaveValue('Борис Орлов');
    await input.fill('Борис Белов');
    await app.byTestId('btn-save').click();

    await app.expectRoute('users');
    await app.expectPath('/users');
    await expect(name).toHaveText('Борис Белов');
    await expect(app.lastNotice()).toHaveText('Изменения сохранены: Борис Белов');
    await expect(undo).toBeEnabled();
    await expect(redo).toBeDisabled();

    await undo.click();
    await expect(name).toHaveText('Борис Орлов');
    await expect(undo).toBeDisabled();
    await expect(redo).toBeEnabled();

    await redo.click();
    await expect(name).toHaveText('Борис Белов');
    await expect(undo).toBeEnabled();
    await expect(redo).toBeDisabled();
  });

  test('выход в одной вкладке разлогинивает другую', async ({ context }) => {
    await app.open('/login');
    await app.signIn('admin');
    await app.expectRoute('users');

    // Вторая вкладка того же контекста: сессия — в хранилище, вход восстанавливается.
    const other = new AppPage(await context.newPage(), base);
    await other.open('/users');
    await other.expectAuth('authenticated');
    await other.expectRoute('users');
    // Шаг отмены во второй вкладке — у вошедшего.
    await other.byTestId('user-delete-3').click();
    await expect(other.byTestId('user-row-3')).toHaveCount(0);
    await expect(other.byTestId('btn-undo')).toBeEnabled();

    await app.byTestId('btn-logout').click();
    await app.expectAuth('anonymous');
    await app.expectRoute('login');
    await app.expectPath('/login?next=/users');

    // Канал вкладок: вторая вкладка вышла сама, её защита увела на вход.
    await other.expectAuth('anonymous');
    await other.expectRoute('login');
    await other.expectPath('/login?next=/users');
    await expect(other.byTestId('btn-logout')).toHaveCount(0);

    // Шаги отмены не переживают смену вошедшего: наблюдатель, вошедший после администратора, не
    // вернул бы его удаление. Кнопок отмены у него нет — что отменять, говорит само приложение.
    await other.signIn('viewer');
    await other.expectRoute('users');
    await expect(other.byTestId('users-readonly')).toBeVisible();
    await expect(other.byTestId('user-row-3')).toHaveCount(0);
    await expect(other.byTestId('btn-undo')).toHaveCount(0);
    expect(await other.canUndo()).toBe(false);
  });
});
