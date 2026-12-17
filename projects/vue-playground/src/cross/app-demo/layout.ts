/**
 * Оболочка демо приложения: шапка (навигация, язык, тема, вошедший), страница маршрута и
 * уведомления. Всё читается из лиц уровней (`useLevel`): компонент перерисовывается, только когда
 * сменился сигнал, который он прочитал.
 */
import { defineComponent, h, type Component } from 'vue';
import { VApp } from 'vuetify/components/VApp';
import { VBtn } from 'vuetify/components/VBtn';
import type { ThemePreference } from '@reformer/core/theme';
import { useApp, useLevel } from '@reformer/core/vue';
import { DEMO_LANGUAGES, logout } from 'app-demo';
import { RouteLink } from './link';
import { RoutePage } from './pages';

const THEMES: readonly ThemePreference[] = ['light', 'dark', 'system'];

/**
 * Кнопка-переключатель шапки: выбранная залита цветом и отмечена `aria-pressed`.
 *
 * @param pressed - Выбрана ли кнопка.
 * @returns Свойства `VBtn`.
 */
const toggleProps = (pressed: boolean) => ({
  size: 'small',
  color: pressed ? 'primary' : undefined,
  variant: pressed ? 'flat' : 'outlined',
  'aria-pressed': String(pressed),
});

/**
 * Приложение целиком: корень с маршрутом и статусом входа — для e2e и стилей. Тема Vuetify — та
 * же, что у уровня темы: компоненты кита и разметка страницы темнеют вместе с классом `dark` на
 * `<html>`.
 */
export const AppShell = defineComponent({
  name: 'AppShell',
  setup() {
    const app = useApp();
    const { match } = useLevel(app.router);
    const auth = useLevel(app.auth);
    const { resolved } = useLevel(app.theme);
    const language = useLevel(app.language);
    return () => {
      const route = match.value;
      // Пока вход не известен, защищённую страницу не рисуем: защита решит, пускать ли на неё.
      const waiting =
        auth.status.value === 'restoring' ||
        (route?.route.meta?.auth === true && !auth.isAuthenticated.value);
      // Vue монтирует синхронно — раньше, чем загрузчик языка отдаст первый словарь: без этой
      // ветки первая отрисовка показала бы ключи вместо текстов. Словарь демо приходит за
      // несколько микрозадач, до первой отрисовки браузера.
      const content =
        language.status.value === 'loading'
          ? []
          : [
              h(AppHeader),
              h(
                'main',
                { class: 'demo-main' },
                waiting
                  ? h(
                      'p',
                      { 'data-testid': 'app-loading', class: 'demo-muted' },
                      language.t('app.loading')
                    )
                  : h(RoutePage)
              ),
              h(AppNotices),
            ];
      return h(VApp, { theme: resolved.value }, () =>
        h(
          'div',
          {
            'data-testid': 'app-root',
            'data-route': route?.name ?? 'not-found',
            'data-auth': auth.status.value,
            class: 'demo-root',
          },
          content
        )
      );
    };
  },
});

const AppHeader = defineComponent({
  name: 'AppHeader',
  setup() {
    const app = useApp();
    const { user } = useLevel(app.auth);
    const { t } = useLevel(app.language);
    return () => {
      const account = user.value;
      return h('header', { class: 'demo-header' }, [
        h('div', { class: 'demo-header__inner' }, [
          h('span', { class: 'demo-header__title' }, t('app.title')),
          h('nav', { class: 'demo-header__nav' }, [
            h(RouteLink, { to: { name: 'home' }, exact: true, testId: 'nav-home' }, () =>
              t('nav.home')
            ),
            h(RouteLink, { to: { name: 'users' }, testId: 'nav-users' }, () => t('nav.users')),
            h(RouteLink, { to: { name: 'settings' }, testId: 'nav-settings' }, () =>
              t('nav.settings')
            ),
          ]),
          h('div', { class: 'demo-header__tools' }, [
            h(LanguageSwitch),
            h(ThemeSwitch),
            ...(account
              ? [
                  h('span', { 'data-testid': 'user-name' }, [
                    `${account.name} (${t(`role.${account.role}`)})`,
                  ]),
                  h(
                    VBtn as Component,
                    {
                      size: 'small',
                      variant: 'outlined',
                      'data-testid': 'btn-logout',
                      onClick: () => void logout(app),
                    },
                    () => t('auth.logout')
                  ),
                ]
              : [
                  h(RouteLink, { to: { name: 'login' }, testId: 'nav-login' }, () =>
                    t('nav.login')
                  ),
                ]),
          ]),
        ]),
      ]);
    };
  },
});

/** Язык: запрошенный отмечен `aria-pressed`, пока он грузится, на экране прежний. */
const LanguageSwitch = defineComponent({
  name: 'LanguageSwitch',
  setup() {
    const app = useApp();
    const { lang, t } = useLevel(app.language);
    return () =>
      h(
        'div',
        { class: 'demo-group', role: 'group', 'aria-label': t('settings.language') },
        DEMO_LANGUAGES.map((code) =>
          h(
            VBtn as Component,
            {
              key: code,
              ...toggleProps(lang.value === code),
              'data-testid': `language-${code}`,
              onClick: () => void app.language.set(code),
            },
            () => code.toUpperCase()
          )
        )
      );
  },
});

/** Тема: выбор пользователя; «как в системе» берёт тему системы. */
const ThemeSwitch = defineComponent({
  name: 'ThemeSwitch',
  setup() {
    const app = useApp();
    const { preference } = useLevel(app.theme);
    const { t } = useLevel(app.language);
    return () =>
      h(
        'div',
        { class: 'demo-group', role: 'group', 'aria-label': t('settings.theme') },
        THEMES.map((value) =>
          h(
            VBtn as Component,
            {
              key: value,
              ...toggleProps(preference.value === value),
              'data-testid': `theme-${value}`,
              onClick: () => app.theme.set(value),
            },
            () => t(`theme.${value}`)
          )
        )
      );
  },
});

/** Уведомления: текст — на языке приложения, курсор над списком останавливает таймеры. */
const AppNotices = defineComponent({
  name: 'AppNotices',
  setup() {
    const app = useApp();
    const { items } = useLevel(app.notifications);
    const { t } = useLevel(app.language);
    return () =>
      h(
        'ol',
        {
          'data-testid': 'notifications',
          'aria-live': 'polite',
          'aria-label': t('notices.label'),
          class: 'demo-notices',
          onMouseenter: () => app.notifications.pause(),
          onMouseleave: () => app.notifications.resume(),
        },
        items.value.map((notice) =>
          h(
            'li',
            {
              key: notice.id,
              'data-testid': 'notice',
              'data-kind': notice.kind,
              class: 'demo-notice',
            },
            [
              h('span', { 'data-testid': 'notice-text', class: 'demo-notice__text' }, notice.text),
              h(
                'button',
                {
                  type: 'button',
                  'data-testid': 'notice-dismiss',
                  'aria-label': t('notice.dismiss'),
                  class: 'demo-notice__dismiss',
                  onClick: () => app.notifications.dismiss(notice.id),
                },
                '×'
              ),
            ]
          )
        )
      );
  },
});
