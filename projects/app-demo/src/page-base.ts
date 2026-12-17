/**
 * База истории страницы приложения — по адресу, с которым страницу открыли.
 *
 * Сервер разработки хоста отдаёт страницу под `/cross/app/`, prod-сборка стека — под
 * `/<стек>/app/`, а сайт добавляет свой префикс. Зашитая база совпала бы только с одним из них:
 * маршрутизатор под чужой базой не узнал бы ни одного маршрута.
 */

/**
 * База для `browserHistory({ base })`: путь до первого сегмента страницы включительно.
 *
 * @param pathname - Путь адреса страницы: `location.pathname`.
 * @param segment - Сегмент страницы. По умолчанию `'app'`.
 * @returns База без косой черты в конце (`/cross/app`); пути без сегмента — `''`, корень сайта.
 *
 * @example
 * ```typescript
 * pageBase('/cross/app/users/7'); // '/cross/app'
 * pageBase('/site/react/app/'); // '/site/react/app'
 * ```
 */
export function pageBase(pathname: string, segment = 'app'): string {
  const parts = pathname.split('/');
  const index = parts.indexOf(segment);
  return index < 0 ? '' : parts.slice(0, index + 1).join('/');
}
