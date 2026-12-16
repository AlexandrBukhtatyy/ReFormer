// @vitest-environment happy-dom
/**
 * Контракт привязки React к приложению `createApp` (`tests/bindings/contract`): `AppProvider`,
 * `useLevel`, `useAppLevel`, `hydrateRoot`. Вторая часть — одно приложение в двух корнях React
 * сразу, как хост и ремоут микрофронтенда.
 */

import { reactAdapter } from './adapters/react';
import { describeBindingContract, describeSharedAppContract } from './contract/scenarios';

describeBindingContract(reactAdapter);
// Хост и ремоут на React: два корня, одно приложение.
describeSharedAppContract([reactAdapter, { ...reactAdapter, name: 'react (ремоут)' }]);
