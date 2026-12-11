// Живые формы из батчей 20261210T144231Z-stage4-code-sonnet-core, 20261210T141149Z-stage4-code-sonnet-renderer-react, 20261210T150706Z-stage4-code-sonnet-renderer-json — пишет
// стенд замеров MCP (mcp-examples-docs.mjs), руками не править.
import type { McpExampleCatalog } from '../example-types';

export const MCP_EXAMPLES: McpExampleCatalog = {
  "journey-01": {
    scenario: "order-user-journey-01-create",
    stacks: {
      "core": {
        run: {"batch":"20261210T144231Z-stage4-code-sonnet-core","run":"order-user-journey-01-create.core.mcp-code.sonnet.r1","model":"sonnet","repeat":1,"repeats":1,"pass":true,"score":1,"minutes":1.05,"cost":0.199,"turns":7,"calls":5,"requests":1},
        load: () => import('./journey-01/core/entry'),
      },
      "renderer-react": {
        run: {"batch":"20261210T141149Z-stage4-code-sonnet-renderer-react","run":"order-user-journey-01-create.renderer-react.mcp-code.sonnet.r1","model":"sonnet","repeat":1,"repeats":1,"pass":true,"score":1,"minutes":4.47,"cost":1.068,"turns":21,"calls":17,"requests":1},
        load: () => import('./journey-01/renderer-react/entry'),
      },
      "renderer-json": {
        run: {"batch":"20261210T150706Z-stage4-code-sonnet-renderer-json","run":"order-user-journey-01-create.renderer-json.mcp-code.sonnet.r1","model":"sonnet","repeat":1,"repeats":1,"pass":true,"score":1,"minutes":2.58,"cost":0.371,"turns":15,"calls":13,"requests":1},
        load: () => import('./journey-01/renderer-json/entry'),
      },
    },
  },
  "journey-28": {
    scenario: "order-user-journey-28-server-errors",
    stacks: {
      "core": {
        run: {"batch":"20261210T144231Z-stage4-code-sonnet-core","run":"order-user-journey-28-server-errors.core.mcp-code.sonnet.r1","model":"sonnet","repeat":1,"repeats":1,"pass":true,"score":1,"minutes":9.31,"cost":1.481,"turns":116,"calls":79,"requests":28},
        load: () => import('./journey-28/core/entry'),
      },
      "renderer-react": {
        run: {"batch":"20261210T141149Z-stage4-code-sonnet-renderer-react","run":"order-user-journey-28-server-errors.renderer-react.mcp-code.sonnet.r1","model":"sonnet","repeat":1,"repeats":1,"pass":true,"score":1,"minutes":15.49,"cost":2.303,"turns":130,"calls":91,"requests":28},
        load: () => import('./journey-28/renderer-react/entry'),
      },
      "renderer-json": {
        run: {"batch":"20261210T150706Z-stage4-code-sonnet-renderer-json","run":"order-user-journey-28-server-errors.renderer-json.mcp-code.sonnet.r1","model":"sonnet","repeat":1,"repeats":1,"pass":true,"score":1,"minutes":12.2,"cost":1.663,"turns":125,"calls":87,"requests":28},
        load: () => import('./journey-28/renderer-json/entry'),
      },
    },
  },
  "journey-29": {
    scenario: "order-user-journey-29-wizard",
    stacks: {
      "core": {
        run: {"batch":"20261210T144231Z-stage4-code-sonnet-core","run":"order-user-journey-29-wizard.core.mcp-code.sonnet.r1","model":"sonnet","repeat":1,"repeats":1,"pass":true,"score":0.991,"minutes":10.28,"cost":1.621,"turns":127,"calls":86,"requests":29},
        load: () => import('./journey-29/core/entry'),
      },
      "renderer-react": {
        run: {"batch":"20261210T141149Z-stage4-code-sonnet-renderer-react","run":"order-user-journey-29-wizard.renderer-react.mcp-code.sonnet.r1","model":"sonnet","repeat":1,"repeats":1,"pass":true,"score":0.991,"minutes":16.42,"cost":2.608,"turns":145,"calls":97,"requests":29},
        load: () => import('./journey-29/renderer-react/entry'),
      },
      "renderer-json": {
        run: {"batch":"20261210T150706Z-stage4-code-sonnet-renderer-json","run":"order-user-journey-29-wizard.renderer-json.mcp-code.sonnet.r1","model":"sonnet","repeat":1,"repeats":1,"pass":true,"score":0.991,"minutes":13.37,"cost":1.794,"turns":137,"calls":95,"requests":29},
        load: () => import('./journey-29/renderer-json/entry'),
      },
    },
  },
};
