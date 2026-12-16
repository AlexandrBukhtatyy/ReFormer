/**
 * Подпуть `@reformer/core/angular` — привязка ядра к Angular: сигналы ядра в сигналах Angular и
 * приложение `createApp` в провайдерах окружения.
 *
 * Только функции рантайма, без компонентов и директив: вход собирает Vite ядра, ng-packagr и
 * метаданные Ivy не нужны. Единственный вход пакета с зависимостью от `@angular/core` —
 * необязательной peer-зависимостью. Вход — мост: рантайм ядра он берёт голым спецификатором
 * (`@reformer/core/app`, `@reformer/core/signals`), поэтому ремоут микрофронтенда вшивает мост к
 * своему Angular, а рантайм получает общим модулем хоста.
 *
 * @group Platforms
 * @module angular
 * @mergeModuleWith <project>
 */

export * from './platforms/angular/index';
