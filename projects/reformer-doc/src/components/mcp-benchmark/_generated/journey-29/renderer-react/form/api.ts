/**
 * Отправка формы «Быстрый заказ» — функция из `operators` формы, её зовёт кнопка
 * формы. Пока файл не правлен, сборка обновляет заготовку под форму; код, написанный
 * руками, сборка оставляет.
 */
import type { Order } from './model';

/** Ответ сервера на отправку: `errors` — тексты замечаний по путям полей (ответ 422). */
export interface SubmitReply {
  errors?: Record<string, string>;
  data?: unknown;
}

/**
 * Отправка формы: POST /api/orders, тело — значения формы. Ответ 422 `{ errors }` —
 * замечания у полей (`showServerErrors`).
 * @request POST /api/orders errors
 */
export async function submitOrder(values: Order): Promise<SubmitReply> {
  const response = await fetch('/api/orders', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(values),
  });
  if (response.status === 422) {
    const body = (await response.json()) as { errors?: Record<string, string> };
    return { errors: body.errors ?? {} };
  }
  if (!response.ok) throw new Error(`POST /api/orders: ${response.status}`);
  return { data: await response.json().catch(() => null) };
}

/**
 * Открытие записи на правку: `?id=…` в адресе страницы → GET /api/orders/{id} → значения
 * формы; они же — начальные (`captureInitial`). Параметра нет — форма пустая. Зовёт поведение.
 * @record /api/orders/{id} id
 */
export function openRecord(model: { patch(value: unknown): void; captureInitial(): void }): void {
  const id =
    typeof location === 'undefined' ? null : new URLSearchParams(location.search).get('id');
  if (!id) return;
  void fetch(`/api/orders/${encodeURIComponent(String(id ?? ''))}`)
    .then((response) => (response.ok ? response.json() : null))
    .then((record: unknown) => {
      if (record === null || typeof record !== 'object') return;
      model.patch(record);
      model.captureInitial();
    })
    .catch(() => undefined);
}

/**
 * Ответ сервера 422 — замечания у полей: путь поля → текст. Замечание с кодом `server`, текст —
 * параметр `message` (словарь формы: `server: "{message}"`). Поле помечается тронутым: замечание
 * видно сразу, даже если пользователь поле не правил.
 */
export function showServerErrors(form: unknown, reply: SubmitReply): void {
  for (const [path, message] of Object.entries(reply.errors ?? {})) {
    let node: unknown = form;
    for (const key of path.split('.')) node = (node as Record<string, unknown> | undefined)?.[key];
    const field = node as
      | {
          setIssues?: (issues: Array<{ code: string; params: { message: string } }>) => void;
          markAsTouched?: () => void;
        }
      | undefined;
    field?.markAsTouched?.();
    field?.setIssues?.([{ code: 'server', params: { message } }]);
  }
}
