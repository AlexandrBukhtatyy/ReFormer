/**
 * Вид ремоута отчётов на Angular — без зоны и без Angular Router.
 *
 * Тема, язык и вход — лица уровней приложения хоста (`injectApp`), отчёты — локальный уровень
 * ремоута (`REPORTS_LEVEL`). `injectLevel` отдаёт сигналы ядра сигналами Angular: шаблон читает их
 * вызовом, смена сигнала планирует перерисовку без зоны. Страницу выбирает `page` уровня по виду
 * маршрутизатора хоста, ссылки — `href` того же вида.
 */
import { ChangeDetectionStrategy, Component, InjectionToken, inject } from '@angular/core';
import { injectApp, injectLevel } from '@reformer/core/angular';
import type { HostApp } from '../../contract';
import type { Reports } from './reports-level';

/** Локальный уровень отчётов в инжекторе ремоута. */
export const REPORTS_LEVEL = new InjectionToken<Reports>('mfe-demo.reports');

@Component({
  selector: 'mfe-reports',
  changeDetection: ChangeDetectionStrategy.OnPush,
  styles: `
    .mfe-reports {
      --reports-bg: #fbf6ef;
      --reports-fg: #2d2418;
      --reports-line: #e2d3bd;
      --reports-accent: #b0561c;
    }
    .mfe-reports[data-theme='dark'] {
      --reports-bg: #2b2118;
      --reports-fg: #f3e9dc;
      --reports-line: #5a4632;
      --reports-accent: #f0a46c;
    }
    .mfe-reports {
      background: var(--reports-bg);
      color: var(--reports-fg);
      border: 1px solid var(--reports-line);
      border-radius: 10px;
      padding: 16px;
    }
    .mfe-reports a {
      color: var(--reports-accent);
    }
    .mfe-remote-header {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 8px;
    }
    h2 {
      margin: 0;
      font-size: 1.25rem;
    }
    .mfe-badge {
      font-size: 0.75rem;
      border: 1px solid var(--reports-line);
      border-radius: 999px;
      padding: 2px 8px;
    }
    .mfe-muted {
      opacity: 0.75;
      font-size: 0.875rem;
    }
    ul {
      padding-left: 18px;
    }
    li {
      margin: 4px 0;
    }
    button {
      background: var(--reports-accent);
      color: var(--reports-bg);
      border: 0;
      border-radius: 6px;
      padding: 6px 12px;
      cursor: pointer;
    }
  `,
  template: `
    <section
      class="mfe-remote mfe-reports"
      data-testid="reports-root"
      [attr.data-theme]="theme.resolved()"
      [attr.data-lang]="language.code()"
      [attr.data-page]="reports.page()"
    >
      <header class="mfe-remote-header">
        <h2 data-testid="reports-title">{{ language.t('reports.title') }}</h2>
        <span class="mfe-badge">{{ language.t('reports.badge') }}</span>
      </header>
      <p data-testid="reports-theme" class="mfe-muted">
        {{
          language.t('reports.theme', { theme: language.t('reports.theme.' + theme.resolved()) })
        }}
      </p>
      @if (reports.signedIn()) {
        <p data-testid="reports-user">
          {{ language.t('reports.user', { name: reports.userName() ?? '' }) }}
        </p>
        @switch (reports.page()) {
          @case ('report') {
            @if (reports.report(); as report) {
              <article data-testid="reports-report" [attr.data-id]="report.id">
                <h3>
                  {{ language.t('reports.report', { number: report.id }) }} ·
                  {{ language.t('reports.kind.' + report.kind) }}
                </h3>
                <p>{{ language.t('reports.rows', { rows: report.rows }) }}</p>
                @if (report.ready) {
                  <p data-testid="reports-ready">{{ language.t('reports.ready') }}</p>
                }
                @if (reports.canGenerate()) {
                  <button type="button" data-testid="btn-generate" (click)="generate(report.id)">
                    {{ language.t('reports.generate') }}
                  </button>
                } @else {
                  <p data-testid="reports-readonly">{{ language.t('reports.readonly') }}</p>
                }
                <p>
                  <a data-testid="reports-back" [href]="reports.href()" (click)="toList($event)">
                    {{ language.t('reports.back') }}
                  </a>
                </p>
              </article>
            }
          }
          @case ('missing') {
            <p data-testid="reports-missing">{{ language.t('reports.missing') }}</p>
            <a data-testid="reports-back" [href]="reports.href()" (click)="toList($event)">
              {{ language.t('reports.back') }}
            </a>
          }
          @default {
            <ul data-testid="reports-list">
              @for (report of reports.reports(); track report.id) {
                <li [attr.data-testid]="'report-row-' + report.id">
                  <a
                    [attr.data-testid]="'report-link-' + report.id"
                    [href]="reports.href(report.id)"
                    (click)="open($event, report.id)"
                  >
                    {{ language.t('reports.report', { number: report.id }) }} ·
                    {{ language.t('reports.kind.' + report.kind) }}
                  </a>
                  @if (report.ready) {
                    <span class="mfe-muted"> · {{ language.t('reports.ready') }}</span>
                  }
                </li>
              }
            </ul>
          }
        }
      } @else {
        <p data-testid="reports-locked">{{ language.t('reports.locked') }}</p>
      }
    </section>
  `,
})
export class ReportsRoot {
  private readonly app = injectApp<HostApp>();
  protected readonly theme = injectLevel(this.app.theme);
  protected readonly language = injectLevel(this.app.language);
  protected readonly reports = injectLevel(inject(REPORTS_LEVEL));

  /** Обычный клик левой кнопкой — навигация маршрутизатора; с модификаторами — как у ссылки. */
  private follow(event: MouseEvent, go: () => unknown): void {
    if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) {
      return;
    }
    event.preventDefault();
    void go();
  }

  protected open(event: MouseEvent, id: number): void {
    this.follow(event, () => this.reports.open(id));
  }

  protected toList(event: MouseEvent): void {
    this.follow(event, () => this.reports.list());
  }

  protected generate(id: number): void {
    this.reports.generate(id);
  }
}
