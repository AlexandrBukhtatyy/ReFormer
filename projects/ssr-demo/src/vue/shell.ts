/**
 * Вид демо на Vue: шапка, страница маршрута и уведомления — те же, что у React, на `defineComponent`
 * и `h()` (без SFC и плагина Vue). Состояние — лица уровней приложения (`useLevel`: сигналы лица —
 * ссылками), действия — сценарии `app-demo`. Один код рисует страницу на сервере
 * (`renderToString`) и гидратирует её на клиенте (`createSSRApp(...).mount`).
 *
 * testid — по разделу «Приложение» DOM-контракта cross-framework-e2e.
 */
import { defineComponent, h, ref, type PropType, type VNode, type VNodeChild } from 'vue';
import type { RouteTarget } from '@reformer/core/router';
import type { ThemePreference } from '@reformer/core/theme';
import { useApp, useLevel, useSignalValue } from '@reformer/core/vue';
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

/** Значение поля ввода из события. */
const inputValue = (event: Event): string => (event.target as HTMLInputElement).value;

/** Ссылка маршрута: `href` с базой, обычный клик — переход маршрутизатора без перезагрузки. */
const RouteLink = defineComponent({
  name: 'RouteLink',
  props: {
    to: { type: Object as PropType<RouteTarget<DemoRouteName>>, required: true },
    exact: Boolean,
    testId: { type: String, required: true },
  },
  setup(props, { slots }) {
    const app = useApp();
    const router = useLevel(app.router);
    const navigate = (event: MouseEvent): void => {
      if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) {
        return;
      }
      event.preventDefault();
      void app.router.navigate(props.to);
    };
    return () =>
      h(
        'a',
        {
          href: router.href(props.to),
          'data-testid': props.testId,
          'aria-current': router.isActive(props.to, { exact: props.exact }) ? 'page' : undefined,
          onClick: navigate,
        },
        slots.default?.()
      );
  },
});

/** Ссылка маршрута с текстом. */
const link = (to: RouteTarget<DemoRouteName>, testId: string, text: string, exact = false): VNode =>
  h(RouteLink, { to, testId, exact }, () => text);

const Header = defineComponent({
  name: 'DemoHeader',
  setup() {
    const app = useApp();
    const auth = useLevel(app.auth);
    const language = useLevel(app.language);
    const theme = useLevel(app.theme);
    return () => {
      const { t } = language;
      const user = auth.user.value;
      return h('header', { class: 'header' }, [
        h('strong', t('app.title')),
        h('nav', [
          link({ name: 'home' }, 'nav-home', t('nav.home'), true),
          link({ name: 'users' }, 'nav-users', t('nav.users')),
          link({ name: 'settings' }, 'nav-settings', t('nav.settings')),
        ]),
        h('div', { class: 'group end' }, [
          h(
            'div',
            { class: 'group', role: 'group', 'aria-label': t('settings.language') },
            DEMO_LANGUAGES.map((code) =>
              h(
                'button',
                {
                  key: code,
                  type: 'button',
                  'aria-pressed': String(language.lang.value === code),
                  'data-testid': `language-${code}`,
                  onClick: () => void language.set(code),
                },
                code.toUpperCase()
              )
            )
          ),
          h(
            'div',
            { class: 'group', role: 'group', 'aria-label': t('settings.theme') },
            THEMES.map((value) =>
              h(
                'button',
                {
                  key: value,
                  type: 'button',
                  'aria-pressed': String(theme.preference.value === value),
                  'data-testid': `theme-${value}`,
                  onClick: () => theme.set(value),
                },
                t(`theme.${value}`)
              )
            )
          ),
          ...(user
            ? [
                h(
                  'span',
                  { 'data-testid': 'user-name' },
                  `${user.name} (${t(`role.${user.role}`)})`
                ),
                h(
                  'button',
                  { type: 'button', 'data-testid': 'btn-logout', onClick: () => void logout(app) },
                  t('auth.logout')
                ),
              ]
            : [link({ name: 'login' }, 'nav-login', t('nav.login'))]),
        ]),
      ]);
    };
  },
});

const HomePage = defineComponent({
  name: 'HomePage',
  setup() {
    const app = useApp();
    const auth = useLevel(app.auth);
    const { t } = useLevel(app.language);
    return () => {
      const user = auth.user.value;
      return h('section', { 'data-testid': 'page-home' }, [
        h('h1', t('home.title')),
        h('p', { class: 'muted' }, t('home.text')),
        h(
          'p',
          { 'data-testid': 'home-status' },
          user ? t('home.signedIn', { name: user.name }) : t('home.guest')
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
    const credentials = ref({ login: '', password: '' });
    const submit = (event: Event): void => {
      event.preventDefault();
      void login(app, credentials.value);
    };
    return () => {
      const user = auth.user.value;
      if (user) {
        return h('section', { 'data-testid': 'page-login' }, [
          h('h1', t('login.title')),
          h('p', { 'data-testid': 'login-already' }, t('login.already', { name: user.name })),
          link({ name: 'users' }, 'login-continue', t('nav.users')),
        ]);
      }
      return h('section', { 'data-testid': 'page-login' }, [
        h('h1', t('login.title')),
        h('form', { 'data-testid': 'login-form', novalidate: true, onSubmit: submit }, [
          h('label', [
            t('login.login'),
            h('input', {
              'data-testid': 'input-login',
              autocomplete: 'username',
              value: credentials.value.login,
              onInput: (event: Event) => {
                credentials.value = { ...credentials.value, login: inputValue(event) };
              },
            }),
          ]),
          h('label', [
            t('login.password'),
            h('input', {
              type: 'password',
              'data-testid': 'input-password',
              autocomplete: 'current-password',
              value: credentials.value.password,
              onInput: (event: Event) => {
                credentials.value = { ...credentials.value, password: inputValue(event) };
              },
            }),
          ]),
          auth.error.value
            ? h(
                'p',
                { role: 'alert', 'data-testid': 'login-error', class: 'error' },
                t('login.failed')
              )
            : null,
          h(
            'button',
            { type: 'submit', 'data-testid': 'btn-login', disabled: auth.pending.value },
            t('login.submit')
          ),
        ]),
        h('p', { class: 'muted' }, t('login.hint')),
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
    const permissions = useLevel(app.permissions);
    const query = useSignalValue(() => app.model.$.filters.q.value);
    return () => {
      const canEdit = permissions.can('update', USER_SUBJECT);
      const canDelete = permissions.can('delete', USER_SUBJECT);
      const pageIndex = table.pageIndex.value;
      const pageCount = table.pageCount.value;
      const rows = table.rows.value;
      const page = pageIndex + 1;
      const actions: VNodeChild = canEdit
        ? [
            h(
              'button',
              {
                type: 'button',
                'data-testid': 'btn-undo',
                disabled: !edits.canUndo.value,
                onClick: () => edits.undo(),
              },
              t('users.undo')
            ),
            h(
              'button',
              {
                type: 'button',
                'data-testid': 'btn-redo',
                disabled: !edits.canRedo.value,
                onClick: () => edits.redo(),
              },
              t('users.redo')
            ),
          ]
        : [h('span', { 'data-testid': 'users-readonly', class: 'muted' }, t('users.readonly'))];
      return h('section', { 'data-testid': 'page-users' }, [
        h('h1', t('users.title')),
        h('div', { class: 'row' }, [
          h('input', {
            type: 'search',
            'data-testid': 'users-search',
            placeholder: t('users.search'),
            'aria-label': t('users.search'),
            value: query.value,
            onInput: (event: Event) => setSearch(app, inputValue(event)),
          }),
          ...actions,
        ]),
        h('table', { 'data-testid': 'users-table' }, [
          h('thead', [
            h('tr', [
              h('th', t('users.col.name')),
              h('th', t('users.col.email')),
              h('th', t('users.col.city')),
              h('th', t('users.col.actions')),
            ]),
          ]),
          h('tbody', [
            ...rows.map(({ key, value: user }) =>
              h('tr', { key, 'data-testid': `user-row-${user.id}`, 'data-user-id': user.id }, [
                h('td', { 'data-testid': `user-name-${user.id}` }, user.name),
                h('td', user.email),
                h('td', user.city),
                h('td', { class: 'row' }, [
                  canEdit
                    ? link(userTarget(app, user.id), `user-edit-${user.id}`, t('users.edit'))
                    : null,
                  canDelete
                    ? h(
                        'button',
                        {
                          type: 'button',
                          'data-testid': `user-delete-${user.id}`,
                          onClick: () => deleteUser(app, user.id),
                        },
                        t('users.delete')
                      )
                    : null,
                ]),
              ])
            ),
            rows.length === 0
              ? h('tr', [
                  h(
                    'td',
                    { colspan: 4, 'data-testid': 'users-empty', class: 'muted' },
                    t('users.empty')
                  ),
                ])
              : null,
          ]),
        ]),
        h('div', { class: 'row' }, [
          h(
            'button',
            {
              type: 'button',
              'data-testid': 'users-prev',
              disabled: pageIndex === 0,
              onClick: () => app.users.prevPage(),
            },
            t('users.prev')
          ),
          h(
            'span',
            { 'data-testid': 'users-page', 'data-page': page, 'data-page-count': pageCount },
            t('users.page', { page, count: pageCount })
          ),
          h(
            'button',
            {
              type: 'button',
              'data-testid': 'users-next',
              disabled: pageIndex >= pageCount - 1,
              onClick: () => app.users.nextPage(),
            },
            t('users.next')
          ),
        ]),
      ]);
    };
  },
});

const UserPage = defineComponent({
  name: 'UserPage',
  props: { id: { type: String, required: true } },
  setup(props) {
    const app = useApp();
    const { t } = useLevel(app.language);
    // Форма правит черновик, а не модель: сохранение — один шаг отмены.
    const user = findUser(app, props.id);
    const draft = ref<Required<DemoUserPatch>>({
      name: user?.name ?? '',
      email: user?.email ?? '',
      city: user?.city ?? '',
    });
    const save = (event: Event): void => {
      event.preventDefault();
      if (editUser(app, props.id, draft.value)) void app.router.navigate(usersTarget(app));
    };
    return () => {
      if (!user) {
        return h('section', { 'data-testid': 'page-user' }, [
          h('h1', t('user.title')),
          h('p', { 'data-testid': 'user-missing' }, t('user.missing')),
        ]);
      }
      return h('section', { 'data-testid': 'page-user' }, [
        h('h1', `${t('user.title')}: ${user.name}`),
        h('form', { 'data-testid': 'user-form', novalidate: true, onSubmit: save }, [
          ...(['name', 'email', 'city'] as const).map((name) =>
            h('label', { key: name }, [
              t(`user.${name}`),
              h('input', {
                'data-testid': `input-${name}`,
                value: draft.value[name],
                onInput: (event: Event) => {
                  draft.value = { ...draft.value, [name]: inputValue(event) };
                },
              }),
            ])
          ),
          h('div', { class: 'row' }, [
            h(
              'button',
              {
                type: 'submit',
                'data-testid': 'btn-save',
                disabled: draft.value.name.trim() === '',
              },
              t('user.save')
            ),
            link(usersTarget(app), 'btn-cancel', t('user.cancel')),
          ]),
        ]),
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
    const radio = (name: string, value: string, checked: boolean, onChange: () => void): VNode =>
      h('label', { key: value }, [
        h('input', {
          type: 'radio',
          name,
          value,
          'data-testid': `settings-${name}-${value}`,
          checked,
          onChange,
        }),
        t(`${name}.${value}`),
      ]);
    return () =>
      h('section', { 'data-testid': 'page-settings' }, [
        h('h1', t('settings.title')),
        h('fieldset', [
          h('legend', t('settings.theme')),
          ...THEMES.map((value) =>
            radio('theme', value, settings.value.theme === value, () =>
              setSettings(app, { theme: value })
            )
          ),
        ]),
        h('fieldset', [
          h('legend', t('settings.language')),
          ...DEMO_LANGUAGES.map((code) =>
            radio('language', code, settings.value.lang === code, () =>
              setSettings(app, { lang: code })
            )
          ),
        ]),
      ]);
  },
});

const NotFoundPage = defineComponent({
  name: 'NotFoundPage',
  setup() {
    const app = useApp();
    const { t } = useLevel(app.language);
    return () =>
      h('section', { 'data-testid': 'page-not-found' }, [
        h('h1', t('notFound.title')),
        link({ name: 'home' }, 'not-found-home', t('nav.home')),
      ]);
  },
});

/** Страница текущего маршрута. */
const RoutePage = defineComponent({
  name: 'RoutePage',
  setup() {
    const app = useApp();
    const { match } = useLevel(app.router);
    return () => {
      const current = match.value;
      switch (current?.name) {
        case 'home':
          return h(HomePage);
        case 'login':
          return h(LoginPage);
        case 'users':
          return h(UsersPage);
        case 'user':
          return h(UserPage, { key: current.params.id, id: current.params.id });
        case 'settings':
          return h(SettingsPage);
        default:
          return h(NotFoundPage);
      }
    };
  },
});

/** Уведомления: текст — на языке приложения, курсор над списком останавливает таймеры. */
const Notices = defineComponent({
  name: 'DemoNotices',
  setup() {
    const app = useApp();
    const notifications = useLevel(app.notifications);
    const { t } = useLevel(app.language);
    return () =>
      h(
        'ol',
        {
          'data-testid': 'notifications',
          'aria-live': 'polite',
          'aria-label': t('notices.label'),
          class: 'notices',
          onMouseenter: () => notifications.pause(),
          onMouseleave: () => notifications.resume(),
        },
        notifications.items.value.map((notice) =>
          h('li', { key: notice.id, 'data-testid': 'notice', 'data-kind': notice.kind }, [
            h('span', { 'data-testid': 'notice-text' }, notice.text),
            h(
              'button',
              {
                type: 'button',
                'data-testid': 'notice-dismiss',
                'aria-label': t('notice.dismiss'),
                onClick: () => notifications.dismiss(notice.id),
              },
              '×'
            ),
          ])
        )
      );
  },
});

/** Приложение целиком: корень с маршрутом и статусом входа. */
export const Shell = defineComponent({
  name: 'DemoShell',
  setup() {
    const app = useApp();
    const { match } = useLevel(app.router);
    const auth = useLevel(app.auth);
    const { t } = useLevel(app.language);
    return () => {
      const current = match.value;
      // Пока вход не известен, защищённую страницу не рисуем: защита решит, пускать ли на неё.
      const waiting =
        auth.status.value === 'restoring' ||
        (current?.route.meta?.auth === true && !auth.isAuthenticated.value);
      return h(
        'div',
        {
          'data-testid': 'app-root',
          'data-route': current?.name ?? 'not-found',
          'data-auth': auth.status.value,
        },
        [
          h(Header),
          h('main', [
            waiting ? h('p', { 'data-testid': 'app-loading' }, t('app.loading')) : h(RoutePage),
          ]),
          h(Notices),
        ]
      );
    };
  },
});
