import { themes as prismThemes } from 'prism-react-renderer';
import type { Config, Plugin } from '@docusaurus/types';
import type * as Preset from '@docusaurus/preset-classic';
import path from 'path';
import { existsSync, mkdirSync, writeFileSync } from 'fs';
import { createRequire } from 'module';
import { apiPage, isUnpublishedApiPage, remarkUnpublishedApiIndex } from './unpublished-api';
// This runs in Node.js - Don't use client-side code here (browser APIs, JSX...)

const require = createRequire(import.meta.url);

/** Заголовки страниц мостов ядра в справочнике API — как подписи их разделов в sidebars.ts. */
const API_PLATFORM_TITLES: Record<string, string> = {
  react: 'React',
  vue: 'Vue',
  angular: 'Angular',
};

/**
 * Инлайн-плагин для ЖИВЫХ демо @reformer/ui-kit:
 * 1. `configurePostCss` — подключает Tailwind v4 (@tailwindcss/postcss) в
 *    PostCSS-пайплайн Docusaurus, чтобы `src/css/reformer-demo.css`
 *    (theme+utilities+@source+@theme) компилировался.
 * 2. `configureWebpack` — дедуплицирует singleton-рантаймы (React, Radix,
 *    @preact/signals-core): одна копия на всё дерево, иначе ломаются
 *    `instanceof Signal` и React-контекст Radix при workspace-линке.
 *    Аналог `resolve.dedupe` из projects/react-playground/vite.config.ts.
 * 3. Импорт с суффиксом `?raw` отдаёт исходник файла строкой (`plugins/raw-source-loader.cjs`).
 *    На нём стоит `<LiveExample>`: пример импортируется дважды — как компонент и как
 *    текст, — поэтому вкладка «Код» показывает ровно то, что работает в превью.
 * 4. Один чанк на `@reformer/*` и общие рантаймы (клиентская production-сборка). Без него
 *    живые демо молча не показывали замечания: общий чанк `common` у Docusaurus собирает
 *    только модули, нужные половине страниц, поэтому ядро копировалось в чанк каждой страницы
 *    с демо, а объединение модулей (`concatenateModules`) делало каждую копию отдельным
 *    экземпляром. Нода, созданная ядром из чанка страницы, была чужой для `FormField` из
 *    основного бандла (глобальные MDX-компоненты): проверка ставила замечания, поле их не
 *    видело. В `docusaurus start` объединения нет — там всё работало, что и прятало поломку.
 * 5. Живые формы замера MCP (`src/components/mcp-benchmark/_generated/`) предзаполнены образцом:
 *    `plugins/mcp-prefill-loader.cjs` оборачивает фабрику модели прогона, не трогая файл на диске
 *    и его `?raw` во вкладке «Код».
 * 6. Визард живых форм замера MCP не прокручивает окно: файлам `_generated/` вместо
 *    `@reformer/ui-kit` достаётся `src/components/mcp-benchmark/embedded-ui-kit.tsx` — тот же кит,
 *    но `FormWizard` с `scrollToTop={false}`. Иначе «Далее» уводил к началу отчёта.
 */
/**
 * Старые адреса переехавших страниц ведут на новые. Карта — `doc-moves.json` (старый id
 * документа → новый): страницы ядра разложены по слоям «Основы», «Формы» и «Приложение», а на
 * прежние адреса ссылаются README пакетов, рецепты и внешние сайты.
 *
 * После сборки каждой локали плагин пишет по старому адресу страницу-переадресацию (`meta refresh`
 * и `location.replace` с якорем). Сборка падает, если новой страницы нет или старый адрес занят
 * настоящей страницей. В `docusaurus start` переадресаций нет: внутри сайта ссылки уже новые.
 */
function docRedirectsPlugin(): Plugin<void> {
  const moves = require('./doc-moves.json') as Record<string, string>;
  const page = (target: string): string =>
    '<!DOCTYPE html><html><head><meta charset="utf-8"><title>Страница переехала</title>' +
    `<link rel="canonical" href="${target}"><meta name="robots" content="noindex">` +
    `<meta http-equiv="refresh" content="0; url=${target}">` +
    `<script>location.replace(${JSON.stringify(target)} + location.search + location.hash)</script>` +
    `</head><body><a href="${target}">${target}</a></body></html>`;
  return {
    name: 'reformer-doc-redirects',
    async postBuild({ outDir, baseUrl }) {
      for (const [from, to] of Object.entries(moves)) {
        if (!existsSync(path.join(outDir, 'docs', `${to}.html`))) {
          throw new Error(`doc-moves.json: ${from} → ${to}, страницы ${to} в сборке нет`);
        }
        const file = path.join(outDir, 'docs', `${from}.html`);
        if (existsSync(file)) {
          throw new Error(
            `doc-moves.json: по адресу ${from} снова лежит страница — уберите переезд`
          );
        }
        mkdirSync(path.dirname(file), { recursive: true });
        writeFileSync(file, page(`${baseUrl}docs/${to}`));
      }
    },
  };
}

function reformerLiveDemoPlugin(): Plugin<void> {
  // Кит для живых форм замера MCP: визард без прокрутки окна (пункт 6).
  const embeddedUiKit = require.resolve('./src/components/mcp-benchmark/embedded-ui-kit.tsx');
  // Каталог установленного пакета. Некоторые пакеты (@preact/signals-core,
  // @radix-ui/*) не экспортируют './package.json' — тогда резолвим entry и
  // поднимаемся до node_modules/<pkg>.
  const pkgDir = (pkg: string) => {
    try {
      return path.dirname(require.resolve(`${pkg}/package.json`));
    } catch {
      const entry = require.resolve(pkg);
      const marker = path.join('node_modules', ...pkg.split('/'));
      const idx = entry.lastIndexOf(marker);
      return idx === -1 ? path.dirname(entry) : entry.slice(0, idx + marker.length);
    }
  };
  return {
    name: 'reformer-live-demo',
    configurePostCss(postcssOptions) {
      postcssOptions.plugins.push(require('@tailwindcss/postcss'));
      return postcssOptions;
    },
    configureWebpack(_config, isServer) {
      return {
        ...(isServer
          ? {}
          : {
              optimization: {
                splitChunks: {
                  cacheGroups: {
                    reformer: {
                      test: /[\\/](packages[\\/]reformer[^\\/]*[\\/]dist|node_modules[\\/](@preact[\\/]signals-core|radix-ui|@radix-ui))[\\/]/,
                      name: 'reformer-runtime',
                      chunks: 'all' as const,
                      priority: 50,
                      enforce: true,
                    },
                  },
                },
              },
            }),
        resolve: {
          alias: {
            react: pkgDir('react'),
            'react-dom': pkgDir('react-dom'),
            '@preact/signals-core': pkgDir('@preact/signals-core'),
            '@radix-ui/react-select': pkgDir('@radix-ui/react-select'),
            '@radix-ui/react-slot': pkgDir('@radix-ui/react-slot'),
          },
        },
        module: {
          rules: [
            {
              resourceQuery: /raw/,
              enforce: 'pre',
              // Вывод лоадера — JS-модуль для любого исходника. Без явного типа `.json?raw`
              // остался бы типа `json` (тип webpack выбирает по расширению, query не смотрит) и
              // упал бы на разборе `export default "…"` как JSON.
              type: 'javascript/auto',
              use: [require.resolve('./plugins/raw-source-loader.cjs')],
            },
            {
              test: /[\\/]mcp-benchmark[\\/]_generated[\\/][^\\/]+[\\/][^\\/]+[\\/]form[\\/]model\.ts$/,
              resourceQuery: { not: [/raw/] },
              enforce: 'pre',
              use: [require.resolve('./plugins/mcp-prefill-loader.cjs')],
            },
            {
              // `resolve` правила действует на импорты внутри подходящих модулей: кит подменяется
              // только файлам прогонов, сама подмена берёт настоящий `@reformer/ui-kit`.
              test: /[\\/]mcp-benchmark[\\/]_generated[\\/].+\.tsx?$/,
              resourceQuery: { not: [/raw/] },
              resolve: {
                alias: {
                  '@reformer/ui-kit$': embeddedUiKit,
                  '@reformer/ui-kit/form-wizard$': embeddedUiKit,
                },
              },
            },
          ],
        },
      };
    },
  };
}

const config: Config = {
  title: 'ReFormer',
  tagline: 'Reactive forms library with signals',
  favicon: 'img/favicon.ico',

  future: {
    // Флаги v4 перечислены явно, а не `v4: true`: с 3.10 сокращение включает ещё
    // `fasterByDefault` (сборка на Rspack, нужен пакет @docusaurus/faster),
    // `mdx1CompatDisabledByDefault` и `siteStorageNamespacing`. Переход на Rspack меняет
    // раскладку чанков, а от неё зависят живые демо (см. `reformerLiveDemoPlugin`), — его
    // включают отдельно, с проверкой демо в браузере.
    v4: {
      removeLegacyPostBuildHeadAttribute: true,
      useCssCascadeLayers: true,
    },
  },

  url: 'https://alexandrbukhtatyy.github.io',
  baseUrl: '/ReFormer/',

  organizationName: 'AlexandrBukhtatyy',
  projectName: 'ReFormer',
  trailingSlash: false,
  deploymentBranch: 'gh-pages',

  onBrokenLinks: 'throw',
  // Сборка сайта — единственная проверка ссылок в документации: битая ссылка или якорь
  // должны ронять её, а не теряться среди предупреждений.
  onBrokenAnchors: 'throw',

  // Even if you don't use internationalization, you can use this field to set
  // useful metadata like html lang. For example, if your site is Chinese, you
  // may want to replace "en" with "zh-Hans".
  i18n: {
    defaultLocale: 'ru',
    locales: ['ru', 'en'],
    localeConfigs: {
      en: {
        label: 'English',
        htmlLang: 'en-US',
      },
      ru: {
        label: 'Русский',
        htmlLang: 'ru-RU',
      },
    },
  },
  plugins: [
    reformerLiveDemoPlugin,
    docRedirectsPlugin,
    [
      'docusaurus-plugin-typedoc',
      {
        // Корень помечен `@mergeModuleWith` — его символы лежат плоско (api/functions,
        // api/interfaces…). Остальные входы пакета — отдельными модулями (имена — из тегов
        // `@module`): мосты к фреймворкам (api/react, api/vue, api/angular — разделы React, Vue и
        // Angular справочника), форма (api/form/validation, api/form/validators,
        // api/form/behaviors), api/i18n, api/model, приложение (api/app, api/app/form), уровни
        // (api/theme, api/language, api/table, api/resource, api/auth, api/permissions,
        // api/notifications, api/router) и инструменты (api/persist, api/undo, api/devtools).
        // Корень их не реэкспортирует: без своих модулей их не было бы в справочнике. Новый вход
        // ядра — сюда и в `API_MODULES` (мост к фреймворку — в `API_PLATFORMS`) в sidebars.ts.
        entryPoints: [
          '../../packages/reformer/src/index.ts',
          '../../packages/reformer/src/react.ts',
          '../../packages/reformer/src/vue.ts',
          '../../packages/reformer/src/angular.ts',
          '../../packages/reformer/src/form/validation/index.ts',
          '../../packages/reformer/src/form/validators/index.ts',
          '../../packages/reformer/src/form/behaviors/index.ts',
          '../../packages/reformer/src/i18n.ts',
          '../../packages/reformer/src/model/index.ts',
          '../../packages/reformer/src/resource/index.ts',
          '../../packages/reformer/src/theme/index.ts',
          '../../packages/reformer/src/language/index.ts',
          '../../packages/reformer/src/table/index.ts',
          '../../packages/reformer/src/notifications/index.ts',
          '../../packages/reformer/src/permissions/index.ts',
          '../../packages/reformer/src/auth/index.ts',
          '../../packages/reformer/src/router/index.ts',
          '../../packages/reformer/src/app/index.ts',
          '../../packages/reformer/src/persist/index.ts',
          '../../packages/reformer/src/undo/index.ts',
          '../../packages/reformer/src/devtools/index.ts',
          '../../packages/reformer/src/form/app/index.ts',
        ],
        tsconfig: '../../packages/reformer/tsconfig.typedoc.json',
        readme: 'none',
        // Сортировка: enum, interface, type-alias, class, function, variable
        kindSortOrder: ['Enum', 'Interface', 'TypeAlias', 'Class', 'Function', 'Variable'],
        sortEntryPoints: false,
        sort: ['kind', 'alphabetical'],
        // Убрать префиксы "Class:", "Interface:" и дженерики из заголовков
        pageTitleTemplates: {
          // Индекс — страница раздела Core справочника (sidebars.ts): заголовок как у пункта меню.
          index: 'Core',
          // Функция удаляет дженерики: FormNode<T> -> FormNode
          member: (args: { name: string }) =>
            args.name.replace(/\\<[^>]*\\>/g, '').replace(/<[^>]*>/g, ''),
          // Мосты — разделы React, Vue и Angular рядом с Core: заголовок как у пункта меню.
          // Остальные модули — по имени входа (auth, form/validation…).
          module: (args: { name: string; rawName: string }) =>
            API_PLATFORM_TITLES[args.rawName] ?? args.name,
        },
        useCodeBlocks: true,
        excludeInternal: true,
        // Группировка и категоризация
        navigation: {
          includeGroups: true,
          includeCategories: true,
        },
        categorizeByGroup: true,
        groupOrder: ['Nodes', 'Types', 'React Hooks', 'Validation', 'Behaviors', 'Utilities', '*'],
        categoryOrder: [
          'Core Types',
          'Configuration Types',
          'Proxy Types',
          'Validation Types',
          'Behavior Types',
          'Core Functions',
          'Validators',
          'Behavior Rules',
          'Type Guards',
          '*',
        ],
      },
    ],
  ],
  markdown: {
    format: 'detect',
    // Схемы сайта рисуются компонентами из src/components/diagrams (примитивы Diagram/Box/Arrow,
    // SequenceDiagram), а не Mermaid: у Mermaid свои шрифты и заливки, его схема выбивается из
    // соседних. Поддержка Mermaid оставлена включённой, но новых блоков ```mermaid не добавляйте.
    mermaid: true,
    hooks: {
      onBrokenMarkdownLinks: 'throw',
    },
    // Скрытые страницы справочника API (unpublished-api.ts) — `unlisted`. Файлы справочника typedoc
    // пишет заново при каждой сборке, поэтому пометка ставится при чтении, а не в самих файлах.
    parseFrontMatter: async (params) => {
      const result = await params.defaultParseFrontMatter(params);
      const page = apiPage(params.filePath);
      if (page !== undefined && isUnpublishedApiPage(page)) {
        result.frontMatter.unlisted = true;
      }
      return result;
    },
  },
  themes: ['@docusaurus/theme-mermaid'],
  presets: [
    [
      'classic',
      {
        docs: {
          sidebarPath: './sidebars.ts',
          // Индексы справочника API без ссылок на скрытые страницы (unpublished-api.ts) — только в
          // продакшен-сборке, как и само скрытие.
          beforeDefaultRemarkPlugins:
            process.env.NODE_ENV === 'production' ? [remarkUnpublishedApiIndex] : [],
          editUrl: 'https://github.com/AlexandrBukhtatyy/ReFormer/tree/main/projects/reformer-doc/',
        },
        blog: false,
        theme: {
          customCss: ['./src/css/custom.css', './src/css/reformer-demo.css'],
        },
      } satisfies Preset.Options,
    ],
  ],

  themeConfig: {
    announcementBar: {
      id: 'beta_banner',
      content:
        '🚧 ReFormer is in the testing stage, the release is coming soon. <a href="https://github.com/AlexandrBukhtatyy/ReFormer/issues">Report issues</a>',
      backgroundColor: '#fef3c7',
      textColor: '#92400e',
      isCloseable: true,
    },
    colorMode: {
      // Тёмная тема по умолчанию для всех. Системная настройка ОС не учитывается
      // (иначе при светлой ОС defaultMode игнорируется); выбор через тумблер
      // в навбаре по-прежнему сохраняется в localStorage.
      defaultMode: 'dark',
      respectPrefersColorScheme: false,
    },
    mermaid: {
      // neutral — серые узлы без «фирменной» сиреневой заливки, не спорят с палитрой сайта.
      theme: { light: 'neutral', dark: 'dark' },
    },
    navbar: {
      title: 'ReFormer',
      logo: {
        alt: 'ReFormer Logo',
        src: 'img/logo.svg',
      },
      items: [
        {
          type: 'docSidebar',
          sidebarId: 'coreSidebar',
          position: 'left',
          label: 'Core',
        },
        {
          type: 'docSidebar',
          sidebarId: 'cdkSidebar',
          position: 'left',
          label: 'CDK',
        },
        {
          type: 'docSidebar',
          sidebarId: 'uiKitSidebar',
          position: 'left',
          label: 'UI-Kit',
        },
        {
          type: 'docSidebar',
          sidebarId: 'rendererSidebar',
          position: 'left',
          label: 'Renderer',
        },
        {
          type: 'docSidebar',
          sidebarId: 'mcpSidebar',
          position: 'left',
          label: 'MCP',
        },
        {
          // Раздел документации билдера; бейдж «dev» — проект ещё в разработке.
          type: 'docSidebar',
          sidebarId: 'builderSidebar',
          position: 'left',
          label: 'Builder',
          className: 'navbar-builder-dev',
        },
        {
          // Страница «Отчёты» (src/pages/benchmark/index.tsx), сами отчёты — /benchmark/*;
          // подсвечен на всех них. Подпись на en — i18n/en/docusaurus-theme-classic/navbar.json.
          to: '/benchmark',
          activeBasePath: 'benchmark',
          label: 'Отчёты',
          position: 'left',
        },
        {
          href: 'https://github.com/AlexandrBukhtatyy/ReFormer',
          label: 'GitHub',
          position: 'right',
        },
        {
          type: 'localeDropdown',
          position: 'right',
        },
      ],
    },
    footer: {
      style: 'dark',
      links: [
        {
          title: 'Documentation',
          items: [
            {
              label: 'Getting Started',
              to: '/docs/getting-started/installation',
            },
            {
              label: 'UI-Kit',
              to: '/docs/ui-kit/overview',
            },
            {
              label: 'Core API Reference',
              to: '/docs/api',
            },
          ],
        },
        {
          title: 'Resources',
          items: [
            {
              label: 'Examples',
              to: '/docs/examples',
            },
            {
              label: 'StackBlitz',
              href: 'https://stackblitz.com/~/github.com/AlexandrBukhtatyy/ReFormer/tree/main/projects/react-playground?file=projects/react-playground/src/App.tsx',
            },
            {
              label: 'GitHub',
              href: 'https://github.com/AlexandrBukhtatyy/ReFormer',
            },
          ],
        },
        {
          title: 'Contacts',
          items: [
            {
              label: 'Telegram',
              href: 'https://t.me/AlexMayak',
            },
            {
              label: 'Email',
              href: 'mailto:buhtatyalexander90@gmail.com',
            },
          ],
        },
      ],
      // Без языковой части — одна строка на обе локали. Ключ `copyright` в i18n/ru/…/footer.json
      // не заводить: перевод статичен и перекроет вычисляемый год (так он и застыл на 2025).
      copyright: `© ${new Date().getFullYear()} ReFormer`,
    },
    prism: {
      theme: prismThemes.github,
      darkTheme: prismThemes.dracula,
      additionalLanguages: ['bash', 'json'],
    },
  } satisfies Preset.ThemeConfig,
};

export default config;
