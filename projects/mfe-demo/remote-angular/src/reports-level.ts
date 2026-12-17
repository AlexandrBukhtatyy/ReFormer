/**
 * Состояние ремоута отчётов — локальный уровень приложения хоста.
 *
 * Как и уровень счетов, ремоут создаёт его в приложении хоста при монтировании
 * (`app.create(reportsLevel(), { key: 'reports' })`) и снимает при размонтировании. Зависимости —
 * уровни хоста по токенам; страницы — по виду маршрутизатора хоста `scope('/reports')`, без своего
 * маршрутизатора: у истории один владелец. Готовность отчёта ремоут сообщает уведомлением хоста —
 * ключом своего словаря, поэтому текст переводится при смене языка хоста.
 */
import { defineLevel } from '@reformer/core/app';
import { NotificationsToken } from '@reformer/core/notifications';
import { PermissionsToken } from '@reformer/core/permissions';
import { RouterToken, type NavigateResult } from '@reformer/core/router';
import { computed, type ReadonlySignal } from '@reformer/core/signals';
import { HostAuthToken, REMOTES, REPORT_SUBJECT } from '../../contract';

/** Вид отчёта: заголовок — ключом словаря `reports.kind.<вид>`. */
export type ReportKind = 'sales' | 'users' | 'invoices';

/** Отчёт. */
export interface Report {
  /** Номер в адресе: `/reports/2`. */
  readonly id: number;
  /** Вид отчёта. */
  readonly kind: ReportKind;
  /** Строк в отчёте. */
  readonly rows: number;
}

/** Отчёт для показа: собран ли. */
export interface ReportView extends Report {
  /** Собран в этом сеансе. */
  readonly ready: boolean;
}

/** Отчёты демо. */
export const REPORTS: readonly Report[] = [
  { id: 1, kind: 'sales', rows: 120 },
  { id: 2, kind: 'users', rows: 13 },
  { id: 3, kind: 'invoices', rows: 4 },
];

/** Страница ремоута: список, отчёт или «нет такого отчёта». Адрес вне раздела — список. */
export type ReportsPage = 'list' | 'report' | 'missing';

/** Лицо уровня отчётов. */
export interface Reports {
  /** Страница по адресу хоста. */
  readonly page: ReadonlySignal<ReportsPage>;
  /** Отчёты для показа. */
  readonly reports: ReadonlySignal<readonly ReportView[]>;
  /** Открытый отчёт; `null` — на списке. */
  readonly report: ReadonlySignal<ReportView | null>;
  /** Номера собранных отчётов. */
  readonly ready: ReadonlySignal<readonly number[]>;
  /** Вошёл ли пользователь хоста. */
  readonly signedIn: ReadonlySignal<boolean>;
  /** Имя вошедшего; `null` — никто. */
  readonly userName: ReadonlySignal<string | null>;
  /** Право собирать отчёты (`create Report`). */
  readonly canGenerate: ReadonlySignal<boolean>;
  /**
   * Адрес для ссылки: отчёт или список.
   *
   * @param id - Номер отчёта; без него — список.
   */
  href(id?: number): string;
  /**
   * Открыть отчёт: адрес хоста становится `/reports/<id>`.
   *
   * @param id - Номер отчёта.
   */
  open(id: number): Promise<NavigateResult>;
  /** К списку отчётов: `/reports`. */
  list(): Promise<NavigateResult>;
  /**
   * Собрать отчёт: только с правом; уведомление о готовности показывает хост.
   *
   * @param id - Номер отчёта.
   * @returns `true` — собран.
   */
  generate(id: number): boolean;
}

/**
 * Уровень отчётов. Определение — токен с ключом `mfe-demo/reports@1`.
 *
 * @example
 * ```typescript
 * const reports = app.create(reportsLevel(), { key: 'reports' });
 * reports.generate(2); // уведомление хоста: «Отчёт №2 готов»
 * reports.dispose(); // при размонтировании ремоута
 * ```
 */
export const reportsLevel = defineLevel({
  id: 'mfe-demo/reports@1',
  deps: {
    auth: HostAuthToken,
    permissions: PermissionsToken,
    notifications: NotificationsToken,
    router: RouterToken,
  },
  setup(ctx): Reports {
    const { auth, permissions, notifications } = ctx.deps;
    const view = ctx.deps.router.scope(REMOTES.reports.base, {
      routes: [
        { name: 'list', path: '/' },
        { name: 'report', path: '/:id' },
      ],
    });
    const ready = ctx.owned<readonly number[]>([]);
    ctx.state('ready', ready.view);

    const reports = computed(() =>
      REPORTS.map(
        (report): ReportView => ({ ...report, ready: ready.view.value.includes(report.id) })
      )
    );
    const selectedId = computed(() => {
      const match = view.match.value;
      return match?.name === 'report' ? Number(match.params.id) : null;
    });
    const report = computed(
      () => reports.value.find((item) => item.id === selectedId.value) ?? null
    );
    const page = computed((): ReportsPage => {
      if (view.notFound.value) return 'missing';
      if (selectedId.value === null) return 'list';
      return report.value ? 'report' : 'missing';
    });
    const canGenerate = computed(() => permissions.can('create', REPORT_SUBJECT));

    return {
      page,
      reports,
      report,
      ready: ready.view,
      signedIn: auth.isAuthenticated,
      userName: computed(() => auth.user.value?.name ?? null),
      canGenerate,
      href: (id) => view.href(id === undefined ? '/' : `/${id}`),
      open: ctx.command('open', (id: number) => view.navigate(`/${id}`)),
      list: ctx.command('list', () => view.navigate('/')),
      generate: ctx.command('generate', (id: number) => {
        if (!REPORTS.some((item) => item.id === id) || !canGenerate.peek()) return false;
        if (!ready.view.peek().includes(id)) ready.set([...ready.view.peek(), id]);
        notifications.success({ key: 'reports.notice.ready', values: { number: id } });
        return true;
      }),
    };
  },
});
