// Снимок пути journey-29: прогон 20261210T150706Z-stage4-code-sonnet-renderer-json.order-user-journey-29-wizard.renderer-json.mcp-code.sonnet.r1 — пишет
// стенд замеров MCP (mcp-examples-docs.mjs), руками не править.
import type { McpExampleFile } from '../../../example-types';
import file0 from './form/index.tsx?raw';
import file1 from './form/model.ts?raw';
import file2 from './form/form.schema.json?raw';
import file3 from './form/registry.ts?raw';
import file4 from './form/form.validation.ts?raw';
import file5 from './form/form.behavior.ts?raw';
import file6 from './form/form.flow.ts?raw';
import file7 from './form/form.messages.ts?raw';
import file8 from './form/data-sources.ts?raw';
import file9 from './form/api.ts?raw';
import steps from './steps.json';
import routes from './routes.json';
import prompt from './prompt.md.txt?raw';
import journey from '../journey.md.txt?raw';
import spec from '../spec.md.txt?raw';

export { OrderForm as Form } from './form/index';
export { steps, prompt, journey, spec, routes };

export const files: McpExampleFile[] = [
  { name: 'index.tsx', language: 'tsx', code: file0 },
  { name: 'model.ts', language: 'ts', code: file1 },
  { name: 'form.schema.json', language: 'json', code: file2 },
  { name: 'registry.ts', language: 'ts', code: file3 },
  { name: 'form.validation.ts', language: 'ts', code: file4 },
  { name: 'form.behavior.ts', language: 'ts', code: file5 },
  { name: 'form.flow.ts', language: 'ts', code: file6 },
  { name: 'form.messages.ts', language: 'ts', code: file7 },
  { name: 'data-sources.ts', language: 'ts', code: file8 },
  { name: 'api.ts', language: 'ts', code: file9 },
];
