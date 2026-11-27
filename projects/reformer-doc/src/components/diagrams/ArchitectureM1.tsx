import { translate } from '@docusaurus/Translate';
import { Arrow, Box, Diagram, ProxyBox } from './Diagram';

/** Члены интерфейса прокси модели: значение, сигнал и методы — имена API, не переводятся. */
const MODEL_MEMBERS = ['.user.name', '.$.user.name', '.get()', '.set()', '.patch()', '.reset()'];

/**
 * Архитектура M1 — цепочка прокси. Обычный объект вставляется в слот прокси модели
 * (`createModel`), и тот отдаёт наружу интерфейс: значения, сигналы и методы. Прокси формы,
 * таблицы, языка, темы и свой стейт устроены так же: в слоте — прокси модели или её сигнал,
 * в полосе снизу — свой интерфейс.
 *
 * В слотах — то, что фабрике передают на деле: форме — модель целиком, таблице — сигнал массива
 * (`data`), языку и теме — сигнал поля (`lang`, `preference`). Члены интерфейса — настоящие имена
 * API (`levels.mdx`, раздел «Уровни UI»).
 */
export function ArchitectureM1() {
  const cols = [16, 163, 310, 457, 604];
  const width = 140;
  const center = (i: number) => cols[i] + width / 2;
  const model = { y: 108, height: 140 };
  const levels = { y: 300, height: 176 };
  const membersLabel = translate({ id: 'diagram.m1.interface', message: 'интерфейс' });
  const uiLevels = '/docs/core-concepts/levels#ui-levels';

  const proxies = [
    {
      title: translate({ id: 'diagram.m1.formProxy', message: 'Прокси формы' }),
      factory: 'createForm',
      slot: 'model',
      members: ['.email', '.valid', '.touched'],
      to: '/docs/core-concepts/nodes',
    },
    {
      title: translate({ id: 'diagram.m1.tableProxy', message: 'Прокси таблицы' }),
      factory: 'createTable',
      slot: 'model.$.users',
      members: ['.rows', '.columns', '.setPage()'],
      to: uiLevels,
    },
    {
      title: translate({ id: 'diagram.m1.languageProxy', message: 'Прокси языка' }),
      factory: 'createLanguage',
      slot: 'model.$.lang',
      members: ['.t(…)', '.code', '.set()'],
      to: uiLevels,
    },
    {
      title: translate({ id: 'diagram.m1.themeProxy', message: 'Прокси темы' }),
      factory: 'createTheme',
      slot: 'model.$.theme',
      members: ['.resolved', '.toggle()', '.set()'],
      to: uiLevels,
    },
  ];

  return (
    <Diagram
      viewBox="0 0 760 492"
      title={translate({
        id: 'diagram.m1.title',
        message: 'Архитектура M1: цепочка прокси',
      })}
      caption={translate({
        id: 'diagram.m1.caption',
        message:
          'Модель вставляется в слот прокси модели, и тот отдаёт наружу интерфейс: значения, сигналы и методы. Прокси формы, таблицы, языка, темы и свой стейт устроены так же: в слоте — прокси модели или её сигнал, снизу — свой интерфейс.',
      })}
    >
      <Box
        x={280}
        y={16}
        width={200}
        height={56}
        title={translate({ id: 'diagram.m1.model', message: 'Модель' })}
        subtitle="{ user, theme, lang, users }"
        to="/docs/core-concepts/model"
      />
      <ProxyBox
        x={16}
        y={model.y}
        width={728}
        height={model.height}
        variant="accent"
        title={translate({ id: 'diagram.m1.modelProxy', message: 'Прокси модели' })}
        slot={{
          hint: translate({ id: 'diagram.m1.modelSlot', message: 'слот для модели' }),
          width: 200,
        }}
        members={MODEL_MEMBERS}
        membersLabel={membersLabel}
        membersLayout="row"
        bandHeight={44}
        to="/docs/core-concepts/levels#прокси"
      />
      <Arrow from={[380, 72]} to={[380, model.y + 8]} label="createModel" />

      {proxies.map((proxy, i) => (
        <ProxyBox
          key={proxy.factory}
          x={cols[i]}
          y={levels.y}
          width={width}
          height={levels.height}
          title={proxy.title}
          slot={{ code: proxy.slot }}
          members={proxy.members}
          membersLabel={membersLabel}
          bandHeight={86}
          to={proxy.to}
        />
      ))}
      <ProxyBox
        x={cols[4]}
        y={levels.y}
        width={width}
        height={levels.height}
        variant="ghost"
        title={translate({ id: 'diagram.m1.customState', message: 'Свой стейт' })}
        slot={{ code: 'model.$.…' }}
        members={['.…']}
        membersLabel={membersLabel}
        bandHeight={86}
        to="/docs/core-concepts/levels#свой-уровень"
      />

      {proxies.map((proxy, i) => (
        <Arrow
          key={proxy.factory}
          from={[center(i), model.y + model.height]}
          to={[center(i), levels.y + 8]}
          label={proxy.factory}
        />
      ))}
      <Arrow from={[center(4), model.y + model.height]} to={[center(4), levels.y + 8]} dashed />
    </Diagram>
  );
}
