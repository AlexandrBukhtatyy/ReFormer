---
sidebar_position: 1
title: MCP server
description: The ReFormer MCP server for AI assistants — what it does, how to connect it and where the measurement report is.
---

# MCP server

The ReFormer MCP server is a service for AI assistants: Claude Code, Cursor and other
[Model Context Protocol](https://modelcontextprotocol.io/) clients. Through it an assistant creates
and changes forms built on `@reformer/*`: it describes the form with builder calls, and the server
builds the form module on the project's stack — `core`, `renderer-react` or `renderer-json` —,
checks the types and answers with facts about what changed in the form. The server prints the form
code to the same ReFormer standard a person writes it by.

The service is closed and paid. The open `@reformer/mcp` client connects it to your IDE: the form
folder and the type check stay on your machine, and only the files of the form folder, the check
result and the project's stack go to the service. The assistant reads the task and the form spec
itself — they do not go to the service.

How an agent works with the server and without it — quality, time and cost on real runs — is in the
[Measurements: with MCP and without](/benchmark/mcp) report.

## Connecting

You need a service key, `REFORMER_API_KEY`. The service is in early access: the key is issued on
request — write to us, the contacts (Telegram, email) are in the site footer. You also need Node.js
18 or later; there is nothing to install — the IDE starts the client with `npx`.

Claude Code:

```bash
claude mcp add --transport stdio reformer -e REFORMER_API_KEY=<your key> -- npx -y @reformer/mcp
```

Cursor (`.cursor/mcp.json`), Windsurf, Cline and other clients — an entry in the MCP settings:

```json
{
  "mcpServers": {
    "reformer": {
      "command": "npx",
      "args": ["-y", "@reformer/mcp"],
      "env": { "REFORMER_API_KEY": "<your key>" }
    }
  }
}
```

The key is a secret. If the settings file lives in the project repository, do not commit it with
the key: set `REFORMER_API_KEY` in the environment the IDE starts from.

| Variable               | What it sets                                                                                                  |
| ---------------------- | ------------------------------------------------------------------------------------------------------------- |
| `REFORMER_API_KEY`     | the service key                                                                                               |
| `REFORMER_SERVICE_URL` | the address of a service deployed on your own infrastructure under a license; the cloud one by default        |
| `REFORMER_TARGET`      | the project's form stack — `core`, `renderer-react` or `renderer-json` — when `package.json` does not tell it |

Check: `claude mcp list` shows the `reformer` server, and the assistant's tool list (the `/mcp`
command in Claude Code) has `search` and `execute`. If the client says `REFORMER_API_KEY is not set`,
the key did not reach its process — check `env` in the IDE settings.
