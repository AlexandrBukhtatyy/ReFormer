// @vitest-environment happy-dom
/**
 * Уровень языка на наборе уровня: `languageLevel` так, как его собирает приложение.
 *
 * `setup` чистый: не пишет в привязанное поле, не читает хранилище и язык браузера, не трогает
 * документ и не грузит словарь. На сервере идёт только первая загрузка — языка из поля, `initial`
 * или `fallback`. На клиенте при старте язык уточняется (хранилище, язык браузера), а первая
 * загрузка грузит уже уточнённый язык. `<html lang dir>` не перезаписывается, пока нет словаря.
 * Здесь же — `status`, `extend`, отмена загрузки при снятии, снимок и трассировка команд.
 * Поведение `createLanguage` вне приложения — в `language.test.ts`.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { computed, effect, signal } from '@preact/signals-core';
import { createModel } from '../../src/model/index';
import { createLocaleLoader } from '../../src/i18n/loader';
import type { FormLocale } from '../../src/i18n/locale';
import type { LocaleLoad } from '../../src/i18n/locale-store';
import { buildLevel } from '../../src/levels/context';
import { createApp } from '../../src/app/create-app';
import { createLevel, defineLevel } from '../../src/levels/define-level';
import { resolveEnv, type AppEnv } from '../../src/levels/env';
import { hydrateLevel, levelReady, settleLevel, snapshotLevel } from '../../src/levels/host';
import type { StorageAdapter } from '../../src/levels/storage';
import { optional } from '../../src/levels/token';
import { commandTracer, type CommandEvent } from '../../src/levels/trace';
import {
  createLanguage,
  documentLang,
  languageLevel,
  LanguageToken,
  webStorage,
  type LanguageOptions,
} from '../../src/language/index';
import { deferred, settle, type Deferred } from '../test-utils/async';

const locale = (code: string, title: string): FormLocale => ({
  code,
  messages: { 'app.title': title },
});
const RU = locale('ru', 'Профиль');
const EN = locale('en', 'Profile');
const AR = locale('ar', 'الملف');

/** Загрузчик под контролем теста: запросы по языкам и их сигналы отмены. */
function controlledLoad() {
  const requests = new Map<string, Deferred<FormLocale>>();
  const signals = new Map<string, AbortSignal | undefined>();
  const load = vi.fn((code: string, options?: { signal?: AbortSignal }) => {
    const request = deferred<FormLocale>();
    requests.set(code, request);
    signals.set(code, options?.signal);
    return request.promise;
  }) as LocaleLoad & ReturnType<typeof vi.fn>;
  return {
    load,
    signals,
    resolve: async (code: string, value: FormLocale) => {
      requests.get(code)!.resolve(value);
      await settle();
    },
    reject: async (code: string, error: Error) => {
      requests.get(code)!.reject(error);
      await settle();
    },
  };
}

/** Хранилище в памяти: чтения, записи и «правка из другой вкладки». */
function memoryStorage(initial: Record<string, unknown> = {}) {
  const data = new Map(Object.entries(initial));
  const adapter: StorageAdapter & { reads: number; writes: unknown[] } = {
    reads: 0,
    writes: [],
    get(key) {
      adapter.reads++;
      return data.get(key);
    },
    set(key, value) {
      adapter.writes.push(value);
      data.set(key, value);
    },
  };
  return adapter;
}

/** Собрать уровень языка, как это делает контейнер: без старта и загрузки. */
function build(
  options: LanguageOptions,
  host: { env?: Partial<AppEnv>; snapshot?: Record<string, unknown>; trace?: never } = {}
) {
  return buildLevel(languageLevel(options), { ...host, env: resolveEnv(host.env) });
}

beforeEach(() => {
  localStorage.clear();
  document.documentElement.lang = 'ar';
  document.documentElement.dir = 'rtl';
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('languageLevel — чистый setup', () => {
  it('setup не пишет в привязанное поле, не читает хранилище и язык браузера, не грузит', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const navigatorRead = vi.fn(() => ['en']);
    vi.stubGlobal('navigator', {
      get languages() {
        return navigatorRead();
      },
    });
    const { load } = controlledLoad();
    const storage = memoryStorage({ 'reformer.lang': 'en' });
    // Значение поля вне supported: прежний уровень сразу переписывал его начальным языком.
    const model = createModel({ lang: 'de' });
    const level = build(
      { lang: model.$.lang, load, supported: ['ru', 'en'], initial: 'ru', storage },
      { env: { storage } }
    );

    expect(model.lang).toBe('de');
    expect(storage.reads).toBe(0);
    expect(navigatorRead).not.toHaveBeenCalled();
    expect(load).not.toHaveBeenCalled();
    expect(document.documentElement.lang).toBe('ar');
    expect(warn).not.toHaveBeenCalled();
    expect(level.face.lang.value).toBe('de');
    level.dispose();
  });

  it('лицо отдаёт сигналы только для чтения: lang — не само поле модели', () => {
    const model = createModel({ lang: 'ru' });
    const level = build({ lang: model.$.lang, load: controlledLoad().load });
    expect(level.face.lang).not.toBe(model.$.lang);
    expect(() => {
      (level.face.lang as { value: string }).value = 'en';
    }).toThrow();
    model.lang = 'en';
    expect(level.face.lang.value).toBe('en');
    level.dispose();
  });
});

describe('languageLevel — сервер', () => {
  it('только первая загрузка: язык из поля, хранилище, детект и документ не тронуты', async () => {
    const storage = memoryStorage({ 'reformer.lang': 'en' });
    const detect = vi.fn(() => 'en');
    const { load, resolve } = controlledLoad();
    const model = createModel({ lang: 'ru' });
    const language = createLevel(
      languageLevel({ lang: model.$.lang, load, detect, supported: ['ru', 'en'] }),
      { env: { ssr: true, storage } }
    );

    expect(load).toHaveBeenCalledTimes(1);
    expect(load.mock.calls[0]![0]).toBe('ru');
    expect(language.status.value).toBe('loading');
    await resolve('ru', RU);
    expect(language.code.value).toBe('ru');
    expect(language.status.value).toBe('ready');
    expect(storage.reads).toBe(0);
    expect(storage.writes).toEqual([]);
    expect(detect).not.toHaveBeenCalled();
    expect(document.documentElement.lang).toBe('ar');
    expect(model.lang).toBe('ru');
    language.dispose();
  });

  it('поле с языком вне supported: грузится язык старта, поле не переписывается', () => {
    const { load } = controlledLoad();
    const model = createModel({ lang: 'de' });
    const language = createLevel(
      languageLevel({ lang: model.$.lang, load, supported: ['ru'], initial: 'ru' }),
      { env: { ssr: true } }
    );
    expect(load.mock.calls[0]![0]).toBe('ru');
    expect(model.lang).toBe('de');
    language.dispose();
  });

  it('готовность — первая загрузка; снимок несёт свой сигнал, а не поле модели', async () => {
    const { load, resolve } = controlledLoad();
    const level = build({ load, initial: 'ru' }, { env: { ssr: true } });
    level.load();
    let ready = false;
    void levelReady(level).then(() => (ready = true));
    await settle();
    expect(ready).toBe(false);
    await resolve('ru', RU);
    expect(ready).toBe(true);
    expect(snapshotLevel(level)).toEqual({ lang: 'ru' });
    level.dispose();

    const model = createModel({ lang: 'ru' });
    const bound = build({ lang: model.$.lang, load: instant({ ru: RU }) });
    expect(snapshotLevel(bound)).toEqual({});
    bound.dispose();
  });
});

/** Загрузчик: мгновенный, из таблицы локалей. */
const instant = (table: Record<string, FormLocale>) =>
  createLocaleLoader([(code) => table[code] ?? null]);

describe('languageLevel — клиент: старт и первая загрузка', () => {
  it('язык из хранилища восстанавливается до первой загрузки: запрос один, сразу нужный', async () => {
    const { load, resolve } = controlledLoad();
    const storage = memoryStorage({ 'reformer.lang': 'en' });
    const model = createModel({ lang: 'ru' });
    const level = build({ lang: model.$.lang, load, detect: null, storage });

    const stop = level.start();
    expect(model.lang).toBe('en');
    expect(load).toHaveBeenCalledTimes(1);
    expect(load.mock.calls[0]![0]).toBe('en');
    await resolve('en', EN);
    expect(level.face.code.value).toBe('en');
    stop();
    level.dispose();
  });

  it('язык браузера — при старте, если поле, снимок и initial не дали языка', () => {
    vi.stubGlobal('navigator', { languages: ['en-US'], language: 'en-US' });
    const { load } = controlledLoad();
    const level = build({ load, supported: ['ru', 'en'], fallback: 'ru' });
    expect(level.face.lang.value).toBe('ru');

    const stop = level.start();
    expect(level.face.lang.value).toBe('en');
    expect(load.mock.calls[0]![0]).toBe('en');
    stop();
    level.dispose();
  });

  it('снимок сервера для своего сигнала главнее языка браузера', () => {
    vi.stubGlobal('navigator', { languages: ['en'], language: 'en' });
    const { load } = controlledLoad();
    const level = build({ load, supported: ['ru', 'en', 'ar'] }, { snapshot: { lang: 'ar' } });
    expect(level.face.lang.value).toBe('ar');
    level.start();
    expect(level.face.lang.value).toBe('ar');
    expect(load.mock.calls[0]![0]).toBe('ar');
    level.dispose();

    // Негодное значение снимка отбрасывается.
    const rejected = build({ load, supported: ['ru'] }, { snapshot: { lang: 'de' } });
    expect(rejected.face.lang.value).toBe('en');
    rejected.dispose();
  });

  it('снимок с языком, равным fallback, — выбор сервера: язык браузера его не перебивает', () => {
    const { load } = controlledLoad();
    const detect = () => 'ru';
    const level = build({ load, supported: ['ru', 'en'], detect }, { snapshot: { lang: 'en' } });
    level.start();
    expect(level.face.lang.value).toBe('en');
    expect(load.mock.calls[0]![0]).toBe('en');
    level.dispose();

    // fallback вне supported: сервер выбрал его явно, и клиент его держит.
    const outside = build({ load, supported: ['ru', 'de'], detect }, { snapshot: { lang: 'en' } });
    outside.start();
    expect(outside.face.lang.value).toBe('en');
    outside.dispose();

    // Без снимка тот же язык старта ещё не выбран: язык браузера его уточняет.
    const detected = build({ load, supported: ['ru', 'en'], detect });
    detected.start();
    expect(detected.face.lang.value).toBe('ru');
    detected.dispose();
  });

  it('set до старта — выбор: язык браузера его не перебивает, даже равный языку старта', () => {
    const { load } = controlledLoad();
    const level = build({ load, supported: ['ru', 'en'], detect: () => 'ru' });
    void level.face.set('en');
    level.start();
    expect(level.face.lang.value).toBe('en');
    level.dispose();
  });

  it('гидратация своего сигнала меняет запрошенный язык после загрузки', async () => {
    const level = build({ load: instant({ ru: RU, en: EN }), initial: 'ru', detect: null });
    level.start();
    hydrateLevel(level, { lang: 'en' });
    await settle();
    expect(level.face.code.value).toBe('en');
    level.dispose();
  });

  it('перезапуск (StrictMode) не выбирает начальный язык заново', async () => {
    const detect = vi.fn(() => 'en');
    const level = build({ load: instant({ ru: RU, en: EN, ar: AR }), detect });
    level.start()();
    expect(level.face.lang.value).toBe('en');
    await level.face.set('ar');
    const stop = level.start();
    expect(detect).toHaveBeenCalledTimes(1);
    expect(level.face.lang.value).toBe('ar');
    expect(document.documentElement.lang).toBe('ar');
    stop();
    level.dispose();
  });

  it('повторный старт: идущую смену языка прежний сохранённый язык не перебивает', async () => {
    const { load, resolve } = controlledLoad();
    const storage = memoryStorage({ 'reformer.lang': 'en' });
    const level = build({ load, supported: ['ru', 'en', 'ar'], detect: null, storage });
    const stop = level.start();
    await resolve('en', EN);
    void level.face.set('ru');

    // Все потребители размонтированы и смонтированы снова, пока «ru» грузится.
    stop();
    const restart = level.start();
    expect(level.face.lang.value).toBe('ru');
    await resolve('ru', RU);
    expect(level.face.code.value).toBe('ru');
    expect(storage.writes.at(-1)).toBe('ru');

    // Правка из другой вкладки, пока уровень стоял, подхватывается — и во время смены языка.
    void level.face.set('en');
    restart();
    storage.set('reformer.lang', 'ar');
    const stopAgain = level.start();
    expect(level.face.lang.value).toBe('ar');
    stopAgain();
    level.dispose();
  });

  it('повторный старт с асинхронным хранилищем: прежний язык не перебивает идущую смену', async () => {
    let saved: unknown = 'en';
    const storage: StorageAdapter = {
      get: () => Promise.resolve(saved),
      set: (_key, value) => void (saved = value),
    };
    const { load, resolve } = controlledLoad();
    const level = build({ load, supported: ['ru', 'en'], detect: null, storage });
    const stop = level.start();
    await resolve('en', EN);
    void level.face.set('ru');
    stop();
    level.start();
    await settle();
    expect(level.face.lang.value).toBe('ru');
    await resolve('ru', RU);
    expect(saved).toBe('ru');
    level.dispose();
  });

  it('асинхронное хранилище: язык восстанавливается, когда оно ответит; это вклад в готовность', async () => {
    const answer = deferred<unknown>();
    const storage: StorageAdapter = { get: () => answer.promise, set: () => {} };
    const level = build({ load: instant({ ru: RU, en: EN }), initial: 'ru', storage });
    level.start();
    expect(level.face.lang.value).toBe('ru');
    let ready = false;
    void levelReady(level).then(() => (ready = true));
    answer.resolve('en');
    await settle();
    expect(ready).toBe(true);
    expect(level.face.code.value).toBe('en');
    level.dispose();
  });
});

describe('languageLevel — документ до словаря', () => {
  it('<html lang dir> сервера остаются, пока нет первой локали; ставятся с её приходом', async () => {
    const { load, resolve } = controlledLoad();
    const language = createLanguage({ load, initial: 'ru', detect: null });
    expect(document.documentElement.lang).toBe('ar');
    expect(document.documentElement.dir).toBe('rtl');
    await resolve('ru', RU);
    expect(document.documentElement.lang).toBe('ru');
    expect(document.documentElement.dir).toBe('ltr');
    language.dispose();
  });

  it('упавшая первая загрузка документ не трогает', async () => {
    const { load, reject } = controlledLoad();
    const language = createLanguage({ load, initial: 'ru', detect: null });
    await reject('ru', new Error('сеть'));
    expect(language.status.value).toBe('error');
    expect(document.documentElement.lang).toBe('ar');
    language.dispose();
  });

  it('documentLang() без корня — корень документа страницы', async () => {
    const language = createLanguage({
      load: instant({ ru: RU }),
      initial: 'ru',
      detect: null,
      document: documentLang(),
    });
    await settle();
    expect(document.documentElement.lang).toBe('ru');
    language.dispose();
  });

  it('документ окружения: свой Document, null — не трогать', async () => {
    const own = document.implementation.createHTMLDocument('remote');
    const level = build(
      { load: instant({ ru: RU }), initial: 'ru', detect: null },
      { env: { document: own } }
    );
    level.start();
    await settle();
    expect(own.documentElement.lang).toBe('ru');
    expect(document.documentElement.lang).toBe('ar');
    level.dispose();

    const none = build(
      { load: instant({ ru: RU }), initial: 'ru', detect: null },
      { env: { document: null } }
    );
    none.start();
    await settle();
    expect(document.documentElement.lang).toBe('ar');
    none.dispose();
  });
});

describe('languageLevel — status', () => {
  it('loading → ready; смена языка — ready с pending; отказ — error с прежней локалью', async () => {
    const { load, resolve, reject } = controlledLoad();
    const language = createLanguage({ load, initial: 'ru', detect: null });
    expect(language.status.value).toBe('loading');
    // До первой локали на экране встроенный английский — и его код.
    expect(language.code.value).toBe('en');
    expect(language.dir.value).toBe('ltr');
    await resolve('ru', RU);
    expect(language.status.value).toBe('ready');
    const failed = expect(language.set('en')).rejects.toThrow('сеть');
    expect(language.status.value).toBe('ready');
    expect(language.pending.value).toBe(true);
    await reject('en', new Error('сеть'));
    await failed;
    expect(language.status.value).toBe('error');
    expect(language.code.value).toBe('ru');
    language.dispose();
  });
});

describe('languageLevel — снятие', () => {
  it('снятие отменяет загрузку: поздний отказ не зовёт onError, лицо прежнее', async () => {
    const onError = vi.fn();
    const { load, signals, reject } = controlledLoad();
    const language = createLanguage({ load, initial: 'ru', detect: null, onError });
    language.dispose();
    expect(signals.get('ru')!.aborted).toBe(true);
    await reject('ru', new Error('поздно'));
    expect(onError).not.toHaveBeenCalled();
    expect(language.pending.value).toBe(true);
    expect(language.error.value).toBeUndefined();
  });

  it('промис set, ждущий загрузку, выполняется при снятии; готовность не висит', async () => {
    const { load } = controlledLoad();
    const level = build({ load, initial: 'ru', detect: null });
    level.start();
    const done = level.face.set('en');
    const idle = settleLevel(level);
    expect(idle).toHaveLength(1);
    level.dispose();
    await expect(done).resolves.toBeUndefined();
    await expect(Promise.all([...idle, levelReady(level)])).resolves.toBeDefined();
    expect(settleLevel(level)).toEqual([]);
  });
});

describe('languageLevel — extend: словари микрофронтенда в общем языке', () => {
  it('ключи добавленных словарей переводятся языком приложения и следуют за его сменой', async () => {
    const language = createLanguage({
      load: instant({ ru: RU, en: EN, 'ru-RU': locale('ru-RU', 'Профиль RU') }),
      initial: 'ru',
      detect: null,
    });
    await settle();
    const title = computed(() => language.t('billing.title', undefined, 'Billing'));
    expect(title.value).toBe('Billing');

    const remove = language.extend({
      ru: { 'billing.title': 'Счета', 'app.title': 'чужой заголовок' },
      en: { 'billing.title': 'Invoices' },
    });
    expect(title.value).toBe('Счета');
    // Ключ загруженной локали главнее добавленного.
    expect(language.t('app.title')).toBe('Профиль');

    await language.set('en');
    expect(title.value).toBe('Invoices');
    // Языка нет в словаре по полному коду — берётся основная часть.
    await language.set('ru-RU');
    expect(title.value).toBe('Счета');

    // Из добавленных главнее поздний; снятие убирает только свой словарь.
    const later = language.extend({ ru: { 'billing.title': 'Счета (новые)' } });
    expect(title.value).toBe('Счета (новые)');
    later();
    expect(title.value).toBe('Счета');
    remove();
    expect(title.value).toBe('Billing');
    expect(language.locale.value?.messages['billing.title']).toBeUndefined();
    language.dispose();
  });

  it('до первой локали добавленным словарям не к чему примешаться', () => {
    const language = createLanguage({ load: controlledLoad().load, initial: 'ru', detect: null });
    language.extend({ ru: { 'billing.title': 'Счета' } });
    expect(language.locale.value).toBeNull();
    expect(language.t('billing.title', undefined, 'Billing')).toBe('Billing');
    language.dispose();
  });
});

describe('languageLevel — команды и зависимости', () => {
  it('восстановление, смена языка и словари — трассируемые команды уровня', async () => {
    const events: CommandEvent[] = [];
    const storage = memoryStorage({ 'reformer.lang': 'en' });
    const level = buildLevel(
      languageLevel({ load: instant({ ru: RU, en: EN }), initial: 'ru', detect: null, storage }),
      { key: 'language', env: resolveEnv(), trace: commandTracer((event) => events.push(event)) }
    );
    level.start();
    await level.face.set('ru');
    level.face.retry();
    level.face.extend({})();
    const starts = events.filter((event) => event.phase === 'start');
    expect(starts.map((event) => `${event.level}/${event.name}`)).toEqual([
      'language/restore',
      'language/set',
      'language/retry',
      'language/extend',
    ]);
    level.dispose();
  });

  it('выбор начального языка и язык из хранилища — разные команды: initial и restore', () => {
    const events: CommandEvent[] = [];
    const storage = memoryStorage({ 'reformer.lang': 'ar' });
    const level = buildLevel(
      languageLevel({
        load: instant({ ru: RU, en: EN, ar: AR }),
        supported: ['ru', 'en', 'ar'],
        detect: () => 'ru',
        storage,
      }),
      { key: 'language', env: resolveEnv(), trace: commandTracer((event) => events.push(event)) }
    );
    level.start();
    const starts = events.filter((event) => event.phase === 'start');
    expect(starts.map((event) => `${event.name}:${String(event.args[0])}`)).toEqual([
      'initial:ru',
      'restore:ar',
    ]);
    expect(level.face.lang.value).toBe('ar');
    level.dispose();
  });

  it('определение — токен зависимости: другой уровень говорит языком приложения', async () => {
    const greetingLevel = defineLevel({
      id: 'test/greeting@1',
      deps: { language: languageLevel },
      setup: (ctx) => ({ text: computed(() => ctx.deps.language.t('app.title')) }),
    });
    const language = createLevel(
      languageLevel({ load: instant({ ru: RU, en: EN }), initial: 'ru', detect: null })
    );
    const greeting = createLevel(greetingLevel(), { deps: { language } });
    await settle();
    expect(greeting.text.value).toBe('Профиль');
    await language.set('en');
    expect(greeting.text.value).toBe('Profile');
    greeting.dispose();
    language.dispose();
  });

  it('LanguageToken — ключ определения: зависимость по токену находит язык приложения', async () => {
    expect(LanguageToken).toEqual({ id: languageLevel.id });
    expect(Object.isFrozen(LanguageToken)).toBe(true);
    const titleLevel = defineLevel({
      id: 'test/title@1',
      deps: { language: optional(LanguageToken) },
      setup: (ctx) => ({ text: computed(() => ctx.deps.language?.t('app.title') ?? 'Title') }),
    });
    const app = createApp({
      levels: () => ({
        language: languageLevel({ load: instant({ ru: RU, en: EN }), initial: 'ru', detect: null }),
        title: titleLevel(),
      }),
    });
    await app.ready;
    expect(app.title.text.value).toBe('Профиль');
    await app.language.set('en');
    expect(app.title.text.value).toBe('Profile');
    expect(app.get(LanguageToken)).toBe(app.language);
    app.dispose();

    // Без уровня языка необязательная зависимость — undefined.
    const alone = createApp({ levels: () => ({ title: titleLevel() }) });
    expect(alone.title.text.value).toBe('Title');
    expect(alone.get(LanguageToken)).toBeUndefined();
    alone.dispose();
  });

  it('set внутри эффекта не подписывает эффект на то, что читает загрузчик', () => {
    const other = signal(0);
    const load = vi.fn((code: string) => {
      void other.value;
      return new Promise<FormLocale>(() => {}).then(() => locale(code, code));
    }) as LocaleLoad;
    const language = createLanguage({ load, initial: 'ru', detect: null });
    let runs = 0;
    const stop = effect(() => {
      runs++;
      void language.set('en');
    });
    other.value++;
    expect(runs).toBe(1);
    stop();
    language.dispose();
  });

  it('webStorage окружения приложения — когда опция storage не задана', () => {
    localStorage.setItem('reformer.lang', '"en"');
    const level = build(
      { load: instant({ ru: RU, en: EN }), initial: 'ru', detect: null },
      { env: { storage: webStorage() } }
    );
    level.start();
    expect(level.face.lang.value).toBe('en');
    level.dispose();
  });
});
