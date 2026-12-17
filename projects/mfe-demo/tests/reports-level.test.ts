import { describe, expect, it, vi } from 'vitest';
import { reportsLevel } from '../remote-angular/src/reports-level';
import { REPORTS_MESSAGES } from '../remote-angular/src/messages';
import { makeApp, notices } from './support';

describe('уровень отчётов в приложении хоста', () => {
  it('страницы — по виду маршрутизатора хоста /reports', async () => {
    const { app, history } = await makeApp('reports', '/reports/3');
    const reports = app.create(reportsLevel(), { key: 'reports' });
    expect(reports.page.value).toBe('report');
    expect(reports.report.value).toMatchObject({ id: 3, kind: 'invoices' });
    expect(reports.href(1)).toBe('/reports/1');

    expect(await reports.list()).toBe('ok');
    expect(history.location().pathname).toBe('/reports');
    expect(reports.page.value).toBe('list');
    expect(await reports.open(7)).toBe('ok');
    expect(reports.page.value).toBe('missing');
    await app.router.navigate('/reports/1/2');
    expect(reports.page.value).toBe('missing');
    await app.router.navigate('/billing');
    expect(reports.page.value).toBe('list');
  });

  it('сборка отчёта — с правом; уведомление хоста переводится при смене языка', async () => {
    const { app } = await makeApp('reports', '/reports');
    const remove = app.language.extend(REPORTS_MESSAGES);
    const reports = app.create(reportsLevel(), { key: 'reports' });
    expect(reports.generate(2)).toBe(false);

    await app.auth.login({ role: 'viewer' });
    expect(reports.canGenerate.value).toBe(false);
    expect(reports.generate(2)).toBe(false);

    await app.auth.logout();
    await app.auth.login({ role: 'admin' });
    expect(reports.userName.value).toBe('Dev');
    expect(reports.generate(9)).toBe(false);
    expect(reports.generate(2)).toBe(true);
    expect(reports.generate(2)).toBe(true);
    expect(reports.ready.value).toEqual([2]);
    expect(reports.reports.value.find((report) => report.id === 2)?.ready).toBe(true);
    expect(notices(app)).toEqual(['Отчёт №2 готов', 'Отчёт №2 готов']);

    await app.language.set('en');
    expect(notices(app)).toEqual(['Report #2 is ready', 'Report #2 is ready']);
    expect(app.snapshot().local).toMatchObject({ reports: { ready: [2] } });

    // Словари ремоута уходят с ним: ключ без перевода — сам ключ (и предупреждение разработчику).
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    remove();
    expect(app.language.t('reports.title')).toBe('reports.title');
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('reports.title'));
    warn.mockRestore();
  });
});
