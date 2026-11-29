import { randomUUID } from 'node:crypto';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { actions } from './actions.mjs';
import { requestWindow } from './transport.mjs';

const socketPath = process.env.MOONO_EDITOR_SOCKET;

async function callWindow(action, args) {
  if (!socketPath) {
    throw new Error('MOONO_EDITOR_SOCKET is missing.');
  }
  return requestWindow(socketPath, { root: process.cwd(), action, args });
}

if (process.argv.includes('--check')) {
  callWindow('check').then((reply) => {
    if (!reply.result?.connected) {
      throw new Error(reply.error || 'Moono Editor did not confirm the connection.');
    }
  }).catch((error) => {
    console.error(error.message);
    process.exitCode = 1;
  });
} else {
  const server = new McpServer({ name: 'moono_editor', version: '0.3.0' });
  for (const [action, { description, schema }] of Object.entries(actions)) {
    server.registerTool(action, { description, inputSchema: schema }, async (input) => {
      const operationId = action === 'add_comment' ? input.operation_id ?? randomUUID() : undefined;
      const args = operationId ? { ...input, operation_id: operationId } : input;
      let reply;
      try {
        reply = await callWindow(action, args);
      } catch {
        const retry = operationId ? ` Retry the same comment with operation_id ${operationId}.` : '';
        return {
          isError: true,
          content: [{
            type: 'text',
            text: `Moono Editor connection lost. Run Moono: Connect Codex in the target window and use its new terminal.${retry}`,
          }],
        };
      }
      return reply.error
        ? { isError: true, content: [{ type: 'text', text: reply.error }] }
        : { content: [{ type: 'text', text: JSON.stringify(reply.result) }] };
    });
  }
  server.connect(new StdioServerTransport()).catch((error) => {
    console.error(error.message);
    process.exitCode = 1;
  });
}
