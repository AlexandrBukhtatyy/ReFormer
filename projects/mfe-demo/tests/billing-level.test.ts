import { describe, expect, it } from 'vitest';
import { AuthToken } from '@reformer/core/auth';
import { HostAuthToken } from '../contract';
import { billingLevel } from '../remote-vue/src/billing-level';
import { BILLING_MESSAGES } from '../remote-vue/src/messages';
import { makeApp, notices } from './support';

describe('уровень счетов в приложении хоста', () => {
  it('берёт уровни хоста по токенам: вход — по ключу токена входа ядра', async () => {
    expect(HostAuthToken.id).toBe(AuthToken.id);
    const { app } = await makeApp('billing', '/billing');
    const billing = app.create(billingLevel(), { key: 'billing' });
    const local = app.inspect().levels.find((level) => level.key === 'billing');
    expect(local).toMatchObject({
      id: 'mfe-demo/billing@1',
      local: true,
      deps: {
        auth: 'auth',
        permissions: 'permissions',
        notifications: 'notifications',
        language: 'language',
        router: 'router',
      },
      state: ['paid'],
    });
    expect(billing.signedIn.value).toBe(false);
    expect(billing.userName.value).toBeNull();
  });

  it('страницы — по виду маршрутизатора хоста /billing', async () => {
    const { app, history } = await makeApp('billing', '/billing');
    const billing = app.create(billingLevel(), { key: 'billing' });
    expect(billing.page.value).toBe('list');
    expect(billing.href()).toBe('/billing');
    expect(billing.href(3)).toBe('/billing/3');

    expect(await billing.open(2)).toBe('ok');
    expect(history.location().pathname).toBe('/billing/2');
    expect(billing.page.value).toBe('invoice');
    expect(billing.invoice.value).toMatchObject({ id: 2, number: 'INV-2402' });

    await app.router.navigate('/billing/99');
    expect(billing.page.value).toBe('missing');
    expect(billing.invoice.value).toBeNull();
    await app.router.navigate('/billing/2/extra');
    expect(billing.page.value).toBe('missing');

    // Адрес вне раздела — список: ремоут на странице рядом с другим.
    await app.router.navigate('/reports/1');
    expect(billing.page.value).toBe('list');

    expect(await billing.list()).toBe('ok');
    expect(history.location().pathname).toBe('/billing');
  });

  it('оплата — только с правом и один раз; уведомление ключом словаря ремоута', async () => {
    const { app } = await makeApp('billing', '/billing');
    const remove = app.language.extend(BILLING_MESSAGES);
    const billing = app.create(billingLevel(), { key: 'billing' });
    expect(billing.pay(2)).toBe(false);

    await app.auth.login({ role: 'viewer' });
    expect(billing.signedIn.value).toBe(true);
    expect(billing.canPay.value).toBe(false);
    expect(billing.pay(2)).toBe(false);

    await app.auth.logout();
    await app.auth.login({ role: 'admin' });
    expect(billing.userName.value).toBe('Dev');
    expect(billing.canPay.value).toBe(true);
    expect(billing.pay(2)).toBe(true);
    expect(billing.pay(2)).toBe(false);
    expect(billing.pay(42)).toBe(false);
    expect(billing.paid.value).toEqual([2]);
    expect(billing.invoices.value.find((invoice) => invoice.id === 2)?.paid).toBe(true);
    expect(notices(app)).toEqual(['Счёт INV-2402 оплачен']);

    // В снимке приложения — по ключу локального уровня.
    expect(app.snapshot().local).toMatchObject({ billing: { paid: [2] } });

    await app.language.set('en');
    expect(notices(app)).toEqual(['Invoice INV-2402 is paid']);
    remove();
  });

  it('сумма — в формате языка хоста', async () => {
    const { app } = await makeApp('billing', '/billing');
    const billing = app.create(billingLevel(), { key: 'billing' });
    const amount = () => billing.invoices.value[0]!.amountText;
    expect(amount()).toBe(
      new Intl.NumberFormat('ru', { style: 'currency', currency: 'EUR' }).format(1200.5)
    );
    await app.language.set('en');
    expect(amount()).toBe('€1,200.50');
  });

  it('снятие уровня не трогает приложение', async () => {
    const { app } = await makeApp('billing', '/billing');
    const billing = app.create(billingLevel(), { key: 'billing' });
    billing.dispose();
    expect(app.inspect().levels.some((level) => level.local)).toBe(false);
    expect(app.inspect().status).toBe('running');
  });
});
