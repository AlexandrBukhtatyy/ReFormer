/**
 * Оболочка демо приложения: шапка (навигация, язык, тема, вошедший), страница маршрута и
 * уведомления. Всё читается из лиц уровней (`injectLevel`): сигналы ядра приходят в шаблон
 * сигналами Angular, и вид перерисовывается, только когда сменился прочитанный им сигнал.
 */
import { ChangeDetectionStrategy, Component, ViewEncapsulation, computed } from '@angular/core';
import { injectApp, injectLevel } from '@reformer/core/angular';
import type { ThemePreference } from '@reformer/core/theme';
import { TuiButton } from '@taiga-ui/core/components/button';
import { TuiRoot } from '@taiga-ui/core/components/root';
import { DEMO_LANGUAGES, logout } from 'app-demo';
import { RouteLink } from './link';
import { RoutePage } from './pages';

const THEMES: readonly ThemePreference[] = ['light', 'dark', 'system'];

/** Язык: запрошенный отмечен `aria-pressed`, пока он грузится, на экране прежний. */
@Component({
  selector: 'app-demo-language-switch',
  imports: [TuiButton],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'demo-group', role: 'group', '[attr.aria-label]': "t('settings.language')" },
  template: `
    @for (code of languages; track code) {
      <button
        tuiButton
        type="button"
        size="xs"
        [appearance]="language.lang() === code ? 'primary' : 'outline'"
        [attr.aria-pressed]="language.lang() === code"
        [attr.data-testid]="'language-' + code"
        (click)="language.set(code)"
      >
        {{ code.toUpperCase() }}
      </button>
    }
  `,
})
class LanguageSwitch {
  protected readonly language = injectLevel(injectApp().language);
  protected readonly t = this.language.t;
  protected readonly languages = DEMO_LANGUAGES;
}

/** Тема: выбор пользователя; «как в системе» берёт тему системы. */
@Component({
  selector: 'app-demo-theme-switch',
  imports: [TuiButton],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'demo-group', role: 'group', '[attr.aria-label]': "t('settings.theme')" },
  template: `
    @for (value of themes; track value) {
      <button
        tuiButton
        type="button"
        size="xs"
        [appearance]="theme.preference() === value ? 'primary' : 'outline'"
        [attr.aria-pressed]="theme.preference() === value"
        [attr.data-testid]="'theme-' + value"
        (click)="theme.set(value)"
      >
        {{ t('theme.' + value) }}
      </button>
    }
  `,
})
class ThemeSwitch {
  private readonly app = injectApp();
  protected readonly theme = injectLevel(this.app.theme);
  protected readonly t = injectLevel(this.app.language).t;
  protected readonly themes = THEMES;
}

@Component({
  selector: 'app-demo-header',
  imports: [LanguageSwitch, RouteLink, ThemeSwitch, TuiButton],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <header class="demo-header">
      <div class="demo-header__inner">
        <span class="demo-header__title">{{ t('app.title') }}</span>
        <nav class="demo-nav">
          <a [appDemoLink]="{ name: 'home' }" [exact]="true" data-testid="nav-home">
            {{ t('nav.home') }}
          </a>
          <a [appDemoLink]="{ name: 'users' }" data-testid="nav-users">{{ t('nav.users') }}</a>
          <a [appDemoLink]="{ name: 'settings' }" data-testid="nav-settings">
            {{ t('nav.settings') }}
          </a>
        </nav>
        <div class="demo-header__tools">
          <app-demo-language-switch />
          <app-demo-theme-switch />
          @if (auth.user(); as user) {
            <span data-testid="user-name">{{ user.name }} ({{ t('role.' + user.role) }})</span>
            <button
              tuiButton
              type="button"
              size="s"
              appearance="outline"
              data-testid="btn-logout"
              (click)="signOut()"
            >
              {{ t('auth.logout') }}
            </button>
          } @else {
            <a [appDemoLink]="{ name: 'login' }" data-testid="nav-login">{{ t('nav.login') }}</a>
          }
        </div>
      </div>
    </header>
  `,
})
class Header {
  private readonly app = injectApp();
  protected readonly auth = injectLevel(this.app.auth);
  protected readonly t = injectLevel(this.app.language).t;

  protected signOut(): void {
    void logout(this.app);
  }
}

/** Уведомления: текст — на языке приложения, курсор над списком останавливает таймеры. */
@Component({
  selector: 'app-demo-notices',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <ol
      data-testid="notifications"
      aria-live="polite"
      class="demo-notices"
      [attr.aria-label]="t('notices.label')"
      (mouseenter)="notifications.pause()"
      (mouseleave)="notifications.resume()"
    >
      @for (notice of notifications.items(); track notice.id) {
        <li data-testid="notice" class="demo-notice" [attr.data-kind]="notice.kind">
          <span data-testid="notice-text" class="demo-notice__text">{{ notice.text }}</span>
          <button
            type="button"
            data-testid="notice-dismiss"
            class="demo-notice__dismiss"
            [attr.aria-label]="t('notice.dismiss')"
            (click)="notifications.dismiss(notice.id)"
          >
            ×
          </button>
        </li>
      }
    </ol>
  `,
})
class Notices {
  private readonly app = injectApp();
  protected readonly notifications = injectLevel(this.app.notifications);
  protected readonly t = injectLevel(this.app.language).t;
}

/**
 * Приложение целиком: корень с маршрутом и статусом входа — для e2e и стилей. Тема Taiga UI
 * (`tuiTheme` корня) следует за темой приложения; класс `dark` на `<html>` ставит сам уровень темы.
 */
@Component({
  selector: 'app-demo-shell',
  imports: [Header, Notices, RoutePage, TuiRoot],
  changeDetection: ChangeDetectionStrategy.OnPush,
  // Стили страницы — без инкапсуляции: классы `demo-*` размечают всё дерево приложения.
  encapsulation: ViewEncapsulation.None,
  styleUrl: './app-demo.css',
  template: `
    <tui-root [attr.tuiTheme]="theme.resolved()">
      <div
        data-testid="app-root"
        class="demo-app"
        [attr.data-route]="match()?.name ?? 'not-found'"
        [attr.data-auth]="auth.status()"
      >
        <app-demo-header />
        <main class="demo-main">
          @if (waiting()) {
            <p data-testid="app-loading" class="demo-muted">{{ t('app.loading') }}</p>
          } @else {
            <app-demo-route-page />
          }
        </main>
        <app-demo-notices />
      </div>
    </tui-root>
  `,
})
export class AppShell {
  private readonly app = injectApp();
  protected readonly theme = injectLevel(this.app.theme);
  protected readonly auth = injectLevel(this.app.auth);
  protected readonly match = injectLevel(this.app.router).match;
  protected readonly t = injectLevel(this.app.language).t;
  // Пока вход не известен, защищённую страницу не рисуем: защита решит, пускать ли на неё.
  protected readonly waiting = computed(
    () =>
      this.auth.status() === 'restoring' ||
      (this.match()?.route.meta?.auth === true && !this.auth.isAuthenticated())
  );
}
