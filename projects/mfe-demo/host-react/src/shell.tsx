/**
 * Оболочка хоста: шапка (разделы, язык, тема, вход), страница хоста и два ремоута рядом — счета на
 * Vue и отчёты на Angular, — уведомления.
 *
 * Ремоуты смонтированы одновременно и при любом адресе: каждый рисует свою страницу по виду
 * маршрутизатора хоста (`/billing/*`, `/reports/*`), а вне своего раздела — свой список. Поэтому
 * навигация в одном ремоуте меняет адрес хоста, и «назад» браузера возвращает ремоут на прежнюю
 * страницу. Ремоут отчётов можно снять и подключить снова: хост и счета при этом работают.
 */
import { useState, type FormEvent, type MouseEvent, type ReactNode } from 'react';
import { useApp, useLevel } from '@reformer/core/react';
import type { RouteTarget } from '@reformer/core/router';
import type { ThemePreference } from '@reformer/core/theme';
import { checkRuntime } from '@reformer/form-registry/guard';
import { DEMO_LANGUAGES, login, logout, type DemoRouteName } from 'app-demo';
import { REMOTES, type RemoteName } from '../../contract';
import { RemoteSlot } from './remote-slot';

const THEMES: readonly ThemePreference[] = ['light', 'dark', 'system'];

/** Ссылка маршрута хоста: обычный клик — навигация без перезагрузки, текущая — `aria-current`. */
function RouteLink({
  to,
  exact,
  testId,
  children,
}: {
  to: RouteTarget<DemoRouteName>;
  exact?: boolean;
  testId: string;
  children: ReactNode;
}): ReactNode {
  const app = useApp();
  const router = useLevel(app.router);
  const navigate = (event: MouseEvent<HTMLAnchorElement>) => {
    if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) {
      return;
    }
    event.preventDefault();
    void app.router.navigate(to);
  };
  return (
    <a
      href={router.href(to)}
      data-testid={testId}
      aria-current={router.isActive(to, { exact }) ? 'page' : undefined}
      onClick={navigate}
    >
      {children}
    </a>
  );
}

/** Приложение хоста целиком: маршрут и статус входа — атрибутами корня для e2e. */
export function HostShell(): ReactNode {
  const app = useApp();
  const { match } = useLevel(app.router);
  const auth = useLevel(app.auth);
  return (
    <div data-testid="mfe-root" data-route={match?.name ?? 'none'} data-auth={auth.status}>
      <Header />
      <main className="mfe-main">
        {match?.name === 'login' ? <LoginPage /> : <HomePage />}
        <div className="mfe-remotes">
          <RemotePanel name="billing" />
          <RemotePanel name="reports" removable />
        </div>
      </main>
      <Notices />
    </div>
  );
}

function Header(): ReactNode {
  const app = useApp();
  const { user } = useLevel(app.auth);
  const { t } = useLevel(app.language);
  const { location, match } = useLevel(app.router);
  // Вход возвращает туда, откуда на него ушли.
  const next = location.pathname + location.search;
  return (
    <header className="mfe-header">
      <strong>{t('mfe.title')}</strong>
      <nav className="mfe-nav">
        <RouteLink to="/" exact testId="nav-home">
          {t('nav.home')}
        </RouteLink>
        <RouteLink to={REMOTES.billing.base} testId="nav-billing">
          {t('mfe.nav.billing')}
        </RouteLink>
        <RouteLink to={REMOTES.reports.base} testId="nav-reports">
          {t('mfe.nav.reports')}
        </RouteLink>
      </nav>
      <div className="mfe-controls">
        <LanguageSwitch />
        <ThemeSwitch />
        {user ? (
          <>
            <span data-testid="user-name">
              {user.name} ({t(`role.${user.role}`)})
            </span>
            <button type="button" data-testid="btn-logout" onClick={() => void logout(app)}>
              {t('auth.logout')}
            </button>
          </>
        ) : (
          // На странице входа ссылка — сам её адрес: защита хоста увела сюда с next, и он остаётся.
          <RouteLink
            to={match?.name === 'login' ? next : { name: 'login', query: { next } }}
            testId="nav-login"
          >
            {t('nav.login')}
          </RouteLink>
        )}
      </div>
    </header>
  );
}

/** Язык: запрошенный отмечен `aria-pressed`, пока он грузится, на экране прежний. */
function LanguageSwitch(): ReactNode {
  const app = useApp();
  const language = useLevel(app.language);
  return (
    <div className="mfe-group" role="group" aria-label={language.t('settings.language')}>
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
  );
}

/** Тема: выбор пользователя; «как в системе» берёт тему системы. */
function ThemeSwitch(): ReactNode {
  const app = useApp();
  const theme = useLevel(app.theme);
  const { t } = useLevel(app.language);
  return (
    <div className="mfe-group" role="group" aria-label={t('settings.theme')}>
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
  );
}

/** Главная хоста: кто вошёл и сколько копий рантайма ядра на странице. */
function HomePage(): ReactNode {
  const app = useApp();
  const { user } = useLevel(app.auth);
  const { t } = useLevel(app.language);
  const runtime = checkRuntime();
  return (
    <section data-testid="page-home" className="mfe-page">
      <p>{t('mfe.home.text')}</p>
      <p data-testid="home-status">
        {user ? t('home.signedIn', { name: user.name }) : t('home.guest')}
      </p>
      <p data-testid="runtime-status" data-ok={runtime.ok} className="mfe-muted">
        {t(runtime.ok ? 'mfe.runtime.ok' : 'mfe.runtime.duplicate')}
      </p>
    </section>
  );
}

/** Вход: сценарий `login` из модуля приложения — приветствие и возврат на `next`. */
function LoginPage(): ReactNode {
  const app = useApp();
  const auth = useLevel(app.auth);
  const { t } = useLevel(app.language);
  const [credentials, setCredentials] = useState({ login: '', password: '' });
  const [failed, setFailed] = useState(false);
  if (auth.user) {
    return (
      <section data-testid="page-login" className="mfe-page">
        <p data-testid="login-already">{t('login.already', { name: auth.user.name })}</p>
      </section>
    );
  }
  const submit = (event: FormEvent) => {
    event.preventDefault();
    setFailed(false);
    void login(app, credentials).then((ok) => setFailed(!ok));
  };
  const field = (name: 'login' | 'password') => ({
    value: credentials[name],
    onChange: (event: { target: { value: string } }) =>
      setCredentials((current) => ({ ...current, [name]: event.target.value })),
  });
  return (
    <section data-testid="page-login" className="mfe-page">
      <h1>{t('login.title')}</h1>
      <form data-testid="login-form" noValidate onSubmit={submit} className="mfe-form">
        <label>
          {t('login.login')}
          <input data-testid="input-login" autoComplete="username" {...field('login')} />
        </label>
        <label>
          {t('login.password')}
          <input
            data-testid="input-password"
            type="password"
            autoComplete="current-password"
            {...field('password')}
          />
        </label>
        {failed && (
          <p role="alert" data-testid="login-error">
            {t('login.failed')}
          </p>
        )}
        <button type="submit" data-testid="btn-login" disabled={auth.pending}>
          {t('login.submit')}
        </button>
      </form>
      <p className="mfe-muted">{t('login.hint')}</p>
    </section>
  );
}

/** Панель ремоута: подпись, место ремоута и — для снимаемого — кнопка «снять / подключить». */
function RemotePanel({ name, removable }: { name: RemoteName; removable?: boolean }): ReactNode {
  const app = useApp();
  const { t } = useLevel(app.language);
  const [mounted, setMounted] = useState(true);
  return (
    <section
      className="mfe-panel"
      data-testid={`remote-${name}`}
      data-state={mounted ? 'on' : 'off'}
      aria-label={t(`mfe.nav.${name}`)}
    >
      <div className="mfe-panel-bar">
        <span className="mfe-muted">{t(`mfe.panel.${name}`)}</span>
        {removable && (
          <button
            type="button"
            data-testid={`btn-toggle-${name}`}
            onClick={() => setMounted((value) => !value)}
          >
            {t(mounted ? 'mfe.remote.unmount' : 'mfe.remote.mount')}
          </button>
        )}
      </div>
      {mounted ? (
        <RemoteSlot
          name={name}
          loading={t('mfe.remote.loading')}
          error={(message) => t('mfe.remote.error', { message })}
        />
      ) : (
        <p data-testid={`remote-${name}-off`} className="mfe-muted">
          {t('mfe.remote.off')}
        </p>
      )}
    </section>
  );
}

/** Уведомления хоста — и свои, и ремоутов: текст на языке приложения. */
function Notices(): ReactNode {
  const app = useApp();
  const notifications = useLevel(app.notifications);
  const { t } = useLevel(app.language);
  return (
    <ol
      data-testid="notifications"
      aria-live="polite"
      aria-label={t('notices.label')}
      className="mfe-notices"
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
