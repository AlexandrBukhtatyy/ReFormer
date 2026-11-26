import Link from '@docusaurus/Link';
import useDocusaurusContext from '@docusaurus/useDocusaurusContext';

/**
 * Кнопка «Открыть билдер» для страниц раздела «Билдер».
 *
 * Компонентом, а не `<Link>` прямо в MDX: prettier переносит длинный `<Link>` на несколько
 * строк, а MDX 3 оборачивает текст на отдельной строке в `<p>` — его нижний отступ растягивает
 * кнопку, и подпись прилипает к верхнему краю.
 *
 * Билдер выкладывается один на сайт — в `<baseUrl>/builder/`, без префикса локали. Обычный
 * `pathname:///builder/` в английской версии дал бы `/en/builder/`, а там 404. Адрес уже несёт
 * базу основной локали, поэтому `autoAddBaseUrl={false}`: иначе `Link` добавил бы к нему ещё и базу
 * английской (`/ReFormer/en/ReFormer/builder/`).
 */
export function OpenBuilderButton() {
  const { i18n } = useDocusaurusContext();
  const builderUrl = `pathname://${i18n.localeConfigs[i18n.defaultLocale].baseUrl}builder/`;
  return (
    <div className="margin-bottom--lg">
      <Link className="button button--primary button--lg" to={builderUrl} autoAddBaseUrl={false}>
        Открыть билдер
      </Link>
    </div>
  );
}
