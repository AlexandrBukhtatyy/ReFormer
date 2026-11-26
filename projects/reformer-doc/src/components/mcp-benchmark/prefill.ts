/**
 * Предзаполнение живых форм страницы «Замеры: с MCP и без».
 *
 * Модуль прогона создаёт модель с пустыми полями, и посетителю пришлось бы набирать всю форму,
 * чтобы дойти до отправки или пройти мастер. Поэтому сайт заполняет модель образцом — тем же,
 * которым стенд замеров MCP проверял прогон (`sample` контракта сценария): с ним форма проходит
 * проверку. Мастер заказа берёт образец заказа: его контракт наследует контракт заказа.
 *
 * Код модуля не меняется: фабрику `createFormModel` оборачивает при сборке лоадер
 * `plugins/mcp-prefill-loader.cjs`, а вкладка «Код» показывает файлы прогона байт в байт.
 */

/** Значения по путям модели, как в контракте: `contact.lastName`, `items.0.price`. */
type Sample = Readonly<Record<string, unknown>>;

const REGISTRATION: Sample = {
  login: 'ivan_petrov',
  email: 'ivan@example.com',
  password: 'secret123',
  confirmPassword: 'secret123',
  captcha: 'ABC123',
};

const ORDER: Sample = {
  customerType: 'person',
  'contact.lastName': 'Петров',
  'contact.firstName': 'Иван',
  email: 'ivan@example.com',
  phone: '+7 (999) 123-45-67',
  birthDate: '1990-05-15',
  deliveryMethod: 'pickup',
  'items.0.title': 'Ноутбук',
  'items.0.quantity': 1,
  'items.0.price': 50000,
  paymentMethod: 'card',
  'recipients.0.email': 'ivan@example.com',
  agreeTerms: true,
};

/** Образец по форме страницы — ключ каталога `_generated/`. */
const SAMPLES: Readonly<Record<string, Sample>> = {
  registration: REGISTRATION,
  order: ORDER,
  wizard: ORDER,
};

/**
 * Записать образец формы в модель — как стенд: присваиванием по пути значения модели. Путь, у
 * которого в модели нет родителя (группы или строки массива), пропускается.
 */
function writeSample(model: object, sample: Sample): void {
  for (const [path, value] of Object.entries(sample)) {
    const keys = path.split('.');
    const last = keys.pop() as string;
    const parent = keys.reduce<unknown>(
      (current, key) => (current == null ? undefined : (current as Record<string, unknown>)[key]),
      model
    );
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
 * @param form - ключ формы в `_generated/`
 * @param model - модель, которую создала фабрика прогона
 * @returns ту же модель
 */
export function prefillModel<M extends object>(form: string, model: M): M {
  const sample = SAMPLES[form];
  if (sample && typeof window !== 'undefined') setTimeout(() => writeSample(model, sample), 0);
  return model;
}
