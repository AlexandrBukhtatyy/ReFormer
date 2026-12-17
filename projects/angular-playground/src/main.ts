/**
 * Вход playground. Сборка Angular CLI даёт одну HTML-страницу, а страниц у playground несколько,
 * и лежат они по тем же путям, что у хостов на React и Vue (`/cross/<форма>/`, `/cross/app/`).
 * Сервер на любой путь без расширения отдаёт эту же страницу, а она по пути выбирает, что
 * монтировать; код страницы грузится отдельным чанком.
 */
interface PageModule {
  start(container: HTMLElement): void | Promise<void>;
}

const PAGES: Record<string, () => Promise<PageModule>> = {
  '/cross/registration/': () => import('./cross/registration/page'),
  '/cross/credit/': () => import('./cross/credit/page'),
  '/cross/app/': () => import('./cross/app-demo/page'),
};

/**
 * Страницы со своими маршрутами: демо приложения ведёт адреса историей под базой страницы
 * (`/cross/app/users/7`), и любой путь под префиксом — та же страница.
 */
const ROUTED = ['/cross/app/'];

const container = document.getElementById('root');
if (!container) throw new Error('#root not found');

const path = location.pathname.endsWith('/') ? location.pathname : `${location.pathname}/`;
const routed = ROUTED.find((prefix) => path.startsWith(prefix));
const load = PAGES[routed ?? path];

if (load) {
  void load().then((page) => page.start(container));
} else {
  const list = document.createElement('ul');
  for (const href of Object.keys(PAGES)) {
    const link = document.createElement('a');
    link.href = href;
    link.textContent = href;
    list.appendChild(document.createElement('li')).appendChild(link);
  }
  container.appendChild(list);
}
