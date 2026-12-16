/**
 * Обзор приложения для отладки: устройство (`app.inspect()`) вместе с текущими значениями.
 *
 * @module devtools/inspect-app
 */

import type { AppApi, AppInspection, AppLevelInspection } from '../app/types';
import { MASKED } from './mask';

/**
 * Уровень в обзоре отладки ({@link inspectApp}): ключ, определение, зависимости и значения его
 * состояния.
 *
 * @group Devtools
 */
export interface InspectedLevel extends AppLevelInspection {
  /**
   * Состояние уровня для снимка (`ctx.state`) по именам, после `serialize`. Секрет
   * (`ssr: false`) — заглушка `'[masked]'`. Локальный уровень без ключа в снимок не попадает, и
   * его значений здесь нет.
   */
  readonly values: Readonly<Record<string, unknown>>;
}

/**
 * Обзор приложения для отладки ({@link inspectApp}).
 *
 * @group Devtools
 */
export interface InspectedApp extends Omit<AppInspection, 'levels'> {
  /** Значения модели (`app.snapshot().model`). */
  readonly model: unknown;
  /** Уровни в порядке сборки, затем локальные — со значениями состояния. */
  readonly levels: readonly InspectedLevel[];
}

/**
 * Обзор приложения для отладки: жизненный цикл, уровни с зависимостями и значениями состояния,
 * значения модели и дочерние приложения.
 *
 * Устройство — из `app.inspect()`: статус (`idle`, `running`, `disposed`), число запусков, сервер,
 * гидратация, уровни (ключ, `id`, `provides`, зависимости: имя → ключ уровня, у родителя — с
 * префиксом `../`) и обзоры дочерних приложений. Значения — из снимка приложения: секреты
 * (`ctx.state(…, { ssr: false })`) не показываются, на их месте `'[masked]'`. Значения дочернего
 * приложения — `inspectApp(child)`.
 *
 * Функция только читает: обзор — копия, правка которой приложение не меняет.
 *
 * @param app - Приложение `createApp`.
 * @returns Обзор с текущими значениями.
 *
 * @example
 * ```typescript
 * import { inspectApp } from '@reformer/core/devtools';
 *
 * const view = inspectApp(app);
 * view.status; // 'running'
 * view.levels.find((level) => level.key === 'users')?.deps; // { language: 'language' }
 * view.levels.find((level) => level.key === 'auth')?.values; // { user: {…}, session: '[masked]' }
 * console.dir(view, { depth: null });
 * ```
 *
 * @group Devtools
 */
export function inspectApp(app: AppApi): InspectedApp {
  const inspection = app.inspect();
  const shown = app.snapshot({ for: 'ssr' });
  // Снимок для devtools несёт и секреты: по нему видно, какие имена скрыты.
  const all = app.snapshot({ for: 'devtools' });
  return {
    ...inspection,
    model: shown.model,
    levels: inspection.levels.map((level) => {
      const section = level.local ? 'local' : 'levels';
      const visible = shown[section]?.[level.key] ?? {};
      const values: Record<string, unknown> = {};
      for (const name in all[section]?.[level.key] ?? {}) {
        values[name] = name in visible ? visible[name] : MASKED;
      }
      return { ...level, values };
    }),
  };
}
