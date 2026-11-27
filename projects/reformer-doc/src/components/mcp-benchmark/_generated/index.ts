// Каталог живых форм из батчей 20261127T001543Z-sonnet-reg, 20261127T005159Z-sonnet-order, 20261127T020130Z-sonnet-wizard — пишет
// стенд замеров MCP (mcp-examples-docs.mjs), руками не править.
import type { McpExampleCatalog } from '../example-types';

export const MCP_EXAMPLES: McpExampleCatalog = {
  "registration": {
    scenario: "registration-create",
    stacks: {
      "core": {
        run: {"batch":"20261127T001543Z-sonnet-reg","run":"registration-create.core.mcp-dsl.sonnet.r1","model":"sonnet","repeat":1,"repeats":3,"pass":true,"score":1,"minutes":0.4,"cost":0.057,"turns":6,"calls":5},
        load: () => import('./registration/core/entry'),
      },
      "renderer-react": {
        run: {"batch":"20261127T001543Z-sonnet-reg","run":"registration-create.renderer-react.mcp-dsl.sonnet.r1","model":"sonnet","repeat":1,"repeats":3,"pass":true,"score":1,"minutes":0.29,"cost":0.047,"turns":5,"calls":4},
        load: () => import('./registration/renderer-react/entry'),
      },
      "renderer-json": {
        run: {"batch":"20261127T001543Z-sonnet-reg","run":"registration-create.renderer-json.mcp-dsl.sonnet.r1","model":"sonnet","repeat":1,"repeats":3,"pass":true,"score":1,"minutes":0.38,"cost":0.06,"turns":6,"calls":5},
        load: () => import('./registration/renderer-json/entry'),
      },
    },
  },
  "order": {
    scenario: "order-create",
    stacks: {
      "core": {
        run: {"batch":"20261127T005159Z-sonnet-order","run":"order-create.core.mcp-dsl.sonnet.r1","model":"sonnet","repeat":1,"repeats":3,"pass":true,"score":0.985,"minutes":0.79,"cost":0.218,"turns":10,"calls":8},
        load: () => import('./order/core/entry'),
      },
      "renderer-react": {
        run: {"batch":"20261127T005159Z-sonnet-order","run":"order-create.renderer-react.mcp-dsl.sonnet.r2","model":"sonnet","repeat":2,"repeats":3,"pass":true,"score":1,"minutes":1.13,"cost":0.296,"turns":17,"calls":13},
        load: () => import('./order/renderer-react/entry'),
      },
      "renderer-json": {
        run: {"batch":"20261127T005159Z-sonnet-order","run":"order-create.renderer-json.mcp-dsl.sonnet.r1","model":"sonnet","repeat":1,"repeats":3,"pass":true,"score":1,"minutes":0.85,"cost":0.235,"turns":12,"calls":10},
        load: () => import('./order/renderer-json/entry'),
      },
    },
  },
  "wizard": {
    scenario: "wizard-create",
    stacks: {
      "core": {
        run: {"batch":"20261127T020130Z-sonnet-wizard","run":"wizard-create.core.mcp-dsl.sonnet.r2","model":"sonnet","repeat":2,"repeats":3,"pass":true,"score":1,"minutes":0.77,"cost":0.208,"turns":9,"calls":7},
        load: () => import('./wizard/core/entry'),
      },
      "renderer-react": {
        run: {"batch":"20261127T020130Z-sonnet-wizard","run":"wizard-create.renderer-react.mcp-dsl.sonnet.r1","model":"sonnet","repeat":1,"repeats":3,"pass":true,"score":1,"minutes":0.88,"cost":0.238,"turns":10,"calls":8},
        load: () => import('./wizard/renderer-react/entry'),
      },
      "renderer-json": {
        run: {"batch":"20261127T020130Z-sonnet-wizard","run":"wizard-create.renderer-json.mcp-dsl.sonnet.r1","model":"sonnet","repeat":1,"repeats":3,"pass":true,"score":1,"minutes":0.85,"cost":0.226,"turns":10,"calls":8},
        load: () => import('./wizard/renderer-json/entry'),
      },
    },
  },
};
