/**
 * Сценарии приложения демо в Node: те же, что e2e проходит на хостах React, Vue и Angular, но на
 * уровне состояния — история и хранилище в памяти.
 */
import { describe, expect, it, vi } from 'vitest';
import { readSnapshot, serializeSnapshot } from '@reformer/core/app';
import {
  DemoAuthError,
  deleteUser,
  demoLocaleLoader,
  editUser,
  findUser,
  login,
  logout,
  memoryStorage,
  readStoredSettings,
  setSearch,
  setSettings,
  userTarget,
  usersTarget,
} from '../src';
import { makeApp, names, notices, signedIn } from './support';

const admin = { login: 'admin', password: 'admin' };
const viewer = { login: 'viewer', password: 'viewer' };

describe('вход и защита маршрутов', () => {
  it('защищённый маршрут уводит на вход с next, вход возвращает обратно', async () => {
    const { app } = makeApp('/users?page=2');
    await app.settled();
    expect(app.router.pathname.value).toBe('/login');
    expect(app.router.query.value.next).toBe('/users?page=2');
    expect(app.auth.status.value).toBe('anonymous');

    expect(await login(app, admin)).toBe(true);
    expect(app.router.pathname.value).toBe('/users');
    expect(app.model.filters.page).toBe(1);
    expect(app.model.profile).toEqual({ login: 'admin', name: 'Ada', role: 'admin' });
    expect(app.auth.user.value?.role).toBe('admin');
    expect(notices(app)).toEqual(['Здравствуйте, Ada!']);
  });

  it('неверный пароль: отказ в auth.error, адрес прежний', async () => {
    const { app } = makeApp('/login');
    await app.settled();
    expect(await login(app, { login: 'admin', password: 'нет' })).toBe(false);
    expect(await login(app, { login: 'constructor', password: '' })).toBe(false);
    expect(app.auth.error.value).toBeInstanceOf(DemoAuthError);
    expect(app.auth.status.value).toBe('anonymous');
    expect(app.router.pathname.value).toBe('/login');
  });

  it('вход, прерванный выходом, ничего не открывает', async () => {
    const { app } = makeApp('/login');
    await app.settled();
    const pending = login(app, admin);
    void app.auth.logout();
    expect(await pending).toBe(false);
    expect(app.router.pathname.value).toBe('/login');
    expect(notices(app)).toEqual([]);
  });

  it('вход без next ведёт к списку пользователей', async () => {
    const { app } = makeApp('/login');
    await app.settled();
    await login(app, viewer);
    expect(app.router.pathname.value).toBe('/users');
  });

  it('выход с защищённой страницы уводит на вход и забывает шаги отмены', async () => {
    const { app } = makeApp('/users', { storage: signedIn() });
    await app.settled();
    expect(app.auth.status.value).toBe('authenticated');
    editUser(app, 1, { name: 'Иван Первый' });
    expect(app.edits.canUndo.value).toBe(true);

    await logout(app);
    await app.settled();
    expect(app.edits.canUndo.value).toBe(false);
    expect(app.model.profile).toBeNull();
    expect(app.router.pathname.value).toBe('/login');
    expect(app.router.query.value.next).toBe('/users');
    expect(notices(app)).toContain('Вы вышли');
  });

  it('сессия «сервера» в хранилище: вход переживает перезагрузку, выход её стирает', async () => {
    const storage = memoryStorage();
    const first = makeApp('/login', { storage }).app;
    await first.settled();
    await login(first, admin);
    expect(storage.get('app-demo:session')).toEqual({ login: 'admin' });
    first.dispose();

    const second = makeApp('/users', { storage }).app;
    expect(second.auth.status.value).toBe('restoring');
    await second.settled();
    expect(second.auth.status.value).toBe('authenticated');
    expect(second.router.pathname.value).toBe('/users');

    await logout(second);
    expect(storage.get('app-demo:session')).toBeUndefined();
    second.dispose();

    const third = makeApp('/', { storage }).app;
    await third.settled();
    expect(third.auth.status.value).toBe('anonymous');
  });

  it('выход в одной вкладке разлогинивает другую', async () => {
    const channel = `app-demo.test.${Math.random()}`;
    const one = makeApp('/users', { storage: signedIn(), authChannel: channel }).app;
    const two = makeApp('/users', { storage: signedIn(), authChannel: channel }).app;
    await Promise.all([one.settled(), two.settled()]);
    expect(two.auth.status.value).toBe('authenticated');

    await logout(one);
    await vi.waitFor(() => expect(two.auth.status.value).toBe('anonymous'));
    await two.settled();
    expect(two.router.pathname.value).toBe('/login');
  });
});

describe('права ролей', () => {
  it('наблюдатель не удаляет и не правит, страница правки для него закрыта', async () => {
    const { app } = makeApp('/users', { storage: signedIn('viewer') });
    await app.settled();
    expect(app.permissions.can('read', 'User')).toBe(true);
    expect(app.permissions.can('delete', 'User')).toBe(false);
    expect(deleteUser(app, 1)).toBe(false);
    expect(editUser(app, 1, { name: 'Чужая правка' })).toBe(false);
    expect(app.model.users.length).toBe(13);
    expect(findUser(app, 1)?.name).toBe('Иван Петров');

    expect(await app.router.navigate({ name: 'user', params: { id: 1 } })).toBe('redirected');
    expect(app.router.pathname.value).toBe('/users');
  });

  it('администратор удаляет и правит', async () => {
    const { app } = makeApp('/users', { storage: signedIn() });
    await app.settled();
    expect(app.permissions.can('delete', 'User')).toBe(true);
    expect(await app.router.navigate({ name: 'user', params: { id: 2 } })).toBe('ok');
    expect(app.router.match.value?.params.id).toBe('2');
    expect(deleteUser(app, '3')).toBe(true);
    expect(app.model.users.length).toBe(12);
    expect(findUser(app, 3)).toBeUndefined();
    expect(notices(app)).toContain('Пользователь Борис Орлов удалён');
    expect(deleteUser(app, 3)).toBe(false);
    expect(editUser(app, 3, { name: 'Нет такого' })).toBe(false);
  });

  it('без входа прав нет', async () => {
    const { app } = makeApp('/');
    await app.settled();
    expect(app.router.match.value?.name).toBe('home');
    expect(app.permissions.can('read', 'User')).toBe(false);
  });
});

describe('язык', () => {
  it('уведомление и таблица переводятся при смене языка', async () => {
    const { app } = makeApp('/login');
    await app.settled();
    await login(app, admin);
    expect(notices(app)).toEqual(['Здравствуйте, Ada!']);
    // Коллация русского: кириллица раньше латиницы, регистр порядок не ломает.
    expect(names(app)).toEqual([
      'анна Смирнова',
      'Борис Орлов',
      'вера Козлова',
      'Глеб Морозов',
      'Дарья Волкова',
    ]);

    await app.language.set('en');
    expect(app.model.settings.lang).toBe('en');
    expect(notices(app)).toEqual(['Welcome, Ada!']);
    expect(app.language.t('users.title')).toBe('Users');
    expect(names(app)).toEqual([
      'Alice Brown',
      'Ärla Lind',
      'Bob Stone',
      'Carl Jensen',
      'Emma Klein',
    ]);
  });

  it('источники хоста — ниже словарей демо', async () => {
    const { app } = makeApp('/', {
      locales: [() => ({ 'kit.close': 'Закрыть кит', 'app.title': 'Перекрыто хостом' })],
    });
    await app.settled();
    expect(app.language.t('kit.close')).toBe('Закрыть кит');
    expect(app.language.t('app.title')).toBe('Демо приложения');
  });
});

describe('отмена правок', () => {
  it('правка строки — один шаг: undo и redo', async () => {
    const { app } = makeApp('/users', { storage: signedIn() });
    await app.settled();
    expect(editUser(app, 1, { name: 'Аарон Петров', city: 'Тула' })).toBe(true);
    expect(findUser(app, 1)).toMatchObject({ name: 'Аарон Петров', city: 'Тула' });
    expect(notices(app)).toContain('Изменения сохранены: Аарон Петров');
    expect(names(app)[0]).toBe('Аарон Петров');
    expect(app.edits.depth.value).toBe(1);

    expect(app.edits.undo()).toBe(true);
    expect(findUser(app, 1)).toMatchObject({ name: 'Иван Петров', city: 'Москва' });
    expect(app.edits.canRedo.value).toBe(true);
    expect(app.edits.redo()).toBe(true);
    expect(findUser(app, 1)?.name).toBe('Аарон Петров');
  });

  it('удаление отменяется: строка возвращается на место', async () => {
    const { app } = makeApp('/users', { storage: signedIn() });
    await app.settled();
    deleteUser(app, 2);
    await Promise.resolve();
    editUser(app, 4, { email: 'alice@example.org' });
    expect(app.edits.depth.value).toBe(2);
    app.edits.undo();
    app.edits.undo();
    expect(app.model.users.toArray().map((user) => user.id)).toEqual([
      1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13,
    ]);
    expect(findUser(app, 4)?.email).toBe('alice@example.com');
    expect(app.edits.undo()).toBe(false);
  });

  it('правка без новых значений — без шага отмены и без уведомления', async () => {
    const { app } = makeApp('/users', { storage: signedIn() });
    await app.settled();
    const before = notices(app).length;
    expect(editUser(app, 1, {})).toBe(true);
    expect(editUser(app, 1, { name: 'Иван Петров', city: 'Москва', email: undefined })).toBe(true);
    expect(app.edits.depth.value).toBe(0);
    expect(notices(app)).toHaveLength(before);

    expect(editUser(app, 1, { name: 'Иван Петров', city: 'Тула' })).toBe(true);
    expect(app.edits.depth.value).toBe(1);
    expect(notices(app)).toContain('Изменения сохранены: Иван Петров');
    app.edits.undo();
    expect(findUser(app, 1)).toMatchObject({ name: 'Иван Петров', city: 'Москва' });
  });

  it('выход в другой вкладке, затем вход наблюдателем: шагов администратора нет', async () => {
    const channel = `app-demo.test.${Math.random()}`;
    const one = makeApp('/users', { storage: signedIn(), authChannel: channel }).app;
    const two = makeApp('/users', { storage: signedIn(), authChannel: channel }).app;
    await Promise.all([one.settled(), two.settled()]);
    expect(deleteUser(two, 2)).toBe(true);
    expect(two.edits.depth.value).toBe(1);

    await logout(one);
    await vi.waitFor(() => expect(two.auth.status.value).toBe('anonymous'));
    expect(two.edits.canUndo.value).toBe(false);

    await two.settled();
    expect(await login(two, viewer)).toBe(true);
    expect(two.permissions.can('delete', 'User')).toBe(false);
    expect(two.edits.canUndo.value).toBe(false);
    expect(two.edits.undo()).toBe(false);
    expect(findUser(two, 2)).toBeUndefined();
  });

  it('шаги забывает любой выход и вход другого, но не новый объект того же пользователя', async () => {
    const { app } = makeApp('/users', { storage: signedIn() });
    await app.settled();
    editUser(app, 1, { city: 'Тула' });
    // Обновление сессии пишет новый объект того же пользователя: ключ владельца — имя для входа.
    app.model.profile = { login: 'admin', name: 'Ada', role: 'admin' };
    expect(app.edits.depth.value).toBe(1);

    await app.auth.logout();
    expect(app.edits.depth.value).toBe(0);

    await login(app, admin);
    editUser(app, 1, { city: 'Омск' });
    app.edits.undo();
    expect(app.edits.canRedo.value).toBe(true);
    await login(app, viewer);
    expect(app.edits.canRedo.value).toBe(false);
    expect(app.edits.redo()).toBe(false);
    expect(findUser(app, 1)?.city).toBe('Тула');
  });
});

describe('страница и поиск в адресе', () => {
  it('?page=2 — вторая страница; «вперёд» пишет адрес, «назад» его возвращает', async () => {
    const { app, history } = makeApp('/users?page=2', { storage: signedIn() });
    await app.settled();
    expect(app.model.filters.page).toBe(1);
    expect(app.users.pageIndex.value).toBe(1);
    expect(app.users.pageCount.value).toBe(3);

    app.users.nextPage();
    await app.settled();
    expect(history.location().search).toBe('?page=3');
    expect(app.users.pageIndex.value).toBe(2);

    history.go(-1);
    await app.settled();
    expect(app.model.filters.page).toBe(1);
    expect(app.users.pageIndex.value).toBe(1);

    app.users.prevPage();
    await app.settled();
    expect(history.location().search).toBe('');
  });

  it('поиск — в адресе и в фильтре таблицы, сбрасывает страницу', async () => {
    const { app, history } = makeApp('/users?page=3', { storage: signedIn() });
    await app.settled();
    setSearch(app, 'ор');
    await app.settled();
    expect(app.users.pageIndex.value).toBe(0);
    expect(history.location().search).toBe('?q=%D0%BE%D1%80');
    expect(names(app)).toEqual(['Борис Орлов', 'Глеб Морозов']);
  });

  it('цели ссылок помнят страницу и поиск списка', async () => {
    // «о» — у шести имён: две страницы, вторая есть.
    const { app } = makeApp('/users?page=2&q=%D0%BE', { storage: signedIn() });
    await app.settled();
    expect(app.router.href(userTarget(app, 4))).toBe('/users/4?page=2&q=%D0%BE');
    expect(app.router.href(usersTarget(app))).toBe('/users?page=2&q=%D0%BE');
  });

  it('неразобранная страница в адресе — первая', async () => {
    const { app } = makeApp('/users?page=0', { storage: signedIn() });
    await app.settled();
    expect(app.model.filters.page).toBe(0);
  });
});

describe('настройки', () => {
  it('тема и язык переживают перезагрузку', async () => {
    const storage = memoryStorage();
    const first = makeApp('/', { storage }).app;
    await first.settled();
    setSettings(first, { theme: 'dark', lang: 'en' });
    await first.settled();
    expect(first.language.code.value).toBe('en');
    expect(readStoredSettings(storage)).toEqual({ theme: 'dark', lang: 'en' });
    first.dispose();

    const second = makeApp('/', { storage }).app;
    await second.settled();
    expect(second.model.settings).toEqual({ theme: 'dark', lang: 'en' });
    expect(second.theme.resolved.value).toBe('dark');
    expect(second.language.code.value).toBe('en');
  });

  it('настройки на сборке — разметка сервера сразу в теме пользователя', () => {
    const { app } = makeApp('/', { settings: { theme: 'dark' }, env: { ssr: true } });
    expect(app.theme.resolved.value).toBe('dark');
    expect(app.model.settings.lang).toBe('ru');
  });
});

describe('сервер и гидратация', () => {
  it('без входа сервер отвечает переходом на вход', async () => {
    const { app } = makeApp('/users', { env: { ssr: true } });
    await app.settled({ timeout: 1000 });
    expect(app.router.redirect.value).toBe('/login?next=%2Fusers');
  });

  it('вход из cookie: снимок несёт профиль, клиент гидратируется без повторного входа', async () => {
    const server = makeApp('/users?page=2', { env: { ssr: true }, storage: signedIn() }).app;
    await server.settled({ timeout: 1000 });
    expect(server.router.redirect.value).toBeNull();
    expect(server.users.pageIndex.value).toBe(1);
    const html = serializeSnapshot(server.snapshot({ for: 'ssr' }));
    const snapshot = server.snapshot({ for: 'ssr' });
    expect(html).toContain('application/json');
    expect(JSON.stringify(snapshot)).not.toContain('demo-token');

    const client = makeApp('/users?page=2', { initialState: snapshot, storage: signedIn() }).app;
    expect(client.inspect().status).toBe('idle');
    expect(client.model.profile?.login).toBe('admin');
    expect(client.auth.status.value).toBe('authenticated');
    expect(client.users.pageIndex.value).toBe(1);
    const stop = client.start();
    await client.settled();
    expect(client.auth.status.value).toBe('authenticated');
    expect(client.auth.session.value).not.toBeNull();
    stop();
    // Без DOM снимок со страницы не читается.
    expect(readSnapshot()).toBeUndefined();
  });

  it('словарь загружен до сборки клиента — первый рендер на языке и в порядке сервера', async () => {
    const server = makeApp('/users', {
      env: { ssr: true },
      storage: signedIn(),
      settings: { lang: 'en' },
    }).app;
    await server.settled({ timeout: 1000 });
    const snapshot = server.snapshot({ for: 'ssr' });

    // Без загрузчика словарь клиент грузит только при старте: до него — ключи и чужая коллация.
    const cold = makeApp('/users', { initialState: snapshot, storage: signedIn() }).app;
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    expect(cold.language.t('users.title')).toBe('users.title');
    expect(warn).toHaveBeenCalled();
    warn.mockRestore();

    const load = demoLocaleLoader();
    await load.preload(server.language.code.value);
    const client = makeApp('/users', { initialState: snapshot, storage: signedIn(), load }).app;
    expect(client.inspect().status).toBe('idle');
    expect(client.language.t('users.title')).toBe(server.language.t('users.title'));
    expect(client.language.t('users.title')).toBe('Users');
    expect(names(client)).toEqual(names(server));
  });

  it('загрузчик со своими источниками — словари демо поверх них', async () => {
    const load = demoLocaleLoader([() => ({ 'kit.close': 'Close', 'app.title': 'Host title' })]);
    const locale = await load.preload('en');
    expect(locale.messages['kit.close']).toBe('Close');
    expect(locale.messages['app.title']).toBe('App demo');
  });
});

describe('окружение', () => {
  it('devtools без расширения ничего не делает; свои плагины подключаются', async () => {
    const seen: string[] = [];
    const { app } = makeApp('/', {
      devtools: true,
      plugins: [{ name: 'log', setup: (_, on) => on((event) => void seen.push(event.type)) }],
    });
    await app.settled();
    app.theme.toggle();
    expect(seen).toContain('command');
  });

  it('по умолчанию — без хранилища и с каналом вкладок', async () => {
    const { app } = makeApp('/', { storage: undefined, authChannel: undefined });
    await app.settled();
    expect(await login(app, admin)).toBe(true);
    await logout(app);
    expect(app.auth.status.value).toBe('anonymous');
  });
});
