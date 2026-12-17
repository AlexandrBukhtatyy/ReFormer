/**
 * Подпуть `@reformer/core/angular` — привязка ядра к Angular: сигналы ядра в сигналах Angular
 * (`fromCoreSignal`, `injectCoreComputed`), приложение `createApp` в провайдерах окружения
 * (`provideReformerApp`, `injectApp`), лицо уровня в шаблоне (`injectLevel`), локальный уровень
 * компонента (`injectAppLevel`) и язык во время работы (`provideReformerLanguage`).
 *
 * Только функции рантайма, без компонентов и директив: вход собирает Vite ядра, ng-packagr и
 * метаданные Ivy не нужны. Единственный вход пакета с зависимостью от `@angular/core` —
 * необязательной peer-зависимостью. Вход — мост: рантайм ядра он берёт голым спецификатором
 * (`@reformer/core/app`, `@reformer/core/signals`, `@reformer/core/i18n`), поэтому ремоут
 * микрофронтенда вшивает мост к своему Angular, а рантайм получает общим модулем хоста.
 *
 * @group Platforms
 * @module angular
 * @mergeModuleWith <project>
 */

export * from './platforms/angular/index';
