// @vitest-environment happy-dom
/**
 * Контракт привязки Vue к приложению `createApp` (`tests/bindings/contract`): `provideApp`,
 * `useLevel`, `useAppLevel`, SSR `renderToString` и гидратация. Вторая часть — одно приложение в
 * нескольких точках монтирования сразу: хост и ремоут на Vue, хост на React и ремоут на Vue.
 */

import { reactAdapter } from './adapters/react';
import { vueAdapter } from './adapters/vue';
import { describeBindingContract, describeSharedAppContract } from './contract/scenarios';

describeBindingContract(vueAdapter);
// Хост и ремоут на Vue: два приложения Vue, одно приложение ядра.
describeSharedAppContract([vueAdapter, { ...vueAdapter, name: 'vue (ремоут)' }]);
// Хост на React, ремоут на Vue — как в микрофронтенде на разных фреймворках.
describeSharedAppContract([reactAdapter, vueAdapter]);
