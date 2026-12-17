/**
 * Токен уровня языка: ключ и лицо, без реализации.
 *
 * Другие уровни берут язык зависимостью по этому токену (`optional(LanguageToken)`), а не
 * определением `languageLevel`: токен не тянет за собой код уровня, и граница уровней (чужой
 * уровень виден только через свой `token.ts`) не нарушается.
 *
 * @module language/token
 */

import { defineToken, type Token } from '../levels/token';
import type { Language } from './create-language';

/**
 * Токен уровня языка: ключ `reformer/language@1`, лицо — уровень языка без `dispose` (уровень
 * в приложении снимает контейнер).
 *
 * Ключ токена — ключ определения `languageLevel`, поэтому зависимость по токену находит уровень
 * языка приложения. Нужен уровням, которые говорят языком приложения (уведомления, таблица), и
 * микрофронтендам: зависимость по ключу находит язык хоста, не вшивая код уровня в бандл.
 *
 * @example
 * ```typescript
 * import { computed } from '@reformer/core/signals';
 * import { defineLevel, optional } from '@reformer/core/app';
 * import { LanguageToken } from '@reformer/core/language';
 *
 * const greetingLevel = defineLevel({
 *   id: 'acme/greeting@1',
 *   deps: { language: optional(LanguageToken) },
 *   setup: (ctx) => ({
 *     text: computed(() => ctx.deps.language?.t('greeting') ?? 'Hello'),
 *   }),
 * });
 * ```
 *
 * @group Language
 */
export const LanguageToken: Token<Omit<Language, 'dispose'>> =
  /* @__PURE__ */ defineToken<Omit<Language, 'dispose'>>('reformer/language@1');
