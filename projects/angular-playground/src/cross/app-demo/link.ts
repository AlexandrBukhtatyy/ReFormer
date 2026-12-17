/**
 * Ссылка маршрута демо приложения.
 */
import { Directive, computed, input } from '@angular/core';
import { injectApp, injectLevel } from '@reformer/core/angular';
import type { RouteTarget } from '@reformer/core/router';
import type { DemoRouteName } from 'app-demo';

/**
 * Ссылка маршрута на нативном `<a>`: `href` — с базой страницы (открывается и в новой вкладке),
 * обычный клик — навигация маршрутизатора без перезагрузки. Текущая — `aria-current="page"`.
 */
@Directive({
  selector: 'a[appDemoLink]',
  host: {
    '[attr.href]': 'href()',
    '[attr.aria-current]': 'active() ? "page" : null',
    '(click)': 'follow($event)',
  },
})
export class RouteLink {
  /** Цель ссылки: маршрут по имени или адрес. */
  readonly to = input.required<RouteTarget<DemoRouteName>>({ alias: 'appDemoLink' });
  /** Текущая — только при точном совпадении пути (главная). */
  readonly exact = input(false);

  private readonly app = injectApp();
  // `href` и `isActive` — функции чтения лица: их вызов подписывает на все сигналы маршрутизатора,
  // поэтому ссылка следует за адресом.
  private readonly router = injectLevel(this.app.router);
  protected readonly href = computed(() => this.router.href(this.to()));
  protected readonly active = computed(() =>
    this.router.isActive(this.to(), { exact: this.exact() })
  );

  protected follow(event: MouseEvent): void {
    if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) {
      return;
    }
    event.preventDefault();
    void this.app.router.navigate(this.to());
  }
}
