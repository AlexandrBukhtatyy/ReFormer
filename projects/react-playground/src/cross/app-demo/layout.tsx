/**
 * Оболочка демо приложения: шапка (навигация, язык, тема, вошедший), страница маршрута и
 * уведомления. Всё читается из лиц уровней (`useLevel`): компонент перерисовывается, только когда
 * сменился сигнал, который он прочитал.
 */
import type { ReactNode } from 'react';
import { useApp, useLevel } from '@reformer/core/react';
import type { ThemePreference } from '@reformer/core/theme';
import { Button } from '@reformer/ui-kit';
import { DEMO_LANGUAGES, logout } from 'app-demo';
import { RouteLink } from './link';
import { RoutePage } from './pages';

const THEMES: readonly ThemePreference[] = ['light', 'dark', 'system'];

/** Приложение целиком: корень с маршрутом и статусом входа — для e2e и стилей. */
export function AppShell(): ReactNode {
  const app = useApp();
  const { match } = useLevel(app.router);
  const auth = useLevel(app.auth);
  const { t } = useLevel(app.language);
  // Пока вход не известен, защищённую страницу не рисуем: защита решит, пускать ли на неё.
  const waiting =
    auth.status === 'restoring' || (match?.route.meta?.auth === true && !auth.isAuthenticated);
  return (
    <div
      data-testid="app-root"
      data-route={match?.name ?? 'not-found'}
      data-auth={auth.status}
      className="min-h-screen"
    >
      <Header />
      <main className="mx-auto flex max-w-4xl flex-col gap-6 p-6">
        {waiting ? (
          <p data-testid="app-loading" className="text-muted-foreground">
            {t('app.loading')}
          </p>
        ) : (
          <RoutePage />
        )}
      </main>
      <Notices />
    </div>
  );
}

function Header(): ReactNode {
  const app = useApp();
  const { user } = useLevel(app.auth);
  const { t } = useLevel(app.language);
  return (
    <header className="border-b">
      <div className="mx-auto flex max-w-4xl flex-wrap items-center gap-x-6 gap-y-3 p-4">
        <span className="font-semibold">{t('app.title')}</span>
        <nav className="flex gap-4 text-sm">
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
        <div className="ml-auto flex flex-wrap items-center gap-3 text-sm">
          <LanguageSwitch />
          <ThemeSwitch />
          {user ? (
            <>
              <span data-testid="user-name">
                {user.name} ({t(`role.${user.role}`)})
              </span>
              <Button
                size="sm"
                variant="outline"
                data-testid="btn-logout"
                onClick={() => void logout(app)}
              >
                {t('auth.logout')}
              </Button>
            </>
          ) : (
            <RouteLink to={{ name: 'login' }} testId="nav-login">
              {t('nav.login')}
            </RouteLink>
          )}
        </div>
      </div>
    </header>
  );
}

/** Язык: запрошенный отмечен `aria-pressed`, пока он грузится, на экране прежний. */
function LanguageSwitch(): ReactNode {
  const app = useApp();
  const language = useLevel(app.language);
  return (
    <div className="flex gap-1" role="group" aria-label={language.t('settings.language')}>
      {DEMO_LANGUAGES.map((code) => (
        <Button
          key={code}
          size="xs"
          variant={language.lang === code ? 'default' : 'outline'}
          aria-pressed={language.lang === code}
          data-testid={`language-${code}`}
          onClick={() => void language.set(code)}
        >
          {code.toUpperCase()}
        </Button>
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
    <div className="flex gap-1" role="group" aria-label={t('settings.theme')}>
      {THEMES.map((value) => (
        <Button
          key={value}
          size="xs"
          variant={theme.preference === value ? 'default' : 'outline'}
          aria-pressed={theme.preference === value}
          data-testid={`theme-${value}`}
          onClick={() => theme.set(value)}
        >
          {t(`theme.${value}`)}
        </Button>
      ))}
    </div>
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
      className="fixed right-4 bottom-4 flex w-80 flex-col gap-2"
      onMouseEnter={() => notifications.pause()}
      onMouseLeave={() => notifications.resume()}
    >
      {notifications.items.map((notice) => (
        <li
          key={notice.id}
          data-testid="notice"
          data-kind={notice.kind}
          className="flex items-start gap-2 rounded-md border bg-card p-3 text-sm shadow-md data-[kind=error]:border-destructive"
        >
          <span data-testid="notice-text" className="flex-1">
            {notice.text}
          </span>
          <button
            type="button"
            data-testid="notice-dismiss"
            aria-label={t('notice.dismiss')}
            className="text-muted-foreground hover:text-foreground"
            onClick={() => notifications.dismiss(notice.id)}
          >
            ×
          </button>
        </li>
      ))}
    </ol>
  );
}
