/**
 * Webpack-лоадер живых форм страницы «Замеры: с MCP и без»: предзаполняет модель формы образцом.
 *
 * Модуль прогона (`src/components/mcp-benchmark/_generated/<форма>/<стек>/form/model.ts`) создаёт
 * модель с пустыми полями. Лоадер переименовывает его фабрику `createFormModel` и экспортирует под
 * этим именем обёртку: модель прогона плюс образец из `src/components/mcp-benchmark/prefill.ts`.
 * Файл на диске и его `?raw`-импорт во вкладке «Код» остаются байт в байт такими, какими их оставил
 * прогон: правило лоадера `?raw` не берёт.
 *
 * Стоит с `enforce: 'pre'`, то есть получает исходник TypeScript до Babel. Нет фабрики в ожидаемом
 * виде — ошибка сборки: значит, сервер стал печатать модель иначе и лоадер надо обновить.
 *
 * @param {string} source исходник model.ts
 * @returns {string} модуль с обёрнутой фабрикой
 */
const FACTORY = 'export const createFormModel = () =>';
const RENAMED = 'const __createFormModelOfRun = () =>';

module.exports = function mcpPrefillLoader(source) {
  // …/_generated/<форма>/<стек>/form/model.ts → <форма>
  const form = this.resourcePath.split(/[\\/]/).at(-4);
  if (source.split(FACTORY).length !== 2) {
    this.emitError(
      new Error(
        `mcp-prefill-loader: в ${this.resourcePath} нет ровно одной строки «${FACTORY}» — ` +
          'сервер печатает модель иначе, обнови лоадер.'
      )
    );
    return source;
  }
  return (
    source.replace(FACTORY, RENAMED) +
    "\nimport { prefillModel as __prefillModel } from '@site/src/components/mcp-benchmark/prefill';\n" +
    `export const createFormModel = () => __prefillModel(${JSON.stringify(form)}, __createFormModelOfRun());\n`
  );
};
