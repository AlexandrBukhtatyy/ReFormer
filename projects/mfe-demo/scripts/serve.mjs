#!/usr/bin/env node
/**
 * Статический сервер собранного демо (`dist/`): хост, ремоуты и общий каталог рантайма ядра с
 * одного origin.
 *
 * Адреса страниц ведёт история браузера, поэтому на путь без расширения сервер отдаёт HTML
 * страницы, как сервер приложения: под `/standalone/<ремоут>/` — страницу отдельного запуска
 * ремоута, иначе — страницу хоста (`/billing/2`, `/reports`, `/login`). Файл с расширением, которого
 * нет, — 404. Без сжатия и с `Cache-Control: no-store`: каждый запрос — в сети, и e2e считает
 * загрузки файлов ядра по сетевым запросам.
 *
 * PORT (по умолчанию 4391), HOST (127.0.0.1).
 */
import { createReadStream, existsSync, statSync } from 'node:fs';
import { createServer } from 'node:http';
import { dirname, extname, join, normalize, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..', 'dist');
const port = Number(process.env.PORT ?? 4391);
const host = process.env.HOST ?? '127.0.0.1';

/** @type {Readonly<Record<string, string>>} */
const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
};

/**
 * Файл ответа на путь: сам файл, HTML страницы для адреса истории или `null` — 404.
 *
 * @param {string} pathname - Путь запроса.
 * @returns {string | null} Абсолютный путь файла.
 */
function resolveFile(pathname) {
  const file = normalize(join(root, pathname));
  if (file !== root && !file.startsWith(root + sep)) return null;
  if (existsSync(file) && statSync(file).isFile()) return file;
  if (existsSync(file) && statSync(file).isDirectory() && existsSync(join(file, 'index.html'))) {
    return join(file, 'index.html');
  }
  if (extname(pathname) !== '') return null;
  const standalone = /^\/standalone\/([\w-]+)(?:\/|$)/.exec(pathname);
  const page = standalone
    ? join(root, 'standalone', standalone[1], 'index.html')
    : join(root, 'index.html');
  return existsSync(page) ? page : null;
}

createServer((request, response) => {
  const { pathname } = new URL(request.url ?? '/', 'http://localhost');
  let decoded;
  try {
    decoded = decodeURIComponent(pathname);
  } catch {
    response.writeHead(400).end();
    return;
  }
  const file = resolveFile(decoded);
  if (!file) {
    response.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' }).end('not found');
    return;
  }
  response.writeHead(200, {
    'content-type': TYPES[extname(file)] ?? 'application/octet-stream',
    'content-length': statSync(file).size,
    'cache-control': 'no-store',
  });
  createReadStream(file).pipe(response);
}).listen(port, host, () => {
  if (!existsSync(join(root, 'index.html'))) {
    console.warn('mfe-demo: dist/ пуст — сначала npm run build');
  }
  console.log(`mfe-demo: http://${host}:${port}/`);
});
