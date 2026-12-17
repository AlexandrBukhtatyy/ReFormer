/**
 * Ссылка маршрута демо приложения.
 */
import type { MouseEvent, ReactNode } from 'react';
import { useApp, useLevel } from '@reformer/core/react';
import type { RouteTarget } from '@reformer/core/router';
import type { DemoRouteName } from 'app-demo';

/**
 * Ссылка маршрута: `href` — с базой страницы (открывается и в новой вкладке), обычный клик —
 * навигация маршрутизатора без перезагрузки. Текущая — `aria-current="page"`.
 */
export function RouteLink({
  to,
  exact,
  testId,
  className,
  children,
}: {
  to: RouteTarget<DemoRouteName>;
  exact?: boolean;
  testId: string;
  className?: string;
  children: ReactNode;
}): ReactNode {
  const app = useApp();
  // Подписка на адрес: href и isActive читают его.
  const router = useLevel(app.router);
  const active = router.isActive(to, { exact });
  const navigate = (event: MouseEvent<HTMLAnchorElement>) => {
    if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) {
      return;
    }
    event.preventDefault();
    void app.router.navigate(to);
  };
  return (
    <a
      href={router.href(to)}
      data-testid={testId}
      aria-current={active ? 'page' : undefined}
      className={
        className ??
        'underline-offset-4 hover:underline aria-[current=page]:font-semibold aria-[current=page]:underline'
      }
      onClick={navigate}
    >
      {children}
    </a>
  );
}
