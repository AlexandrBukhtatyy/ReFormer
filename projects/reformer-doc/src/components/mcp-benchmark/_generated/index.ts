// Живые формы из батча 20261202T194600Z-journey-sonnet — пишет
// стенд замеров MCP (mcp-examples-docs.mjs), руками не править.
import type { McpExampleCatalog } from '../example-types';

export const MCP_EXAMPLES: McpExampleCatalog = {
  "journey-01": {
    scenario: "order-journey-01-create",
    stacks: {
      "core": {
        run: {"batch":"20261202T194600Z-journey-sonnet","run":"order-journey-01-create.core.mcp-code-plan.sonnet.r1","model":"sonnet","repeat":1,"repeats":1,"pass":true,"score":0.985,"minutes":0.71,"cost":0.168,"turns":5,"calls":3,"requests":1},
        load: () => import('./journey-01/core/entry'),
      },
      "renderer-react": {
        run: {"batch":"20261202T194600Z-journey-sonnet","run":"order-journey-01-create.renderer-react.mcp-code-plan.sonnet.r1","model":"sonnet","repeat":1,"repeats":1,"pass":true,"score":1,"minutes":0.74,"cost":0.157,"turns":6,"calls":4,"requests":1},
        load: () => import('./journey-01/renderer-react/entry'),
      },
      "renderer-json": {
        run: {"batch":"20261202T194600Z-journey-sonnet","run":"order-journey-01-create.renderer-json.mcp-code-plan.sonnet.r1","model":"sonnet","repeat":1,"repeats":1,"pass":true,"score":1,"minutes":0.83,"cost":0.17,"turns":6,"calls":4,"requests":1},
        load: () => import('./journey-01/renderer-json/entry'),
      },
    },
  },
  "journey-10": {
    scenario: "order-journey-10-revert",
    stacks: {
      "renderer-react": {
        run: {"batch":"20261202T194600Z-journey-sonnet","run":"order-journey-10-revert.renderer-react.mcp-code-plan.sonnet.r1","model":"sonnet","repeat":1,"repeats":1,"pass":true,"score":1,"minutes":4.19,"cost":0.583,"turns":54,"calls":40,"requests":10},
        load: () => import('./journey-10/renderer-react/entry'),
      },
      "renderer-json": {
        run: {"batch":"20261202T194600Z-journey-sonnet","run":"order-journey-10-revert.renderer-json.mcp-code-plan.sonnet.r1","model":"sonnet","repeat":1,"repeats":1,"pass":true,"score":1,"minutes":4.1,"cost":0.599,"turns":53,"calls":41,"requests":10},
        load: () => import('./journey-10/renderer-json/entry'),
      },
    },
  },
  "journey-13": {
    scenario: "order-journey-13-delete",
    stacks: {
      "renderer-json": {
        run: {"batch":"20261202T194600Z-journey-sonnet","run":"order-journey-13-delete.renderer-json.mcp-code-plan.sonnet.r1","model":"sonnet","repeat":1,"repeats":1,"pass":true,"score":1,"minutes":5.4,"cost":0.791,"turns":71,"calls":53,"requests":13},
        load: () => import('./journey-13/renderer-json/entry'),
      },
    },
  },
};
