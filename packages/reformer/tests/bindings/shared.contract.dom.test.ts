// @vitest-environment happy-dom
/**
 * Одно приложение `createApp` смонтировано тремя привязками сразу — React, Vue и Angular, как хост
 * и два ремоута микрофронтенда на разных фреймворках над общим приложением хоста.
 *
 * Сценарий общий (`describeSharedAppContract`): смена сигнала видна всем трём точкам, размонтирование
 * одной не снимает локальные уровни других и не останавливает `onStart`, готовый экземпляр ни одна
 * привязка не снимает. Порядок точек меняется по кругу, поэтому первой размонтируется каждая
 * привязка по очереди: снятие своего запуска не зависит от того, какой фреймворк уходит первым.
 */

import { angularAdapter } from './adapters/angular';
import { reactAdapter } from './adapters/react';
import { vueAdapter } from './adapters/vue';
import { describeSharedAppContract } from './contract/scenarios';

describeSharedAppContract([reactAdapter, vueAdapter, angularAdapter]);
describeSharedAppContract([vueAdapter, angularAdapter, reactAdapter]);
describeSharedAppContract([angularAdapter, reactAdapter, vueAdapter]);
