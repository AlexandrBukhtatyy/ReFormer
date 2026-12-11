/**
 * Заглушка запросов формы к `/api/…` для живых форм страницы замеров. Снимки после запросов пути со
 * справочниками с сервера, открытием и сохранением заказа ходят в сеть, а у сайта документации
 * сервера нет. Ответы — маршруты контракта запроса (`routes` снимка), как в браузерной проверке
 * стенда замеров: `"<МЕТОД> <путь>"` или `"<МЕТОД> <путь>?<запрос>"` → тело ответа 200 либо
 * `{ "status": 422, "json": { … } }`; неизвестный адрес — 404. Прочие запросы страницы идут как есть.
 */

/** Маршруты снимка: ключ — метод и адрес, значение — ответ. */
export type ApiRoutes = Readonly<Record<string, unknown>>;

let current: ApiRoutes | null = null;
let installed = false;

/** Адрес без процентного кодирования: маршрут `GET /api/streets?city=Москва` совпадёт с отправленным. */
function readable(url: URL): { path: string; full: string } {
  let search = url.search;
  try {
    search = decodeURIComponent(search.replace(/\+/g, ' '));
  } catch {
    // Битая кодировка — запрос как есть.
  }
  return { path: url.pathname, full: `${url.pathname}${search}` };
}

function replyOf(route: unknown): { status: number; json: unknown } {
  if (route === undefined) return { status: 404, json: { error: 'not found' } };
  if (route !== null && typeof route === 'object' && !Array.isArray(route) && 'status' in route) {
    const reply = route as { status: number; json?: unknown };
    return { status: reply.status, json: reply.json ?? null };
  }
  return { status: 200, json: route };
}

/**
 * Маршруты открытой формы; `null` — форма в сеть не ходит. Подмена `fetch` ставится один раз и
 * отвечает только на `/api/…`, пока маршруты заданы.
 */
export function setApiRoutes(routes: ApiRoutes | null): void {
  current = routes;
  if (installed || typeof window === 'undefined') return;
  installed = true;
  const original = window.fetch.bind(window);
  window.fetch = async (input: RequestInfo | URL, init: RequestInit = {}) => {
    const request = input instanceof Request ? input : null;
    const url = new URL(request ? request.url : String(input), window.location.origin);
    if (current === null || !url.pathname.startsWith('/api/')) return original(input, init);
    const table = current;
    const method = String(init.method ?? request?.method ?? 'GET').toUpperCase();
    const { path, full } = readable(url);
    const route = [`${method} ${full}`, `${method} ${path}`]
      .map((key) => (Object.prototype.hasOwnProperty.call(table, key) ? table[key] : undefined))
      .find((value) => value !== undefined);
    const reply = replyOf(route);
    return new Response(JSON.stringify(reply.json), {
      status: reply.status,
      headers: { 'Content-Type': 'application/json' },
    });
  };
}
