/**
 * `@reformer/form-intent` — контракт intent формы ReFormer и печать её правил в код.
 *
 * Intent — плоский реестр полей, массивов, правил и поведения плюс дерево раскладки, которое
 * ссылается на них по имени. Пакет даёт:
 *
 * - типы записей (`FormIntent`, `ValidationRuleIntent`, `BehaviorIntent`, …);
 * - нормализацию уже канонического intent: умолчания и предупреждения (`normalizeIntent`);
 * - печать правил: схему валидации (`buildValidationSchemaTs`) и поведение (`buildBehaviorTs`);
 * - документ раскладки (`SchemaDocument`) и обход шагов мастера (`collectSteps`);
 * - поиск циклов в зависимостях поведения (`findCycle`).
 *
 * Только чистые функции, без зависимостей: модуль работает и в Node, и в браузере.
 *
 * @packageDocumentation
 */

export {
  INTENT_CONTRACT_VERSION,
  deriveComponentName,
  deriveInterfaceName,
  modelPaths,
  normalizeIntent,
  type ArrayIntent,
  type BehaviorIntent,
  type DataSourceIntent,
  type DataSourceLoad,
  type FieldIntent,
  type FieldType,
  type FormIntent,
  type FormRequests,
  type IntentWarning,
  type IntentWarningCode,
  type LayoutNode,
  type NodeRuleIntent,
  type ReformerFramework,
  type ReformerTargetStack,
  type ValidationRuleIntent,
  type VisibilityIntent,
  type WizardIntent,
} from './intent.js';
export {
  buildBehaviorTs,
  buildValidationSchemaTs,
  guardNullCompare,
  mentionsName,
  NULL_GUARD,
  mergeFieldChecks,
  operatorImportLines,
  ruleName,
  type ValidationSchemaTsOptions,
} from './rules-emit.js';
export {
  canonicalLocals,
  foldLocals,
  unfoldLocals,
  RESERVED_LOCAL_NAMES,
  type ExpressionLocal,
  type UnfoldedExpression,
} from './locals.js';
export { collectSteps, stepKeyOf, type SchemaDocNode, type SchemaDocument } from './layout.js';
export {
  NO_UI_KIT,
  normalizeFieldComponent,
  type NormalizedFieldComponent,
  type UiKitComponents,
  type UiKitSymbol,
} from './ui-kit.js';
export { NO_CORE_OPERATORS, type CoreOperators, type CoreRule } from './core-operators.js';
export {
  MODEL_BEHAVIOR_KINDS,
  NODE_BEHAVIOR_KINDS,
  type ModelBehaviorKind,
  type NodeBehaviorKind,
} from './operator-kinds.js';
export { findCycle, type Dependency } from './graph.js';
