// Каталог живых форм из батча 20261202T085609Z-codeplan-page-sonnet — пишет
// стенд замеров MCP (mcp-examples-docs.mjs), руками не править.
import type { McpExampleCatalog } from '../example-types';

export const MCP_EXAMPLES: McpExampleCatalog = {
  "registration": {
    scenario: "registration-create",
    stacks: {
      "core": {
        run: {"batch":"20261202T085609Z-codeplan-page-sonnet","run":"registration-create.core.mcp-code-plan.sonnet.r1","model":"sonnet","repeat":1,"repeats":3,"pass":true,"score":1,"minutes":0.36,"cost":0.046,"turns":4,"calls":3},
        load: () => import('./registration/core/entry'),
      },
      "renderer-react": {
        run: {"batch":"20261202T085609Z-codeplan-page-sonnet","run":"registration-create.renderer-react.mcp-code-plan.sonnet.r1","model":"sonnet","repeat":1,"repeats":3,"pass":true,"score":1,"minutes":0.3,"cost":0.046,"turns":3,"calls":2},
        load: () => import('./registration/renderer-react/entry'),
      },
      "renderer-json": {
        run: {"batch":"20261202T085609Z-codeplan-page-sonnet","run":"registration-create.renderer-json.mcp-code-plan.sonnet.r1","model":"sonnet","repeat":1,"repeats":3,"pass":true,"score":1,"minutes":0.3,"cost":0.047,"turns":3,"calls":2},
        load: () => import('./registration/renderer-json/entry'),
      },
    },
  },
  "order": {
    scenario: "order-create",
    stacks: {
      "core": {
        run: {"batch":"20261202T085609Z-codeplan-page-sonnet","run":"order-create.core.mcp-code-plan.sonnet.r1","model":"sonnet","repeat":1,"repeats":3,"pass":true,"score":0.985,"minutes":0.81,"cost":0.164,"turns":7,"calls":5},
        load: () => import('./order/core/entry'),
      },
      "renderer-react": {
        run: {"batch":"20261202T085609Z-codeplan-page-sonnet","run":"order-create.renderer-react.mcp-code-plan.sonnet.r3","model":"sonnet","repeat":3,"repeats":3,"pass":true,"score":0.985,"minutes":0.89,"cost":0.165,"turns":7,"calls":5},
        load: () => import('./order/renderer-react/entry'),
      },
      "renderer-json": {
        run: {"batch":"20261202T085609Z-codeplan-page-sonnet","run":"order-create.renderer-json.mcp-code-plan.sonnet.r2","model":"sonnet","repeat":2,"repeats":3,"pass":true,"score":1,"minutes":0.89,"cost":0.168,"turns":7,"calls":5},
        load: () => import('./order/renderer-json/entry'),
      },
    },
  },
  "wizard": {
    scenario: "wizard-create",
    stacks: {
      "core": {
        run: {"batch":"20261202T085609Z-codeplan-page-sonnet","run":"wizard-create.core.mcp-code-plan.sonnet.r1","model":"sonnet","repeat":1,"repeats":3,"pass":true,"score":1,"minutes":0.92,"cost":0.21,"turns":9,"calls":7},
        load: () => import('./wizard/core/entry'),
      },
      "renderer-react": {
        run: {"batch":"20261202T085609Z-codeplan-page-sonnet","run":"wizard-create.renderer-react.mcp-code-plan.sonnet.r1","model":"sonnet","repeat":1,"repeats":3,"pass":true,"score":1,"minutes":0.99,"cost":0.221,"turns":7,"calls":5},
        load: () => import('./wizard/renderer-react/entry'),
      },
      "renderer-json": {
        run: {"batch":"20261202T085609Z-codeplan-page-sonnet","run":"wizard-create.renderer-json.mcp-code-plan.sonnet.r1","model":"sonnet","repeat":1,"repeats":3,"pass":true,"score":1,"minutes":0.98,"cost":0.265,"turns":7,"calls":5},
        load: () => import('./wizard/renderer-json/entry'),
      },
    },
  },
};
