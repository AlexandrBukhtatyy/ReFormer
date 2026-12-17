/**
 * Страницы демо приложения. Какую рисовать, решает `match` маршрутизатора; что на ней можно
 * делать — права уровня прав; действия — сценарии `app-demo`.
 */
import {
  ChangeDetectionStrategy,
  Component,
  computed,
  input,
  signal,
  type OnInit,
} from '@angular/core';
import { injectApp, injectCoreComputed, injectLevel } from '@reformer/core/angular';
import type { ThemePreference } from '@reformer/core/theme';
import { TuiButton } from '@taiga-ui/core/components/button';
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
  type DemoLanguage,
  type DemoUser,
  type DemoUserPatch,
} from 'app-demo';
import { RouteLink } from './link';

const THEMES: readonly ThemePreference[] = ['light', 'dark', 'system'];

/** Значение нативного поля из события ввода. */
const valueOf = (event: Event): string => (event.target as HTMLInputElement).value;

@Component({
  selector: 'app-demo-home',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <section data-testid="page-home" class="demo-page">
      <h1>{{ t('home.title') }}</h1>
      <p class="demo-muted">{{ t('home.text') }}</p>
      <p data-testid="home-status">
        @if (auth.user(); as user) {
          {{ t('home.signedIn', { name: user.name }) }}
        } @else {
          {{ t('home.guest') }}
        }
      </p>
    </section>
  `,
})
class HomePage {
  private readonly app = injectApp();
  protected readonly auth = injectLevel(this.app.auth);
  protected readonly t = injectLevel(this.app.language).t;
}

@Component({
  selector: 'app-demo-login',
  imports: [RouteLink, TuiButton],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <section data-testid="page-login" class="demo-page demo-page--narrow">
      <h1>{{ t('login.title') }}</h1>
      @if (auth.user(); as user) {
        <p data-testid="login-already">{{ t('login.already', { name: user.name }) }}</p>
        <a [appDemoLink]="{ name: 'users' }" data-testid="login-continue">{{ t('nav.users') }}</a>
      } @else {
        <form data-testid="login-form" novalidate class="demo-form" (submit)="submit($event)">
          <label class="demo-field">
            {{ t('login.login') }}
            <input
              data-testid="input-login"
              class="demo-input"
              autocomplete="username"
              [value]="credentials().login"
              (input)="write('login', $event)"
            />
          </label>
          <label class="demo-field">
            {{ t('login.password') }}
            <input
              type="password"
              data-testid="input-password"
              class="demo-input"
              autocomplete="current-password"
              [value]="credentials().password"
              (input)="write('password', $event)"
            />
          </label>
          @if (auth.error()) {
            <p role="alert" data-testid="login-error" class="demo-error">
              {{ t('login.failed') }}
            </p>
          }
          <button
            tuiButton
            type="submit"
            size="m"
            data-testid="btn-login"
            [disabled]="auth.pending()"
          >
            {{ t('login.submit') }}
          </button>
        </form>
        <p class="demo-muted">{{ t('login.hint') }}</p>
      }
    </section>
  `,
})
class LoginPage {
  private readonly app = injectApp();
  protected readonly auth = injectLevel(this.app.auth);
  protected readonly t = injectLevel(this.app.language).t;
  protected readonly credentials = signal({ login: '', password: '' });

  protected write(name: 'login' | 'password', event: Event): void {
    const value = valueOf(event);
    this.credentials.update((current) => ({ ...current, [name]: value }));
  }

  protected submit(event: Event): void {
    event.preventDefault();
    void login(this.app, this.credentials());
  }
}

/**
 * Заголовок колонки с сортировкой: цикл «по возрастанию → по убыванию → без сортировки».
 * Направление — `aria-sort` у `<th>`.
 */
@Component({
  selector: 'th[appDemoSort]',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { '[attr.aria-sort]': 'ariaSort()' },
  template: `
    <button
      type="button"
      class="demo-sort"
      [attr.data-testid]="'users-sort-' + column()"
      (click)="toggle()"
    >
      {{ label() }} {{ arrow() }}
    </button>
  `,
})
export class SortHeader {
  readonly column = input.required<'name' | 'city'>({ alias: 'appDemoSort' });
  readonly label = input.required<string>();

  private readonly app = injectApp();
  // Колонка — вход компонента: мост читает лицо колонки, когда вход уже задан.
  private readonly sort = injectCoreComputed(
    () => this.app.users.columns[this.column()].sort.value
  );
  protected readonly ariaSort = computed(() => {
    const sort = this.sort();
    return sort === 'asc' ? 'ascending' : sort === 'desc' ? 'descending' : 'none';
  });
  protected readonly arrow = computed(() => {
    const sort = this.sort();
    return sort === 'asc' ? '↑' : sort === 'desc' ? '↓' : '';
  });

  protected toggle(): void {
    this.app.users.columns[this.column()].toggleSort();
  }
}

@Component({
  selector: 'app-demo-users',
  imports: [RouteLink, SortHeader, TuiButton],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <section data-testid="page-users" class="demo-page">
      <h1>{{ t('users.title') }}</h1>
      <div class="demo-toolbar">
        <input
          type="search"
          data-testid="users-search"
          class="demo-input demo-input--search"
          [attr.placeholder]="t('users.search')"
          [attr.aria-label]="t('users.search')"
          [value]="query()"
          (input)="search($event)"
        />
        <!-- Отмена правит справочник: без права правки её нет, как и удаления. -->
        @if (canEdit()) {
          <div class="demo-toolbar__end">
            <button
              tuiButton
              type="button"
              size="s"
              appearance="outline"
              data-testid="btn-undo"
              [disabled]="!edits.canUndo()"
              (click)="edits.undo()"
            >
              {{ t('users.undo') }}
            </button>
            <button
              tuiButton
              type="button"
              size="s"
              appearance="outline"
              data-testid="btn-redo"
              [disabled]="!edits.canRedo()"
              (click)="edits.redo()"
            >
              {{ t('users.redo') }}
            </button>
          </div>
        }
      </div>
      @if (!canEdit()) {
        <p data-testid="users-readonly" class="demo-muted">{{ t('users.readonly') }}</p>
      }
      <table data-testid="users-table" class="demo-table">
        <thead>
          <tr>
            <th appDemoSort="name" [label]="t('users.col.name')"></th>
            <th>{{ t('users.col.email') }}</th>
            <th appDemoSort="city" [label]="t('users.col.city')"></th>
            <th>{{ t('users.col.actions') }}</th>
          </tr>
        </thead>
        <tbody>
          @for (row of table.rows(); track row.key) {
            <tr [attr.data-testid]="'user-row-' + row.value.id" [attr.data-user-id]="row.value.id">
              <td [attr.data-testid]="'user-name-' + row.value.id">{{ row.value.name }}</td>
              <td>{{ row.value.email }}</td>
              <td>{{ row.value.city }}</td>
              <td>
                <div class="demo-table__actions">
                  @if (canEdit()) {
                    <a
                      [appDemoLink]="editTargets().get(row.value.id)!"
                      [attr.data-testid]="'user-edit-' + row.value.id"
                    >
                      {{ t('users.edit') }}
                    </a>
                  }
                  @if (canDelete()) {
                    <button
                      type="button"
                      class="demo-link demo-link--danger"
                      [attr.data-testid]="'user-delete-' + row.value.id"
                      (click)="remove(row.value.id)"
                    >
                      {{ t('users.delete') }}
                    </button>
                  }
                </div>
              </td>
            </tr>
          } @empty {
            <tr>
              <td colspan="4" data-testid="users-empty" class="demo-muted">
                {{ t('users.empty') }}
              </td>
            </tr>
          }
        </tbody>
      </table>
      <div class="demo-pager">
        <button
          tuiButton
          type="button"
          size="s"
          appearance="outline"
          data-testid="users-prev"
          [disabled]="table.pageIndex() === 0"
          (click)="table.prevPage()"
        >
          {{ t('users.prev') }}
        </button>
        <span
          data-testid="users-page"
          [attr.data-page]="page()"
          [attr.data-page-count]="table.pageCount()"
        >
          {{ t('users.page', { page: page(), count: table.pageCount() }) }}
        </span>
        <button
          tuiButton
          type="button"
          size="s"
          appearance="outline"
          data-testid="users-next"
          [disabled]="table.pageIndex() >= table.pageCount() - 1"
          (click)="table.nextPage()"
        >
          {{ t('users.next') }}
        </button>
      </div>
    </section>
  `,
})
class UsersPage {
  private readonly app = injectApp();
  protected readonly t = injectLevel(this.app.language).t;
  protected readonly table = injectLevel(this.app.users);
  protected readonly edits = injectLevel(this.app.edits);
  private readonly permissions = injectLevel(this.app.permissions);
  protected readonly query = injectCoreComputed(() => this.app.model.$.filters.q.value);
  protected readonly canEdit = computed(() => this.permissions.can('update', USER_SUBJECT));
  protected readonly canDelete = computed(() => this.permissions.can('delete', USER_SUBJECT));
  protected readonly page = computed(() => this.table.pageIndex() + 1);
  // Цели «Править» несут страницу и поиск списка: сценарий читает адрес, и мост ядра следует за ним.
  protected readonly editTargets = injectCoreComputed(
    () =>
      new Map(
        this.app.users.rows.value.map(({ value: user }) => [user.id, userTarget(this.app, user.id)])
      )
  );

  protected search(event: Event): void {
    setSearch(this.app, valueOf(event));
  }

  protected remove(id: number): void {
    deleteUser(this.app, id);
  }
}

@Component({
  selector: 'app-demo-user',
  imports: [RouteLink, TuiButton],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <section data-testid="page-user" class="demo-page demo-page--narrow">
      @if (user(); as user) {
        <h1>{{ t('user.title') }}: {{ user.name }}</h1>
        <form data-testid="user-form" novalidate class="demo-form" (submit)="save($event)">
          @for (name of fields; track name) {
            <label class="demo-field">
              {{ t('user.' + name) }}
              <input
                class="demo-input"
                [attr.data-testid]="'input-' + name"
                [value]="draft()[name]"
                (input)="write(name, $event)"
              />
            </label>
          }
          <div class="demo-actions">
            <button
              tuiButton
              type="submit"
              size="m"
              data-testid="btn-save"
              [disabled]="draft().name.trim() === ''"
            >
              {{ t('user.save') }}
            </button>
            <a [appDemoLink]="listTarget()" data-testid="btn-cancel">{{ t('user.cancel') }}</a>
          </div>
        </form>
      } @else {
        <h1>{{ t('user.title') }}</h1>
        <p data-testid="user-missing">{{ t('user.missing') }}</p>
      }
    </section>
  `,
})
export class UserPage implements OnInit {
  /** Номер пользователя — параметр маршрута. */
  readonly id = input.required<string>();

  private readonly app = injectApp();
  protected readonly t = injectLevel(this.app.language).t;
  protected readonly fields = ['name', 'email', 'city'] as const;
  protected readonly user = signal<DemoUser | undefined>(undefined);
  // Форма правит черновик, а не модель: сохранение — один шаг отмены.
  protected readonly draft = signal<Required<DemoUserPatch>>({ name: '', email: '', city: '' });
  protected readonly listTarget = injectCoreComputed(() => usersTarget(this.app));

  ngOnInit(): void {
    // Пользователь и черновик — на момент открытия страницы, как форма правки.
    const user = findUser(this.app, this.id());
    this.user.set(user);
    this.draft.set({ name: user?.name ?? '', email: user?.email ?? '', city: user?.city ?? '' });
  }

  protected write(name: keyof DemoUserPatch, event: Event): void {
    const value = valueOf(event);
    this.draft.update((current) => ({ ...current, [name]: value }));
  }

  protected save(event: Event): void {
    event.preventDefault();
    if (editUser(this.app, this.id(), this.draft())) {
      void this.app.router.navigate(usersTarget(this.app));
    }
  }
}

/** Настройки — форма над полями модели: тема и язык следуют за полями сами. */
@Component({
  selector: 'app-demo-settings',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <section data-testid="page-settings" class="demo-page">
      <h1>{{ t('settings.title') }}</h1>
      <fieldset class="demo-fieldset">
        <legend>{{ t('settings.theme') }}</legend>
        @for (value of themes; track value) {
          <label class="demo-choice">
            <input
              type="radio"
              name="theme"
              [value]="value"
              [attr.data-testid]="'settings-theme-' + value"
              [checked]="settings().theme === value"
              (change)="setTheme(value)"
            />
            {{ t('theme.' + value) }}
          </label>
        }
      </fieldset>
      <fieldset class="demo-fieldset">
        <legend>{{ t('settings.language') }}</legend>
        @for (code of languages; track code) {
          <label class="demo-choice">
            <input
              type="radio"
              name="language"
              [value]="code"
              [attr.data-testid]="'settings-language-' + code"
              [checked]="settings().lang === code"
              (change)="setLanguage(code)"
            />
            {{ t('language.' + code) }}
          </label>
        }
      </fieldset>
    </section>
  `,
})
class SettingsPage {
  private readonly app = injectApp();
  protected readonly t = injectLevel(this.app.language).t;
  protected readonly settings = injectCoreComputed(() => this.app.model.$.settings.value);
  protected readonly themes = THEMES;
  protected readonly languages = DEMO_LANGUAGES;

  protected setTheme(theme: ThemePreference): void {
    setSettings(this.app, { theme });
  }

  protected setLanguage(lang: DemoLanguage): void {
    setSettings(this.app, { lang });
  }
}

@Component({
  selector: 'app-demo-not-found',
  imports: [RouteLink],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <section data-testid="page-not-found" class="demo-page">
      <h1>{{ t('notFound.title') }}</h1>
      <a [appDemoLink]="{ name: 'home' }" data-testid="not-found-home">{{ t('nav.home') }}</a>
    </section>
  `,
})
class NotFoundPage {
  protected readonly t = injectLevel(injectApp().language).t;
}

/** Страница текущего маршрута. */
@Component({
  selector: 'app-demo-route-page',
  imports: [HomePage, LoginPage, NotFoundPage, SettingsPage, UserPage, UsersPage],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @switch (match()?.name) {
      @case ('home') {
        <app-demo-home />
      }
      @case ('login') {
        <app-demo-login />
      }
      @case ('users') {
        <app-demo-users />
      }
      @case ('user') {
        <!-- Новый пользователь — новая форма правки. -->
        @for (id of userIds(); track id) {
          <app-demo-user [id]="id" />
        }
      }
      @case ('settings') {
        <app-demo-settings />
      }
      @default {
        <app-demo-not-found />
      }
    }
  `,
})
export class RoutePage {
  protected readonly match = injectLevel(injectApp().router).match;
  protected readonly userIds = computed(() => {
    const match = this.match();
    return match?.name === 'user' ? [match.params.id] : [];
  });
}
