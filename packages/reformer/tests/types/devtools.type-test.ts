/**
 * Compile-time тест входа `@reformer/core/devtools`. Проверяется `tsc`; vitest его не запускает.
 *
 * - `reduxDevtools(options?)` — плагин приложения; опции — только имя, длина журнала и маска.
 * - `inspectApp(app)` — обзор приложения: устройство из `app.inspect()` и значения.
 */

import { expectTypeOf } from 'vitest';
import { createApp, type AppPlugin } from '../../src/app/index';
import {
  inspectApp,
  reduxDevtools,
  type InspectedApp,
  type InspectedLevel,
  type ReduxDevtoolsOptions,
} from '../../src/devtools/index';

expectTypeOf(reduxDevtools()).toEqualTypeOf<AppPlugin>();
expectTypeOf(
  reduxDevtools({ name: 'shop', maxAge: 100, mask: ['model.card.number', 'billing/pay'] })
).toEqualTypeOf<AppPlugin>();
expectTypeOf<ReduxDevtoolsOptions['mask']>().toEqualTypeOf<readonly string[] | undefined>();
// @ts-expect-error маска — список путей, а не строка
reduxDevtools({ mask: 'model.card.number' });
// @ts-expect-error опции — только name, maxAge и mask
reduxDevtools({ serialize: true });

const app = createApp({ model: { a: 1 }, plugins: [reduxDevtools()] });
expectTypeOf(inspectApp(app)).toEqualTypeOf<InspectedApp>();
expectTypeOf(inspectApp(app).levels).toEqualTypeOf<readonly InspectedLevel[]>();
expectTypeOf<InspectedLevel['values']>().toEqualTypeOf<Readonly<Record<string, unknown>>>();
expectTypeOf<InspectedApp['status']>().toEqualTypeOf<'idle' | 'running' | 'disposed'>();
expectTypeOf<InspectedApp['model']>().toEqualTypeOf<unknown>();
// @ts-expect-error обзор — у приложения, а не у его модели
inspectApp(app.model);
