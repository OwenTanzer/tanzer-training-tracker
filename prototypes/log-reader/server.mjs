import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { createServer, fictionalConnection } from './reader.mjs';

const connection = fictionalConnection({ audit: event => console.error(JSON.stringify(event)) });
await createServer(connection).connect(new StdioServerTransport());
