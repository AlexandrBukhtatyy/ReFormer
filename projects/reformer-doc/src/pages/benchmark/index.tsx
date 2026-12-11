/**
 * Страница «Отчёты»: карточка на отчёт с замерами — что сравнивается, дата прогона и главные числа.
 * Карточки — components/reports/ReportCards.tsx, их же показывает раздел главной страницы. Адрес
 * страницы и отчётов — /benchmark, /benchmark/*.
 */
import type { ReactNode } from 'react';
import clsx from 'clsx';
import Translate, { translate } from '@docusaurus/Translate';
import Layout from '@theme/Layout';
import Heading from '@theme/Heading';
import { ReportGrid, ReportsLead, ReportsTitle } from '@site/src/components/reports/ReportCards';

import styles from './index.module.css';

export default function ReportsHub(): ReactNode {
  return (
    <Layout
      title={translate({ id: 'benchmark.hub.page.title', message: 'Отчёты' })}
      description={translate({
        id: 'benchmark.hub.page.description',
        message:
          'Отчёты с замерами ReFormer: сравнение с Formik, React Hook Form и RJSF, работа ИИ-ассистента с MCP и без, библиотека в React, Vue и Angular.',
      })}
    >
      <header className={styles.hero}>
        <div className="container">
          <p className={styles.kicker}>
            <Translate id="benchmark.hub.kicker">Отчёты</Translate>
          </p>
          <Heading as="h1" className={styles.heroTitle}>
            <ReportsTitle />
          </Heading>
          <p className={styles.heroLead}>
            <ReportsLead />
          </p>
        </div>
      </header>
      <main className={clsx('container', styles.main)}>
        <ReportGrid />
      </main>
    </Layout>
  );
}
