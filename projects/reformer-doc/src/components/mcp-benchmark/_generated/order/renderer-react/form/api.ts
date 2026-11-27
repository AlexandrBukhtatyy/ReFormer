// @reformer-form-build 8e21338f2e279378 собран сервером ReFormer из form.intent.json: форму меняют через сервер (form_build; в guided — form_start, затем form_edit), а не этот файл — правка руками отсоединит его от сборки, guided её отменит
/**
 * Отправка формы «Оформление заказа в интернет-магазине» — функция из `operators` `form.intent.json`, её зовёт
 * кнопка формы. Пока файл не правлен, сборка обновляет заготовку под intent; первая правка
 * делает его твоим.
 */
import type { Order } from './model';

/**
 * Отправка формы: заглушка сервера — значения формы уходят в консоль. Замени тело запросом к
 * серверу: первая правка делает файл твоим.
 */
export async function submitOrder(values: Order): Promise<void> {
  console.info('submitOrder', values);
}
