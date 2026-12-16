/**
 * Двухфазная сборка формы — основа формы как уровня приложения.
 *
 * Сборка та же, что у `createForm` (`assembleForm` из `form-bundle`), но разведена на две фазы.
 * Код второй фазы — занятие узлов модели, запуск и остановка синхронизации строк массивов,
 * подключение поведения — живёт здесь, а не в классах нод и не в сборке одним вызовом: `createForm`
 * его не грузит, и корень пакета от формы как уровня не растёт.
 *
 * @internal
 * @module form/app/stage-form
 */

import { effect, untracked } from '@preact/signals-core';
import { captureModelInitial } from '../../model/model-value-proxy';
import { runAssemblyWrites } from '../../model/safe-effect';
import {
  assembleForm,
  checkSelectors,
  type CreateFormConfig,
  type FormBundle,
} from '../form-bundle';
import type { FormArrayNode } from '../nodes/form-array-node';
import type { FormGroupNode } from '../nodes/form-group-node';
import { isLazyLeaf } from '../nodes/lazy-leaf';
import { kindOf, rawNode } from '../nodes/node-kind';
import { createNodeScope, forEachModelNode, type NodeScope } from '../signal-node-registry';
import type { ModelNode } from '../../model/model-nodes';
import { canReadNodeEnvironment } from '../../runtime-environment';

/**
 * Запустить или остановить синхронизацию строк массивов поддерева ноды. Запуск подписывает массив
 * на состав модели (первый прогон сверяет строки) и запускает строки, построенные до него;
 * остановка снимает подписку, строки остаются. Оба идемпотентны.
 *
 * Нода — группа (корень сборки, вложенная группа, строка массива) или массив под-форм: других
 * детей, кроме ленивых листьев, у группы нет, а листья обход пропускает.
 */
function setLive(node: unknown, live: boolean): void {
  if (kindOf(node) === 'group') {
    for (const child of (node as FormGroupNode<unknown>).children.values()) {
      if (!isLazyLeaf(child)) setLive(child, live);
    }
  } else {
    const array = node as FormArrayNode<object>;
    if (live === (array.stopSync !== undefined)) return;
    if (live) {
      // До первого прогона: строки, которые он построит, уже живые.
      array.live = true;
      array.stopSync = effect(() => array.sync());
    } else {
      const stop = array.stopSync!;
      array.stopSync = undefined;
      array.live = false;
      stop();
    }
    untracked(() => array.forEach((row) => setLive(rawNode(row), live)));
  }
}

/**
 * Область нод, которая занимает узлы модели только запущенной сборкой.
 *
 * - До первого `claim()` привязки в узлы не пишутся: сборка, которую так и не запустили, общей
 *   модели не касается. Свои ноды область до этого находит по пути от корня.
 * - Каждый `claim()` занимает узлы заново: пока сборка стояла, их могла занять другая форма над
 *   той же моделью, а запущенная сборка снова отдаёт общему реестру свои ноды.
 *
 * Привязки живых нод область помнит до их снятия: строка, которую сняли, свои забирает.
 */
function stagedNodeScope(): { readonly nodes: NodeScope; claim(): void } {
  const nodes = createNodeScope();
  const { bind, release } = nodes;
  const binds = new Map<ModelNode, Parameters<NodeScope['bind']>[1]>();
  let claimed = false;
  nodes.bind = (modelNode, node) => {
    binds.set(modelNode, node);
    if (claimed) bind(modelNode, node);
  };
  nodes.release = (model) => {
    release(model);
    forEachModelNode(model, (node) => binds.delete(node));
  };
  return {
    nodes,
    claim() {
      claimed = true;
      binds.forEach((node, modelNode) => bind(modelNode, node));
    },
  };
}

/** Ничего не делать: остановка запуска, которого не было. */
const NOOP = (): void => {};

/**
 * Двухфазная сборка формы: бандл и запуск его живой части.
 *
 * @internal
 */
export interface StagedForm<T> {
  /**
   * Бандл: модель, ноды формы, уровень формы и часть для рендерера. Его `dispose()` останавливает
   * живую часть и снимает сборку; идемпотентно.
   */
  readonly bundle: FormBundle<T>;
  /**
   * Запустить живую часть: занять узлы модели нодами сборки, запустить синхронизацию строк
   * массивов, подключить поведение (его первые записи — до возврата) и армировать живую проверку.
   * Первый удачный запуск снимает точку отсчёта своей модели после первых записей поведения,
   * в режиме разработки сверяет селекторы схемы и вызывает `setup` из {@link stageForm}.
   *
   * Запуски считаются: живая часть работает, пока её держит хоть один, и снимается последней
   * остановкой — с откатом правок поведения. Следующий запуск подключает её заново.
   *
   * @returns Остановка этого запуска; повторный вызов ничего не делает.
   */
  start(): () => void;
}

/**
 * Собрать форму в две фазы.
 *
 * Первая фаза — здесь: модель, `seed`, дерево схемы, уровень формы и ноды, строки массивов по
 * текущему составу модели. Она не подписывается на модель и не пишет в узлы модели привязки нод:
 * экземпляр, который так и не запустили (сборка на сервере; второй вызов фабрики в `StrictMode`,
 * если хозяин выброшенный экземпляр не регистрирует и не запускает), не оставляет ни подписок, ни
 * ссылок на себя в общей модели. Вторая фаза —
 * {@link StagedForm.start}.
 *
 * @param config - Тот же конфиг, что у `createForm`; его `setup` здесь не вызывается.
 * @param setup - Донастройка на первом удачном запуске — вместо `config.setup`: хозяин сборки
 *   решает, в какой области её выполнить.
 * @returns Бандл и запуск его живой части.
 * @internal
 */
export function stageForm<T extends object>(
  config: CreateFormConfig<T>,
  setup: (bundle: FormBundle<T>) => void
): StagedForm<T> {
  const scope = stagedNodeScope();
  const { nodes } = scope;
  const bundle = assembleForm(config, { nodes });
  const { model, form, flow, validation } = bundle;
  const { controller } = bundle.render;
  const group = rawNode(form) as unknown as FormGroupNode<T>;
  const behavior = config.behavior;

  /** Сколько запусков держат живую часть. */
  let users = 0;
  /** Снять живую часть; `undefined` — она не запущена. */
  let halt: (() => void) | undefined;
  let configured = false;
  let disposed = false;

  /** Включить живую часть; сбой на любом шаге снимает уже включённое. */
  const run = (): (() => void) => {
    scope.claim();
    setLive(group, true);
    let detach: (() => void) | undefined;
    let stopValidation: (() => void) | undefined;
    const off = (): void => {
      stopValidation?.();
      detach?.();
      setLive(group, false);
    };
    try {
      if (behavior) {
        detach = runAssemblyWrites(() => behavior.__run(model, form, controller, flow, nodes));
        // Снятие формы снимает и поведение — если сборку снимут, минуя остановку.
        group.attachBehaviorCleanup(detach);
      }
      stopValidation = validation?.controller.start();
      if (!configured) {
        // Точка отсчёта своей модели — с первыми записями поведения, как у `createForm`.
        if (config.model === undefined) captureModelInitial(model);
        if (/* @__PURE__ */ canReadNodeEnvironment() && process.env.NODE_ENV !== 'production') {
          checkSelectors(bundle.render.tree, controller.scopeOf(model).__overrideMaps, config.flow);
        }
        setup(bundle);
        configured = true;
      }
    } catch (error) {
      off();
      throw error;
    }
    return off;
  };

  const start = (): (() => void) => {
    if (disposed) return NOOP;
    if (users === 0) halt = run();
    users++;
    let done = false;
    return () => {
      if (done || disposed) return;
      done = true;
      if (--users > 0) return;
      const off = halt;
      halt = undefined;
      off?.();
    };
  };

  const disposeBundle = bundle.dispose;
  bundle.dispose = () => {
    if (disposed) return;
    disposed = true;
    users = 0;
    const off = halt;
    halt = undefined;
    try {
      off?.();
    } finally {
      disposeBundle();
    }
  };
  return { bundle, start };
}
