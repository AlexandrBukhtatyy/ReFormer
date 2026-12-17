/**
 * Форма над моделью, у которой поле названо как член API модели: `get`, `$`, `captureInitial`,
 * `signalAt`.
 *
 * Такое поле затеняет член фасада: `model.get` — значение поля, а не метод. Пользователь об этом
 * узнаёт из предупреждения в dev, а ядро на фасад не опирается вовсе: сборка, проверка, отправка и
 * сброс формы берут ручку `$`, снимок значений и точку отсчёта через узел модели. Раньше поле `get`
 * отдавало обработчику отправки строку вместо значений, поле `captureInitial` роняло сборку, поле
 * `$` — построение нод, а поле `signalAt` не давало передать такую модель в `createForm`.
 */

import { afterEach, describe, expect, it, vi } from 'vitest';
import { createForm } from '../../src/form/form-bundle';
import { defineValidation, validate } from '../../src/form/validation';
import { required } from '../../src/form/validators';
import { createModel } from '../../src/model/index';
import {
  captureModelInitial,
  handleOfModel,
  snapshotOfModel,
} from '../../src/model/model-value-proxy';

afterEach(() => {
  vi.restoreAllMocks();
});

interface Shadowing {
  get: string;
  captureInitial: string;
  title: string;
}

const rules = defineValidation<Shadowing>(({ model, cross }) => {
  validate(model.$.get, [required()]);
  // Снимок межполевого правила — значения модели, а не поле `get`.
  cross(model.$.title, (values) =>
    values.title !== '' && values.title === values.get ? { code: 'same', message: '' } : null
  );
});

describe('форма над полями с именами из API модели', () => {
  it('поля get и captureInitial: форма собирается, проверяется, отправляется и сбрасывается', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const bundle = createForm<Shadowing>({
      initial: { get: '', captureInitial: 'исходное', title: '' },
      validation: rules,
    });
    const handler = vi.fn();

    // Отказ проверки метит тронутыми все поля через корень формы.
    expect((await bundle.submission.submit(handler)).status).toBe('invalid');
    expect(bundle.form.title.touched.value).toBe(true);

    bundle.model.$.get.value = 'значение';
    bundle.model.title = 'значение';
    expect((await bundle.submission.submit(handler)).status).toBe('invalid');

    bundle.model.title = 'заголовок';
    const result = await bundle.submission.submit(handler);

    expect(result.status).toBe('submitted');
    expect(handler).toHaveBeenCalledWith({
      get: 'значение',
      captureInitial: 'исходное',
      title: 'заголовок',
    });

    bundle.model.$.captureInitial.value = 'правка';
    bundle.form.reset();
    expect(bundle.model.$.get.value).toBe('');
    expect(bundle.model.$.captureInitial.value).toBe('исходное');
    expect(bundle.model.$.title.value).toBe('');
  });

  it('поля $ и signalAt: переданная модель собирается в форму и отправляется', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const model = createModel({ $: 'доллар', signalAt: 'путь', title: '' });
    const bundle = createForm({ model });
    const handler = vi.fn();

    model.title = 'заголовок';
    expect((await bundle.submission.submit(handler)).status).toBe('submitted');
    expect(handler).toHaveBeenCalledWith({ $: 'доллар', signalAt: 'путь', title: 'заголовок' });

    bundle.form.reset();
    expect(model.title).toBe('');
    expect(model.$).toBe('доллар');
  });
});

describe('доступ ядра к модели в обход фасада', () => {
  it('у модели — через узел, у чужого фасада (другая копия ядра) — через его члены API', () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const model = createModel({ get: 'поле', title: 'а' });
    expect(snapshotOfModel(model)).toEqual({ get: 'поле', title: 'а' });
    expect(handleOfModel(model)).toBe(model.$);
    const shadowed = createModel({ $: 'поле' });
    expect(shadowed.$).toBe('поле');
    expect((handleOfModel(shadowed) as { $: { value: unknown } }).$.value).toBe('поле');

    const handle = { title: { value: 'б' } };
    const foreign = { $: handle, get: () => ({ title: 'б' }), captureInitial: vi.fn() };
    expect(handleOfModel(foreign)).toBe(handle);
    expect(snapshotOfModel(foreign)).toEqual({ title: 'б' });
    captureModelInitial(foreign);
    expect(foreign.captureInitial).toHaveBeenCalledTimes(1);
  });
});
