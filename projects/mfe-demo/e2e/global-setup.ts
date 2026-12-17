/**
 * Проверка до прогона: e2e идёт на собранном демо, без `dist/` сценарии упали бы на пустой
 * странице с непонятной ошибкой.
 */
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { DIST } from './support';

export default function globalSetup(): void {
  for (const file of ['index.html', 'remotes/billing/billing.js', 'remotes/reports/main.js']) {
    if (!existsSync(join(DIST, file))) {
      throw new Error(`mfe-demo: нет dist/${file} — сначала npm run build`);
    }
  }
}
