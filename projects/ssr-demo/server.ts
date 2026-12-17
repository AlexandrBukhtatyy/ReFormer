/**
 * Сервер демо SSR: `node:http` и Vite в режиме middleware.
 *
 * Vite отдаёт модули клиента и грузит серверный вход фреймворка (`ssrLoadModule`) с горячей заменой;
 * на остальные адреса сервер рисует страницу: свежий `nonce` на ответ, шаблон через
 * `transformIndexHtml`, затем обработчик входа — приложение запроса, 302 или 404, рендер и снимок.
 *
 * Запуск: `node server.ts react` (порт 4491) или `node server.ts vue` (порт 4492); порт — `PORT`.
 */
import { randomBytes } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { createServer as createHttpServer } from 'node:http';
import { fileURLToPath } from 'node:url';
import { createServer as createViteServer } from 'vite';
import type { PageHandler } from './src/server/page.ts';
import { ENTRIES, NONCE_PLACEHOLDER, PORTS, ssrDemoConfig, type Framework } from './vite.config.ts';

const framework: Framework = process.argv[2] === 'vue' ? 'vue' : 'react';
const port = Number(process.env.PORT ?? PORTS[framework]);
const root = new URL('.', import.meta.url);

const http = createHttpServer();
const vite = await createViteServer({
  ...ssrDemoConfig(framework),
  configFile: false,
  root: fileURLToPath(root),
  server: { middlewareMode: true, hmr: { server: http } },
});

vite.middlewares.use((request, response, next) => {
  const pathname = (request.url ?? '/').split('?')[0]!;
  // Страница — любой путь без расширения; файлы и модули Vite уже отдал выше по цепочке.
  if ((request.method !== 'GET' && request.method !== 'HEAD') || /\.[^/]*$/.test(pathname)) {
    next();
    return;
  }
  void (async () => {
    try {
      const nonce = randomBytes(16).toString('base64');
      const html = await readFile(new URL('index.html', root), 'utf8');
      const template = (await vite.transformIndexHtml(request.url ?? '/', html)).replaceAll(
        NONCE_PLACEHOLDER,
        nonce
      );
      const entry = ENTRIES[framework];
      const { handle } = (await vite.ssrLoadModule(entry.server)) as { handle: PageHandler };
      await handle(request, response, { template, nonce, entry: entry.client });
    } catch (error) {
      if (error instanceof Error) vite.ssrFixStacktrace(error);
      next(error);
    }
  })();
});

http.on('request', vite.middlewares);
http.listen(port, () => {
  console.log(`ssr-demo (${framework}): http://localhost:${port}/`);
});
