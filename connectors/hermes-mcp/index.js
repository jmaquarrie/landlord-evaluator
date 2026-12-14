#!/usr/bin/env node
// Runs the Property OS MCP server over stdio. Set APP_URL (e.g. http://property-os.lan:8787) and
// APP_TOKEN (the server's API_TOKEN). See connectors/hermes-mcp/README.md.
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { createServer } from './server.js';

const server = createServer({ url: process.env.APP_URL, token: process.env.APP_TOKEN, actor: process.env.APP_ACTOR || 'hermes' });
await server.connect(new StdioServerTransport());
