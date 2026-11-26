/**
 * Подписи из данных бенчмарка на английском. Заголовки фаз, подписи метрик и пояснения в данных —
 * русские (их пишет отчёт, metrics.mjs); для локали en здесь словарь по id фазы и метрики. Чего в
 * словаре нет (новая фаза или метрика), показывается по-русски — лучше, чем пусто или чужая подпись.
 */
import useDocusaurusContext from '@docusaurus/useDocusaurusContext';
import type { BenchForm, FormId, PhaseKind } from './types';

/** Заголовки фаз: `<форма>/<id фазы>`, затем общий `<id фазы>`. */
const PHASES_EN: Record<string, string> = {
  load: 'Cold load',
  remount: 'Form remount',
  'registration/load-invite': 'Load by invitation (hydration with a prefill)',
  'registration/typing-pristine': 'Typing before the first submit (username, email)',
  'registration/submit-invalid': 'Submit with errors → errors on screen',
  'registration/typing-live': 'Typing after submit — live validation (password, name, phone)',
  'registration/async-taken': 'Taken username: typing → server error',
  'registration/async-fix': 'Fixing the username: typing → error cleared',
  'registration/captcha-refresh': 'Captcha refresh',
  'registration/captcha-type': 'Typing the captcha with a server check',
  'registration/terms': 'Terms checkbox',
  'registration/submit-valid': 'Successful submit',
  'credit/load-application': 'Loading a saved application (hydration with data)',
  'credit/next-invalid': '“Next” on an empty step 1 → errors',
  'credit/loan-type': 'Loan type → mortgage: conditional fields and rate',
  'credit/step1-typing': 'Step 1: amount, term, purpose, price (live validation, computed fields)',
  'credit/next-1': 'Go to step 2',
  'credit/step2-typing': 'Step 2: full name, passport, tax ID (masks)',
  'credit/next-2': 'Go to step 3',
  'credit/step3-typing': 'Step 3: phone, email, address',
  'credit/next-3': 'Go to step 4',
  'credit/employment-switch': 'Employment status → sole proprietor: sections swap',
  'credit/step4-typing': 'Step 4: work experience and income (cross-field rules, payment ratio)',
  'credit/next-4': 'Go to step 5',
  'credit/array-toggle-on': 'Property array: switch on (first row)',
  'credit/array-add': 'Property array: add rows up to N',
  'credit/array-type-last': 'Property array: typing in the last row',
  'credit/array-remove': 'Property array: remove the last row',
  'credit/array-toggle-off': 'Property array: switch off (clear)',
  'credit/next-5': 'Go to step 6',
  'credit/sms-type': 'SMS code with a server check',
  'credit/submit-valid': 'Submitting the application',
};

/** Подписи метрик: `<тип фазы>/<id метрики>` (одна метрика в разных типах фаз меряет разное). */
const METRICS_EN: Record<string, string> = {
  'load/ready': 'Form ready (from navigation start)',
  'load/fcp': 'First Contentful Paint',
  'load/hydrate': 'Hydration: prefill response → ready',
  'load/script': 'JS execution (CDP ScriptDuration)',
  'load/tbt': 'Total Blocking Time',
  'load/heap': 'JS heap after GC',
  'load/nodes': 'DOM nodes',
  'typing/keyProc': 'Key → end of processing (median)',
  'typing/keyProcP95': 'Key → end of processing (p95 of a run)',
  'typing/keyFrame': 'Key → end of frame (median)',
  'typing/scriptPerKey': 'JS per key (CDP)',
  'typing/layoutPerKey': 'Layout + style per key',
  'typing/slowEvents': 'Events ≥ 16 ms (Event Timing)',
  'typing/tbt': 'Total Blocking Time',
  'click/clickFrame': 'Click → end of frame',
  'click/settle': 'Click → UI settled',
  'click/script': 'JS execution (CDP)',
  'click/layout': 'Layout + style',
  'async/settle': 'Typing → UI settled (incl. 300 ms debounce and 20 ms network)',
  'async/keyProc': 'Key → end of processing (median)',
  'async/script': 'JS execution over the phase (CDP)',
  'remount/mountSync': 'Mount: render + commit + effects',
  'remount/mountReady': 'Mount: until the frame with the ready form',
  'remount/scriptPerCycle': 'JS per mount + unmount cycle (CDP)',
  'remount/retainedPerCycle': 'Objects retained after unmount',
  'remount/heapGrowth': 'Heap growth per remount after warm-up (incl. JIT code)',
  'remount/nodesSlope': 'DOM node growth per remount',
};

/** Пояснения под фазами — по точному русскому тексту: изменённый текст покажется как есть. */
const NOTES_EN: Record<string, string> = {
  'Перед замером — перемонтирования прогрева без записи: в первые десятки циклов кучу растит код движка (байт-код, векторы обратной связи, оптимизированный код) у всех участников, даже у пустой страницы. «Удержание объектов» — прирост живых объектов страницы между снимками кучи до и после серии, без кода JIT: утечка — когда он больше нуля. «Рост heap» — наклон кучи после прогрева вместе с кодом JIT: движок оптимизирует код и дальше, это не утечка.':
    'Before measuring, the form is remounted for warm-up without recording: in the first few dozen cycles the heap grows with engine code (bytecode, feedback vectors, optimized code) for every participant, even the empty page. “Objects retained” is the growth of live page objects between heap snapshots before and after the series, without JIT code: a leak is when it is above zero. “Heap growth” is the heap slope after warm-up together with JIT code: the engine keeps optimizing code, which is not a leak.',
  '«UI затих» — последнее изменение DOM. Formik и RHF прогоняют синхронные правила вместе с серверной проверкой и снимают ошибку только по её ответу; RJSF и ReFormer снимают синхронную ошибку сразу. Если по ответу сервера DOM не меняется, фаза затихает раньше.':
    '“UI settled” is the last DOM change. Formik and RHF run the synchronous rules together with the server check and clear the error only on its response; RJSF and ReFormer clear the synchronous error at once. If the DOM does not change on the server response, the phase settles earlier.',
  'Имя и email к этому моменту введены и требуют серверной проверки. Formik проверяет с первой клавиши, поэтому ответы сервера у него уже в кеше и отправка их не ждёт. ReFormer, RHF и RJSF впервые спрашивают сервер при отправке. RHF показывает ошибки — в том числе синхронные — только после его ответа (20 мс). ReFormer и RJSF показывают синхронные ошибки сразу, а ответ сервера (имя и email свободны) DOM не меняет: у ReFormer фаза затихает раньше ответа, у RJSF её длину задаёт своя отрисовка ошибок. «Клик → конец кадра» этой фазы сервер не включает.':
    'By this point the name and email are filled in and need a server check. Formik checks from the first keystroke, so it already has the server responses cached and the submit does not wait for them. ReFormer, RHF and RJSF ask the server for the first time on submit. RHF shows the errors — synchronous ones included — only after its response (20 ms). ReFormer and RJSF show the synchronous errors at once, and the server response (the name and email are free) does not change the DOM: with ReFormer the phase settles before the response, with RJSF its length is set by its own rendering of the errors. “Click → end of frame” in this phase does not include the server.',
  'Formik валидирует с первой клавиши, включая серверные проверки (submitCount скрывает только показ ошибок, см. README Formik), поэтому проверяет код ещё до первой отправки; остальные — при отправке.':
    'Formik validates from the first keystroke, server checks included (submitCount only hides the errors, see the Formik README), so it checks the code before the first submit; the others check it on submit.',
  // Отчёт «ReFormer в React, Vue и Angular» (suites/frameworks.json бенчмарка).
  'Перемонтирование — новый корень фреймворка с формой: createRoot у React, createApp у Vue, createComponent у Angular. Библиотека компонентов настраивается один раз на страницу (экземпляр Vuetify, провайдеры Taiga UI). Форма строится после загрузки начальных значений, поэтому «синхронное монтирование» покрывает только оболочку страницы — сравнивайте «монтирование до готовности».':
    'Remount is a new framework root with the form: createRoot in React, createApp in Vue, createComponent in Angular. The component library is set up once per page (a Vuetify instance, Taiga UI providers). The form is built after the initial values load, so “synchronous mount” covers only the page shell — compare “mount until ready”.',
  'Перед замером — перемонтирования прогрева без записи: в первые десятки циклов кучу растит код движка (байт-код, векторы обратной связи, оптимизированный код). «Удержание объектов» — прирост живых объектов страницы между снимками кучи до и после серии, без кода JIT: утечка — когда он больше нуля.':
    'Before measuring, the form is remounted for warm-up without recording: in the first few dozen cycles the heap grows with engine code (bytecode, feedback vectors, optimized code). “Objects retained” is the growth of live page objects between heap snapshots before and after the series, without JIT code: a leak is when it is above zero.',
  'У Vue после размонтирования в памяти остаётся одно дерево формы — первое, смонтированное при загрузке страницы, на всё время её жизни; следующие собираются. Его держит Vuetify: useProxiedModel вешает на computed аксессор externalValue с замыканием на компонент, а V8 хранит такой аксессор в общей таблице дескрипторов класса — она живёт, пока жив любой computed, например тема общего экземпляра Vuetify. Дерево одно и не копится: после сборки мусора узлы и «Удержание объектов» от цикла к циклу не растут.':
    'In Vue, one form tree stays in memory after unmounting — the first one, mounted on page load, for the whole page lifetime; later ones are collected. Vuetify holds it: useProxiedModel puts an externalValue accessor with a closure over the component on a computed, and V8 keeps such an accessor in the shared descriptor table of the class, which lives as long as any computed does, e.g. the theme of the shared Vuetify instance. It is a single tree and does not accumulate: after garbage collection, nodes and “Objects retained” do not grow from cycle to cycle.',
  'Список у всех трёх библиотек компонентов всплывающий: фаза — открыть список и выбрать пункт (два клика и появление панели).':
    'All three component libraries use a pop-up list: the phase is opening the list and picking an option (two clicks and the panel appearing).',
  '«Клик → конец кадра» у Angular здесь завышен способом замера. После клика строки добавляются нажатиями Enter каждые 80 мс. React и Vue перерисовывают форму в обработчике нажатия, и следующее нажатие ждёт его конца. Angular отвечает на нажатие сразу, а перерисовывает в кадре (requestAnimationFrame): нажатия идут подряд, и пока идут ввод и кадры, браузер не берёт обычные задачи. Конец кадра замер отмечает как раз обычной задачей — у первого клика она выполняется только в конце фазы. По Event Timing браузера строка после первого клика отрисована через ~70 мс у React и ~120–130 мс у Vue и Angular (CPU 4x, отдельная проба на тех же сборках).':
    '“Click → end of frame” for Angular is inflated here by the way it is measured. After the click, rows are added by pressing Enter every 80 ms. React and Vue re-render the form in the key handler, and the next key press waits for it to finish. Angular answers the key press at once and re-renders in a frame (requestAnimationFrame): the key presses keep coming, and while input and frames go on, the browser runs no ordinary tasks. The measurement marks the end of the frame with exactly such a task — for the first click it runs only at the end of the phase. By the browser’s Event Timing, the row after the first click is painted in about 70 ms with React and about 120–130 ms with Vue and Angular (CPU 4x, a separate probe on the same builds).',
  '«UI затих» — последнее изменение DOM, а его библиотеки компонентов дают по-разному. @reformer/ui-kit на время серверной проверки показывает под полем индикатор и убирает его по ответу сервера — фаза затихает после ответа. Vuetify на каждой клавише переписывает атрибут value поля — фаза затихает не раньше последней клавиши. Taiga UI пишет значение свойством и по ответу сервера DOM не меняет — фаза затихает, как только снята синхронная ошибка. Эту строку между стеками не сравнивайте: задержку ввода сравнивает «клавиша → конец обработки».':
    '“UI settled” is the last DOM change, and the component libraries produce it differently. @reformer/ui-kit shows an indicator under the field while the server checks and removes it on the server response — the phase settles after the response. Vuetify rewrites the value attribute of the field on every key — the phase settles no earlier than the last key. Taiga UI writes the value as a property and does not change the DOM on the server response — the phase settles as soon as the synchronous error is removed. Do not compare this row between stacks: input latency is compared by “key → end of processing”.',
};

const UNITS_EN: Record<string, string> = {
  мс: 'ms',
  КБ: 'KB',
  МБ: 'MB',
  'КБ/цикл': 'KB/cycle',
  шт: '',
};

const FORMS_EN: Record<FormId, string> = {
  registration: 'registration with a captcha',
  credit: 'credit application',
};

export interface BenchText {
  isEn: boolean;
  formTitle: (form: { id: FormId; title?: string }) => string;
  phaseTitle: (form: BenchForm | FormId, phase: string, fallback: string) => string;
  metricLabel: (form: BenchForm, kind: PhaseKind, metric: string) => string;
  /** Единица метрики для подписи (пустая строка — без единицы). */
  unit: (unit: string) => string;
  note: (text: string) => string;
}

export function useBenchText(): BenchText {
  const { i18n } = useDocusaurusContext();
  const isEn = i18n.currentLocale === 'en';
  return {
    isEn,
    formTitle: (form) => (isEn ? FORMS_EN[form.id] : (form.title ?? form.id)),
    phaseTitle: (form, phase, fallback) => {
      if (!isEn) return fallback;
      const id = typeof form === 'string' ? form : form.id;
      return PHASES_EN[`${id}/${phase}`] ?? PHASES_EN[phase] ?? fallback;
    },
    metricLabel: (form, kind, metric) => {
      const ru = form.metrics[`${kind}/${metric}`]?.label ?? metric;
      return isEn ? (METRICS_EN[`${kind}/${metric}`] ?? ru) : ru;
    },
    unit: (unit) => (unit === 'шт' ? (isEn ? '' : 'шт') : isEn ? (UNITS_EN[unit] ?? unit) : unit),
    note: (text) => (isEn ? (NOTES_EN[text] ?? text) : text),
  };
}
