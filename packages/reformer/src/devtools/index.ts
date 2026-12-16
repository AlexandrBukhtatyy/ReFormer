/**
 * `@reformer/core/devtools` — инструменты отладки приложения (`createApp` из
 * `@reformer/core/app`).
 *
 * - `reduxDevtools({ name, maxAge, mask })` — плагин приложения для расширения Redux DevTools:
 *   команды уровней (`уровень/команда` с аргументами) и записи модели вне команд (`model/<ключ>`
 *   на изменённый верхний ключ за микрозадачу) в журнале со снимком приложения; перемотка —
 *   живая гидратация `app.hydrate`. Секреты уровней (`ssr: false`), аргументы `login` и поля по
 *   маске в расширение не уходят. Без расширения и на сервере плагин ничего не делает.
 * - `inspectApp(app)` — обзор для отладки: жизненный цикл, уровни с зависимостями и значениями
 *   состояния, значения модели, дочерние приложения.
 *
 * Инструменты стоят над контейнером: им нужен только публичный контракт приложения — события
 * плагинов, снимок, гидратация и обзор.
 *
 * @group Devtools
 * @module devtools
 */

export { reduxDevtools } from './redux-devtools';
export type { ReduxDevtoolsOptions } from './redux-devtools';
export { inspectApp } from './inspect-app';
export type { InspectedApp, InspectedLevel } from './inspect-app';
