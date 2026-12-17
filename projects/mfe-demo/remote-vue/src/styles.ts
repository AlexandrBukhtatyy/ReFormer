/**
 * Стили ремоута счетов. Ремоут — один ES-модуль без своего CSS-файла, поэтому стили приходят
 * тегом `<style>` при монтировании и уходят при размонтировании. Тёмная тема — по атрибуту
 * `data-theme` корня ремоута: его пишет уровень темы хоста.
 */
const CSS = `
.mfe-billing { --billing-bg: #f5f8ff; --billing-fg: #1d2433; --billing-line: #c9d4ea; --billing-accent: #2f5bd3; }
.mfe-billing[data-theme='dark'] { --billing-bg: #18203a; --billing-fg: #e6ebf7; --billing-line: #33406a; --billing-accent: #8fb0ff; }
.mfe-billing { background: var(--billing-bg); color: var(--billing-fg); border: 1px solid var(--billing-line); border-radius: 10px; padding: 16px; }
.mfe-billing a { color: var(--billing-accent); }
.mfe-billing .mfe-remote-header { display: flex; align-items: center; justify-content: space-between; gap: 8px; }
.mfe-billing h2 { margin: 0; font-size: 1.25rem; }
.mfe-billing .mfe-badge { font-size: 0.75rem; border: 1px solid var(--billing-line); border-radius: 999px; padding: 2px 8px; }
.mfe-billing .mfe-muted { opacity: 0.75; font-size: 0.875rem; }
.mfe-billing .mfe-table { width: 100%; border-collapse: collapse; font-size: 0.875rem; }
.mfe-billing .mfe-table th, .mfe-billing .mfe-table td { text-align: left; padding: 6px 4px; border-bottom: 1px solid var(--billing-line); }
.mfe-billing .mfe-number { text-align: right; font-variant-numeric: tabular-nums; }
.mfe-billing button { background: var(--billing-accent); color: var(--billing-bg); border: 0; border-radius: 6px; padding: 6px 12px; cursor: pointer; }
.mfe-billing button:disabled { opacity: 0.5; cursor: default; }
`;

/**
 * Добавить стили ремоута в документ.
 *
 * @param document - Документ страницы.
 * @returns Убрать стили.
 */
export function addStyles(document: Document): () => void {
  const style = document.createElement('style');
  style.dataset.remote = 'billing';
  style.textContent = CSS;
  document.head.append(style);
  return () => style.remove();
}
