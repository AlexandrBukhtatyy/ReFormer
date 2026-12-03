/**
 * Порт для `form_build`: каталог формы в проекте потребителя и проверка типов.
 *
 * Модель присылает только путь каталога, поэтому границы проверяет адаптер: путь обязан лежать внутри
 * проекта. Имена файлов задаёт сборка, а не модель. Ядро диска не знает: в браузере порта нет, и
 * инструмента там тоже нет — он отвечал бы обещанием, которое некому выполнить.
 *
 * @module @reformer/mcp/contract/workspace
 */

/** Файл модуля формы: плоское имя и содержимое. */
export interface FormFile {
  readonly path: string;
  readonly content: string;
}

/** Ошибка компилятора в файле модуля. */
export interface TypeDiagnostic {
  readonly file: string;
  readonly line: number | null;
  readonly message: string;
  /** Строка кода с ошибкой: по ней агент находит нужную запись intent. */
  readonly source: string;
  /** Код ошибки компилятора (`2307` — модуль не найден): по нему сборка отличает окружение. */
  readonly code?: number;
}

export type TypecheckResult =
  | { readonly status: 'checked'; readonly diagnostics: readonly TypeDiagnostic[] }
  /** Проверить нечем: нет `typescript` либо `@reformer/*` не резолвятся. Это не «ошибок нет». */
  | {
      readonly status: 'unavailable';
      readonly reason: string;
      /**
       * Пакеты `@reformer/*`, которые модуль импортирует, а из каталога формы они не резолвятся. Это
       * окружение: в таком проекте модуль не соберётся, и сборка говорит это ошибкой.
       */
      readonly missing?: readonly string[];
    };

/** Стек формы ReFormer: разметка JSX на `@reformer/core` или один из рендереров. */
export type FormStack = 'core' | 'renderer-react' | 'renderer-json';

/** Стеки в порядке, в котором их называет сервер. */
export const FORM_STACKS: readonly FormStack[] = ['core', 'renderer-react', 'renderer-json'];

/**
 * Что известно о проекте формы без чтения её кода: явная настройка и пакеты ReFormer приложения.
 * По этому сервер выбирает стек новой формы, когда его не назвал пользователь.
 */
export interface FormProject {
  /**
   * Стек из настройки `REFORMER_TARGET` регистрации MCP — как есть, без проверки: неизвестное
   * значение сервер называет в ответе, а не подменяет молча. Настройки нет — поля нет.
   */
  readonly configured?: string;
  /** Пакеты `@reformer/*` из зависимостей приложения, в котором лежит каталог формы. */
  readonly reformer: readonly string[];
  /** Где эти зависимости — путь `package.json` от корня проекта; приложения нет — `null`. */
  readonly manifest: string | null;
}

/** Пакеты библиотеки, по которым видно, что формы проекта — на ReFormer. */
const LIBRARY_PACKAGES = ['@reformer/core', '@reformer/ui-kit', '@reformer/cdk'];

/** Стек по пакетам приложения: один ответ, выбор из нескольких или ничего. */
export type PackageStack =
  | { readonly target: FormStack }
  | { readonly ambiguous: readonly FormStack[] }
  | { readonly none: true };

/**
 * Стек формы по пакетам `@reformer/*` приложения.
 *
 * Рендерер в зависимостях — его стек; оба рендерера — выбор за пользователем: в одном приложении
 * бывают формы на обоих. Без рендереров стек — `core`, если установлена сама библиотека (`core`,
 * `ui-kit` или `cdk`): клиент MCP в зависимостях о формах проекта ничего не говорит.
 */
export function stackOfPackages(packages: readonly string[]): PackageStack {
  const has = (name: string) => packages.includes(name);
  const react = has('@reformer/renderer-react');
  const json = has('@reformer/renderer-json');
  if (react && json) return { ambiguous: ['renderer-react', 'renderer-json'] };
  if (json) return { target: 'renderer-json' };
  if (react) return { target: 'renderer-react' };
  if (LIBRARY_PACKAGES.some(has)) return { target: 'core' };
  return { none: true };
}

export interface FormDirectory {
  /** Путь для сообщений. */
  readonly label: string;
  /** Содержимое файла; `null` — файла нет. */
  read(name: string): string | null;
  write(name: string, content: string): void;
  remove(name: string): void;
  list(): string[];
  /** Проверить типы модуля из этих файлов, не записывая их на диск. */
  typecheck(files: readonly FormFile[]): Promise<TypecheckResult>;
  /**
   * Файл с этим именем выше каталога формы, до корня проекта включительно: пути от корня проекта,
   * ближний первым. Малая модель кладёт `form.intent.json` в корень, а не в каталог формы, и сборка
   * без этого отвечала одной грамматикой, не назвав найденного файла (ReFormer-11oe.23).
   */
  above?(name: string): string[];
  /**
   * Каталог кита приложения, в котором лежит каталог формы (`component-catalog.json`). В монорепо у
   * каждого приложения свой кит, а с ним фреймворк формы и пакет импорта компонентов; кит рабочего
   * каталога сессии печатал бы Vue-приложению форму на React. `null` — кита у приложения нет;
   * `undefined` или метода нет — неизвестно: берётся кит рабочего каталога.
   */
  kitCatalog?(): unknown;
  /**
   * Проект, в котором лежит каталог формы: настройка стека и пакеты ReFormer приложения. Метода
   * нет — адаптер проекта не знает (браузер, старый клиент): стек берётся из аргумента вызова.
   */
  project?(): FormProject;
}

export type OpenedFormDirectory =
  | { readonly ok: true; readonly directory: FormDirectory }
  | { readonly ok: false; readonly reason: string };

/** Каталог формы, когда инструмент не получил `dir`. */
export const DEFAULT_FORM_DIR = 'form';

export interface FormWorkspace {
  /**
   * Каталог создаётся только первой записью: отказ сборки не оставляет следов.
   *
   * @param dir - Путь каталога формы; `null` — инструмент его не получил. Умолчание выбирает адаптер:
   *   только он знает проект, а на корне монорепо умолчание `form` положило бы форму мимо приложений.
   */
  open(dir: string | null): OpenedFormDirectory;
}

/** Среда, где писать некуда. */
export const UNAVAILABLE_FORM_WORKSPACE: FormWorkspace = {
  open: () => ({ ok: false, reason: 'writing form files is not available here' }),
};
