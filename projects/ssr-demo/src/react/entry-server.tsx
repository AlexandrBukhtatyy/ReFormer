/**
 * Серверный вход React: потоковый рендер `renderToPipeableStream` поверх приложения запроса.
 *
 * HTML идёт потоком с готовности оболочки, а снимок состояния — одна точка во времени — пишется в
 * конце потока, когда React дописал разметку и разрешил все границы `Suspense`: клиент гидратирует
 * по полному снимку. После снимка приложение снимается.
 */
import { Writable } from 'node:stream';
import { StrictMode } from 'react';
import { renderToPipeableStream } from 'react-dom/server';
import { AppProvider } from '@reformer/core/react';
import {
  documentParts,
  preparePage,
  sendRedirect,
  writeHtmlHead,
  type PageHandler,
} from '../server/page';
import { Shell } from './shell';

/** Предел потокового рендера, мс: недописанные границы `Suspense` клиент дорисует сам. */
const RENDER_TIMEOUT = 5000;

/**
 * Ответить на запрос страницы: 302 защиты маршрута, иначе поток HTML со статусом 200 или 404.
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
  const parts = documentParts(app, page);

  await new Promise<void>((resolve) => {
    let disposed = false;
    const finish = (): void => {
      if (disposed) return;
      disposed = true;
      clearTimeout(timer);
      app.dispose();
      resolve();
    };
    // Приёмник потока React: куски — в ответ, конец потока — снимок и конец документа.
    const sink = new Writable({
      write(chunk: Buffer, _encoding, callback) {
        response.write(chunk, () => callback());
      },
      final(callback) {
        // Клиент ушёл раньше: приложение уже снято, снимок отдавать некому.
        if (disposed) {
          callback();
          return;
        }
        // Снимок — после всей разметки и до снятия приложения.
        const tail = parts.tail();
        finish();
        response.end(tail, () => callback());
      },
    });
    // Предел рендера: недописанные границы Suspense React отдаст клиенту дорисовать.
    const timer = setTimeout(() => stream.abort(), RENDER_TIMEOUT);
    const stream = renderToPipeableStream(
      <StrictMode>
        <AppProvider app={app}>
          <Shell />
        </AppProvider>
      </StrictMode>,
      {
        nonce: page.nonce,
        onShellReady() {
          writeHtmlHead(response, status, page.nonce);
          response.write(parts.head);
          stream.pipe(sink);
        },
        onShellError(error) {
          console.error(error);
          response.statusCode = 500;
          response.setHeader('Content-Type', 'text/plain; charset=utf-8');
          response.end('Internal Server Error');
          finish();
        },
        onError(error) {
          console.error(error);
        },
      }
    );
    // Клиент ушёл — дописывать некому.
    response.once('close', () => {
      if (!response.writableFinished) stream.abort();
      finish();
    });
  });
};
