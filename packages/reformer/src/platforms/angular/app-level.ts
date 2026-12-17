/**
 * `injectAppLevel` — локальный уровень приложения, которым владеет компонент Angular.
 *
 * Две фазы уровня (`app.prepare`): в контексте внедрения — только чистый `setup`, подключение к
 * приложению и `onStart` — после первой отрисовки, снятие — со снятием компонента (`DestroyRef`).
 * Так первый кадр гидратации рисует состояние снимка сервера, а клиентская часть уровня приходит
 * после — как у `useAppLevel` в React.
 *
 * @module platforms/angular/app-level
 */

import { DestroyRef, Injector, inject } from '@angular/core';
import type { AppApi } from '../../app/types';
import type { LevelSpec } from '../../levels/define-level';
import type { Store } from '../../model/scope';
import { afterFirstRender, holdUntilSettled, injectApp, isServerPlatform } from './app';

/**
 * Локальный уровень приложения ближайшего `provideReformerApp`, которым владеет компонент:
 * состояние страницы, виджета или ремоута микрофронтенда.
 *
 * - **Две фазы.** В контексте внедрения — только чистый `setup` (`app.prepare`); после первой
 *   отрисовки уровень подключается к приложению (обзор, снимок с `key`, события плагинов) и, если
 *   приложение запущено, стартует (`onStart`, первая загрузка).
 * - **Снятие** — со снятием компонента (`DestroyRef`), подключённого уровня или нет.
 * - **Зависимости** — из уровней приложения по токенам.
 * - **Снимок.** С `key` уровень попадает в снимок, а его состояние берётся из `initialState`:
 *   до старта приложения и после — пока ключ снимка не взял подключённый уровень.
 * - **Сервер.** Отрисовок нет: уровень подключается сразу и начинает первую загрузку, а серверный
 *   движок Angular ждёт её (`PendingTasks`) — разметка и снимок уходят с загруженными данными.
 *   Снимается вместе с приложением. Уровень того же определения с занятым ключом не собирается
 *   заново — приложение отдаёт подключённый.
 *
 * Значения лица в шаблоне — {@link injectLevel}.
 *
 * @typeParam F - Лицо уровня.
 * @param spec - Спецификация уровня: `filtersLevel(options)` или `level.with(deps, options)`.
 * @param options - `key` — ключ уровня в снимке приложения; `injector` — вне контекста внедрения.
 * @returns Лицо уровня с `dispose()`.
 * @throws Error — провайдера приложения нет.
 *
 * @example
 * ```ts
 * import { injectAppLevel, injectLevel } from '@reformer/core/angular';
 *
 * @Component({
 *   selector: 'app-users-page',
 *   template: `<input [value]="filters.query()" (input)="filters.setQuery($any($event.target).value)" />`,
 * })
 * export class UsersPage {
 *   protected readonly filters = injectLevel(
 *     injectAppLevel(filtersLevel({ pageSize: 20 }), { key: 'users-filters' })
 *   );
 * }
 * ```
 *
 * @group Angular
 */
export function injectAppLevel<F extends object>(
  spec: LevelSpec<F>,
  options: { readonly key?: string; readonly injector?: Injector } = {}
): Store<F> {
  const injector = options.injector ?? inject(Injector);
  const app = injectApp<AppApi>({ injector });
  const prepared = app.prepare(spec, { key: options.key });
  injector.get(DestroyRef).onDestroy(() => prepared.face.dispose());
  if (isServerPlatform(injector)) {
    // Приложение сервера (`env: { ssr: true }`) подключило уровень уже в `prepare`.
    prepared.attach();
    holdUntilSettled(app, injector);
  } else {
    afterFirstRender(injector, prepared.attach);
  }
  return prepared.face;
}
