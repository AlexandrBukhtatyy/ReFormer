// @vitest-environment happy-dom
/**
 * Контракт привязки Angular к приложению `createApp` (`tests/bindings/contract`):
 * `provideReformerApp`, `injectLevel`, `injectAppLevel` в настоящем приложении Angular без зоны.
 * Вторая часть — одно приложение сразу в хосте на React и ремоуте на Angular, а также в двух
 * приложениях Angular, как хост и ремоут микрофронтенда.
 */

import { angularAdapter } from './adapters/angular';
import { reactAdapter } from './adapters/react';
import { describeBindingContract, describeSharedAppContract } from './contract/scenarios';

describeBindingContract(angularAdapter);
// Хост на React, ремоут на Angular: одно приложение.
describeSharedAppContract([reactAdapter, angularAdapter]);
// Хост и ремоут на Angular: два приложения Angular над одним приложением ReFormer.
describeSharedAppContract([angularAdapter, { ...angularAdapter, name: 'angular (ремоут)' }]);
