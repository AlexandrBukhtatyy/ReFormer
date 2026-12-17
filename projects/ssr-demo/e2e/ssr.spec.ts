/**
 * e2e демо SSR — одни сценарии на React и Vue: гидратация без расхождений, тема без мигания,
 * ответы сервера 302 и 404, отсутствие повторных загрузок после гидратации.
 */
import {
  expect,
  test,
  type APIRequestContext,
  type BrowserContext,
  type Page,
  type Request,
} from '@playwright/test';

/** Имя cookie ключа приложения — как у хранилища на cookie: `encodeURIComponent(ключ)`. */
const cookieName = (key: string): string => encodeURIComponent(key);

/** Cookie «сессии» поддельного сервера входа: сервер знает вошедшего до разметки. */
async function signIn(context: BrowserContext, baseURL: string, login = 'admin'): Promise<void> {
  await context.addCookies([
    {
      name: cookieName('app-demo:session'),
      value: encodeURIComponent(JSON.stringify({ login })),
      url: baseURL,
    },
  ]);
}

/** Cookie настроек — конверт `persist` `{ v, data }`, как его пишет приложение. */
async function storeSettings(
  context: BrowserContext,
  baseURL: string,
  data: { theme?: string; lang?: string }
): Promise<void> {
  await context.addCookies([
    {
      name: cookieName('app-demo:settings'),
      value: encodeURIComponent(JSON.stringify({ v: 0, data })),
      url: baseURL,
    },
  ]);
}

/**
 * Предупреждения и ошибки консоли страницы: расхождение гидратации, CSP, исключения. Статус самого
 * документа (404 страницы «не найдено») браузер тоже пишет ошибкой — это ответ, а не сбой.
 */
function watchConsole(page: Page): string[] {
  const messages: string[] = [];
  page.on('console', (message) => {
    if (message.type() !== 'error' && message.type() !== 'warning') return;
    const document = message.location().url === page.url();
    if (document && message.text().startsWith('Failed to load resource')) return;
    messages.push(`${message.type()}: ${message.text()}`);
  });
  page.on('pageerror', (error) => messages.push(`pageerror: ${error.message}`));
  return messages;
}

/** Гидратация закончилась: приложение стартовало и затихло. */
async function hydrated(page: Page): Promise<void> {
  await page.waitForFunction(() => window.__app?.inspect().status === 'running');
  await page.evaluate(() => window.__app!.settled());
}

/** Клиентский вход фреймворка: `/src/react/entry-client.tsx`, `/src/vue/entry-client.ts`. */
const CLIENT_ENTRY = /\/src\/(react|vue)\/entry-client\.tsx?$/;

const base = (baseURL: string | undefined): string => {
  if (!baseURL) throw new Error('baseURL проекта не задан');
  return baseURL;
};

test.describe('гидратация', () => {
  const pages = [
    { name: 'главная без входа', url: '/', route: 'home', signedIn: false },
    { name: 'вход без входа', url: '/login?next=%2Fusers', route: 'login', signedIn: false },
    { name: 'список, вторая страница', url: '/users?page=2', route: 'users', signedIn: true },
    { name: 'поиск в адресе', url: '/users?q=%D0%B0', route: 'users', signedIn: true },
    { name: 'правка пользователя', url: '/users/7', route: 'user', signedIn: true },
    { name: 'настройки', url: '/settings', route: 'settings', signedIn: true },
    { name: 'адрес без маршрута', url: '/nope', route: 'not-found', signedIn: false },
  ];

  for (const entry of pages) {
    test(`${entry.name} — без предупреждений о расхождении`, async ({ page, context, baseURL }) => {
      if (entry.signedIn) await signIn(context, base(baseURL));
      const messages = watchConsole(page);
      await page.goto(entry.url);
      await hydrated(page);
      await expect(page.getByTestId('app-root')).toHaveAttribute('data-route', entry.route);
      expect(messages).toEqual([]);
    });
  }

  test('тёмная тема и английский из cookie — без расхождений', async ({
    page,
    context,
    baseURL,
  }) => {
    await signIn(context, base(baseURL), 'viewer');
    await storeSettings(context, base(baseURL), { theme: 'dark', lang: 'en' });
    const messages = watchConsole(page);
    await page.goto('/users');
    await hydrated(page);
    await expect(page.locator('html')).toHaveAttribute('lang', 'en');
    await expect(page.locator('html')).toHaveClass(/\bdark\b/);
    await expect(page.getByTestId('users-readonly')).toBeVisible();
    // Коллация английского: латиница впереди кириллицы.
    await expect(page.getByTestId('user-name-4')).toHaveText('Alice Brown');
    expect(messages).toEqual([]);
  });

  test('гидратация берёт разметку сервера, а не рисует заново', async ({
    page,
    context,
    baseURL,
  }) => {
    await signIn(context, base(baseURL));
    // Клиентский вход задержан, пока разметка сервера не помечена.
    let release!: () => void;
    const released = new Promise<void>((resolve) => (release = resolve));
    await page.route(CLIENT_ENTRY, async (route) => {
      await released;
      await route.continue();
    });
    const messages = watchConsole(page);
    await page.goto('/users', { waitUntil: 'commit' });
    await page.getByTestId('users-table').waitFor({ state: 'attached' });
    expect(await page.evaluate(() => window.__app)).toBeUndefined();
    await page.evaluate(() => {
      (document.querySelector('[data-testid="users-table"]') as Element & { mark?: boolean }).mark =
        true;
    });
    release();
    await hydrated(page);
    const kept = await page.evaluate(
      () =>
        (document.querySelector('[data-testid="users-table"]') as Element & { mark?: boolean })
          .mark === true
    );
    expect(kept).toBe(true);
    expect(messages).toEqual([]);
  });
});

test.describe('тема без мигания', () => {
  /** Перезагрузить страницу без скриптов приложения: виден первый кадр — разметка и скрипт темы. */
  async function firstFrame(page: Page, url: string) {
    await page.route(CLIENT_ENTRY, (route) => route.abort());
    await page.goto(url);
    return page.evaluate(() => ({
      app: window.__app !== undefined,
      dark: document.documentElement.classList.contains('dark'),
      scheme: document.documentElement.style.colorScheme,
      background: getComputedStyle(document.body).backgroundColor,
    }));
  }

  test('выбор пользователя из cookie — тёмный первый кадр', async ({ page }) => {
    await page.goto('/');
    await hydrated(page);
    await page.getByTestId('theme-dark').click();
    await page.evaluate(() => window.__app!.settled());
    // Настройки записаны в cookie — их прочтёт сервер следующего запроса.
    const cookies = await page.context().cookies();
    const settings = cookies.find((cookie) => cookie.name === cookieName('app-demo:settings'));
    expect(JSON.parse(decodeURIComponent(settings!.value))).toMatchObject({
      data: { theme: 'dark' },
    });

    const frame = await firstFrame(page, '/');
    expect(frame).toEqual({
      app: false,
      dark: true,
      scheme: 'dark',
      background: 'rgb(17, 24, 39)',
    });
    await expect(page.getByTestId('theme-dark')).toHaveAttribute('aria-pressed', 'true');
  });

  test('«как в системе» — по теме системы до старта приложения', async ({ page }) => {
    await page.emulateMedia({ colorScheme: 'dark' });
    const frame = await firstFrame(page, '/');
    expect(frame).toMatchObject({ app: false, dark: true, background: 'rgb(17, 24, 39)' });
    await expect(page.getByTestId('theme-system')).toHaveAttribute('aria-pressed', 'true');
  });

  test('светлый выбор при тёмной системе — светлый первый кадр', async ({
    page,
    context,
    baseURL,
  }) => {
    await storeSettings(context, base(baseURL), { theme: 'light' });
    await page.emulateMedia({ colorScheme: 'dark' });
    const frame = await firstFrame(page, '/');
    expect(frame).toEqual({
      app: false,
      dark: false,
      scheme: 'light',
      background: 'rgb(255, 255, 255)',
    });
  });
});

test.describe('ответ сервера', () => {
  /** Ответ сервера без перехода по 302. */
  const get = (request: APIRequestContext, url: string, cookie?: string) =>
    request.get(url, { maxRedirects: 0, headers: cookie ? { cookie } : {} });

  const session = (login: string): string =>
    `${cookieName('app-demo:session')}=${encodeURIComponent(JSON.stringify({ login }))}`;

  test('защищённый маршрут без входа — 302 на вход с next', async ({ request }) => {
    const users = await get(request, '/users?page=2');
    expect(users.status()).toBe(302);
    expect(users.headers()['location']).toBe('/login?next=%2Fusers%3Fpage%3D2');
    const settings = await get(request, '/settings');
    expect(settings.status()).toBe(302);
    expect(settings.headers()['location']).toBe('/login?next=%2Fsettings');
  });

  test('со входом — 200; наблюдателю правка запрещена — 302 на список', async ({ request }) => {
    const users = await get(request, '/users?page=2', session('admin'));
    expect(users.status()).toBe(200);
    const html = await users.text();
    expect(html).toContain('data-testid="user-name"');
    expect(html).toContain('data-page="2"');

    const edit = await get(request, '/users/7', session('viewer'));
    expect(edit.status()).toBe(302);
    expect(edit.headers()['location']).toBe('/users');
  });

  test('неизвестный адрес — 404 со страницей «не найдено»', async ({ request }) => {
    const response = await get(request, '/no/such/page');
    expect(response.status()).toBe(404);
    expect(await response.text()).toContain('data-testid="page-not-found"');
  });

  test('снимок и скрипт темы — с nonce политики CSP', async ({ request }) => {
    const response = await get(request, '/');
    const policy = response.headers()['content-security-policy'] ?? '';
    const nonce = /'nonce-([^']+)'/.exec(policy)?.[1];
    expect(nonce).toBeTruthy();
    const html = await response.text();
    expect(html).toContain(
      `<script type="application/json" id="__REFORMER_STATE__" nonce="${nonce}">`
    );
    // nonce — base64: `+` и `/` в нём — не для регулярного выражения.
    expect(html).toContain(`<script nonce="${nonce}">(function(){`);
    expect(response.headers()['cache-control']).toBe('private, no-store');
  });
});

test.describe('после гидратации', () => {
  test('нет повторных загрузок: данные — из снимка, вход не восстанавливается заново', async ({
    page,
    context,
    baseURL,
  }) => {
    await signIn(context, base(baseURL));
    // Все значения статуса входа на корне — с первого кадра до покоя.
    await page.addInitScript(() => {
      const seen: string[] = [];
      (window as Window & { authSeen?: string[] }).authSeen = seen;
      new MutationObserver(() => {
        const status = document
          .querySelector('[data-testid="app-root"]')
          ?.getAttribute('data-auth');
        if (status && seen.at(-1) !== status) seen.push(status);
      }).observe(document, { subtree: true, childList: true, attributes: true });
    });
    const data: Request[] = [];
    page.on('request', (request) => {
      if (['fetch', 'xhr', 'document'].includes(request.resourceType())) data.push(request);
    });
    await page.goto('/users?page=2');
    await hydrated(page);
    expect(data.map((request) => request.url())).toEqual([`${base(baseURL)}/users?page=2`]);

    const after: string[] = [];
    page.on('request', (request) => after.push(request.url()));
    // Дольше задержки поддельного сервера входа: восстановление сессии при старте уже прошло бы.
    await page.waitForTimeout(800);
    await page.evaluate(() => window.__app!.settled());
    expect(after).toEqual([]);
    expect(
      await page.evaluate(() => (window as Window & { authSeen?: string[] }).authSeen)
    ).toEqual(['authenticated']);
    await expect(page.getByTestId('app-loading')).toHaveCount(0);
    await expect(page.getByTestId('users-page')).toHaveAttribute('data-page', '2');
  });

  test('вход пишет cookie сессии: перезагрузку сервер рисует уже со входом', async ({ page }) => {
    await page.goto('/users');
    await hydrated(page);
    await expect(page.getByTestId('page-login')).toBeVisible();
    await page.getByTestId('input-login').fill('admin');
    await page.getByTestId('input-password').fill('admin');
    await page.getByTestId('btn-login').click();
    await expect(page.getByTestId('app-root')).toHaveAttribute('data-route', 'users');

    const response = await page.reload();
    expect(response?.status()).toBe(200);
    expect(await response?.text()).toContain('data-testid="user-name"');
    await hydrated(page);
    await expect(page.getByTestId('user-name')).toContainText('Ada');
  });
});
