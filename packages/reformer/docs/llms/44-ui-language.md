# Уровень языка — createLanguage, languageLevel

## Purpose

`createLanguage` из `@reformer/core/language` — уровень UI над моделью: запрошенный язык (`lang`),
язык на экране (`code`), локаль, перевод (`t`, `i18n`), загрузка (`pending`, `error`, `status`) и
направление письма (`dir`) — сигналами. Загрузку делает тот же `createLocaleStore`, что у
`I18nProvider`: прежний язык остаётся на экране, пока новый не загрузится, а применяется только
последний запрос.

- Язык меняют полем модели (форма настроек), `language.set(code)` или из другой вкладки
  (хранилище) — без перерисовки сверху.
- Показанный язык попадает на `<html lang dir>` и в хранилище; язык, загрузка которого упала,
  не сохраняется.
- В React — `<I18nProvider language={language}>`: компоненты cdk и ui-kit говорят этим языком.
  В приложении `createApp` — лицо уровня: `<I18nProvider language={app.language}>`.
- `languageLevel(options)` — тот же уровень определением (`@reformer/core/app`, рецепт
  `47-custom-level.md`): для приложения и зависимостей других уровней. `createLanguage(options)` —
  это `createLevel(languageLevel(options))`: уровень вне приложения, собран и сразу запущен.
- `LanguageToken` — токен уровня языка с тем же ключом, что у `languageLevel`: зависимость других
  уровней (`optional(LanguageToken)`) и микрофронтендов без кода уровня в их бандле.

## API

```typescript
createLanguage({
  load: LocaleLoad, // createLocaleLoader([...]) из @reformer/core/i18n
  lang?: Signal<string>, // поле модели
  initial?: string,
  fallback?: string, // 'en'
  supported?: readonly string[],
  detect?: (() => string | undefined) | null, // browserLanguage({ supported })
  storage?: StorageAdapter | null, // webStorage(); не задано — хранилище окружения приложения
  storageKey?: string, // 'reformer.lang'
  document?: LanguageTarget | null, // documentLang() документа окружения
  onError?: (error: unknown, lang: string) => void,
}): Language;
// lang, code, locale, i18n, pending, error, status, dir, t, set, retry, extend, dispose

languageLevel(options): LevelSpec; // то же для createLevel и приложения; id 'reformer/language@1'
LanguageToken; // токен уровня языка: ключ 'reformer/language@1', лицо — Language без dispose
```

`status` — `'loading'` (первой локали ещё нет), `'ready'` (локаль на экране; смена языка идёт поверх
неё с `pending`) или `'error'` (последняя загрузка упала, прежняя локаль остаётся). `error` по-прежнему
`undefined`, когда ошибки нет.

Начальный язык: хранилище → поле модели или снимок сервера → `initial` → `detect()` → `fallback`.
Выбирается при старте уровня и записывается в поле: выбор — командой `initial`, язык из хранилища —
командой `restore` (в трассе и devtools их не спутать). Язык из снимка или `set` до старта — уже
выбор, даже равный `fallback`: язык браузера его не перебивает (локаль из адреса с языком по
умолчанию). Первая загрузка идёт после старта и грузит уже выбранный язык — лишнего запроса за
языком по умолчанию нет.

Повторный старт (все потребители размонтированы и смонтированы снова) начальный язык не выбирает, а
хранилище перечитывает: правка из другой вкладки, пока уровень стоял, подхватывается. Смену языка,
которая ещё грузится, прежний сохранённый язык не перебивает: в хранилище лежит показанный язык, и
пока идёт загрузка, он не считается правкой.

`supported` ограничивает и смену языка: `set` языка вне списка отклоняется `RangeError`, а запись
такого языка в поле модели язык не меняет (в режиме разработки — предупреждение); `fallback`
принимается всегда. Так код языка из адреса или запроса не запускает загрузку чужого словаря.
Промис `set` ждёт загрузки и внутри `batch`; если поле в том же `batch` переписали (сброс формы
настроек, отмена), язык следует за полем. После `dispose` `set` и `retry` ничего не запрашивают, а
идущая загрузка отменяется: загрузчик получает `signal`, а её поздний отказ `onError` не вызывает.

## Жизненный цикл: сервер и клиент

Уровень собран на наборе уровня, поэтому его `setup` чистый: он не пишет в привязанное поле, не
читает хранилище и `navigator`, не трогает документ и не грузит словарь.

| Где              | Что происходит                                                                                                                                                         |
| ---------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| сервер (`ssr`)   | только первая загрузка — языка из поля модели, `initial` или `fallback`; хранилище, язык браузера и документ не трогаются                                              |
| клиент, старт    | язык уточняется: хранилище, затем поле модели или снимок сервера, `initial`, язык браузера; выбор пишется в поле; затем первая загрузка этого языка                    |
| клиент, документ | `<html lang dir>` ставится, только когда пришёл словарь: до этого на корне остаётся язык, с которым страницу отдал сервер (`lang="ar" dir="rtl"` не сбивается на `en`) |

Язык без привязки к модели попадает в снимок приложения: клиент начинает с языка, который выбрал
сервер. Привязанный язык берётся из модели. Чтобы первый рендер на клиенте совпал с HTML сервера,
загрузите словарь до гидратации — `await load.preload(code)`: локаль из кэша загрузчика
показывается синхронно.

## Examples

### Язык в сторе приложения и провайдер

```tsx
import { createLocaleLoader } from '@reformer/core/i18n';
import { createLanguage, webStorage } from '@reformer/core/language';
import { I18nProvider } from '@reformer/core/react';
import { loadKitLocale } from '@reformer/ui-kit/locale';

export const app = createStore(() => {
  const model = createModel({ settings: { lang: 'ru' } });
  const language = createLanguage({
    lang: model.$.settings.lang,
    load: createLocaleLoader([loadKitLocale, appMessages]),
    supported: ['ru', 'en'],
    storage: webStorage(),
  });
  return { model, language };
});

<I18nProvider language={app.language} fallback={<Spinner />}>
  <App />
</I18nProvider>;
```

### Перевод вне React

```typescript
const title = computed(() => app.language.t('app.title')); // пересчитается при смене языка
await app.language.set('en'); // промис — язык показан
```

### Другой уровень говорит языком приложения

```typescript
import { computed } from '@reformer/core/signals';
import { createLevel, defineLevel } from '@reformer/core/app';
import { LanguageToken, languageLevel } from '@reformer/core/language';

// Зависимость — токен, а не определение: код уровня языка не попадает в бандл уровня.
const greetingLevel = defineLevel({
  id: 'acme/greeting@1',
  deps: { language: LanguageToken }, // optional(LanguageToken) — если языка может не быть
  setup: (ctx) => ({ text: computed(() => ctx.deps.language.t('greeting')) }),
});

const language = createLevel(languageLevel({ load, supported: ['ru', 'en'] }));
const greeting = createLevel(greetingLevel(), { deps: { language } });
```

### Словари микрофронтенда в общем языке

Язык на странице один: микрофронтенд не заводит свой провайдер и свой загрузчик, а добавляет свои
словари к общему уровню. Его ключи переводятся языком приложения и переключаются вместе с ним.

```typescript
// mount микрофронтенда: язык — лицо уровня хоста
export function mount(element: HTMLElement, { language }: { language: Language }) {
  const removeMessages = language.extend({
    ru: { 'billing.title': 'Счета' },
    en: { 'billing.title': 'Invoices' },
  });
  // ... рендер внутри <I18nProvider language={language}>
  return () => removeMessages(); // unmount
}
```

- Для показанного языка берётся словарь по его коду, а если его нет — по основной части кода
  (`ru-RU` → `ru`).
- Ключ загруженной локали хоста главнее добавленного: хост может поправить тексты
  микрофронтенда своим загрузчиком (`fetchMessages`). Из добавленных главнее поздний.
- `extend` синхронный: словари своих языков микрофронтенд отдаёт сразу, они в его бандле — все
  языки, ленивой подгрузки словаря по языку у `extend` нет. Её даёт только загрузчик хоста: если
  словари большие, хост включает источник микрофронтенда (`fetchMessages`) в свой
  `createLocaleLoader`.
- До первой загруженной локали добавленные ключи не применяются, даже для встроенного английского:
  `t` откатывается на `defaultMessage`, а без него — на ключ. Передавайте `defaultMessage` или
  показывайте микрофронтенд, когда `language.status` — `'ready'`.
- `extend` — команда уровня (её видит трассировка), а возвращённая функция снятия — нет.
- Почему не свой загрузчик: у `LocaleStore` уровня один загрузчик — его задал хост, а свой
  `I18nProvider` с отдельным загрузчиком заменил бы локаль поддерева целиком, и тексты хоста и
  кита пришлось бы грузить ещё раз.

## Anti-patterns

### Язык в useState корня приложения

```tsx
// ❌ const [lang, setLang] = useState('ru'); <I18nProvider lang={lang} load={load}>
// ✅ createLanguage в сторе: язык меняют полем модели или set(), дерево сверху не перерисовывается
```

### Свой провайдер с загрузчиком в микрофронтенде

```tsx
// ❌ <I18nProvider lang={language.code.value} load={billingLoader}> — второй язык на странице:
//    тексты хоста и кита грузятся заново, pending и ошибки расходятся с хостом
// ✅ language.extend({ ru: billingRu, en: billingEn }) и общий <I18nProvider language={language}>
```

### Запись в поле в setup своего уровня

```typescript
// ❌ setup: options.lang.value = storage.get('lang') — запись в привязанное поле до гидратации
// ✅ languageLevel сам восстанавливает язык при старте; своё — persistSignal(ctx, ...) в setup
```

## See also

- `43-ui-theme.md`, `46-cross-level-rules.md`, `47-custom-level.md`, `34-i18n.md`.
