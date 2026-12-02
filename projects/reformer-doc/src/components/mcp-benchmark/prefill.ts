/**
 * Предзаполнение живых форм страницы «Замеры: с MCP и без».
 *
 * Модуль прогона создаёт модель с пустыми полями, и посетителю пришлось бы набирать всю форму,
 * чтобы дойти до отправки или пройти мастер. Поэтому сайт заполняет модель образцом — тем же,
 * которым стенд замеров MCP проверял запрос пути (`sample` контракта): с ним форма проходит
 * проверку. Образцы снимков пишет стенд вместе со снимками (`_generated/samples.ts`): ключи уже
 * переведены в пути модели — с переименованиями, которые сделал путь.
 *
 * Код модуля не меняется: фабрику `createFormModel` оборачивает при сборке лоадер
 * `plugins/mcp-prefill-loader.cjs`, а вкладка «Код» показывает файлы прогона байт в байт.
 */
import { MCP_SAMPLES } from './_generated/samples';

/**
 * Значения по путям модели, как в контракте: `contact.lastName`, `items.0.price`. Значение
 * `{ removeAt: n }` удаляет строку массива, `{ push: {...} }` — добавляет.
 */
type Sample = Readonly<Record<string, unknown>>;

const isPlainObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/** Узел модели по пути; нет — `undefined`. */
function readPath(model: object, keys: string[]): unknown {
  return keys.reduce<unknown>(
    (current, key) => (current == null ? undefined : (current as Record<string, unknown>)[key]),
    model
  );
}

/**
 * Записать образец формы в модель — как стенд: присваиванием по пути значения модели, строки
 * массивов — его методами. Путь, у которого в модели нет родителя (группы или строки массива),
 * пропускается.
 */
function writeSample(model: object, sample: Sample): void {
  for (const [path, value] of Object.entries(sample)) {
    const keys = path.split('.');
    if (isPlainObject(value) && ('push' in value || 'removeAt' in value)) {
      const rows = readPath(model, keys) as {
        push?: (row: unknown) => void;
        removeAt?: (index: number) => void;
      } | null;
      if ('push' in value) rows?.push?.(value.push);
      else rows?.removeAt?.(value.removeAt as number);
      continue;
    }
    const last = keys.pop() as string;
    const parent = readPath(model, keys);
    if (parent == null) continue;
    (parent as Record<string, unknown>)[last] = value;
  }
}

/**
 * Предзаполнить модель прогона образцом формы.
 *
 * Значения пишутся не сразу, а следующей задачей — как у стенда, который вводит образец после
 * создания формы. Фабрика модели вызывается до `createForm`, и запись в ней стала бы начальными
 * значениями, которые поведения формы при подключении перезаписывают: у заказа
 * `syncFields(receiptEmail, email)` затирал email пустым email для чека.
 *
 * @param form - ключ снимка в `_generated/`
 * @param model - модель, которую создала фабрика прогона
 * @returns ту же модель
 */
export function prefillModel<M extends object>(form: string, model: M): M {
  const sample = MCP_SAMPLES[form];
  if (sample && typeof window !== 'undefined') setTimeout(() => writeSample(model, sample), 0);
  return model;
}
