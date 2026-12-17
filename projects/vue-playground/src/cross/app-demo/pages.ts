/**
 * Страницы демо приложения. Какую рисовать, решает `match` маршрутизатора; что на ней можно
 * делать — права уровня прав; действия — сценарии `app-demo`.
 */
import { defineComponent, h, reactive, type Component, type PropType } from 'vue';
import { VBtn } from 'vuetify/components/VBtn';
import type { ThemePreference } from '@reformer/core/theme';
import { useApp, useLevel, useSignalValue } from '@reformer/core/vue';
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

/** Поля формы правки пользователя. */
const USER_FIELDS = ['name', 'email', 'city'] as const;

/** Значение нативного поля из события ввода. */
const inputValue = (event: Event): string => (event.target as HTMLInputElement).value;

/** Страница текущего маршрута. */
export const RoutePage = defineComponent({
  name: 'RoutePage',
  setup() {
    const { match } = useLevel(useApp().router);
    return () => {
      const route = match.value;
      switch (route?.name) {
        case 'home':
          return h(HomePage);
        case 'login':
          return h(LoginPage);
        case 'users':
          return h(UsersPage);
        case 'user':
          // Новый пользователь — новая форма правки.
          return h(UserPage, { key: route.params.id, id: route.params.id });
        case 'settings':
          return h(SettingsPage);
        default:
          return h(NotFoundPage);
      }
    };
  },
});

const HomePage = defineComponent({
  name: 'HomePage',
  setup() {
    const app = useApp();
    const { user } = useLevel(app.auth);
    const { t } = useLevel(app.language);
    return () => {
      const account = user.value;
      return h('section', { 'data-testid': 'page-home', class: 'demo-page' }, [
        h('h1', t('home.title')),
        h('p', { class: 'demo-muted' }, t('home.text')),
        h(
          'p',
          { 'data-testid': 'home-status' },
          account ? t('home.signedIn', { name: account.name }) : t('home.guest')
        ),
      ]);
    };
  },
});

const LoginPage = defineComponent({
  name: 'LoginPage',
  setup() {
    const app = useApp();
    const auth = useLevel(app.auth);
    const { t } = useLevel(app.language);
    const credentials = reactive({ login: '', password: '' });
    const submit = (event: Event): void => {
      event.preventDefault();
      void login(app, { ...credentials });
    };

    return () => {
      const account = auth.user.value;
      if (account) {
        return h('section', { 'data-testid': 'page-login', class: 'demo-page' }, [
          h('h1', t('login.title')),
          h('p', { 'data-testid': 'login-already' }, t('login.already', { name: account.name })),
          h(RouteLink, { to: { name: 'users' }, testId: 'login-continue' }, () => t('nav.users')),
        ]);
      }
      return h('section', { 'data-testid': 'page-login', class: 'demo-page demo-page--narrow' }, [
        h('h1', t('login.title')),
        h(
          'form',
          { 'data-testid': 'login-form', novalidate: true, class: 'demo-form', onSubmit: submit },
          [
            h('label', { class: 'demo-field' }, [
              t('login.login'),
              h('input', {
                'data-testid': 'input-login',
                class: 'demo-input',
                autocomplete: 'username',
                value: credentials.login,
                onInput: (event: Event) => (credentials.login = inputValue(event)),
              }),
            ]),
            h('label', { class: 'demo-field' }, [
              t('login.password'),
              h('input', {
                type: 'password',
                'data-testid': 'input-password',
                class: 'demo-input',
                autocomplete: 'current-password',
                value: credentials.password,
                onInput: (event: Event) => (credentials.password = inputValue(event)),
              }),
            ]),
            auth.error.value
              ? h(
                  'p',
                  { role: 'alert', 'data-testid': 'login-error', class: 'demo-error' },
                  t('login.failed')
                )
              : null,
            h(
              VBtn as Component,
              {
                type: 'submit',
                color: 'primary',
                'data-testid': 'btn-login',
                disabled: auth.pending.value,
              },
              () => t('login.submit')
            ),
          ]
        ),
        h('p', { class: 'demo-muted demo-small' }, t('login.hint')),
      ]);
    };
  },
});

const UsersPage = defineComponent({
  name: 'UsersPage',
  setup() {
    const app = useApp();
    const { t } = useLevel(app.language);
    const table = useLevel(app.users);
    const edits = useLevel(app.edits);
    const { can } = useLevel(app.permissions);
    const query = useSignalValue(() => app.model.$.filters.q.value);

    return () => {
      const canEdit = can('update', USER_SUBJECT);
      const canDelete = can('delete', USER_SUBJECT);
      const rows = table.rows.value;
      const pageIndex = table.pageIndex.value;
      const pageCount = table.pageCount.value;
      const page = pageIndex + 1;

      return h('section', { 'data-testid': 'page-users', class: 'demo-page' }, [
        h('h1', t('users.title')),
        h('div', { class: 'demo-toolbar' }, [
          h('input', {
            type: 'search',
            'data-testid': 'users-search',
            class: 'demo-input demo-input--search',
            placeholder: t('users.search'),
            'aria-label': t('users.search'),
            value: query.value,
            onInput: (event: Event) => setSearch(app, inputValue(event)),
          }),
          // Отмена правит справочник: без права правки её нет, как и удаления.
          canEdit
            ? h('div', { class: 'demo-toolbar__end' }, [
                h(
                  VBtn as Component,
                  {
                    size: 'small',
                    variant: 'outlined',
                    'data-testid': 'btn-undo',
                    disabled: !edits.canUndo.value,
                    onClick: () => app.edits.undo(),
                  },
                  () => t('users.undo')
                ),
                h(
                  VBtn as Component,
                  {
                    size: 'small',
                    variant: 'outlined',
                    'data-testid': 'btn-redo',
                    disabled: !edits.canRedo.value,
                    onClick: () => app.edits.redo(),
                  },
                  () => t('users.redo')
                ),
              ])
            : null,
        ]),
        canEdit
          ? null
          : h(
              'p',
              { 'data-testid': 'users-readonly', class: 'demo-muted demo-small' },
              t('users.readonly')
            ),
        h('table', { 'data-testid': 'users-table', class: 'demo-table' }, [
          h('thead', [
            h('tr', [
              h(SortHeader, { column: 'name', label: t('users.col.name') }),
              h('th', t('users.col.email')),
              h(SortHeader, { column: 'city', label: t('users.col.city') }),
              h('th', t('users.col.actions')),
            ]),
          ]),
          h('tbody', [
            ...rows.map(({ key, value: user }) =>
              h('tr', { key, 'data-testid': `user-row-${user.id}`, 'data-user-id': user.id }, [
                h('td', { 'data-testid': `user-name-${user.id}` }, user.name),
                h('td', user.email),
                h('td', user.city),
                h('td', { class: 'demo-actions' }, [
                  canEdit
                    ? h(
                        RouteLink,
                        {
                          to: () => userTarget(app, user.id),
                          testId: `user-edit-${user.id}`,
                        },
                        () => t('users.edit')
                      )
                    : null,
                  canDelete
                    ? h(
                        'button',
                        {
                          type: 'button',
                          'data-testid': `user-delete-${user.id}`,
                          class: 'demo-link demo-link--danger',
                          onClick: () => deleteUser(app, user.id),
                        },
                        t('users.delete')
                      )
                    : null,
                ]),
              ])
            ),
            rows.length === 0
              ? h('tr', { key: 'empty' }, [
                  h(
                    'td',
                    { colspan: 4, 'data-testid': 'users-empty', class: 'demo-muted' },
                    t('users.empty')
                  ),
                ])
              : null,
          ]),
        ]),
        h('div', { class: 'demo-pager' }, [
          h(
            VBtn as Component,
            {
              size: 'small',
              variant: 'outlined',
              'data-testid': 'users-prev',
              disabled: pageIndex === 0,
              onClick: () => app.users.prevPage(),
            },
            () => t('users.prev')
          ),
          h(
            'span',
            {
              'data-testid': 'users-page',
              'data-page': page,
              'data-page-count': pageCount,
              class: 'demo-small',
            },
            t('users.page', { page, count: pageCount })
          ),
          h(
            VBtn as Component,
            {
              size: 'small',
              variant: 'outlined',
              'data-testid': 'users-next',
              disabled: pageIndex >= pageCount - 1,
              onClick: () => app.users.nextPage(),
            },
            () => t('users.next')
          ),
        ]),
      ]);
    };
  },
});

/** Заголовок колонки с сортировкой: цикл «по возрастанию → по убыванию → без сортировки». */
const SortHeader = defineComponent({
  name: 'SortHeader',
  props: {
    column: { type: String as PropType<'name' | 'city'>, required: true },
    label: { type: String, required: true },
  },
  setup(props) {
    // Колонка у заголовка одна на всю жизнь: другую колонку рисует другой заголовок.
    const face = useApp().users.columns[props.column];
    const { sort } = useLevel(face);
    return () => {
      const direction = sort.value;
      return h(
        'th',
        {
          'aria-sort':
            direction === 'asc' ? 'ascending' : direction === 'desc' ? 'descending' : 'none',
        },
        [
          h(
            'button',
            {
              type: 'button',
              'data-testid': `users-sort-${props.column}`,
              class: 'demo-sort',
              onClick: () => face.toggleSort(),
            },
            `${props.label} ${direction === 'asc' ? '↑' : direction === 'desc' ? '↓' : ''}`.trim()
          ),
        ]
      );
    };
  },
});

const UserPage = defineComponent({
  name: 'UserPage',
  props: {
    /** Номер пользователя — параметр маршрута. */
    id: { type: String, required: true },
  },
  setup(props) {
    const app = useApp();
    const { t } = useLevel(app.language);
    // Форма правит черновик, а не модель: сохранение — один шаг отмены. Новый номер — новая
    // страница (ключ в `RoutePage`), поэтому пользователь читается один раз.
    const user = findUser(app, props.id);
    const draft = reactive<Required<DemoUserPatch>>({
      name: user?.name ?? '',
      email: user?.email ?? '',
      city: user?.city ?? '',
    });
    const save = (event: Event): void => {
      event.preventDefault();
      if (editUser(app, props.id, { ...draft })) void app.router.navigate(usersTarget(app));
    };

    return () => {
      if (!user) {
        return h('section', { 'data-testid': 'page-user', class: 'demo-page' }, [
          h('h1', t('user.title')),
          h('p', { 'data-testid': 'user-missing' }, t('user.missing')),
        ]);
      }
      return h('section', { 'data-testid': 'page-user', class: 'demo-page demo-page--narrow' }, [
        h('h1', `${t('user.title')}: ${user.name}`),
        h(
          'form',
          { 'data-testid': 'user-form', novalidate: true, class: 'demo-form', onSubmit: save },
          [
            ...USER_FIELDS.map((name) =>
              h('label', { key: name, class: 'demo-field' }, [
                t(`user.${name}`),
                h('input', {
                  'data-testid': `input-${name}`,
                  class: 'demo-input',
                  value: draft[name],
                  onInput: (event: Event) => (draft[name] = inputValue(event)),
                }),
              ])
            ),
            h('div', { class: 'demo-form__actions' }, [
              h(
                VBtn as Component,
                {
                  type: 'submit',
                  color: 'primary',
                  'data-testid': 'btn-save',
                  disabled: draft.name.trim() === '',
                },
                () => t('user.save')
              ),
              h(RouteLink, { to: () => usersTarget(app), testId: 'btn-cancel' }, () =>
                t('user.cancel')
              ),
            ]),
          ]
        ),
      ]);
    };
  },
});

/** Настройки — форма над полями модели: тема и язык следуют за полями сами. */
const SettingsPage = defineComponent({
  name: 'SettingsPage',
  setup() {
    const app = useApp();
    const { t } = useLevel(app.language);
    const settings = useSignalValue(() => app.model.$.settings.value);
    return () =>
      h('section', { 'data-testid': 'page-settings', class: 'demo-page' }, [
        h('h1', t('settings.title')),
        h('fieldset', { class: 'demo-fieldset' }, [
          h('legend', t('settings.theme')),
          ...THEMES.map((value) =>
            h('label', { key: value, class: 'demo-choice' }, [
              h('input', {
                type: 'radio',
                name: 'theme',
                value,
                'data-testid': `settings-theme-${value}`,
                checked: settings.value.theme === value,
                onChange: () => setSettings(app, { theme: value }),
              }),
              t(`theme.${value}`),
            ])
          ),
        ]),
        h('fieldset', { class: 'demo-fieldset' }, [
          h('legend', t('settings.language')),
          ...DEMO_LANGUAGES.map((code) =>
            h('label', { key: code, class: 'demo-choice' }, [
              h('input', {
                type: 'radio',
                name: 'language',
                value: code,
                'data-testid': `settings-language-${code}`,
                checked: settings.value.lang === code,
                onChange: () => setSettings(app, { lang: code }),
              }),
              t(`language.${code}`),
            ])
          ),
        ]),
      ]);
  },
});

const NotFoundPage = defineComponent({
  name: 'NotFoundPage',
  setup() {
    const { t } = useLevel(useApp().language);
    return () =>
      h('section', { 'data-testid': 'page-not-found', class: 'demo-page' }, [
        h('h1', t('notFound.title')),
        h(RouteLink, { to: { name: 'home' }, testId: 'not-found-home' }, () => t('nav.home')),
      ]);
  },
});
