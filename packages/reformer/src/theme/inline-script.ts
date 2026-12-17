/**
 * Скрипт против мигания темы: ставит маркер действующей темы на `<html>` до первой отрисовки.
 *
 * Уровень применяет тему в `onStart` — после гидратации, на клиенте. До этого страница с сервера
 * (или статическая) показалась бы в светлой теме и перекрасилась. Скрипт в `<head>` делает то же,
 * что уровень на старте, но синхронно и до отрисовки: читает сохранённый выбор, спрашивает систему
 * и ставит маркер. Код скрипта собирается из конфига уровня, поэтому ключ, хранилище и маркер у них
 * одни.
 *
 * @module theme/inline-script
 */

import type { ThemePreference } from './adapters';

/**
 * Где скрипт против мигания читает сохранённый выбор.
 *
 * - `'localStorage'`, `'sessionStorage'` — Web Storage, значение в JSON (как пишет `webStorage`).
 * - `'cookie'` — cookie с именем ключа хранилища: значение в JSON или строкой, закодированное
 *   `encodeURIComponent` или нет (`theme=dark`, `theme=%22dark%22`). Имя — закодированное
 *   `encodeURIComponent` (у приложения со `storageKey` двоеточие префикса в имени cookie
 *   недопустимо: `shop%3Areformer.theme`), иначе — как есть. Для SSR: сервер и клиент читают выбор
 *   из одного места.
 * - `null` — ничего не читать: действует выбор уровня на момент вызова.
 *
 * @group Theme
 */
export type ThemeScriptStorage = 'localStorage' | 'sessionStorage' | 'cookie' | null;

/**
 * Настройки {@link Theme.inlineScript}.
 *
 * @group Theme
 */
export interface ThemeScriptOptions {
  /**
   * Где скрипт читает сохранённый выбор. По умолчанию `'localStorage'`, если уровень помнит выбор
   * (опция `storage` или хранилище окружения приложения), иначе `null`. Уровень с хранилищем на
   * cookie передаёт `'cookie'`.
   */
  storage?: ThemeScriptStorage;
}

/**
 * Конфиг скрипта: всё берётся из конфига уровня.
 *
 * @internal
 */
export interface ThemeScriptConfig {
  /** Ключ хранилища уровня. */
  readonly key: string;
  readonly storage: ThemeScriptStorage;
  /** Выбор, если сохранённого нет или он непонятен: выбор уровня на момент вызова. */
  readonly fallback: ThemePreference;
  readonly attribute: 'class' | 'data-theme';
  readonly colorScheme: boolean;
}

/** Строка как литерал JS в `<script>`: `<` экранирован, `</script>` в ключе тег не закроет. */
function literal(value: string): string {
  return JSON.stringify(value).replace(/</g, '\\u003c');
}

/**
 * Собрать код скрипта против мигания (без тега `<script>`).
 *
 * Скрипт не бросает: недоступное хранилище, битое значение и среда без `matchMedia` дают выбор
 * уровня и светлую систему — как у самого уровня.
 *
 * @internal
 */
export function themeScript(config: ThemeScriptConfig): string {
  const { storage, fallback } = config;
  // p — выбор. Чтение хранилища изолировано: его отказ не мешает поставить маркер.
  const choice = storage
    ? `var k=${literal(config.key)},p;` +
      (storage === 'cookie'
        ? 'try{var c="; "+document.cookie,n=encodeURIComponent(k),i=c.indexOf("; "+n+"=");' +
          'if(i<0)i=c.indexOf("; "+(n=k)+"=");if(i>=0){' +
          'p=decodeURIComponent(c.slice(i+n.length+3).split(";")[0]);p=JSON.parse(p)}}catch(e){}'
        : `try{p=JSON.parse(${storage}.getItem(k))}catch(e){}`) +
      `if(p!=="light"&&p!=="dark"&&p!=="system")p="${fallback}";`
    : `var p="${fallback}";`;
  const marker =
    config.attribute === 'class'
      ? 'r.classList.toggle("dark",d);'
      : 'r.setAttribute("data-theme",t);';
  return (
    `(function(){${choice}` +
    'try{var d=p==="dark"||p==="system"&&typeof matchMedia=="function"&&' +
    'matchMedia("(prefers-color-scheme: dark)").matches,t=d?"dark":"light",' +
    `r=document.documentElement;${marker}${config.colorScheme ? 'r.style.colorScheme=t;' : ''}` +
    '}catch(e){}})()'
  );
}
