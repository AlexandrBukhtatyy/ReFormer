/**
 * `@reformer/core/language` — уровень языка над моделью приложения.
 *
 * - `createLanguage({ load, lang?, supported?, storage?, … })` — запрошенный и показанный язык,
 *   локаль, перевод (`t`, `i18n`), `pending`/`error`/`status`, направление письма — сигналами;
 *   команды `set`/`retry`/`extend`. Загрузка — та же, что у `I18nProvider` (`createLocaleStore`
 *   из `/i18n`).
 * - `languageLevel(options)` — то же определением уровня (`@reformer/core/app`): для приложения
 *   и зависимостей других уровней; `createLanguage` — оно же вне приложения.
 * - `LanguageToken` — токен уровня языка (ключ `reformer/language@1`): зависимость других уровней
 *   и микрофронтендов (`optional(LanguageToken)`) без кода уровня.
 * - Адаптеры: `browserLanguage` (язык браузера), `documentLang` (`<html lang dir>`),
 *   `textDirection`.
 * - Хранилище выбора: `webStorage()` и тип `StorageAdapter`.
 *
 * В React: `<I18nProvider language={language}>` из `@reformer/core/react` — компоненты cdk и
 * ui-kit переключают язык вместе с уровнем, а смена языка не требует перерисовки сверху.
 *
 * @group Language
 * @module language
 */

export { createLanguage, languageLevel } from './create-language';
export type { Language, LanguageOptions } from './create-language';
export { LanguageToken } from './token';
export { browserLanguage, documentLang, textDirection } from './adapters';
export type { LanguageTarget, TextDirection } from './adapters';
export { webStorage } from '../levels/storage';
export type { StorageAdapter } from '../levels/storage';
