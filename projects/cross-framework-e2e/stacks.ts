/**
 * Стеки кросс-фреймворк проверки. Документ формы, правила и API у стеков одни; различаются
 * рендерер и библиотека компонентов. Страницы хоста лежат по пути `/cross/<страница>/`: формы и
 * демо приложения (`/cross/app/`).
 *
 * У каждого стека свой порт: серверы хостов стоят одновременно, и ни один не занимает порт
 * разработки по умолчанию.
 */
export type StackId = 'react' | 'vue' | 'angular';
export type FormId = 'registration' | 'credit';
/** Страница хоста: форма или демо приложения — спек страницы `tests/<страница>.spec.ts`. */
export type PageId = FormId | 'app';

export interface Stack {
  /** Имя стека — суффикс проекта Playwright: `registration:react`. */
  id: StackId;
  /** Порт сервера хоста. */
  port: number;
  /** Каталог хоста относительно каталога этого проекта. */
  host: string;
  /** Команда сервера хоста; запускается в каталоге `host`. */
  command: string;
  /** Страницы, которые у хоста есть. */
  pages: PageId[];
}

const vite = (port: number) => `npx vite --port ${port} --strictPort --host 127.0.0.1`;

/**
 * Порт первого стека; остальные идут за ним по порядку. `CROSS_PORT=4291` переносит серверы хостов
 * на 4291–4293: два прогона на одной машине (например, из двух рабочих копий) тогда не делят
 * серверы — без этого второй прогон молча переиспользовал бы сервер первого с чужим кодом.
 */
const firstPort = (): number => {
  const raw = process.env.CROSS_PORT;
  if (!raw) return 4191;
  const port = Number(raw);
  if (!Number.isInteger(port) || port < 1 || port > 65533) {
    throw new Error(`CROSS_PORT: ожидался номер порта, получено «${raw}»`);
  }
  return port;
};

const STACKS: Stack[] = (() => {
  const port = firstPort();
  return [
    {
      id: 'react',
      port,
      host: '../react-playground',
      command: vite(port),
      pages: ['registration', 'credit', 'app'],
    },
    {
      id: 'vue',
      port: port + 1,
      host: '../vue-playground',
      command: vite(port + 1),
      pages: ['registration', 'credit', 'app'],
    },
    {
      id: 'angular',
      port: port + 2,
      host: '../angular-playground',
      // Сервер разработки Angular CLI: рендерер он берёт из собранного `dist/` пакета.
      command: `npx ng serve --port ${port + 2} --host 127.0.0.1`,
      pages: ['registration', 'credit', 'app'],
    },
  ];
})();

/** Сегмент пути страниц хоста — им же страница называется в `window.__bench`. */
export const CROSS_PAGE = 'cross';

/**
 * Prod-сборки стеков с одного источника — те же страницы, что идут в замеры
 * (`forms-benchmark/scripts/build-frameworks.mjs`, сервер `forms-benchmark/scripts/serve.mjs`):
 * `CROSS_BASE=http://127.0.0.1:4180`. Страница стека тогда — `/<стек>/<форма>/`, серверы хостов не
 * поднимаются.
 */
export const prodBase = (): string | null => process.env.CROSS_BASE?.replace(/\/+$/, '') || null;

export const stackOrigin = (stack: Stack): string => prodBase() ?? `http://127.0.0.1:${stack.port}`;

/** Первый сегмент пути страниц стека: `cross` у сервера хоста, id стека у prod-источника. */
export const pageSegment = (stack: StackId): string => (prodBase() ? stack : CROSS_PAGE);

export const pageUrl = (stack: Stack, page: PageId): string =>
  `${stackOrigin(stack)}/${pageSegment(stack.id)}/${page}/`;

/**
 * Страницы прогона на стеке. Prod-источник замеров собирает только формы: демо приложения в нём
 * нет, и его спек идёт только с серверами хостов.
 */
export const stackPages = (stack: Stack): PageId[] =>
  prodBase() ? stack.pages.filter((page) => page !== 'app') : stack.pages;

/**
 * Стеки прогона. `CROSS_STACKS=react,vue` оставляет названные: сервер хоста поднимается только
 * для них — так матрица CI ведёт каждый стек отдельным заданием.
 */
export function selectedStacks(): Stack[] {
  const only = process.env.CROSS_STACKS?.split(',')
    .map((id) => id.trim())
    .filter(Boolean);
  if (!only?.length) return STACKS;
  const unknown = only.filter((id) => !STACKS.some((stack) => stack.id === id));
  if (unknown.length) {
    throw new Error(
      `CROSS_STACKS: неизвестный стек ${unknown.join(', ')}; есть ${STACKS.map((s) => s.id).join(', ')}`
    );
  }
  return STACKS.filter((stack) => only.includes(stack.id));
}
