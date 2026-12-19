import { isAbsolute, join, posix, relative, sep } from 'node:path';

/**
 * Справочник API приложения (`createApp` и уровни вокруг него) не публикуется, пока не утверждён
 * его контракт. Скрытие действует только в продакшен-сборке — по тому же правилу, по которому
 * Docusaurus прячет `unlisted`, в `npm start` видно всё:
 *
 * - страницы помечаются `unlisted` (`markdown.parseFrontMatter` в docusaurus.config.ts): их нет в
 *   меню, sitemap и индексе поисковиков, по прямой ссылке страница открывается — на неё ведут
 *   скрытые страницы раздела «Приложение» и типы в сигнатурах открытых страниц;
 * - модули убраны из меню (sidebars.ts), ссылки на скрытые страницы — из индексов справочника:
 *   Core и разделов React, Vue, Angular (`remarkUnpublishedApiIndex` ниже).
 *
 * Публикация — удалить этот файл и места, где он подключён.
 */

/** Модули справочника (`docs/api/<модуль>`), скрытые целиком. */
export const UNPUBLISHED_API_MODULES: readonly string[] = [
  'app',
  'app/form',
  'auth',
  'permissions',
  'notifications',
  'router',
  'persist',
  'undo',
  'devtools',
];

/**
 * Страницы мостов к фреймворкам, скрытые поодиночке, — привязки `createApp`: провайдер
 * приложения, доступ к нему и локальный уровень компонента. Хуки уровней и стора (`useLevel`,
 * `useStore`…) — из «Основ» и остаются видны.
 */
const UNPUBLISHED_API_PAGES: readonly string[] = [
  'react/functions/AppProvider',
  'react/interfaces/AppProviderProps',
  'react/functions/useApp',
  'react/functions/useAppLevel',
  'vue/functions/provideApp',
  'vue/functions/reformerPlugin',
  'vue/functions/useApp',
  'vue/functions/useAppLevel',
  'angular/functions/provideReformerApp',
  'angular/interfaces/ReformerAppContext',
  'angular/interfaces/ReformerAppOptions',
  'angular/functions/injectApp',
  'angular/functions/injectAppLevel',
];

const API_DIR = join(__dirname, 'docs', 'api');

/** Каталоги typedoc с символами модуля: часть пути до такого каталога — сам модуль. */
const KIND_DIRS = new Set([
  'classes',
  'enumerations',
  'functions',
  'interfaces',
  'type-aliases',
  'variables',
]);

/**
 * Страница справочника по пути её файла — путь внутри `docs/api` без расширения (`index`,
 * `auth/index`, `react/functions/useApp`); для файлов вне справочника — `undefined`.
 */
export function apiPage(filePath: string | undefined): string | undefined {
  if (!filePath) return undefined;
  const inside = relative(API_DIR, filePath);
  if (isAbsolute(inside) || inside.startsWith('..') || !/\.mdx?$/.test(inside)) return undefined;
  return inside
    .split(sep)
    .join('/')
    .replace(/\.mdx?$/, '');
}

/** Модуль страницы: `auth/functions/authLevel` → `auth`, `app/form/index` → `app/form`, корень — ''. */
function apiPageModule(page: string): string {
  const segments = page.split('/');
  const kind = segments.findIndex((segment) => KIND_DIRS.has(segment));
  return segments.slice(0, kind === -1 ? -1 : kind).join('/');
}

/** Скрыта ли страница справочника (путь — как у `apiPage`). */
export function isUnpublishedApiPage(page: string): boolean {
  return (
    UNPUBLISHED_API_MODULES.includes(apiPageModule(page)) || UNPUBLISHED_API_PAGES.includes(page)
  );
}

/** Скрытые страницы, которые перечисляет индекс `page`: модули — Core, привязки — свой мост. */
function indexedUnpublishedPages(page: string): string[] {
  if (page === 'index') return UNPUBLISHED_API_MODULES.map((module) => `${module}/index`);
  const bridge = /^([^/]+)\/index$/.exec(page)?.[1];
  return bridge === undefined
    ? []
    : UNPUBLISHED_API_PAGES.filter((hidden) => hidden.startsWith(`${bridge}/`));
}

/** Узел mdast — только то, что читает плагин ниже. */
interface MdNode {
  type: string;
  depth?: number;
  url?: string;
  children?: MdNode[];
}

/**
 * Remark-плагин продакшен-сборки: индексы справочника — Core (`api/index`) и разделы мостов — без
 * ссылок на скрытые страницы. Пункт списка со ссылкой на скрытую страницу убирается, заголовок, под
 * которым ничего не осталось, — тоже. Плагин стоит до плагинов Docusaurus: ссылки ещё относительные
 * (`auth/index.md`), и оглавление страницы собирается уже без убранных групп.
 *
 * Сборка падает, если скрытой страницы нет в её индексе (список выше устарел: символ переименован
 * или переехал) или ссылка на скрытую страницу осталась вне списков (typedoc сменил разметку).
 */
export function remarkUnpublishedApiIndex() {
  return (tree: MdNode, file: { path?: string }): void => {
    const page = apiPage(file.path);
    const expected = page === undefined ? [] : indexedUnpublishedPages(page);
    if (page === undefined || expected.length === 0) return;

    const target = (url: string | undefined): string | undefined =>
      !url || /^([a-z][a-z\d+.-]*:|\/|#)/i.test(url)
        ? undefined
        : posix.join(posix.dirname(page), url.split('#')[0]).replace(/\.mdx?$/, '');
    const hiddenLinks = (node: MdNode): string[] => {
      const linked = node.type === 'link' ? target(node.url) : undefined;
      return [
        ...(linked !== undefined && isUnpublishedApiPage(linked) ? [linked] : []),
        ...(node.children ?? []).flatMap(hiddenLinks),
      ];
    };

    // Уровень заголовка; у остальных узлов — бесконечность: они не закрывают раздел.
    const level = (node: MdNode): number =>
      node.type === 'heading' ? (node.depth ?? 1) : Number.POSITIVE_INFINITY;

    const removed = new Set<string>();
    // Заголовки, из раздела которых список ушёл целиком: убираются, если под ними ничего не осталось.
    const emptied = new Set<MdNode>();
    const kept: MdNode[] = [];
    for (const node of tree.children ?? []) {
      if (node.type === 'list' && node.children) {
        node.children = node.children.filter((item) => {
          const hidden = hiddenLinks(item);
          hidden.forEach((link) => removed.add(link));
          return hidden.length === 0;
        });
        if (node.children.length === 0) {
          // Заголовок группы и заголовки над ним, каждый крупнее предыдущего; заголовок страницы
          // (`#`) не трогаем.
          let depth = Number.POSITIVE_INFINITY;
          for (let index = kept.length - 1; index >= 0 && depth > 2; index -= 1) {
            const heading = level(kept[index]);
            if (heading >= 2 && heading < depth) {
              emptied.add(kept[index]);
              depth = heading;
            }
          }
          continue;
        }
      }
      kept.push(node);
    }
    // Опустевший заголовок — за ним сразу заголовок того же уровня или крупнее, или конец страницы.
    // Убранный подзаголовок может опустошить раздел над ним — повторяем, пока что-то убирается.
    for (let changed = true; changed; ) {
      changed = false;
      for (let index = 0; index < kept.length; index += 1) {
        const next = kept[index + 1];
        if (emptied.has(kept[index]) && (!next || level(next) <= level(kept[index]))) {
          kept.splice(index, 1);
          index -= 1;
          changed = true;
        }
      }
    }
    tree.children = kept;

    const stale = expected.filter((hidden) => !removed.has(hidden));
    if (stale.length > 0) {
      throw new Error(
        `unpublished-api.ts: в индексе api/${page} нет скрытых страниц ${stale.join(', ')} — ` +
          'обновите список (символ переименован или переехал)'
      );
    }
    const left = hiddenLinks(tree);
    if (left.length > 0) {
      throw new Error(
        `unpublished-api.ts: индекс api/${page} ссылается на скрытые страницы вне списков ` +
          `(${left.join(', ')}) — typedoc сменил разметку индекса`
      );
    }
  };
}
