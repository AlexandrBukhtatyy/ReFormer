/// <reference types="vitest" />
/// <reference types="vite/client" />

import { defineConfig } from 'vite';
import dts from 'vite-plugin-dts';
import { resolve } from 'path';
import { localeAssets } from '../../scripts/vite-locale-assets.mjs';

// Тесты живут рядом с исходниками — в dist их декларации не нужны и уезжают в npm.
// `*.type-test.ts` — compile-time проверки типов: их видит `tsc`, но не vitest и не сборка.
const TEST_FILES = ['**/*.test.ts', '**/*.test.tsx', '**/*.type-test.ts'];

// Входы с хуками React — клиентские модули для React Server Components (Next.js App Router):
// файл обязан начинаться с директивы `'use client'`. В исходнике её не поставить — Rollup
// вырезает директивы модулей при сборке, поэтому директива ставится баннером собранного входа.
// Её наличие у всех входов с React проверяет scripts/check-exports-dist.mjs.
const CLIENT_ENTRIES = new Set(['react']);

// Мост к `useSyncExternalStore` для React 16.8 и 17 — зависимость пакета, а не часть сборки:
// вшитый, он читал бы `process.env.NODE_ENV` уже при импорте входа и ронял бы импорт там, где
// `process` нет. Спецификатор в сборке — с файлом: у версий моста до 1.5 нет карты `exports`, и
// Node не разрешил бы из ESM импорт каталога `shim`.
const SYNC_EXTERNAL_STORE_SHIM = 'use-sync-external-store/shim';

// Голый спецификатор самого ядра: `@reformer/core` и любой его вход. Мосты к фреймворкам
// (`react`, `vue`, `angular`) импортируют рантайм ядра так — `@reformer/core/model`,
// `@reformer/core/app`, — а не относительно, и ядро для них само себе внешнее: в dist у моста нет
// относительных импортов чанков рантайма. Ремоут микрофронтенда вшивает мост к своему фреймворку,
// а рантайм берёт общим модулем (import map, Module Federation) и не уносит в бандл вторую копию
// модульного состояния ядра (области, реестры, счётчик отложенных записей).
//
// Входы рантайма сами себя голым спецификатором не импортируют (страж —
// tests/model/subpath-single-runtime.test.ts), поэтому правило задевает только мосты, и второй
// проход сборки не нужен. В разработке самоссылки ведут на исходники: `paths` в tsconfig.json и
// разрешение в vitest.config.ts.
const SELF_RUNTIME = /^@reformer\/core(?:\/.*)?$/;

// Фреймворки мостов — необязательные peer-зависимости: их приносит приложение.
const FRAMEWORKS = ['react', 'react-dom', 'vue', /^@angular\//];

export default defineConfig({
  plugins: [
    dts({ insertTypesEntry: true, exclude: TEST_FILES }),
    // JSON-копии локалей (`./locale/<язык>.json`) — из собранных синхронных модулей.
    localeAssets({ dist: resolve(__dirname, 'dist'), codes: ['en', 'ru'] }),
  ],
  // NB: конфиг тестов (включая coverage) живёт в vitest.config.ts — `scripts/run-vitest.mjs`
  // спавнит `vitest run` без --config, и штатное разрешение отдаёт победу ему. Дубль `test:`
  // здесь ни на что не влиял: правка порогов в этом файле не давала эффекта.
  build: {
    lib: {
      entry: {
        index: resolve(__dirname, 'src/index.ts'),
        // Единая точка владения реактивным рантаймом (@preact/signals-core).
        // renderer-react и др. пакеты импортируют Signal отсюда → одна копия рантайма,
        // единая идентичность класса Signal через границы пакетов.
        signals: resolve(__dirname, 'src/signals.ts'),
        // Низкоуровневый state-субстрат (M1): createModel + сигналы + value-операции +
        // headless-валидация + producer-флаг. Импортирует из тех же core-файлов, что и index →
        // общий chunk (один derived-WeakMap, единая идентичность Signal). Основа доменных модулей.
        model: resolve(__dirname, 'src/model/index.ts'),
        // Уровни UI над моделью: тема, язык, таблица, и загрузка (resource), на которой стоит
        // серверная таблица. Импортируют модель из тех же файлов, что и `/model` → общий chunk
        // (одна область, один реестр, одна идентичность Signal).
        resource: resolve(__dirname, 'src/resource/index.ts'),
        theme: resolve(__dirname, 'src/theme/index.ts'),
        language: resolve(__dirname, 'src/language/index.ts'),
        table: resolve(__dirname, 'src/table/index.ts'),
        // Уровень уведомлений: очередь сообщений пользователю. Язык он берёт зависимостью по
        // токену (`language/token`), поэтому код уровня языка в его чанк не попадает.
        notifications: resolve(__dirname, 'src/notifications/index.ts'),
        // Права: правила в стиле CASL и проверка can над сигналами. Пользователя берёт у уровня
        // входа по токену (src/auth/token) — код уровня входа во вход прав не попадает.
        permissions: resolve(__dirname, 'src/permissions/index.ts'),
        // Вход пользователя: статус, сессия в памяти, запросы с токеном. Стоит на том же наборе
        // уровня, что тема и язык; права и маршрутизатор берут его зависимостью по токену.
        auth: resolve(__dirname, 'src/auth/index.ts'),
        // Маршрутизатор: адрес сигналами, навигация, защита маршрутов. Вход и права берёт
        // зависимостями по токенам (src/auth/token, src/permissions/token) — их код сюда не попадает.
        router: resolve(__dirname, 'src/router/index.ts'),
        // Состояние приложения на модели: набор для своих уровней (defineLevel, createLevel,
        // токены зависимостей). Тема, язык, таблица и загрузка стоят на том же наборе → общий
        // chunk `levels-*` (одна копия строителя уровня). Хранилище (persistSignal) и трассировка
        // команд — отдельные модули: их грузят только уровни с хранилищем и контейнер приложения.
        app: resolve(__dirname, 'src/app/index.ts'),
        // Сохранение состояния в хранилище (persist): стоит на связи с хранилищем набора уровня и
        // его общем хабе — тот же чанк хранилища, что у темы и языка (одна копия хаба).
        persist: resolve(__dirname, 'src/persist/index.ts'),
        // Отмена правок поддерева модели: стек снимков агрегата. Стоит на модели; связь с
        // приложением (события команд, часы) — модуль `levels/app-link` без зависимостей, общий с
        // контейнером, а не сам контейнер и не набор уровня.
        undo: resolve(__dirname, 'src/undo/index.ts'),
        // Инструменты отладки приложения: плагин Redux DevTools и обзор. Стоят над контейнером и
        // берут только его публичный контракт — в бандл приложения без devtools не попадают.
        devtools: resolve(__dirname, 'src/devtools/index.ts'),
        // Форма как уровень приложения (formBundleLevel): отдельный вход, чтобы ни корень, ни /app
        // не росли. Сборку формы берёт из тех же модулей, что и корень, — общий chunk.
        'app/form': resolve(__dirname, 'src/form/app/index.ts'),
        // Декларативный контракт схемы поведения. Импортирует примитивы из index → общий chunk
        // (единый реестр сигнал→нода и единый ambient-сток).
        behaviors: resolve(__dirname, 'src/form/behaviors/index.ts'),
        // Декларативный контракт СХЕМЫ ВАЛИДАЦИИ (validateModel + операторы). Импортирует из index →
        // общий chunk (тот же реестр сигнал→нода, что и у форм/поведения).
        validation: resolve(__dirname, 'src/form/validation/index.ts'),
        // Локализация без React: объект локали, загрузчик, перевод и форматирование. Отдельный
        // entry, из index не реэкспортируется — канонический импорт один.
        i18n: resolve(__dirname, 'src/i18n.ts'),
        // Привязка к React: хуки, связка поля, контекст сборки и React-часть локализации.
        // Единственный entry с импортом `react`. Контекст локализации существует в одном чанке,
        // и остальные пакеты (cdk, ui-kit, рендереры) получают его как внешнюю зависимость.
        react: resolve(__dirname, 'src/react.ts'),
        // Привязки к Vue и Angular — такие же мосты: рантайм ядра они берут голым спецификатором
        // (см. SELF_RUNTIME). Единственные входы с импортом `vue` и `@angular/*`.
        vue: resolve(__dirname, 'src/vue.ts'),
        angular: resolve(__dirname, 'src/angular.ts'),
        // Общее для рендереров схемы на любом слое представления: привязка поля к контролу.
        // Без React — этот вход берут рендереры на Vue и Angular.
        render: resolve(__dirname, 'src/render.ts'),
        // Встроенные локали ядра: загрузчик (чанк на язык) и синхронные модули по языкам.
        locale: resolve(__dirname, 'src/locale/index.ts'),
        'locale/en': resolve(__dirname, 'src/locale/en.ts'),
        'locale/ru': resolve(__dirname, 'src/locale/ru.ts'),
        // Barrel каталога validators/: полный набор правил одним импортом.
        validators: resolve(__dirname, 'src/form/validators/index.ts'),
        // Granular validator exports for tree-shaking
        'validators/required': resolve(__dirname, 'src/form/validators/required.ts'),
        'validators/email': resolve(__dirname, 'src/form/validators/email.ts'),
        'validators/min': resolve(__dirname, 'src/form/validators/min.ts'),
        'validators/max': resolve(__dirname, 'src/form/validators/max.ts'),
        'validators/min-length': resolve(__dirname, 'src/form/validators/min-length.ts'),
        'validators/max-length': resolve(__dirname, 'src/form/validators/max-length.ts'),
        'validators/pattern': resolve(__dirname, 'src/form/validators/pattern.ts'),
        'validators/url': resolve(__dirname, 'src/form/validators/url.ts'),
        'validators/phone': resolve(__dirname, 'src/form/validators/phone.ts'),
        // Number validators (atomic)
        'validators/is-number': resolve(__dirname, 'src/form/validators/is-number.ts'),
        'validators/integer': resolve(__dirname, 'src/form/validators/integer.ts'),
        'validators/multiple-of': resolve(__dirname, 'src/form/validators/multiple-of.ts'),
        'validators/non-negative': resolve(__dirname, 'src/form/validators/non-negative.ts'),
        'validators/non-zero': resolve(__dirname, 'src/form/validators/non-zero.ts'),
        // Date validators (atomic)
        'validators/is-date': resolve(__dirname, 'src/form/validators/is-date.ts'),
        'validators/min-date': resolve(__dirname, 'src/form/validators/min-date.ts'),
        'validators/max-date': resolve(__dirname, 'src/form/validators/max-date.ts'),
        'validators/past-date': resolve(__dirname, 'src/form/validators/past-date.ts'),
        'validators/future-date': resolve(__dirname, 'src/form/validators/future-date.ts'),
        'validators/min-age': resolve(__dirname, 'src/form/validators/min-age.ts'),
        'validators/max-age': resolve(__dirname, 'src/form/validators/max-age.ts'),
      },
      formats: ['es'],
    },
    rollupOptions: {
      external: [...FRAMEWORKS, '@preact/signals-core', SYNC_EXTERNAL_STORE_SHIM, SELF_RUNTIME],
      output: {
        entryFileNames: '[name].js',
        paths: { [SYNC_EXTERNAL_STORE_SHIM]: `${SYNC_EXTERNAL_STORE_SHIM}/index.js` },
        banner: (chunk) => (chunk.isEntry && CLIENT_ENTRIES.has(chunk.name) ? "'use client';" : ''),
        // Чанки, собранные только из реактивной модели (src/model/**), получают стабильный
        // префикс `model-core-`. Иначе Rollup называет их по случайному модулю (`safe-effect-*`),
        // и size-limit не может их найти: лимит входа `model` мерил только реэкспорт-шим.
        // Штамп копии ядра (src/runtime-token.ts, src/runtime-realm.ts) модель ставит при
        // загрузке, и он едет в её общий чанк — это тоже чанк модели. Проверку среды для веток
        // разработки (src/runtime-environment.ts) модель зовёт так же, как и остальные слои.
        //
        // Раскладку чанков это не меняет — только имена. `manualChunks` здесь не годится: он
        // затягивает в ручной чанк и незакреплённые зависимости, и вход `signals` стал бы
        // фасадом над всей моделью.
        //
        // Общий чанк набора уровня (src/levels: определение, контекст, токены, окружение) получает
        // префикс `levels-` по той же причине: его лимит в size-limit ищется по имени. persist
        // берёт из набора контекст и окружение, но не определение уровня, и сборщик выносит их в
        // свой чанк — он тоже часть набора и тоже `levels-`.
        //
        // Сборку формы (src/form/form-bundle и всё, что берут только корень и /app/form) корень
        // делит с входом формы как уровня: она уходит из `index.js` в общий чанк `form-bundle-`.
        // Запись size-limit корня меряет вход вместе с ним.
        chunkFileNames(chunk) {
          if (
            chunk.moduleIds.some((id) =>
              /[\\/]src[\\/]levels[\\/](define-level|context)\.ts$/.test(id)
            )
          ) {
            return 'levels-[hash].js';
          }
          // Чанк хранилища (общий хаб и связь с ключом) — `storage-`: его делят тема, язык,
          // контейнер и persist, а лимиты size-limit ищут его по имени.
          if (chunk.moduleIds.some((id) => /[\\/]src[\\/]levels[\\/]storage\.ts$/.test(id))) {
            return 'storage-[hash].js';
          }
          if (chunk.moduleIds.some((id) => /[\\/]src[\\/]form[\\/]form-bundle\.ts$/.test(id))) {
            return 'form-bundle-[hash].js';
          }
          const modelOnly =
            chunk.moduleIds.length > 0 &&
            chunk.moduleIds.every((id) =>
              /[\\/]src[\\/](model[\\/]|runtime-(token|realm|environment)\.ts$)/.test(id)
            );
          return modelOnly ? 'model-core-[hash].js' : '[name]-[hash].js';
        },
      },
    },
  },
});
