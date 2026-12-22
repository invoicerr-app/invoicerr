Closes #1283

## What
`searchClients` compares case-insensitively, so the client picker, `GET /api/clients/search` and the MCP list tool do too. The document reference search already lowercases both sides and is unchanged.

## Not verified
Nothing was run locally; CI is the only check.

🤖 Generated with [Claude Code](https://claude.com/claude-code)
