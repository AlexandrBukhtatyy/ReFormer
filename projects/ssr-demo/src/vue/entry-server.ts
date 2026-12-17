/**
 * Серверный вход Vue: `renderToString` поверх приложения запроса.
 *
 * Серверный рендерер Vue не монтирует приложение и не останавливает области компонентов: старта
 * приложения на сервере нет, мост сигналов читает значения один раз, а снимает всё
 * `app.dispose()` — после рендера и снимка.
 */
import { createSSRApp } from 'vue';
import { renderToString } from 'vue/server-renderer';
import { reformerPlugin } from '@reformer/core/vue';
import {
  documentParts,
  preparePage,
  sendRedirect,
  writeHtmlHead,
  type PageHandler,
} from '../server/page';
import { Shell } from './shell';

/**
 * Ответить на запрос страницы: 302 защиты маршрута, иначе HTML со статусом 200 или 404.
 *
 * @param request - Запрос.
 * @param response - Ответ.
 * @param page - Шаблон, `nonce` и клиентский вход.
 */
export const handle: PageHandler = async (request, response, page) => {
  const prepared = await preparePage(request, response, page.timeout);
  if (prepared.kind === 'redirect') {
    sendRedirect(response, prepared.location);
    return;
  }
  const { app, status } = prepared;
  try {
    const parts = documentParts(app, page);
    const html = await renderToString(createSSRApp(Shell).use(reformerPlugin(app)));
    // Снимок — после рендера и до снятия приложения.
    const tail = parts.tail();
    writeHtmlHead(response, status, page.nonce);
    response.end(parts.head + html + tail);
  } finally {
    app.dispose();
  }
};
