import js from '@eslint/js';
import tseslint from 'typescript-eslint';
import reactHooks from 'eslint-plugin-react-hooks';
import react from 'eslint-plugin-react';
import globals from 'globals';
import { defineConfig, globalIgnores } from 'eslint/config';

/**
 * Границы слоёв `@reformer/core` — используются в двух блоках ниже.
 *
 * `allowTypeImports` намеренный: `form/types/` описывает компонент поля через
 * `ComponentType`/`ElementType`; они стираются при компиляции и рантайма не тянут.
 */
const REACT_MESSAGE =
  'Зависимость от React живёт только в src/platforms/** и отдаётся входом @reformer/core/react. ' +
  'Слои model, form и i18n платформо-независимы и в рантайме, и в типах: новый хук или подписку ' +
  'добавляйте в platforms/react, а компонент узла схемы типизируйте как ComponentRef.';

/**
 * Пакеты React перечислены через `paths` (точное совпадение спецификатора), а НЕ через
 * `patterns`: в `patterns` действует gitignore-синтаксис, где `react` матчит ЛЮБОЙ сегмент
 * пути — запрет ложно срабатывал бы на `../platforms/react/index` с неверным сообщением.
 */
const NO_REACT_PATHS = [
  'react',
  'react-dom',
  'use-sync-external-store',
  'use-sync-external-store/shim',
].map((name) => ({ name, allowTypeImports: false, message: REACT_MESSAGE }));

/**
 * Уровни над моделью, которые не импортируют друг друга: тема, язык, таблица и уровни, каталоги
 * которых появятся (вход, права, уведомления, маршрутизация, сохранение, отмена). Загрузка
 * (resource) сюда не входит: она примитив, на котором стоит таблица.
 */
const LEVEL_PEER_DIRS = [
  'theme',
  'language',
  'table',
  'auth',
  'permissions',
  'notifications',
  'router',
  'persist',
  'undo',
];
const LEVEL_PEERS = LEVEL_PEER_DIRS.flatMap((dir) => [`**/${dir}/**`, `**/${dir}`]);

/**
 * Импорт чужого уровня, кроме его токена (`../auth/token`). Регулярное выражение, а не `group` с
 * отрицанием: в синтаксисе gitignore файл внутри исключённого каталога (`auth`) отрицанием не
 * вернуть, и токен остался бы под запретом.
 */
const LEVEL_PEER_IMPORT = `^(?:\\.{1,2}/)+(?:${LEVEL_PEER_DIRS.join('|')})(?:/(?!token$).*)?$`;

/**
 * Всё над моделью — модель о них не знает: набор уровня (levels), уровни, загрузка, контейнер
 * приложения (app) и инструменты (devtools).
 */
const LEVEL_DIRS = [
  '**/levels/**',
  ...LEVEL_PEERS,
  '**/resource/**',
  '**/app/**',
  '**/app',
  '**/devtools/**',
];

/**
 * Форма над моделью: из набора уровня — только определение (`levels/define-level`, токены —
 * `levels/token`), на нём стоит форма как уровень (`src/form/app`). Контейнер приложения, уровни,
 * загрузку и инструменты форма не импортирует — её передают им, а не наоборот; сборка формы
 * (`src/form` вне `app`) о форме-уровне не знает. Выражение — от любого каталога внутри
 * `src/form`: выход наружу на эти каталоги и спуск в `./app`.
 */
const FORM_UPWARD = {
  regex: `^(?:\\.{1,2}/)+(?:levels/(?!define-level$|token$)|(?:app|devtools|resource|${LEVEL_PEER_DIRS.join('|')})(?:/|$))`,
  message:
    'Форма стоит на модели: из набора уровня — только определение уровня (levels/define-level, ' +
    'levels/token). Контейнер приложения, уровни, загрузку и инструменты форма не импортирует; ' +
    'форма как уровень — в src/form/app, сборка формы о ней не знает.',
};

const NO_PLATFORMS = {
  group: ['**/platforms/**', '**/platforms'],
  message:
    'Обратная зависимость слой→платформа запрещена: model, form и i18n не знают про биндинги. ' +
    'Платформу отдаёт её вход-мост — src/react.ts, src/vue.ts, src/angular.ts ' +
    '(@reformer/core/react, /vue, /angular).',
};

/**
 * Vue и Angular — как React: зависимость от фреймворка живёт только в его мосте
 * (src/platforms/vue, src/platforms/angular). Регулярные выражения, а не `group`: в синтаксисе
 * gitignore `vue` совпал бы с сегментом пути `../platforms/vue/…`. Типы запрещены тоже.
 */
const NO_VUE = {
  regex: '^(?:vue|@vue/.+)$',
  message:
    'Зависимость от Vue живёт только в src/platforms/vue/** и отдаётся входом @reformer/core/vue.',
};
const NO_ANGULAR = {
  regex: '^@angular/',
  message:
    'Зависимость от Angular живёт только в src/platforms/angular/** и отдаётся входом ' +
    '@reformer/core/angular.',
};

/**
 * Мосты к фреймворкам (src/platforms/<фреймворк>) и их входы (src/<фреймворк>.ts): значения
 * рантайма ядра — только голым спецификатором входа (`@reformer/core/model`, `/app`, `/i18n`…).
 * Относительный импорт за пределы своей платформы в dist положил бы мост в общий чанк с рантаймом,
 * и ремоут микрофронтенда, вшивая мост, вшил бы вторую копию ядра (страж по dist —
 * tests/model/subpath-single-runtime.test.ts). Относительно можно типы (они стираются) и общий для
 * мостов хелпер среды `platforms/environment`. Чужой фреймворк мосту запрещён.
 */
const BRIDGE_MESSAGE =
  'Мост к фреймворку берёт рантайм ядра голым спецификатором входа (@reformer/core/model, ' +
  '/app, /i18n…), а не относительным импортом: иначе в dist мост делит чанк с рантаймом, и ремоут ' +
  'микрофронтенда вшивает вторую копию ядра. Относительно — только типы (import type) и ' +
  'platforms/environment.';
/**
 * Корень `@reformer/core` — форма целиком: мост его не импортирует, иначе ремоут без форм выносил
 * бы общим модулем и её (страж по dist — tests/model/subpath-single-runtime.test.ts). Типы можно.
 */
const NO_CORE_ROOT = {
  name: '@reformer/core',
  allowTypeImports: true,
  message:
    'Мост не импортирует корень @reformer/core (форму целиком): значения — из узких входов ' +
    '(@reformer/core/model, /app, /render…), гард ноды — по её метке вида.',
};
const BRIDGES = {
  react: { paths: [NO_CORE_ROOT], patterns: [NO_VUE, NO_ANGULAR] },
  vue: { paths: [NO_CORE_ROOT, ...NO_REACT_PATHS], patterns: [NO_ANGULAR] },
  angular: { paths: [NO_CORE_ROOT, ...NO_REACT_PATHS], patterns: [NO_VUE] },
};
const BRIDGE_TESTS = ['**/*.test.ts', '**/*.test.tsx', '**/*.type-test.ts'];
/** Глубина каталога внутри моста → сколько `../` выводят из него. */
const BRIDGE_DEPTHS = [0, 1, 2];
const BRIDGE_BOUNDARIES = Object.entries(BRIDGES).flatMap(([framework, foreign]) => [
  {
    files: [`packages/reformer/src/${framework}.ts`],
    rules: {
      '@typescript-eslint/no-restricted-imports': [
        'error',
        {
          patterns: [
            {
              regex: `^\\.(?!/platforms/${framework}/)`,
              allowTypeImports: true,
              message: BRIDGE_MESSAGE,
            },
            ...foreign.patterns,
          ],
          paths: foreign.paths,
        },
      ],
    },
  },
  ...BRIDGE_DEPTHS.map((depth) => ({
    files: [`packages/reformer/src/platforms/${framework}/${'*/'.repeat(depth)}*.{ts,tsx}`],
    ignores: BRIDGE_TESTS,
    rules: {
      '@typescript-eslint/no-restricted-imports': [
        'error',
        {
          patterns: [
            {
              regex: `^(?:\\.\\./){${depth + 1}}(?!environment$)`,
              allowTypeImports: true,
              message: BRIDGE_MESSAGE,
            },
            ...foreign.patterns,
          ],
          paths: foreign.paths,
        },
      ],
    },
  })),
]);

/**
 * Домены-плагины проекта-образца билдера: `.ui_builder/plugins/<домен>/{core,<плагин>}`.
 *
 * Пока домены жили внутри билдера, их границы стерёг его eslint.config.js по псевдониму
 * `@/plugins/…`. Пакетами они ходят к ядру относительным путём, и стеречь приходится путь:
 *
 *   плагин → контракт (`@reformer/builder-plugin-api`, без `/internal`), ядро СВОЕГО домена, свой src/
 *   ядро   → то же и без React: интерфейс — работа плагинов домена
 *
 * Сосед по домену достижим только через точки расширения и возможности: иначе его нельзя
 * ни выключить, ни заменить, а сборка каждого плагина вложила бы в себя копию соседа.
 * Каталог `integration/` под правило не попадает намеренно: он проверяет собранное приложение
 * и обязан знать и оболочку (`@/…`), и все плагины домена сразу.
 */
const DOMAIN_PLUGINS = 'projects/reformer-builder-playground/.ui_builder/plugins/*';

const DOMAIN_PLUGIN_BOUNDARY = [
  {
    regex: '^@/',
    message:
      'Плагин проекта не видит исходников билдера: платформа доступна только через ' +
      '@reformer/builder-plugin-api',
  },
  {
    // Второй вход пакета — примитивы целиком, для оболочки. Плагин обязан обходиться контрактом:
    // иначе его сборка зависела бы от того, чего у стороннего автора плагина нет.
    regex: '^@reformer/builder-plugin-api/internal$',
    message: 'Плагину — только контракт: @reformer/builder-plugin-api, без /internal',
  },
  {
    // Выход из своего пакета вверх и вход в `src/` другого — это сосед по домену. Ядро лежит
    // без `src/` (`../../core/…`), общие помощники тестов — в `.shared`: под шаблон не попадают.
    regex: '^(?:\\.\\./)+(?:[^./][^/]*/src|integration)(?:/|$)',
    message:
      'Соседний плагин домена — только через SDK (точки расширения, возможности); общий ' +
      'предметный код кладите в ядро домена (core/)',
  },
  {
    // Выход в ЧУЖОЙ домен: каталог домена, а за ним его ядро, проверки или плагин
    // (`../../../reformer/core/…`). Своё ядро под шаблон не попадает: за цепочкой `../` у него
    // сразу `core`, а не имя домена. Без этого правила общий плагин мог бы тихо опереться на ядро
    // стека — и общим быть перестал бы.
    regex: '^(?:\\.\\./)+[^./][^/]*/(?:core|integration|[^./][^/]*/src)(?:/|$)',
    message:
      'Чужой домен — только через SDK (точки расширения, возможности): плагин видит лишь ядро ' +
      'своего домена',
  },
];

/**
 * Через `paths`, а не `patterns`: в `patterns` действует gitignore-синтаксис, где `react`
 * совпадает с ЛЮБЫМ сегментом пути (см. NO_REACT_PATHS выше).
 */
const DOMAIN_CORE_NO_REACT = ['react', 'react/jsx-runtime', 'react-dom', 'react-dom/client'].map(
  (name) => ({ name, message: 'Ядро домена без React: интерфейс — работа плагинов домена' })
);

export default defineConfig([
  globalIgnores([
    // Отладочные слоты стенда MCP: формы агента и страницы стенда, в репозитории их нет (.gitignore).
    'projects/react-playground/src/pages/debug/mcp-*/',
    '**/dist',
    '**/node_modules',
    '**/coverage',
    '**/build',
    '**/.docusaurus',
    // Кэш сборки Angular CLI (angular-playground)
    '**/.angular',
    '**/.tmp',
    '**/.playwright-mcp',
    // Рабочие копии сеансов Claude Code (EnterWorktree) — копии всего репозитория, по 1–2 ГБ.
    // ESLint не читает ни .gitignore, ни .git/info/exclude: без строки `eslint . --fix` правил бы
    // файлы в чужих рабочих копиях.
    '.claude/worktrees/**',
    // Auto-generated mock handlers (msw + vite-plugin-mock-server)
    '**/_generated/**',
    // Auto-generated API docs from JSDoc
    'projects/reformer-doc/docs/api/**',
    // Сборка клиента @reformer/builder для публикации (`npm run build:client`): рядом с `dist`,
    // в git не едет, исключена .gitignore пакета, которого ESLint не читает
    'projects/reformer-builder/client',
    // Сборка плагинов проекта-образца для билдера: main.js в корне каталога плагина (у кита
    // HexaUI — 4 МБ, у плагина ИИ — 8). В git не едет, но исключена вложенным .gitignore, которого
    // ESLint не читает. Плагин лежит прямо в каталоге плагинов или в каталоге домена — два уровня
    'projects/reformer-builder-playground/.ui_builder/plugins/*/main.js',
    'projects/reformer-builder-playground/.ui_builder/plugins/*/*/main.js',
    // Модули той же сборки, которые импортируются отложенно (SDK каналов к моделям)
    'projects/reformer-builder-playground/.ui_builder/plugins/*/chunks',
    'projects/reformer-builder-playground/.ui_builder/plugins/*/*/chunks',
    // строку, исключены вложенным .gitignore каталога сервера
    'projects/reformer-builder-playground/.ui_builder/mcp/*/server.js',
  ]),

  // Базовая конфигурация для всего TS/JS
  {
    files: ['**/*.{js,mjs,cjs,ts,jsx,tsx}'],
    extends: [js.configs.recommended, tseslint.configs.recommended],
    languageOptions: {
      parserOptions: {
        tsconfigRootDir: import.meta.dirname,
      },
    },
    rules: {
      'react/no-unescaped-entities': 'off',
      // ^_ префикс — соглашение проекта для intentionally-unused
      // (placeholder vars, ignored params, type parameters в declarations).
      '@typescript-eslint/no-unused-vars': [
        'error',
        {
          argsIgnorePattern: '^_',
          varsIgnorePattern: '^_',
          caughtErrorsIgnorePattern: '^_',
          destructuredArrayIgnorePattern: '^_',
        },
      ],
    },
  },

  // React hooks plugin — для всех TSX и для hooks/use* файлов.
  // Рендереры и хосты Vue и Angular исключены: `use*.ts` там — composable Vue или сервис Angular,
  // правила хуков React к ним неприменимы и дают ложные срабатывания.
  {
    files: ['**/*.{jsx,tsx}', '**/hooks/**/*.{ts,tsx}', '**/use*.{ts,tsx}'],
    ignores: [
      'packages/reformer-renderer-vue/**',
      'packages/reformer-renderer-angular/**',
      'packages/reformer-kit-vuetify/**',
      'packages/reformer-kit-taiga/**',
      'projects/vue-playground/**',
      'projects/angular-playground/**',
    ],
    plugins: { 'react-hooks': reactHooks },
    rules: {
      ...reactHooks.configs.recommended.rules,
      // refs-during-render: ref-capture pattern (submitRef.current = handler in body)
      // используется в playground v10 для stable closure-capture без zaшумления deps.
      // Idiomatic React pattern, выключаем глобально.
      'react-hooks/refs': 'off',
    },
  },

  // Node env для скриптов, CLI-launcher'ов и конфигов (включая вложенные в packages/projects)
  {
    files: [
      '**/scripts/**/*.{js,mjs,cjs}',
      // Харнесс eval'а — такой же node-скрипт: поднимает MCP-сервер как дочерний процесс
      // и печатает отчёт. Живёт рядом с пакетом (packages/*/eval/), а не в scripts/.
      '**/eval/**/*.{js,mjs,cjs}',
      '**/bin/**/*.{js,mjs,cjs}',
      // Плагин dev-сервера, которым билдер встраивается в приложение: его грузит конфиг сборки.
      'projects/reformer-builder/vite/**/*.mjs',
      // Общие скрипты сборки плагинов проекта-образца (генератор их таблиц стилей): запускаются
      // node'ом из каталога пакета плагина, а не исполняются в браузере.
      'projects/reformer-builder-playground/.ui_builder/plugins/.shared/**/*.mjs',
      // Плагины и лоадеры сайта документации: их грузит Docusaurus (webpack) в node.
      'projects/reformer-doc/plugins/**/*.{js,mjs,cjs}',
      '**/*.config.{js,mjs,cjs,ts}',
      '**/.*rc.{js,mjs,cjs}',
      '**/vite.config.*',
      '**/vitest.config.*',
      '**/playwright.config.*',
      '**/postcss.config.*',
      '**/tailwind.config.*',
    ],
    languageOptions: {
      globals: {
        ...globals.node,
      },
    },
  },

  // Browser env для frontend
  {
    files: ['projects/**/*.{ts,tsx,jsx}', 'packages/**/*.{ts,tsx}'],
    languageOptions: {
      globals: {
        ...globals.browser,
      },
    },
  },

  // React plugin для Docusaurus-документации
  {
    files: ['projects/reformer-doc/**/*.{ts,tsx,jsx}'],
    plugins: { react },
    rules: {
      ...react.configs.recommended.rules,
      'react/react-in-jsx-scope': 'off',
      'react/prop-types': 'off',
    },
  },

  // ─────────────────────────────────────────────────────────────────────────
  // Границы слоёв @reformer/core.
  //
  // 1. model ⇏ form (M1-модуляризация): реактивный субстрат (signals + модель + value-операции +
  //    producer-флаг + утилиты) НЕ импортирует form-слой. Обратное (form → model) разрешено.
  //    Держит слои расцепленными для subpath `@reformer/core/model`.
  // 2. model ⇏ react и form ⇏ react: зависимость от React живёт только в src/platforms/**.
  //    Type-only импорты запрещены тоже (см. NO_REACT_PATHS): типы схемы не тянут типы React.
  // 3. model ⇏ platforms и form ⇏ platforms: обратной зависимости слой→платформа нет.
  // 4. Корневой вход и вход i18n ⇏ platforms: React отдаёт только src/react.ts.
  //
  // ВАЖНО: новые паттерны для model/** дописываются В ЭТОТ блок. Отдельный блок с тем же
  // правилом для тех же файлов перезаписал бы его целиком — flat-config мержит по ключу
  // правила, а не по элементам patterns, и граница model⇏form исчезла бы молча.
  // ─────────────────────────────────────────────────────────────────────────
  {
    files: ['packages/reformer/src/signals.ts', 'packages/reformer/src/model/**/*.ts'],
    rules: {
      '@typescript-eslint/no-restricted-imports': [
        'error',
        {
          patterns: [
            {
              group: ['**/form/**', '**/form'],
              message:
                'Граница model⇏form: модуль model (src/model, src/signals) не импортирует form-слой ' +
                '(src/form/**: ноды/create-form/реестр/валидацию/схемы/DSL). Обратное направление ' +
                'form→model разрешено. model — строго реактивный: без форм/валидации/схем.',
            },
            {
              group: LEVEL_DIRS,
              message:
                'Граница model⇏уровни: модель не знает о том, что над ней: набор уровня, уровни ' +
                '(тема, язык, таблица, загрузка, …), контейнер приложения и инструменты. Они ' +
                'строятся на модели, обратного направления нет.',
            },
            NO_PLATFORMS,
            NO_VUE,
            NO_ANGULAR,
          ],
          paths: NO_REACT_PATHS,
        },
      ],
    },
  },

  // Набор уровня (src/levels): строится только на модели (src/model, проверка среды
  // src/runtime-environment) и сигналах. Ни уровней, ни их токенов, ни загрузки (resource), ни
  // формы, локализации, контейнера и платформ — на наборе стоят уровни, а не наоборот. Запрет —
  // регулярным выражением на любой выход из каталога, кроме модели: так под него попадают и
  // каталоги, которых ещё нет. Каталог плоский, поэтому `../` из него — всегда выход наружу.
  {
    files: ['packages/reformer/src/levels/**/*.ts'],
    rules: {
      '@typescript-eslint/no-restricted-imports': [
        'error',
        {
          patterns: [
            {
              regex: '^\\.\\./(?!model(?:/|$)|runtime-environment$)',
              message:
                'Набор уровня (src/levels) импортирует только модель: уровни, их токены, загрузка ' +
                '(resource), форма, локализация, контейнер и платформы стоят над ним.',
            },
            NO_VUE,
            NO_ANGULAR,
          ],
          paths: NO_REACT_PATHS,
        },
      ],
    },
  },

  // Уровни над моделью (src/{theme,language,table,resource,auth,permissions,notifications,router,
  // persist,undo}): строятся на модели, сигналах и наборе уровня (src/levels), без формы,
  // React и платформ, и не импортируют друг друга — их связывает модель приложения, правила и
  // зависимости по токенам. Чужой уровень виден только через свой `token.ts` (`../auth/token`):
  // токен — ключ и тип лица, без реализации. Таблица опирается на загрузку (resource) — это
  // разрешено: resource не уровень UI, а примитив загрузки. Контейнер приложения (src/app) и
  // инструменты (src/devtools) стоят над уровнями — уровни о них не знают.
  {
    files: [
      'packages/reformer/src/theme/**/*.ts',
      'packages/reformer/src/language/**/*.ts',
      'packages/reformer/src/table/**/*.ts',
      'packages/reformer/src/resource/**/*.ts',
      'packages/reformer/src/auth/**/*.ts',
      'packages/reformer/src/permissions/**/*.ts',
      'packages/reformer/src/notifications/**/*.ts',
      'packages/reformer/src/router/**/*.ts',
      'packages/reformer/src/persist/**/*.ts',
      'packages/reformer/src/undo/**/*.ts',
    ],
    rules: {
      '@typescript-eslint/no-restricted-imports': [
        'error',
        {
          patterns: [
            {
              group: ['**/form/**', '**/form'],
              message:
                'Уровни UI не импортируют form-слой: состояние формы им недоступно напрямую. ' +
                'Связь с формой — через общую модель приложения (форма и уровень пишут одни сигналы).',
            },
            {
              regex: LEVEL_PEER_IMPORT,
              message:
                'Уровни не импортируют друг друга: их связывает модель приложения (привязка к полю), ' +
                'правила и зависимости по токенам. Чужой уровень виден только через его token.ts.',
            },
            {
              group: ['**/app/**', '**/app', '**/devtools/**', '**/devtools'],
              message:
                'Уровни не знают о контейнере приложения и инструментах: контейнер собирает уровни, ' +
                'а не наоборот. Нужное уровню приходит через ctx (deps, env).',
            },
            NO_PLATFORMS,
            NO_VUE,
            NO_ANGULAR,
          ],
          paths: NO_REACT_PATHS,
        },
      ],
    },
  },

  // Контейнер приложения (src/app): строится на модели и наборе уровня (src/levels). Уровни,
  // форму и платформы он не импортирует — уровни ему передаёт приложение, а привязки фреймворков
  // стоят над ним. Инструменты отладки (src/devtools) стоят над контейнером и берут его
  // публичный контракт (src/app) и модель — с теми же запретами: уровни, форма, платформы.
  {
    files: ['packages/reformer/src/app/**/*.ts', 'packages/reformer/src/devtools/**/*.ts'],
    rules: {
      '@typescript-eslint/no-restricted-imports': [
        'error',
        {
          patterns: [
            {
              group: ['**/form/**', '**/form'],
              message:
                'Контейнер приложения и инструменты отладки не импортируют form-слой: форма — ' +
                'уровень, который контейнеру передаёт приложение.',
            },
            {
              group: [...LEVEL_PEERS, '**/resource/**', '**/resource', '**/devtools/**'],
              message:
                'Контейнер приложения и инструменты отладки не импортируют уровни: их собирает ' +
                'приложение (createApp({ levels })), а контейнер знает только набор уровня ' +
                '(src/levels). Контейнер не знает и инструментов отладки — они стоят над ним.',
            },
            NO_PLATFORMS,
            NO_VUE,
            NO_ANGULAR,
          ],
          paths: NO_REACT_PATHS,
        },
      ],
    },
  },

  // form-слой: без рантайма React, без обратной зависимости на платформенные биндинги и без
  // контейнера приложения и уровней (FORM_UPWARD): форма как уровень стоит на определении уровня.
  {
    files: ['packages/reformer/src/form/**/*.ts'],
    rules: {
      '@typescript-eslint/no-restricted-imports': [
        'error',
        { patterns: [FORM_UPWARD, NO_PLATFORMS, NO_VUE, NO_ANGULAR], paths: NO_REACT_PATHS },
      ],
    },
  },

  // Реестр «ручка модели → нода формы»: заполняет сборка, читают валидация (разнос замечаний) и
  // поведение (state-операции). Уровень формы, отправка и поток шагов нод не касаются — им ноды
  // достаются через раннер валидации.
  //
  // ВАЖНО: FORM_UPWARD, NO_PLATFORMS и NO_REACT_PATHS повторены здесь намеренно. Flat-config мержит
  // по ключу правила, а не по элементам patterns: без них этот блок молча снял бы для своих файлов
  // запреты блока form/** выше.
  {
    files: [
      'packages/reformer/src/form/form-level.ts',
      'packages/reformer/src/form/submission.ts',
      'packages/reformer/src/form/flow/**/*.ts',
    ],
    rules: {
      '@typescript-eslint/no-restricted-imports': [
        'error',
        {
          patterns: [
            {
              group: ['**/signal-node-registry'],
              message:
                'Реестр «ручка → нода» заполняет сборка, читают валидация и поведение. Уровень ' +
                'формы, отправка и поток нод не касаются: касание и замечания — опции раннера ' +
                '(`runAndApply(…, { touch })`, `controller.run({ touch })`).',
            },
            FORM_UPWARD,
            NO_PLATFORMS,
            NO_VUE,
            NO_ANGULAR,
          ],
          paths: NO_REACT_PATHS,
        },
      ],
    },
  },

  // i18n-слой и встроенные локали: данные и чистые функции, без React и без платформенных
  // биндингов. React-привязка (контекст, провайдер, хуки) лежит в src/platforms/react/i18n
  // и отдаётся входом src/react.ts.
  //
  // Сюда же — корневой вход и вход i18n: они собирают слои и обязаны оставаться без React,
  // иначе `import '@reformer/core'` снова потянет его на сервере.
  //
  // И вход render с его слоем: общее для рендереров схемы на React, Vue и Angular. Импорт React
  // здесь сломал бы рендереры двух других слоёв представления.
  {
    files: [
      'packages/reformer/src/i18n/**/*.ts',
      'packages/reformer/src/locale/**/*.ts',
      'packages/reformer/src/render/**/*.ts',
      'packages/reformer/src/index.ts',
      'packages/reformer/src/i18n.ts',
      'packages/reformer/src/render.ts',
    ],
    rules: {
      '@typescript-eslint/no-restricted-imports': [
        'error',
        { patterns: [NO_PLATFORMS, NO_VUE, NO_ANGULAR], paths: NO_REACT_PATHS },
      ],
    },
  },

  // Мосты к фреймворкам — см. BRIDGE_BOUNDARIES.
  ...BRIDGE_BOUNDARIES,

  // Границы доменов-плагинов проекта-образца билдера — см. DOMAIN_PLUGIN_BOUNDARY.
  {
    files: [`${DOMAIN_PLUGINS}/*/src/**/*.{ts,tsx}`],
    rules: { 'no-restricted-imports': ['error', { patterns: DOMAIN_PLUGIN_BOUNDARY }] },
  },
  {
    files: [`${DOMAIN_PLUGINS}/core/**/*.{ts,tsx}`],
    rules: {
      'no-restricted-imports': [
        'error',
        { patterns: DOMAIN_PLUGIN_BOUNDARY, paths: DOMAIN_CORE_NO_REACT },
      ],
    },
  },
]);
