/**
 * Ошибка слушателя, которая не должна ломать того, кто его позвал: подписки общего слушателя
 * события `storage`, сток событий команд для плагинов приложения.
 *
 * @module levels/report-error
 */

/**
 * Отдать ошибку слушателя туда же, куда браузер отдаёт ошибку слушателя события
 * (`window.onerror`): `reportError` среды, а без него — исключение в отдельной задаче. Вызвавший
 * слушателя продолжает работу как ни в чём не бывало.
 *
 * @param error - Ошибка слушателя.
 *
 * @internal
 */
export function reportListenerError(error: unknown): void {
  if (typeof reportError === 'function') reportError(error);
  else
    setTimeout(() => {
      throw error;
    });
}
