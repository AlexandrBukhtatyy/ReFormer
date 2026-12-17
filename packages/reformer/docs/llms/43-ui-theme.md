# Уровень темы — createTheme, themeLevel

## Purpose

`createTheme` из `@reformer/core/theme` — уровень UI над моделью приложения: выбор пользователя
(`light | dark | system`), тема системы и действующая тема — сигналами. Каждая смена действующей
темы применяется к корню документа тем же маркером, что читают стили `@reformer/ui-kit`
(класс `dark` или `data-theme`).

- Главный путь — привязка к полю модели: `createTheme({ preference: app.$.settings.theme })`.
  Форма настроек над `app.settings` меняет тему без всякого клея.
- `themeLevel(options)` — тот же уровень как определение на `@reformer/core/app`
  (`47-custom-level.md`): его собирает приложение, а `createTheme(options)` — это
  `createLevel(themeLevel(options))`.
- DOM, `matchMedia` и хранилище — только через адаптеры и только на старте уровня: на сервере и
  в тестах уровень работает без них.

## Key Concepts

- **`setup` чистый.** При сборке уровень только объявляет сигналы и команды: не читает хранилище
  и тему системы, не трогает документ и не пишет в привязанное поле. На сервере и до гидратации
  `system` — `'light'`, а выбор — из поля модели или `initial`.
- **Старт** (`ctx.onStart`, только клиент; вне приложения — сразу в `createTheme`): выбор
  восстанавливается из хранилища командой `restore`, уровень подписывается на тему системы и
  применяет действующую тему к документу. Перезапуск (`StrictMode`) подписки не удваивает.
- **Хранилище** — опция `storage`; без неё — хранилище окружения приложения (`env.storage`), а вне
  приложения его нет: выбор живёт до перезагрузки. `storage: null` — не помнить.
- **Документ** — цель по умолчанию ставит маркер на корень документа окружения (`env.document`):
  в приложении его можно подменить (превью, Shadow DOM), `null` — DOM не трогать.
- **Снимок.** Свой сигнал выбора (без привязки) уходит в снимок приложения как `preference`;
  привязанное поле — нет, его источник — модель.
- **Команды** `set`, `toggle` и `restore` видны трассировке приложения (devtools, отмена).

## API

```typescript
createTheme({
  preference?: Signal<ThemePreference>, // поле модели
  initial?: ThemePreference, // 'system'
  system?: SystemThemeSource | null, // mediaQuerySystemTheme(); null — светлая
  target?: ThemeTarget | null, // documentTheme() на env.document; null — DOM не трогать
  attribute?: 'class' | 'data-theme', // маркер цели по умолчанию и inlineScript(); 'class'
  colorScheme?: boolean, // color-scheme у цели по умолчанию и inlineScript(); true
  storage?: StorageAdapter | null, // не задано — env.storage (вне приложения — нет)
  storageKey?: string, // 'reformer.theme'
}): Theme; // preference, system, resolved, set, toggle, inlineScript, dispose

themeLevel(options?: ThemeOptions): LevelSpec; // то же для приложения, 'reformer/theme@1'
theme.inlineScript({ storage?: 'localStorage' | 'sessionStorage' | 'cookie' | null }): string;

documentTheme({ root?, attribute?: 'class' | 'data-theme', colorScheme?: boolean });
mediaQuerySystemTheme(); fixedSystemTheme(initial?); isThemePreference(value);
```

## Examples

### Тема в сторе приложения

```typescript
import { createModel, createStore } from '@reformer/core/model';
import { createTheme, webStorage, type ThemePreference } from '@reformer/core/theme';

export const app = createStore(() => {
  const model = createModel({ settings: { theme: 'system' as ThemePreference } });
  const theme = createTheme({ preference: model.$.settings.theme, storage: webStorage() });
  return { model, theme };
});
```

### Переключатель

```tsx
import { useSignalSnapshot } from '@reformer/core/react';

function ThemeToggle() {
  const resolved = useSignalSnapshot(app.theme.resolved);
  return <Button onClick={app.theme.toggle}>{resolved === 'dark' ? 'Светлая' : 'Тёмная'}</Button>;
}
```

### Без мигания до гидратации (SSR, статический сайт)

Уровень применяет тему на старте — после гидратации. Чтобы страница не показалась светлой и не
перекрасилась, в `<head>` ставится скрипт `theme.inlineScript()`: он синхронно делает то же, что
уровень на старте. Ключ хранилища, маркер (`class` или `data-theme`) и `color-scheme` — из опций
уровня, поэтому скрипт и уровень не расходятся.

```tsx
// Сервер: уровень без старта — ни хранилища, ни matchMedia, ни документа.
import { createLevel, webStorage } from '@reformer/core/app';
import { themeLevel } from '@reformer/core/theme';

const theme = createLevel(themeLevel({ attribute: 'data-theme', storage: webStorage() }), {
  env: { ssr: true },
});

export function Head({ nonce }: { nonce: string }) {
  return (
    <head>
      <script nonce={nonce} dangerouslySetInnerHTML={{ __html: theme.inlineScript() }} />
    </head>
  );
}
```

- Скрипт читает сохранённый выбор там же, где его пишет уровень: по умолчанию `localStorage` (если
  уровень помнит выбор), без хранилища — выбор уровня на момент вызова (`initial` или поле модели).
  В приложении со `storageKey` ключ — с префиксом приложения (`shop:reformer.theme`), как его
  пишет уровень.
- **SSR с хранилищем на cookie** — `theme.inlineScript({ storage: 'cookie' })`: скрипт читает cookie
  с именем `storageKey`, значение в JSON или строкой (`theme=dark`, `theme=%22dark%22`). Cookie
  приходит и серверу с запросом, а `localStorage` ему не виден.
- Скрипт безопасен для вставки: `</script>` в ключе экранирован, отказ хранилища и среда без
  `matchMedia` его не роняют. Тег `<script>` (и CSP-`nonce`) ставит приложение.
- С явной `target: documentTheme({ attribute: 'data-theme' })` задайте тот же `attribute` в опциях
  уровня: скрипт берёт маркер оттуда.

### Тесты и сервер

```typescript
import { createLevel } from '@reformer/core/app';
import { fixedSystemTheme, themeLevel } from '@reformer/core/theme';

const system = fixedSystemTheme('dark');
const theme = createLevel(themeLevel({ system, target: null, storage: null }));
theme.resolved.value; // 'dark' — старт уже был: createLevel стартует сразу
theme.dispose();

// Сервер: setup без старта — system остаётся 'light', хранилище и документ не тронуты.
const onServer = createLevel(themeLevel({ system }), { env: { ssr: true } });
onServer.system.value; // 'light'
```

## Anti-patterns

### Своя подписка на prefers-color-scheme и ручной classList

```typescript
// ❌ matchMedia(...).addEventListener + document.documentElement.classList.add('dark')
// ✅ createTheme(): система, выбор и применение — один computed и один эффект
```

### React-контекст темы поверх уровня

```tsx
// ❌ <ThemeContext.Provider value={theme}> ради чтения
// ✅ useSignalSnapshot(app.theme.resolved) — компонент перерисуется только при смене темы
```

### Рукописный скрипт против мигания

```html
<!-- ❌ ключ 'reformer.theme' и маркер class зашиты: свой storageKey или data-theme — и скрипт
     ставит не то, что уровень после старта (мигание и смена маркера) -->
<!-- ✅ <script>${theme.inlineScript()}</script> — ключ, маркер и color-scheme из опций уровня -->
```

### Тема из хранилища до старта

```typescript
// ❌ model.settings.theme = storage.get('reformer.theme') при создании стора — запись в модель до
//    гидратации: клиент расходится с сервером, форма настроек сразу «грязная»
// ✅ storage в опциях уровня: выбор восстанавливается на старте командой restore
```

## See also

- `44-ui-language.md`, `45-data-table.md`, `46-cross-level-rules.md`, `47-custom-level.md`.
