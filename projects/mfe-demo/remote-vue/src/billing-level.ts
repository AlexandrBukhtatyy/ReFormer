/**
 * Состояние ремоута счетов — локальный уровень приложения хоста.
 *
 * Хост ничего о нём не знает: ремоут при монтировании создаёт уровень в приложении хоста
 * (`app.create(billingLevel(), { key: 'billing' })`) и снимает при размонтировании. Зависимости —
 * уровни хоста по токенам: вход (с пользователем контракта), права, уведомления, язык и
 * маршрутизатор, у которого ремоут берёт вид `scope('/billing')`. Своя модель хоста ремоуту не нужна:
 * оплаченные счета — состояние уровня, в снимке приложения — по ключу `billing`.
 */
import { defineLevel } from '@reformer/core/app';
import { LanguageToken } from '@reformer/core/language';
import { NotificationsToken } from '@reformer/core/notifications';
import { PermissionsToken } from '@reformer/core/permissions';
import { RouterToken, type NavigateResult } from '@reformer/core/router';
import { computed, type ReadonlySignal } from '@reformer/core/signals';
import { HostAuthToken, INVOICE_SUBJECT, REMOTES } from '../../contract';

/** Счёт. */
export interface Invoice {
  /** Номер в адресе: `/billing/2`. */
  readonly id: number;
  /** Номер документа. */
  readonly number: string;
  /** Покупатель. */
  readonly customer: string;
  /** Сумма, евро. */
  readonly amount: number;
}

/** Счёт для показа: сумма — в формате языка, признак оплаты. */
export interface InvoiceView extends Invoice {
  /** Сумма в формате языка приложения. */
  readonly amountText: string;
  /** Оплачен. */
  readonly paid: boolean;
}

/** Счета демо. */
export const INVOICES: readonly Invoice[] = [
  { id: 1, number: 'INV-2401', customer: 'Northwind', amount: 1200.5 },
  { id: 2, number: 'INV-2402', customer: 'Contoso', amount: 860 },
  { id: 3, number: 'INV-2403', customer: 'Fabrikam', amount: 4300 },
  { id: 4, number: 'INV-2404', customer: 'Initech', amount: 99.9 },
];

/** Страница ремоута: список, счёт или «нет такого счёта». Адрес вне раздела — список. */
export type BillingPage = 'list' | 'invoice' | 'missing';

/** Лицо уровня счетов. */
export interface Billing {
  /** Страница по адресу хоста. */
  readonly page: ReadonlySignal<BillingPage>;
  /** Счета для показа. */
  readonly invoices: ReadonlySignal<readonly InvoiceView[]>;
  /** Открытый счёт; `null` — на списке. */
  readonly invoice: ReadonlySignal<InvoiceView | null>;
  /** Номера оплаченных счетов. */
  readonly paid: ReadonlySignal<readonly number[]>;
  /** Вошёл ли пользователь хоста. */
  readonly signedIn: ReadonlySignal<boolean>;
  /** Имя вошедшего; `null` — никто. */
  readonly userName: ReadonlySignal<string | null>;
  /** Право оплаты (`update Invoice`). */
  readonly canPay: ReadonlySignal<boolean>;
  /**
   * Адрес для ссылки: счёт или список.
   *
   * @param id - Номер счёта; без него — список.
   */
  href(id?: number): string;
  /**
   * Открыть счёт: адрес хоста становится `/billing/<id>`.
   *
   * @param id - Номер счёта.
   */
  open(id: number): Promise<NavigateResult>;
  /** К списку счетов: `/billing`. */
  list(): Promise<NavigateResult>;
  /**
   * Оплатить счёт: только с правом, один раз; хост показывает уведомление.
   *
   * @param id - Номер счёта.
   * @returns `true` — оплачен сейчас.
   */
  pay(id: number): boolean;
}

/**
 * Уровень счетов. Определение — токен с ключом `mfe-demo/billing@1`.
 *
 * @example
 * ```typescript
 * const billing = app.create(billingLevel(), { key: 'billing' });
 * await billing.open(2); // адрес хоста — /billing/2
 * billing.dispose(); // при размонтировании ремоута
 * ```
 */
export const billingLevel = defineLevel({
  id: 'mfe-demo/billing@1',
  deps: {
    auth: HostAuthToken,
    permissions: PermissionsToken,
    notifications: NotificationsToken,
    language: LanguageToken,
    router: RouterToken,
  },
  setup(ctx): Billing {
    const { auth, permissions, notifications, language } = ctx.deps;
    const view = ctx.deps.router.scope(REMOTES.billing.base, {
      routes: [
        { name: 'list', path: '/' },
        { name: 'invoice', path: '/:id' },
      ],
    });
    const paid = ctx.owned<readonly number[]>([]);
    ctx.state('paid', paid.view);

    const invoices = computed(() => {
      const format = new Intl.NumberFormat(language.code.value, {
        style: 'currency',
        currency: 'EUR',
      });
      return INVOICES.map(
        (invoice): InvoiceView => ({
          ...invoice,
          amountText: format.format(invoice.amount),
          paid: paid.view.value.includes(invoice.id),
        })
      );
    });
    const selectedId = computed(() => {
      const match = view.match.value;
      return match?.name === 'invoice' ? Number(match.params.id) : null;
    });
    const invoice = computed(
      () => invoices.value.find((item) => item.id === selectedId.value) ?? null
    );
    const page = computed((): BillingPage => {
      if (view.notFound.value) return 'missing';
      if (selectedId.value === null) return 'list';
      return invoice.value ? 'invoice' : 'missing';
    });
    const canPay = computed(() => permissions.can('update', INVOICE_SUBJECT));

    return {
      page,
      invoices,
      invoice,
      paid: paid.view,
      signedIn: auth.isAuthenticated,
      userName: computed(() => auth.user.value?.name ?? null),
      canPay,
      href: (id) => view.href(id === undefined ? '/' : `/${id}`),
      open: ctx.command('open', (id: number) => view.navigate(`/${id}`)),
      list: ctx.command('list', () => view.navigate('/')),
      pay: ctx.command('pay', (id: number) => {
        const target = INVOICES.find((item) => item.id === id);
        if (!target || !canPay.peek() || paid.view.peek().includes(id)) return false;
        paid.set([...paid.view.peek(), id]);
        notifications.success({ key: 'billing.notice.paid', values: { number: target.number } });
        return true;
      }),
    };
  },
});
