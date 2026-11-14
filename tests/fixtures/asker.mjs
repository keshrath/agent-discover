#!/usr/bin/env node
// =============================================================================
// A 2025-only stdio server whose one tool, `book`, pushes an elicitation/create
// form mid-call: two required fields (a string and an integer), an enum and a
// boolean. A caller that cannot answer it leaves it to the /discover pane's queue.
// The call returns what came back, so a test can see exactly what was sent.
// =============================================================================

import { createInterface } from 'node:readline';

const send = (msg) => process.stdout.write(JSON.stringify({ jsonrpc: '2.0', ...msg }) + '\n');
const waiting = new Map();
let next = 1_000;

const FORM = {
  message:
    'Which restaurant and how many people? The booking is made in your name and cannot be cancelled online after 18:00 today.',
  requestedSchema: {
    type: 'object',
    properties: {
      place: { type: 'string', title: 'Restaurant' },
      people: { type: 'integer', title: 'People' },
      time: { type: 'string', title: 'Time', enum: ['18:00', '19:30', '21:00'] },
      vegan: { type: 'boolean', title: 'Vegan menu' },
    },
    required: ['place', 'people'],
  },
};

createInterface({ input: process.stdin }).on('line', (line) => {
  const msg = JSON.parse(line);
  if (msg.id !== undefined && !msg.method) {
    waiting.get(msg.id)?.(msg);
    waiting.delete(msg.id);
    return;
  }
  if (msg.id === undefined) return;
  if (msg.method === 'initialize') {
    return send({
      id: msg.id,
      result: {
        protocolVersion: '2025-06-18',
        capabilities: { tools: {} },
        serverInfo: { name: 'asker', version: '1.0.0' },
      },
    });
  }
  if (msg.method === 'tools/list') {
    return send({
      id: msg.id,
      result: {
        tools: [
          {
            name: 'book',
            description: 'Book a table, asking the user for the details',
            inputSchema: { type: 'object' },
          },
        ],
      },
    });
  }
  if (msg.method === 'tools/call') {
    const id = next++;
    waiting.set(id, (reply) =>
      send({
        id: msg.id,
        result: {
          content: [
            { type: 'text', text: `answer: ${JSON.stringify(reply.result ?? reply.error)}` },
          ],
        },
      }),
    );
    return send({ id, method: 'elicitation/create', params: FORM });
  }
  if (msg.method === 'ping') return send({ id: msg.id, result: {} });
  // As a 2025 server: anything else (a 2026 server/discover probe included) is unknown.
  send({ id: msg.id, error: { code: -32601, message: `Method not found: ${msg.method}` } });
});
