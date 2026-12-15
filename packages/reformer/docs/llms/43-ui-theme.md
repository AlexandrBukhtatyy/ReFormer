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
  storage?: StorageAdapter | null, // не задано — env.storage (вне приложения — нет)
  storageKey?: string, // 'reformer.theme'
}): Theme; // preference, system, resolved, set, toggle, dispose

themeLevel(options?: ThemeOptions): LevelSpec; // то же для приложения, 'reformer/theme@1'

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

```html
<script>
  try {
    var p = JSON.parse(localStorage.getItem('reformer.theme'));
    var dark = p === 'dark' || (p !== 'light' && matchMedia('(prefers-color-scheme: dark)').matches);
    document.documentElement.classList.toggle('dark', dark);
  } catch (e) {}
</script>
```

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

### Тема из хранилища до старта

```typescript
// ❌ model.settings.theme = storage.get('reformer.theme') при создании стора — запись в модель до
//    гидратации: клиент расходится с сервером, форма настроек сразу «грязная»
// ✅ storage в опциях уровня: выбор восстанавливается на старте командой restore
```

## See also

- `44-ui-language.md`, `45-data-table.md`, `46-cross-level-rules.md`, `47-custom-level.md`.
