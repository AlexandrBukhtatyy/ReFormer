/**
 * `useAppLevel` — локальный уровень приложения, которым владеет компонент.
 *
 * Строится на `useOwned` и двух фазах уровня (`app.prepare`): в рендере — только чистый `setup`,
 * подключение к приложению и `onStart` — в эффекте после монтирования. `StrictMode` вызывает
 * инициализатор состояния дважды и один экземпляр выбрасывает; выброшенный не подключён, не
 * запущен и никем не удерживается — сборщик мусора забирает его целиком. Поэтому утечки
 * `useStore` с эффектами в `setup` здесь нет: эффекты живут только в `onStart`.
 *
 * @module platforms/react/app/use-app-level
 */

import type { AppApi, PreparedLevel } from '../../../app/types';
import type { LevelSpec } from '../../../levels/define-level';
import type { Store } from '../../../model/scope';
import { useOwned } from '../hooks/use-owned';
import { useApp } from './app-provider';

/** Подготовленный уровень в форме, которую ждёт `useOwned`: снятие — снятие лица. */
interface OwnedLevel<F extends object> extends PreparedLevel<F> {
  dispose(): void;
}

/** Подключение — в эффекте после монтирования; остановку и снятие ведёт `useOwned`. */
const attachLevel = (level: OwnedLevel<object>): undefined => void level.attach();

/**
 * Локальный уровень приложения ближайшего `AppProvider`, которым владеет компонент: состояние
 * страницы, виджета или ремоута микрофронтенда.
 *
 * - **Две фазы.** В рендере — только чистый `setup` (`app.prepare`); после монтирования уровень
 *   подключается к приложению (обзор, снимок с `key`, события плагинов) и, если приложение
 *   запущено, стартует (`onStart`, первая загрузка). Экземпляр, выброшенный двойным рендером
 *   `StrictMode`, не подключён и не запущен — его забирает сборщик мусора.
 * - **Снятие** — после размонтирования (микрозадачей; `StrictMode` и Fast Refresh, монтирующие
 *   эффекты заново, уровень не снимают).
 * - **Зависимости** — из уровней приложения по токенам.
 * - **Снимок.** С `key` уровень попадает в снимок, а его состояние берётся из `initialState` — и в
 *   границе `Suspense`, которую React гидратирует уже после старта приложения: ключ снимка отдаёт
 *   состояние сервера, пока его не взял подключённый уровень. Поле лица, вычисленное из уровня
 *   приложения, который после старта сменил значение (восстановление из хранилища), в такой
 *   границе уже клиентское.
 * - **Сервер.** На сервере эффектов нет: уровень подключается сразу и начинает первую загрузку;
 *   снимается вместе с приложением. Потоковый рендер повторяет компонент, приостановленный
 *   `Suspense`, с нуля: уровень с `key` при повторе не собирается заново (приложение отдаёт
 *   подключённый), а уровень без `key` собирается и загружается ещё раз. Уровню с загрузкой
 *   внутри границы `Suspense` нужен `key`.
 *
 * Спецификация и ключ берутся с первого рендера. Значения лица в рендере — {@link useLevel}.
 *
 * @typeParam F - Лицо уровня.
 * @param spec - Спецификация уровня: `filtersLevel(options)` или `level.with(deps, options)`.
 * @param options - `key` — ключ уровня в снимке приложения.
 * @returns Лицо уровня с `dispose()`; стабильно между рендерами.
 * @throws Error — вне `AppProvider`.
 *
 * @example
 * ```tsx
 * function UsersPage() {
 *   const filters = useAppLevel(filtersLevel({ pageSize: 20 }), { key: 'users-filters' });
 *   const { query, setQuery } = useLevel(filters);
 *   return <input value={query} onChange={(event) => setQuery(event.target.value)} />;
 * }
 * ```
 *
 * @group React Hooks
 */
export function useAppLevel<F extends object>(
  spec: LevelSpec<F>,
  options?: { readonly key?: string }
): Store<F> {
  const app = useApp<AppApi>();
  return useOwned((): OwnedLevel<F> => {
    const prepared = app.prepare(spec, options);
    return { ...prepared, dispose: () => prepared.face.dispose() };
  }, attachLevel).face;
}
