/**
 * Хранилище активной локали (`src/i18n/locale-store.ts`) — логика провайдера, который грузит язык
 * сам: прежний язык на экране до прихода нового, применяется только последний запрос, ошибка язык
 * не меняет, локаль из кэша загрузчика применяется синхронно. Ответы загрузчика тест отпускает
 * вручную — так проверяется любой порядок их прихода.
 */
import { describe, expect, it, vi } from 'vitest';
import type { FormLocale } from '../../src/i18n/locale';
import { createLocaleStore, type LocaleLoad } from '../../src/i18n/locale-store';

const locale = (code: string): FormLocale => ({ code, messages: { hello: code } });

/** Загрузчик, чьи ответы тест отпускает вручную — так проверяется порядок прихода. */
function controlledLoad() {
  const pending = new Map<
    string,
    { resolve: (locale: FormLocale) => void; reject: (error: unknown) => void }[]
  >();
  const load = vi.fn((code: string) => {
    return new Promise<FormLocale>((resolve, reject) => {
      const queue = pending.get(code) ?? [];
      queue.push({ resolve, reject });
      pending.set(code, queue);
    });
  });
  const settle = async (code: string, action: 'resolve' | 'reject', error?: unknown) => {
    const request = pending.get(code)?.shift();
    if (request === undefined) throw new Error(`нет запроса за «${code}»`);
    if (action === 'resolve') request.resolve(locale(code));
    else request.reject(error);
    // Дать отработать then-цепочке хранилища.
    await Promise.resolve();
    await Promise.resolve();
  };
  return { load: load as LocaleLoad & typeof load, settle };
}

describe('createLocaleStore', () => {
  it('создание не запускает загрузку: первой локали нет, ждём', () => {
    const { load } = controlledLoad();
    const store = createLocaleStore(load, 'ru');

    expect(store.getState()).toEqual({ lang: 'ru', locale: null, pending: true, error: undefined });
    expect(load).not.toHaveBeenCalled();
  });

  it('локаль из кэша загрузчика применяется синхронно, без ожидания', () => {
    const ru = locale('ru');
    const load = Object.assign(
      vi.fn(async () => ru),
      { peek: (code: string) => (code === 'ru' ? ru : undefined) }
    );
    const store = createLocaleStore(load, 'ru');

    expect(store.getState()).toEqual({ lang: 'ru', locale: ru, pending: false, error: undefined });
    store.setLang('ru');
    expect(load).not.toHaveBeenCalled();
  });

  it('первая загрузка: после ответа локаль на месте', async () => {
    const { load, settle } = controlledLoad();
    const store = createLocaleStore(load, 'ru');
    const listener = vi.fn();
    store.subscribe(listener);

    store.setLang('ru');
    expect(load).toHaveBeenCalledTimes(1);
    await settle('ru', 'resolve');

    expect(store.getState()).toMatchObject({ lang: 'ru', pending: false, error: undefined });
    expect(store.getState().locale?.code).toBe('ru');
    expect(listener).toHaveBeenCalled();
  });

  it('повторный запрос языка, который уже грузится, не уходит второй раз', () => {
    const { load } = controlledLoad();
    const store = createLocaleStore(load, 'ru');

    store.setLang('ru');
    store.setLang('ru');

    expect(load).toHaveBeenCalledTimes(1);
  });

  it('при переключении прежний язык остаётся на экране, пока новый не пришёл', async () => {
    const { load, settle } = controlledLoad();
    const store = createLocaleStore(load, 'ru');
    store.setLang('ru');
    await settle('ru', 'resolve');

    store.setLang('en');

    expect(store.getState()).toMatchObject({ lang: 'en', pending: true });
    expect(store.getState().locale?.code).toBe('ru');

    await settle('en', 'resolve');

    expect(store.getState()).toMatchObject({ lang: 'en', pending: false });
    expect(store.getState().locale?.code).toBe('en');
  });

  it('при быстром переключении применяется только последний запрос', async () => {
    const { load, settle } = controlledLoad();
    const store = createLocaleStore(load, 'ru');
    store.setLang('ru');
    await settle('ru', 'resolve');

    store.setLang('en');
    store.setLang('de');
    // Ответы приходят в обратном порядке: сначала последний, потом устаревший.
    await settle('de', 'resolve');
    await settle('en', 'resolve');

    expect(store.getState()).toMatchObject({ lang: 'de', pending: false });
    expect(store.getState().locale?.code).toBe('de');
  });

  it('устаревший ответ, пришедший раньше нужного, не применяется', async () => {
    const { load, settle } = controlledLoad();
    const store = createLocaleStore(load, 'ru');
    store.setLang('ru');
    await settle('ru', 'resolve');

    store.setLang('en');
    store.setLang('de');
    await settle('en', 'resolve');

    expect(store.getState()).toMatchObject({ lang: 'de', pending: true });
    expect(store.getState().locale?.code).toBe('ru');
  });

  it('возврат к языку на экране отменяет ожидание и не грузит его заново', async () => {
    const { load, settle } = controlledLoad();
    const store = createLocaleStore(load, 'ru');
    store.setLang('ru');
    await settle('ru', 'resolve');

    store.setLang('en');
    store.setLang('ru');

    expect(store.getState()).toMatchObject({ lang: 'ru', pending: false });
    expect(load).toHaveBeenCalledTimes(2); // ru и en; второго запроса за ru нет

    await settle('en', 'resolve');
    expect(store.getState().locale?.code).toBe('ru');
  });

  it('ошибка загрузки язык не меняет, попадает в состояние и в onError', async () => {
    const { load, settle } = controlledLoad();
    const onError = vi.fn();
    const store = createLocaleStore(load, 'ru', { onError });
    store.setLang('ru');
    await settle('ru', 'resolve');

    const failure = new Error('404');
    store.setLang('de');
    await settle('de', 'reject', failure);

    expect(store.getState()).toMatchObject({ lang: 'de', pending: false, error: failure });
    expect(store.getState().locale?.code).toBe('ru');
    expect(onError).toHaveBeenCalledExactlyOnceWith(failure, 'de');
  });

  it('ошибка устаревшего запроса не сообщается', async () => {
    const { load, settle } = controlledLoad();
    const onError = vi.fn();
    const store = createLocaleStore(load, 'ru', { onError });
    store.setLang('ru');
    await settle('ru', 'resolve');

    store.setLang('de');
    store.setLang('en');
    await settle('de', 'reject', new Error('404'));

    expect(onError).not.toHaveBeenCalled();
    expect(store.getState()).toMatchObject({ lang: 'en', pending: true, error: undefined });
  });

  it('после ошибки тот же язык можно запросить снова, и удача ошибку сбрасывает', async () => {
    const { load, settle } = controlledLoad();
    const store = createLocaleStore(load, 'ru');
    store.setLang('ru');
    await settle('ru', 'reject', new Error('сеть'));

    expect(store.getState()).toMatchObject({ locale: null, pending: false });
    expect(store.getState().error).toBeInstanceOf(Error);

    store.setLang('ru');
    expect(store.getState()).toMatchObject({ pending: true, error: undefined });
    await settle('ru', 'resolve');

    expect(store.getState()).toMatchObject({ pending: false, error: undefined });
    expect(store.getState().locale?.code).toBe('ru');
  });

  it('возврат к показанному языку после ошибки ошибку сбрасывает', async () => {
    const { load, settle } = controlledLoad();
    const store = createLocaleStore(load, 'ru');
    store.setLang('ru');
    await settle('ru', 'resolve');
    store.setLang('de');
    await settle('de', 'reject', new Error('404'));

    store.setLang('ru');

    expect(store.getState()).toMatchObject({ lang: 'ru', pending: false, error: undefined });
  });

  it('локаль с кодом, отличным от запрошенного, не перезагружается', async () => {
    // Свой загрузчик вправе ответить «ru» на запрос «ru-RU».
    const load = vi.fn(async () => locale('ru'));
    const store = createLocaleStore(load, 'ru-RU');

    store.setLang('ru-RU');
    await Promise.resolve();
    await Promise.resolve();
    store.setLang('ru-RU');

    expect(load).toHaveBeenCalledTimes(1);
    expect(store.getState()).toMatchObject({ lang: 'ru-RU', pending: false });
  });

  it('отписка прекращает уведомления', async () => {
    const { load, settle } = controlledLoad();
    const store = createLocaleStore(load, 'ru');
    const listener = vi.fn();
    const unsubscribe = store.subscribe(listener);

    unsubscribe();
    store.setLang('ru');
    await settle('ru', 'resolve');

    expect(listener).not.toHaveBeenCalled();
  });
});

describe('locale-store — кэш загрузчика и устаревшие ответы', () => {
  it('язык из кэша применяется в том же вызове и отменяет идущий запрос другого языка', async () => {
    const { load, settle } = controlledLoad();
    const de = locale('de');
    const store = createLocaleStore(
      Object.assign(load, { peek: (code: string) => (code === 'de' ? de : undefined) }),
      'ru'
    );
    store.setLang('ru');

    store.setLang('de');

    expect(store.getState()).toEqual({ lang: 'de', locale: de, pending: false, error: undefined });
    expect(load).toHaveBeenCalledExactlyOnceWith('ru', { signal: expect.any(AbortSignal) });

    // Ответ за брошенный язык приходит позже и уже ничего не меняет.
    await settle('ru', 'resolve');
    expect(store.getState()).toEqual({ lang: 'de', locale: de, pending: false, error: undefined });
  });

  it('отказ устаревшего запроса после удачной смены языка не трогает состояние и не будит подписчиков', async () => {
    const { load, settle } = controlledLoad();
    const onError = vi.fn();
    const store = createLocaleStore(load, 'ru', { onError });
    store.setLang('ru');
    await settle('ru', 'resolve');
    store.setLang('de');
    store.setLang('en');
    await settle('en', 'resolve');
    const settled = store.getState();
    const listener = vi.fn();
    store.subscribe(listener);

    await settle('de', 'reject', new Error('404'));

    expect(store.getState()).toBe(settled);
    expect(settled).toMatchObject({ lang: 'en', pending: false, error: undefined });
    expect(listener).not.toHaveBeenCalled();
    expect(onError).not.toHaveBeenCalled();
  });

  it('повторный запрос показанного языка без ожидания и ошибки — без уведомления', async () => {
    const { load, settle } = controlledLoad();
    const store = createLocaleStore(load, 'ru');
    store.setLang('ru');
    await settle('ru', 'resolve');
    const listener = vi.fn();
    store.subscribe(listener);

    store.setLang('ru');

    expect(listener).not.toHaveBeenCalled();
    expect(load).toHaveBeenCalledTimes(1);
  });

  it('подписчик, добавленный во время рассылки, получает только следующие уведомления', async () => {
    const { load, settle } = controlledLoad();
    const store = createLocaleStore(load, 'ru');
    const late = vi.fn();
    let subscribed = false;
    store.subscribe(() => {
      if (subscribed) return;
      subscribed = true;
      store.subscribe(late);
    });

    store.setLang('ru');
    expect(late).not.toHaveBeenCalled();

    await settle('ru', 'resolve');
    expect(late).toHaveBeenCalledTimes(1);
  });
});

describe('locale-store — повтор и прежняя локаль [ReFormer-0f7y]', () => {
  it('retry после отказа снова запрашивает тот же язык; без ошибки — no-op', async () => {
    const { load, settle } = controlledLoad();
    const store = createLocaleStore(load, 'ru');
    store.retry();
    expect(load).not.toHaveBeenCalled();

    store.setLang('ru');
    await settle('ru', 'reject', new Error('сеть'));
    store.retry();
    expect(store.getState()).toMatchObject({ lang: 'ru', pending: true, error: undefined });
    store.retry(); // запрос уже в пути — второй не уходит
    expect(load).toHaveBeenCalledTimes(2);

    await settle('ru', 'resolve');
    expect(store.getState()).toEqual({
      lang: 'ru',
      locale: locale('ru'),
      pending: false,
      error: undefined,
    });
  });

  it('previous — на экране до ответа нового загрузчика, язык всё равно запрашивается', async () => {
    const { load, settle } = controlledLoad();
    const shown = locale('ru');
    const store = createLocaleStore(load, 'ru', { previous: shown });

    expect(store.getState()).toEqual({
      lang: 'ru',
      locale: shown,
      pending: true,
      error: undefined,
    });
    store.setLang('ru');
    expect(load).toHaveBeenCalledExactlyOnceWith('ru', { signal: expect.any(AbortSignal) });

    await settle('ru', 'resolve');
    expect(store.getState().locale).toEqual(locale('ru'));
    expect(store.getState().locale).not.toBe(shown);
  });
});

describe('locale-store — отмена запроса и снятие', () => {
  /** Сигнал отмены, с которым хранилище вызвало загрузчик. */
  const signalOf = (call: readonly unknown[] | undefined): AbortSignal =>
    (call![1] as { signal: AbortSignal }).signal;

  it('запрос, с которого ушли, получает отмену; нужный — нет', () => {
    const { load } = controlledLoad();
    const store = createLocaleStore(load, 'ru');
    store.setLang('ru');
    store.setLang('en');

    expect(signalOf(load.mock.calls[0]).aborted).toBe(true);
    expect(signalOf(load.mock.calls[1]).aborted).toBe(false);
  });

  it('возврат к показанному языку и локаль из кэша отменяют идущий запрос', async () => {
    const { load, settle } = controlledLoad();
    const de = locale('de');
    const store = createLocaleStore(
      Object.assign(load, { peek: (code: string) => (code === 'de' ? de : undefined) }),
      'ru'
    );
    store.setLang('ru');
    await settle('ru', 'resolve');

    store.setLang('en');
    const toEn = signalOf(load.mock.calls[1]);
    store.setLang('ru');
    expect(toEn.aborted).toBe(true);

    store.setLang('fr');
    const toFr = signalOf(load.mock.calls[2]);
    store.setLang('de');
    expect(toFr.aborted).toBe(true);
    expect(store.getState()).toEqual({ lang: 'de', locale: de, pending: false, error: undefined });
  });

  it('dispose отменяет запрос; поздний отказ не зовёт onError, поздний ответ ничего не меняет', async () => {
    const { load, settle } = controlledLoad();
    const onError = vi.fn();
    const store = createLocaleStore(load, 'ru', { onError });
    store.setLang('ru');
    await settle('ru', 'resolve');
    store.setLang('en');
    store.setLang('de');
    const listener = vi.fn();
    store.subscribe(listener);
    const toDe = signalOf(load.mock.calls[2]);

    store.dispose();

    expect(toDe.aborted).toBe(true);
    // Последнее уведомление снимает pending: ждущим загрузки больше нечего ждать.
    expect(listener).toHaveBeenCalledTimes(1);
    expect(store.getState()).toMatchObject({ lang: 'de', pending: false, error: undefined });
    expect(store.getState().locale?.code).toBe('ru');

    const disposed = store.getState();
    await settle('de', 'reject', new Error('сеть'));
    await settle('en', 'resolve');
    expect(onError).not.toHaveBeenCalled();
    expect(store.getState()).toBe(disposed);
    expect(listener).toHaveBeenCalledTimes(1);
  });

  it('после dispose setLang и retry ничего не запрашивают; повторный dispose — no-op', async () => {
    const { load, settle } = controlledLoad();
    const store = createLocaleStore(load, 'ru');
    store.setLang('ru');
    await settle('ru', 'reject', new Error('сеть'));
    const listener = vi.fn();
    store.subscribe(listener);

    store.dispose();
    store.dispose();
    store.retry();
    store.setLang('en');

    expect(load).toHaveBeenCalledTimes(1);
    // Запроса в пути не было — снятие состояние не меняет и подписчиков не будит.
    expect(listener).not.toHaveBeenCalled();
    expect(store.getState()).toMatchObject({ lang: 'ru', pending: false });
  });
});
