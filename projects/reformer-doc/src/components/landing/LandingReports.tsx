/**
 * Раздел главной страницы «Замеры ReFormer на реальных прогонах»: те же заголовок, вводный абзац и
 * карточки отчётов, что на странице «Отчёты» (/benchmark). Числа карточек — из данных отчётов.
 */
import type { ReactNode } from 'react';
import Translate from '@docusaurus/Translate';
import Heading from '@theme/Heading';
import { ReportGrid, ReportsLead, ReportsTitle } from '@site/src/components/reports/ReportCards';
import styles from './LandingReports.module.css';

export default function LandingReports(): ReactNode {
  return (
    <section className={styles.section}>
      <div className="container">
        <p className={styles.kicker}>
          <Translate id="homepage.reports.kicker">Отчёты</Translate>
        </p>
        <Heading as="h2" className={styles.title}>
          <ReportsTitle />
        </Heading>
        <p className={styles.lead}>
          <ReportsLead />
        </p>
        <ReportGrid heading="h3" />
      </div>
    </section>
  );
}
