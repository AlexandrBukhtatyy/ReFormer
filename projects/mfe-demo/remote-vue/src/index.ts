/**
 * Ремоут счетов на Vue: `mount(element, { app }) → unmount` и запуск отдельно.
 *
 * Бандл ремоута вшивает Vue и мост `@reformer/core/vue`, а рантайм ядра и `@preact/signals-core`
 * оставляет голыми импортами — их разрешает import map страницы в общий каталог ядра. Поэтому
 * приложение хоста, его сигналы и реестры ядра ремоут видит как свои.
 *
 * Монтирование:
 *
 * 1. `assertOwnRuntime` — приложение хоста из той же копии ядра, иначе `FOREIGN_RUNTIME`;
 * 2. `app.create(billingLevel(), { key: 'billing' })` — своё состояние локальным уровнем приложения
 *    хоста: зависимости — уровни хоста, в снимке — по ключу `billing`;
 * 3. словари — к языку хоста (`language.extend`);
 * 4. приложение Vue с `provideApp(app)`: готовый экземпляр, ремоут его не снимает, а только
 *    запускает после монтирования (`start()` со счётчиком) и останавливает свой запуск.
 *
 * Размонтирование снимает дерево Vue, уровень счетов, словари и стили — уровни хоста и другие
 * ремоуты не затронуты.
 */
import { createApp, defineComponent, h, provide } from 'vue';
import { assertOwnRuntime } from '@reformer/core/app';
import { provideApp } from '@reformer/core/vue';
import type { RemoteMountOptions, Unmount } from '../../contract';
import { startStandalone } from '../../standalone';
import { billingLevel } from './billing-level';
import { BILLING_LEVEL, BillingRoot } from './billing-view';
import { BILLING_MESSAGES } from './messages';
import { addStyles } from './styles';

/**
 * Встроить ремоут счетов в хост.
 *
 * @param element - Элемент хоста: его содержимое — ремоута.
 * @param options - Приложение хоста.
 * @returns Размонтирование.
 */
export function mount(element: HTMLElement, { app }: RemoteMountOptions): Unmount {
  assertOwnRuntime(app, 'billing: mount');
  const billing = app.create(billingLevel(), { key: 'billing' });
  const removeMessages = app.language.extend(BILLING_MESSAGES);
  const removeStyles = addStyles(element.ownerDocument);
  const remote = createApp(
    defineComponent({
      name: 'BillingRemote',
      setup() {
        provideApp(app);
        provide(BILLING_LEVEL, billing);
        return () => h(BillingRoot);
      },
    })
  );
  try {
    remote.mount(element);
  } catch (error) {
    removeStyles();
    removeMessages();
    billing.dispose();
    throw error;
  }
  return () => {
    remote.unmount();
    billing.dispose();
    removeMessages();
    removeStyles();
  };
}

/**
 * Запустить ремоут счетов отдельно: своё приложение и оболочка разработчика.
 *
 * @param element - Куда рисовать.
 * @returns Снятие.
 */
export function standalone(element: HTMLElement): Promise<Unmount> {
  return startStandalone(element, { name: 'billing', mount });
}
