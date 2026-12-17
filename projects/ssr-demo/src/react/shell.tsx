/**
 * Вид демо на React: шапка, страница маршрута и уведомления. Состояние — лица уровней приложения
 * (`useLevel`), действия — сценарии `app-demo`. Один и тот же код рисует страницу на сервере
 * (`renderToPipeableStream`) и гидратирует её на клиенте (`hydrateRoot`): до старта приложения
 * значения сигналов равны серверным, поэтому разметки совпадают.
 *
 * testid — по разделу «Приложение» DOM-контракта cross-framework-e2e.
 */
import { useState, type FormEvent, type MouseEvent, type ReactNode } from 'react';
import { useApp, useLevel, useSignalSnapshot } from '@reformer/core/react';
import type { RouteTarget } from '@reformer/core/router';
import type { ThemePreference } from '@reformer/core/theme';
import {
  DEMO_LANGUAGES,
  USER_SUBJECT,
  deleteUser,
  editUser,
  findUser,
  login,
  logout,
  setSearch,
  setSettings,
  userTarget,
  usersTarget,
  type DemoRouteName,
  type DemoUserPatch,
} from 'app-demo';

const THEMES: readonly ThemePreference[] = ['light', 'dark', 'system'];

/** Приложение целиком: корень с маршрутом и статусом входа. */
export function Shell(): ReactNode {
  const app = useApp();
  const { match } = useLevel(app.router);
  const auth = useLevel(app.auth);
  const { t } = useLevel(app.language);
  // Пока вход не известен, защищённую страницу не рисуем: защита решит, пускать ли на неё.
  const waiting =
    auth.status === 'restoring' || (match?.route.meta?.auth === true && !auth.isAuthenticated);
  return (
    <div data-testid="app-root" data-route={match?.name ?? 'not-found'} data-auth={auth.status}>
      <Header />
      <main>{waiting ? <p data-testid="app-loading">{t('app.loading')}</p> : <RoutePage />}</main>
      <Notices />
    </div>
  );
}

/** Ссылка маршрута: `href` с базой, обычный клик — переход маршрутизатора без перезагрузки. */
function RouteLink(props: {
  to: RouteTarget<DemoRouteName>;
  exact?: boolean;
  testId: string;
  children: ReactNode;
}): ReactNode {
  const app = useApp();
  const router = useLevel(app.router);
  const navigate = (event: MouseEvent<HTMLAnchorElement>): void => {
    if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) {
      return;
    }
    event.preventDefault();
    void app.router.navigate(props.to);
  };
  return (
    <a
      href={router.href(props.to)}
      data-testid={props.testId}
      aria-current={router.isActive(props.to, { exact: props.exact }) ? 'page' : undefined}
      onClick={navigate}
    >
      {props.children}
    </a>
  );
}

function Header(): ReactNode {
  const app = useApp();
  const { user } = useLevel(app.auth);
  const language = useLevel(app.language);
  const theme = useLevel(app.theme);
  const { t } = language;
  return (
    <header className="header">
      <strong>{t('app.title')}</strong>
      <nav>
        <RouteLink to={{ name: 'home' }} exact testId="nav-home">
          {t('nav.home')}
        </RouteLink>
        <RouteLink to={{ name: 'users' }} testId="nav-users">
          {t('nav.users')}
        </RouteLink>
        <RouteLink to={{ name: 'settings' }} testId="nav-settings">
          {t('nav.settings')}
        </RouteLink>
      </nav>
      <div className="group end">
        <div className="group" role="group" aria-label={t('settings.language')}>
          {DEMO_LANGUAGES.map((code) => (
            <button
              key={code}
              type="button"
              aria-pressed={language.lang === code}
              data-testid={`language-${code}`}
              onClick={() => void language.set(code)}
            >
              {code.toUpperCase()}
            </button>
          ))}
        </div>
        <div className="group" role="group" aria-label={t('settings.theme')}>
          {THEMES.map((value) => (
            <button
              key={value}
              type="button"
              aria-pressed={theme.preference === value}
              data-testid={`theme-${value}`}
              onClick={() => theme.set(value)}
            >
              {t(`theme.${value}`)}
            </button>
          ))}
        </div>
        {user ? (
          <>
            <span data-testid="user-name">{`${user.name} (${t(`role.${user.role}`)})`}</span>
            <button type="button" data-testid="btn-logout" onClick={() => void logout(app)}>
              {t('auth.logout')}
            </button>
          </>
        ) : (
          <RouteLink to={{ name: 'login' }} testId="nav-login">
            {t('nav.login')}
          </RouteLink>
        )}
      </div>
    </header>
  );
}

/** Страница текущего маршрута. */
function RoutePage(): ReactNode {
  const app = useApp();
  const { match } = useLevel(app.router);
  switch (match?.name) {
    case 'home':
      return <HomePage />;
    case 'login':
      return <LoginPage />;
    case 'users':
      return <UsersPage />;
    case 'user':
      return <UserPage key={match.params.id} id={match.params.id} />;
    case 'settings':
      return <SettingsPage />;
    default:
      return <NotFoundPage />;
  }
}

function HomePage(): ReactNode {
  const app = useApp();
  const { user } = useLevel(app.auth);
  const { t } = useLevel(app.language);
  return (
    <section data-testid="page-home">
      <h1>{t('home.title')}</h1>
      <p className="muted">{t('home.text')}</p>
      <p data-testid="home-status">
        {user ? t('home.signedIn', { name: user.name }) : t('home.guest')}
      </p>
    </section>
  );
}

function LoginPage(): ReactNode {
  const app = useApp();
  const auth = useLevel(app.auth);
  const { t } = useLevel(app.language);
  const [credentials, setCredentials] = useState({ login: '', password: '' });
  if (auth.user) {
    return (
      <section data-testid="page-login">
        <h1>{t('login.title')}</h1>
        <p data-testid="login-already">{t('login.already', { name: auth.user.name })}</p>
        <RouteLink to={{ name: 'users' }} testId="login-continue">
          {t('nav.users')}
        </RouteLink>
      </section>
    );
  }
  const submit = (event: FormEvent): void => {
    event.preventDefault();
    void login(app, credentials);
  };
  return (
    <section data-testid="page-login">
      <h1>{t('login.title')}</h1>
      <form data-testid="login-form" noValidate onSubmit={submit}>
        <label>
          {t('login.login')}
          <input
            data-testid="input-login"
            autoComplete="username"
            value={credentials.login}
            onChange={(event) => setCredentials({ ...credentials, login: event.target.value })}
          />
        </label>
        <label>
          {t('login.password')}
          <input
            type="password"
            data-testid="input-password"
            autoComplete="current-password"
            value={credentials.password}
            onChange={(event) => setCredentials({ ...credentials, password: event.target.value })}
          />
        </label>
        {auth.error ? (
          <p role="alert" data-testid="login-error" className="error">
            {t('login.failed')}
          </p>
        ) : null}
        <button type="submit" data-testid="btn-login" disabled={auth.pending}>
          {t('login.submit')}
        </button>
      </form>
      <p className="muted">{t('login.hint')}</p>
    </section>
  );
}

function UsersPage(): ReactNode {
  const app = useApp();
  const { t } = useLevel(app.language);
  const table = useLevel(app.users);
  const edits = useLevel(app.edits);
  const permissions = useLevel(app.permissions);
  const query = useSignalSnapshot(app.model.$.filters.q);
  const canEdit = permissions.can('update', USER_SUBJECT);
  const canDelete = permissions.can('delete', USER_SUBJECT);
  const page = table.pageIndex + 1;
  return (
    <section data-testid="page-users">
      <h1>{t('users.title')}</h1>
      <div className="row">
        <input
          type="search"
          data-testid="users-search"
          placeholder={t('users.search')}
          aria-label={t('users.search')}
          value={query}
          onChange={(event) => setSearch(app, event.target.value)}
        />
        {canEdit ? (
          <>
            <button
              type="button"
              data-testid="btn-undo"
              disabled={!edits.canUndo}
              onClick={() => edits.undo()}
            >
              {t('users.undo')}
            </button>
            <button
              type="button"
              data-testid="btn-redo"
              disabled={!edits.canRedo}
              onClick={() => edits.redo()}
            >
              {t('users.redo')}
            </button>
          </>
        ) : (
          <span data-testid="users-readonly" className="muted">
            {t('users.readonly')}
          </span>
        )}
      </div>
      <table data-testid="users-table">
        <thead>
          <tr>
            <th>{t('users.col.name')}</th>
            <th>{t('users.col.email')}</th>
            <th>{t('users.col.city')}</th>
            <th>{t('users.col.actions')}</th>
          </tr>
        </thead>
        <tbody>
          {table.rows.map(({ key, value: user }) => (
            <tr key={key} data-testid={`user-row-${user.id}`} data-user-id={user.id}>
              <td data-testid={`user-name-${user.id}`}>{user.name}</td>
              <td>{user.email}</td>
              <td>{user.city}</td>
              <td className="row">
                {canEdit ? (
                  <RouteLink to={userTarget(app, user.id)} testId={`user-edit-${user.id}`}>
                    {t('users.edit')}
                  </RouteLink>
                ) : null}
                {canDelete ? (
                  <button
                    type="button"
                    data-testid={`user-delete-${user.id}`}
                    onClick={() => deleteUser(app, user.id)}
                  >
                    {t('users.delete')}
                  </button>
                ) : null}
              </td>
            </tr>
          ))}
          {table.rows.length === 0 ? (
            <tr>
              <td colSpan={4} data-testid="users-empty" className="muted">
                {t('users.empty')}
              </td>
            </tr>
          ) : null}
        </tbody>
      </table>
      <div className="row">
        <button
          type="button"
          data-testid="users-prev"
          disabled={table.pageIndex === 0}
          onClick={() => app.users.prevPage()}
        >
          {t('users.prev')}
        </button>
        <span data-testid="users-page" data-page={page} data-page-count={table.pageCount}>
          {t('users.page', { page, count: table.pageCount })}
        </span>
        <button
          type="button"
          data-testid="users-next"
          disabled={table.pageIndex >= table.pageCount - 1}
          onClick={() => app.users.nextPage()}
        >
          {t('users.next')}
        </button>
      </div>
    </section>
  );
}

function UserPage({ id }: { id: string }): ReactNode {
  const app = useApp();
  const { t } = useLevel(app.language);
  // Форма правит черновик, а не модель: сохранение — один шаг отмены.
  const [user] = useState(() => findUser(app, id));
  const [draft, setDraft] = useState<Required<DemoUserPatch>>(() => ({
    name: user?.name ?? '',
    email: user?.email ?? '',
    city: user?.city ?? '',
  }));
  if (!user) {
    return (
      <section data-testid="page-user">
        <h1>{t('user.title')}</h1>
        <p data-testid="user-missing">{t('user.missing')}</p>
      </section>
    );
  }
  const save = (event: FormEvent): void => {
    event.preventDefault();
    if (editUser(app, id, draft)) void app.router.navigate(usersTarget(app));
  };
  return (
    <section data-testid="page-user">
      <h1>
        {t('user.title')}: {user.name}
      </h1>
      <form data-testid="user-form" noValidate onSubmit={save}>
        {(['name', 'email', 'city'] as const).map((name) => (
          <label key={name}>
            {t(`user.${name}`)}
            <input
              data-testid={`input-${name}`}
              value={draft[name]}
              onChange={(event) => setDraft({ ...draft, [name]: event.target.value })}
            />
          </label>
        ))}
        <div className="row">
          <button type="submit" data-testid="btn-save" disabled={draft.name.trim() === ''}>
            {t('user.save')}
          </button>
          <RouteLink to={usersTarget(app)} testId="btn-cancel">
            {t('user.cancel')}
          </RouteLink>
        </div>
      </form>
    </section>
  );
}

/** Настройки — форма над полями модели: тема и язык следуют за полями сами. */
function SettingsPage(): ReactNode {
  const app = useApp();
  const { t } = useLevel(app.language);
  const settings = useSignalSnapshot(app.model.$.settings);
  return (
    <section data-testid="page-settings">
      <h1>{t('settings.title')}</h1>
      <fieldset>
        <legend>{t('settings.theme')}</legend>
        {THEMES.map((value) => (
          <label key={value}>
            <input
              type="radio"
              name="theme"
              value={value}
              data-testid={`settings-theme-${value}`}
              checked={settings.theme === value}
              onChange={() => setSettings(app, { theme: value })}
            />
            {t(`theme.${value}`)}
          </label>
        ))}
      </fieldset>
      <fieldset>
        <legend>{t('settings.language')}</legend>
        {DEMO_LANGUAGES.map((code) => (
          <label key={code}>
            <input
              type="radio"
              name="language"
              value={code}
              data-testid={`settings-language-${code}`}
              checked={settings.lang === code}
              onChange={() => setSettings(app, { lang: code })}
            />
            {t(`language.${code}`)}
          </label>
        ))}
      </fieldset>
    </section>
  );
}

function NotFoundPage(): ReactNode {
  const app = useApp();
  const { t } = useLevel(app.language);
  return (
    <section data-testid="page-not-found">
      <h1>{t('notFound.title')}</h1>
      <RouteLink to={{ name: 'home' }} testId="not-found-home">
        {t('nav.home')}
      </RouteLink>
    </section>
  );
}

/** Уведомления: текст — на языке приложения, курсор над списком останавливает таймеры. */
function Notices(): ReactNode {
  const app = useApp();
  const notifications = useLevel(app.notifications);
  const { t } = useLevel(app.language);
  return (
    <ol
      data-testid="notifications"
      aria-live="polite"
      aria-label={t('notices.label')}
      className="notices"
      onMouseEnter={() => notifications.pause()}
      onMouseLeave={() => notifications.resume()}
    >
      {notifications.items.map((notice) => (
        <li key={notice.id} data-testid="notice" data-kind={notice.kind}>
          <span data-testid="notice-text">{notice.text}</span>
          <button
            type="button"
            data-testid="notice-dismiss"
            aria-label={t('notice.dismiss')}
            onClick={() => notifications.dismiss(notice.id)}
          >
            ×
          </button>
        </li>
      ))}
    </ol>
  );
}
