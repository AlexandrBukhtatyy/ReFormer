/**
 * Страницы демо приложения. Какую рисовать, решает `match` маршрутизатора; что на ней можно
 * делать — права уровня прав; действия — сценарии `app-demo`.
 */
import { useState, type ChangeEvent, type FormEvent, type ReactNode } from 'react';
import { useApp, useLevel, useSignalSnapshot } from '@reformer/core/react';
import type { ThemePreference } from '@reformer/core/theme';
import { Button } from '@reformer/ui-kit';
import {
  DEMO_LANGUAGES,
  USER_SUBJECT,
  deleteUser,
  editUser,
  findUser,
  login,
  setSearch,
  setSettings,
  userTarget,
  usersTarget,
  type DemoUserPatch,
} from 'app-demo';
import { RouteLink } from './link';

const THEMES: readonly ThemePreference[] = ['light', 'dark', 'system'];

const INPUT_CLASS =
  'h-9 w-full rounded-md border border-input bg-transparent px-3 py-1 text-sm shadow-xs outline-none focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50 dark:bg-input/30';

/** Страница текущего маршрута. */
export function RoutePage(): ReactNode {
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
      // Новый пользователь — новая форма правки.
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
    <section data-testid="page-home" className="flex flex-col gap-3">
      <h1 className="text-2xl font-semibold">{t('home.title')}</h1>
      <p className="text-muted-foreground">{t('home.text')}</p>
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
      <section data-testid="page-login" className="flex flex-col gap-3">
        <h1 className="text-2xl font-semibold">{t('login.title')}</h1>
        <p data-testid="login-already">{t('login.already', { name: auth.user.name })}</p>
        <RouteLink to={{ name: 'users' }} testId="login-continue">
          {t('nav.users')}
        </RouteLink>
      </section>
    );
  }

  const field =
    (name: 'login' | 'password') =>
    (event: ChangeEvent<HTMLInputElement>): void =>
      setCredentials((current) => ({ ...current, [name]: event.target.value }));
  const submit = (event: FormEvent) => {
    event.preventDefault();
    void login(app, credentials);
  };

  return (
    <section data-testid="page-login" className="flex max-w-sm flex-col gap-4">
      <h1 className="text-2xl font-semibold">{t('login.title')}</h1>
      <form data-testid="login-form" noValidate onSubmit={submit} className="flex flex-col gap-3">
        <label className="flex flex-col gap-1 text-sm">
          {t('login.login')}
          <input
            data-testid="input-login"
            className={INPUT_CLASS}
            autoComplete="username"
            value={credentials.login}
            onChange={field('login')}
          />
        </label>
        <label className="flex flex-col gap-1 text-sm">
          {t('login.password')}
          <input
            type="password"
            data-testid="input-password"
            className={INPUT_CLASS}
            autoComplete="current-password"
            value={credentials.password}
            onChange={field('password')}
          />
        </label>
        {auth.error ? (
          <p role="alert" data-testid="login-error" className="text-sm text-destructive">
            {t('login.failed')}
          </p>
        ) : null}
        <Button type="submit" data-testid="btn-login" disabled={auth.pending}>
          {t('login.submit')}
        </Button>
      </form>
      <p className="text-sm text-muted-foreground">{t('login.hint')}</p>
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
    <section data-testid="page-users" className="flex flex-col gap-4">
      <h1 className="text-2xl font-semibold">{t('users.title')}</h1>
      <div className="flex flex-wrap items-center gap-2">
        <input
          type="search"
          data-testid="users-search"
          className={`${INPUT_CLASS} max-w-xs`}
          placeholder={t('users.search')}
          aria-label={t('users.search')}
          value={query}
          onChange={(event) => setSearch(app, event.target.value)}
        />
        {/* Отмена правит справочник: без права правки её нет, как и удаления. */}
        {canEdit ? (
          <div className="ml-auto flex gap-2">
            <Button
              variant="outline"
              size="sm"
              data-testid="btn-undo"
              disabled={!edits.canUndo}
              onClick={() => edits.undo()}
            >
              {t('users.undo')}
            </Button>
            <Button
              variant="outline"
              size="sm"
              data-testid="btn-redo"
              disabled={!edits.canRedo}
              onClick={() => edits.redo()}
            >
              {t('users.redo')}
            </Button>
          </div>
        ) : null}
      </div>
      {canEdit ? null : (
        <p data-testid="users-readonly" className="text-sm text-muted-foreground">
          {t('users.readonly')}
        </p>
      )}
      <table data-testid="users-table" className="w-full text-left text-sm">
        <thead className="border-b">
          <tr>
            <SortHeader column="name" label={t('users.col.name')} />
            <th className="py-2 pr-4">{t('users.col.email')}</th>
            <SortHeader column="city" label={t('users.col.city')} />
            <th className="py-2">{t('users.col.actions')}</th>
          </tr>
        </thead>
        <tbody>
          {table.rows.map(({ key, value: user }) => (
            <tr
              key={key}
              data-testid={`user-row-${user.id}`}
              data-user-id={user.id}
              className="border-b last:border-0"
            >
              <td data-testid={`user-name-${user.id}`} className="py-2 pr-4">
                {user.name}
              </td>
              <td className="py-2 pr-4">{user.email}</td>
              <td className="py-2 pr-4">{user.city}</td>
              <td className="flex gap-3 py-2">
                {canEdit ? (
                  <RouteLink to={userTarget(app, user.id)} testId={`user-edit-${user.id}`}>
                    {t('users.edit')}
                  </RouteLink>
                ) : null}
                {canDelete ? (
                  <button
                    type="button"
                    data-testid={`user-delete-${user.id}`}
                    className="text-destructive underline-offset-4 hover:underline"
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
              <td colSpan={4} data-testid="users-empty" className="py-4 text-muted-foreground">
                {t('users.empty')}
              </td>
            </tr>
          ) : null}
        </tbody>
      </table>
      <div className="flex items-center gap-3">
        <Button
          variant="outline"
          size="sm"
          data-testid="users-prev"
          disabled={table.pageIndex === 0}
          onClick={() => app.users.prevPage()}
        >
          {t('users.prev')}
        </Button>
        <span
          data-testid="users-page"
          data-page={page}
          data-page-count={table.pageCount}
          className="text-sm"
        >
          {t('users.page', { page, count: table.pageCount })}
        </span>
        <Button
          variant="outline"
          size="sm"
          data-testid="users-next"
          disabled={table.pageIndex >= table.pageCount - 1}
          onClick={() => app.users.nextPage()}
        >
          {t('users.next')}
        </Button>
      </div>
    </section>
  );
}

/** Заголовок колонки с сортировкой: цикл «по возрастанию → по убыванию → без сортировки». */
function SortHeader({ column, label }: { column: 'name' | 'city'; label: string }): ReactNode {
  const app = useApp();
  const face = app.users.columns[column];
  const { sort } = useLevel(face);
  return (
    <th
      className="py-2 pr-4"
      aria-sort={sort === 'asc' ? 'ascending' : sort === 'desc' ? 'descending' : 'none'}
    >
      <button
        type="button"
        data-testid={`users-sort-${column}`}
        className="font-semibold"
        onClick={() => face.toggleSort()}
      >
        {label} {sort === 'asc' ? '↑' : sort === 'desc' ? '↓' : ''}
      </button>
    </th>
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
      <section data-testid="page-user" className="flex flex-col gap-3">
        <h1 className="text-2xl font-semibold">{t('user.title')}</h1>
        <p data-testid="user-missing">{t('user.missing')}</p>
      </section>
    );
  }

  const field =
    (name: keyof typeof draft) =>
    (event: ChangeEvent<HTMLInputElement>): void =>
      setDraft((current) => ({ ...current, [name]: event.target.value }));
  const save = (event: FormEvent) => {
    event.preventDefault();
    if (editUser(app, id, draft)) void app.router.navigate(usersTarget(app));
  };

  return (
    <section data-testid="page-user" className="flex max-w-md flex-col gap-4">
      <h1 className="text-2xl font-semibold">
        {t('user.title')}: {user.name}
      </h1>
      <form data-testid="user-form" noValidate onSubmit={save} className="flex flex-col gap-3">
        {(['name', 'email', 'city'] as const).map((name) => (
          <label key={name} className="flex flex-col gap-1 text-sm">
            {t(`user.${name}`)}
            <input
              data-testid={`input-${name}`}
              className={INPUT_CLASS}
              value={draft[name]}
              onChange={field(name)}
            />
          </label>
        ))}
        <div className="flex items-center gap-3">
          <Button type="submit" data-testid="btn-save" disabled={draft.name.trim() === ''}>
            {t('user.save')}
          </Button>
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
    <section data-testid="page-settings" className="flex flex-col gap-4">
      <h1 className="text-2xl font-semibold">{t('settings.title')}</h1>
      <fieldset className="flex flex-col gap-2">
        <legend className="mb-2 font-medium">{t('settings.theme')}</legend>
        {THEMES.map((value) => (
          <label key={value} className="flex items-center gap-2 text-sm">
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
      <fieldset className="flex flex-col gap-2">
        <legend className="mb-2 font-medium">{t('settings.language')}</legend>
        {DEMO_LANGUAGES.map((code) => (
          <label key={code} className="flex items-center gap-2 text-sm">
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
    <section data-testid="page-not-found" className="flex flex-col gap-3">
      <h1 className="text-2xl font-semibold">{t('notFound.title')}</h1>
      <RouteLink to={{ name: 'home' }} testId="not-found-home">
        {t('nav.home')}
      </RouteLink>
    </section>
  );
}
