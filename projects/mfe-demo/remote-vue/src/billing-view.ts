/**
 * Вид ремоута счетов на Vue. Компоненты — `defineComponent` и `h()` в чистом TS, без SFC.
 *
 * Тема, язык и вход — лица уровней приложения хоста (`useApp`), счета — локальный уровень ремоута
 * (`BILLING_LEVEL`). Всё читается через `useLevel`: сигнал ядра — `shallowRef`, команда — как есть.
 */
import { defineComponent, h, inject, type InjectionKey, type VNode } from 'vue';
import { useApp, useLevel } from '@reformer/core/vue';
import type { HostApp } from '../../contract';
import type { Billing, InvoiceView } from './billing-level';

/** Локальный уровень счетов в дереве ремоута. */
export const BILLING_LEVEL: InjectionKey<Billing> = Symbol('billing');

/** Обычный клик левой кнопкой — навигация маршрутизатора; с модификаторами — как у ссылки. */
function follow(event: MouseEvent, go: () => unknown): void {
  if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) {
    return;
  }
  event.preventDefault();
  void go();
}

/** Корень ремоута: тема и язык хоста, замок без входа, страница по адресу. */
export const BillingRoot = defineComponent({
  name: 'BillingRoot',
  setup() {
    const app = useApp<HostApp>();
    const billingFace = inject(BILLING_LEVEL);
    if (!billingFace) throw new Error('[mfe-demo] BillingRoot: нет уровня счетов в дереве');
    const theme = useLevel(app.theme);
    const language = useLevel(app.language);
    const billing = useLevel(billingFace);
    const t = language.t;

    const row = (invoice: InvoiceView): VNode =>
      h('tr', { 'data-testid': `invoice-row-${invoice.id}`, key: invoice.id }, [
        h('td', [
          h(
            'a',
            {
              href: billing.href(invoice.id),
              'data-testid': `invoice-link-${invoice.id}`,
              onClick: (event: MouseEvent) => follow(event, () => billing.open(invoice.id)),
            },
            invoice.number
          ),
        ]),
        h('td', invoice.customer),
        h('td', { class: 'mfe-number' }, invoice.amountText),
        h(
          'td',
          { 'data-testid': `invoice-status-${invoice.id}` },
          t(invoice.paid ? 'billing.status.paid' : 'billing.status.open')
        ),
      ]);

    const list = (): VNode =>
      h('table', { 'data-testid': 'billing-list', class: 'mfe-table' }, [
        h('thead', [
          h('tr', [
            h('th', t('billing.col.number')),
            h('th', t('billing.col.customer')),
            h('th', t('billing.col.amount')),
            h('th', t('billing.col.status')),
          ]),
        ]),
        h('tbody', billing.invoices.value.map(row)),
      ]);

    const back = (): VNode =>
      h(
        'a',
        {
          href: billing.href(),
          'data-testid': 'billing-back',
          onClick: (event: MouseEvent) => follow(event, () => billing.list()),
        },
        t('billing.back')
      );

    const details = (invoice: InvoiceView): VNode =>
      h('article', { 'data-testid': 'billing-invoice', 'data-id': String(invoice.id) }, [
        h('h3', t('billing.invoice', { number: invoice.number })),
        h('p', `${invoice.customer} · ${invoice.amountText}`),
        h(
          'p',
          { 'data-testid': 'billing-invoice-status' },
          t(invoice.paid ? 'billing.status.paid' : 'billing.status.open')
        ),
        billing.canPay.value
          ? h(
              'button',
              {
                type: 'button',
                'data-testid': 'btn-pay',
                disabled: invoice.paid,
                onClick: () => billing.pay(invoice.id),
              },
              t('billing.pay')
            )
          : h('p', { 'data-testid': 'billing-readonly' }, t('billing.readonly')),
        back(),
      ]);

    const page = (): VNode => {
      const invoice = billing.invoice.value;
      if (billing.page.value === 'invoice' && invoice) return details(invoice);
      if (billing.page.value === 'missing') {
        return h('div', [
          h('p', { 'data-testid': 'billing-missing' }, t('billing.missing')),
          back(),
        ]);
      }
      return list();
    };

    return () =>
      h(
        'section',
        {
          class: 'mfe-remote mfe-billing',
          'data-testid': 'billing-root',
          'data-theme': theme.resolved.value,
          'data-lang': language.code.value,
          'data-page': billing.page.value,
        },
        [
          h('header', { class: 'mfe-remote-header' }, [
            h('h2', { 'data-testid': 'billing-title' }, t('billing.title')),
            h('span', { class: 'mfe-badge' }, t('billing.badge')),
          ]),
          h(
            'p',
            { 'data-testid': 'billing-theme', class: 'mfe-muted' },
            t('billing.theme', { theme: t(`billing.theme.${theme.resolved.value}`) })
          ),
          billing.signedIn.value
            ? [
                h(
                  'p',
                  { 'data-testid': 'billing-user' },
                  t('billing.user', { name: billing.userName.value ?? '' })
                ),
                page(),
              ]
            : h('p', { 'data-testid': 'billing-locked', class: 'mfe-locked' }, t('billing.locked')),
        ]
      );
  },
});
