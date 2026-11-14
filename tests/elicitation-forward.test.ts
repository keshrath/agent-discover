// =============================================================================
// A 2025 upstream pushes elicitation/create mid-call: the gateway parks the
// call and asks the downstream client (MRTR round for 2026, the SDK legacy
// shim for 2025); a client that cannot elicit falls back to the pane's queue.
// =============================================================================

import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import type { Client, CallToolResult } from '@modelcontextprotocol/client';
import { answerError } from '../src/transport/rest.js';
import {
  connectClient,
  installFixture,
  startTestDaemon,
  waitFor,
  type TestDaemon,
} from './helpers.js';

let d: TestDaemon;
const clients: Client[] = [];

beforeEach(async () => {
  d = await startTestDaemon();
  await installFixture(d);
  // Force the upstream onto the 2025 era: its tool's MRTR round becomes a pushed request.
  d.ctx.servers.setEraVerdict('up', 'legacy');
  await d.ctx.lifecycle.pool.disconnect('up');
});
afterEach(async () => {
  await Promise.all(clients.splice(0).map((c) => c.close().catch(() => {})));
  await d.stop();
});

async function client(opts: Parameters<typeof connectClient>[1]): Promise<Client> {
  const c = await connectClient(d, opts);
  clients.push(c);
  return c;
}

const confirm = (c: Client) =>
  c.callTool({
    name: 'call_tool',
    arguments: { server: 'up', tool: 'confirm' },
  }) as Promise<CallToolResult>;

describe.each(['modern', 'legacy'] as const)('%s downstream', (era) => {
  it('forwards the pushed question to the client and resumes the parked call', async () => {
    const prompts: string[] = [];
    const c = await client({
      era,
      elicit: (m) => {
        prompts.push(m);
        return { action: 'accept', content: { yes: true } };
      },
    });
    const res = await confirm(c);
    expect(d.ctx.lifecycle.pool.info('up')?.era).toBe('legacy');
    expect(prompts).toEqual(['Proceed?']);
    expect(JSON.stringify(res.content)).toContain('confirmed=true');
    expect(d.ctx.lifecycle.pool.listPendingElicitations()).toEqual([]);
  });

  it('relays a decline', async () => {
    const c = await client({ era, elicit: () => ({ action: 'decline' }) });
    const res = await confirm(c);
    expect(JSON.stringify(res.content)).not.toContain('confirmed=true');
  });
});

describe('downstream without elicitation', () => {
  it('falls back to the pending queue (answered in the /discover pane)', async () => {
    const c = await client({ era: 'modern', elicitation: false });
    // Spawn the upstream first, so the queue wait below never times its startup.
    await d.ctx.lifecycle.pool.connect('up');
    const pending = confirm(c);
    await waitFor(() => d.ctx.lifecycle.pool.listPendingElicitations().length === 1);
    const [q] = d.ctx.lifecycle.pool.listPendingElicitations();
    expect(q).toMatchObject({ serverName: 'up', message: 'Proceed?' });
    d.ctx.lifecycle.pool.respondElicitation(q.id, { action: 'accept', content: { yes: true } });
    expect(JSON.stringify((await pending).content)).toContain('confirmed=true');
  });
});

describe('answers from the pane', () => {
  it('are checked against the question: required, types, allowed values', () => {
    const schema = {
      type: 'object',
      properties: {
        place: { type: 'string', title: 'Restaurant' },
        people: { type: 'integer', title: 'People' },
        time: { type: 'string', enum: ['18:00', '19:30'] },
        vegan: { type: 'boolean' },
      },
      required: ['place', 'people'],
    };
    expect(answerError(schema, { place: 'Luigi', people: 4 })).toBeNull();
    expect(answerError(schema, { place: 'Luigi' })).toBe('People is required');
    expect(answerError(schema, { place: 'Luigi', people: null })).toBe('People must be a number');
    expect(answerError(schema, { place: 'Luigi', people: 2.5 })).toBe(
      'People must be a whole number',
    );
    expect(answerError(schema, { place: 'L', people: 2, time: '20:00' })).toMatch(
      /one of 18:00, 19:30/,
    );
    expect(answerError(schema, { place: 'L', people: 2, vegan: 'yes' })).toBe(
      'vegan must be true or false',
    );
    expect(answerError(schema, { place: 'L', people: 2, extra: 1 })).toBe('extra is not asked for');
  });
});
