// =============================================================================
// ServerLifecycle + ConnectionPool against a real SDK v2 upstream (fixture).
// =============================================================================

import { describe, it, expect, beforeEach, afterEach, onTestFinished } from 'vitest';
import type { CallToolResult } from '@modelcontextprotocol/client';
import { FIXTURE, startTestDaemon, installFixture, waitFor, type TestDaemon } from './helpers.js';

let d: TestDaemon;
let events: number;

beforeEach(async () => {
  d = await startTestDaemon();
  events = 0;
  d.ctx.lifecycle.onToolsChanged(() => events++);
});
afterEach(async () => d.stop());

const toolEvents = () => events;

describe('install → index → enable/disable → uninstall', () => {
  it('indexes on install and disconnects the probe connection', async () => {
    const { server, diff, index_error } = await installFixture(d);
    expect(index_error).toBeUndefined();
    expect(diff!.added).toEqual(expect.arrayContaining(['echo', 'image', 'fail', 'structured']));
    expect(server.indexed_at).not.toBeNull();
    expect(server.enabled).toBe(false);
    expect(d.ctx.lifecycle.pool.isConnected('up')).toBe(false);
    expect(d.ctx.index.get('up', 'structured')!.output_schema).toMatchObject({ type: 'object' });
    expect(d.ctx.index.get('up', 'echo')!.annotations).toEqual({ readOnlyHint: true });
  });

  it('keeps the index across disable and fires a tools event on every exposure change', async () => {
    await installFixture(d);
    expect(toolEvents()).toBe(0); // installed but not exposed
    await d.ctx.lifecycle.enable('up');
    expect(toolEvents()).toBe(1);
    await d.ctx.lifecycle.enable('up'); // idempotent: no event
    expect(toolEvents()).toBe(1);
    await d.ctx.lifecycle.disable('up');
    expect(toolEvents()).toBe(2);
    expect(d.ctx.index.list(d.ctx.servers.get('up')!.id).length).toBeGreaterThan(0);
    expect((await d.ctx.index.search('echo text'))[0].server).toBe('up');
    await d.ctx.lifecycle.enable('up');
    await d.ctx.lifecycle.uninstall('up');
    expect(toolEvents()).toBe(4);
    expect(d.ctx.servers.get('up')).toBeNull();
  });

  it('reports an index failure without losing the install', async () => {
    const { server, index_error } = await d.ctx.lifecycle.install({
      name: 'broken',
      command: process.execPath,
      args: ['-e', 'process.exit(3)'],
    });
    expect(index_error).toMatch(/Failed to connect "broken"/);
    expect(server.indexed_at).toBeNull();
    await expect(d.ctx.lifecycle.enable('broken')).rejects.toThrow(/retrying in|Failed to connect/);
  });
});

describe('calls', () => {
  beforeEach(async () => {
    await installFixture(d);
  });

  it('passes CallToolResult through verbatim (image, isError, structuredContent)', async () => {
    const image = (await d.ctx.lifecycle.callTool('up', 'image', {})) as CallToolResult;
    expect(image.content[0]).toMatchObject({ type: 'image', mimeType: 'image/png' });
    const fail = (await d.ctx.lifecycle.callTool('up', 'fail', {})) as CallToolResult;
    expect(fail.isError).toBe(true);
    expect(fail.content).toEqual([{ type: 'text', text: 'boom' }]);
    const structured = (await d.ctx.lifecycle.callTool('up', 'structured', {
      city: 'Vienna',
    })) as CallToolResult;
    expect(structured.structuredContent).toEqual({ city: 'Vienna', celsius: 21 });
  });

  it('drops a crashed child and reconnects on the next call', async () => {
    await d.ctx.lifecycle.callTool('up', 'echo', { text: 'a' });
    expect(d.ctx.lifecycle.pool.isConnected('up')).toBe(true);
    await d.ctx.lifecycle.callTool('up', 'crash', {});
    await waitFor(() => !d.ctx.lifecycle.pool.isConnected('up'));
    const again = (await d.ctx.lifecycle.callTool('up', 'echo', {
      text: 'back',
    })) as CallToolResult;
    expect(again.content).toEqual([{ type: 'text', text: 'back' }]);
  });

  it('re-indexes when the upstream announces list_changed', async () => {
    await d.ctx.lifecycle.enable('up');
    const before = toolEvents();
    await d.ctx.lifecycle.callTool('up', 'grow', {});
    await waitFor(() => d.ctx.index.get('up', 'extra') !== null);
    await waitFor(() => toolEvents() > before);
  });

  it('health is a real probe and is persisted', async () => {
    expect((await d.ctx.lifecycle.health('up')).status).toBe('healthy');
    expect(d.ctx.servers.get('up')!.health_status).toBe('healthy');
  });

  it('quarantine blocks calls and exposure; trust hooks run', async () => {
    await d.ctx.lifecycle.callTool('up', 'echo', { text: 'x' });
    expect(d.ctx.trust.audit.list({ action: 'call_tool' }).entries.map((e) => e.tool)).toEqual([
      'echo',
    ]);

    await d.ctx.lifecycle.update('up', { env: { FIXTURE_DESCRIPTION: 'drifted' } });
    await d.ctx.lifecycle.reindex('up');
    expect(d.ctx.servers.get('up')!.quarantined).toBe(true);
    await expect(d.ctx.lifecycle.callTool('up', 'echo', { text: 'x' })).rejects.toThrow(
      /quarantined/,
    );
    await expect(d.ctx.lifecycle.enable('up')).rejects.toThrow(/quarantined/);
  });
});

describe('call and connection races', () => {
  beforeEach(async () => {
    await installFixture(d);
  });

  const pool = () => d.ctx.lifecycle.pool;
  const text = (r: unknown) => JSON.stringify((r as CallToolResult).content);

  it('call_tool refuses tools that are not in the index (never pinned)', async () => {
    const server = d.ctx.servers.get('up')!;
    const kept = (await pool().listTools('up')).filter((t) => t.name !== 'echo');
    await d.ctx.index.save(server.id, kept);
    await expect(d.ctx.lifecycle.callTool('up', 'echo', { text: 'x' })).rejects.toThrow(
      /not found/,
    );
  });

  it('a probe that joins a pending connect leaves the other caller its connection', async () => {
    d.ctx.servers.setEraVerdict('up', 'legacy'); // `confirm` parks on a pushed question
    const call = d.ctx.lifecycle.callTool('up', 'confirm', {});
    await pool().probe('up', (c) => c.listTools());
    await waitFor(() => pool().listPendingElicitations().length === 1);
    const [q] = pool().listPendingElicitations();
    pool().respondElicitation(q.id, { action: 'accept', content: { yes: true } });
    expect(text(await call)).toContain('confirmed=true');
  });

  it('a disconnect during a pending connect drops the stale connection', async () => {
    const connecting = pool().connect('up');
    await d.ctx.lifecycle.setSecret('up', 'FIXTURE_SECRET', 'fresh', true);
    await connecting;
    const res = await d.ctx.lifecycle.callTool('up', 'env', { name: 'FIXTURE_SECRET' });
    expect(text(res)).toContain('fresh');
  });

  it("a stdio server gets its own env and the safe defaults, never the daemon's other variables", async () => {
    process.env.AGENT_DISCOVER_TEST_LEAK = 'daemon-only-token';
    onTestFinished(() => delete process.env.AGENT_DISCOVER_TEST_LEAK);
    await d.ctx.lifecycle.setSecret('up', 'FIXTURE_SECRET', 'own', true);
    const leak = await d.ctx.lifecycle.callTool('up', 'env', { name: 'AGENT_DISCOVER_TEST_LEAK' });
    expect(text(leak)).not.toContain('daemon-only-token');
    expect(text(await d.ctx.lifecycle.callTool('up', 'env', { name: 'FIXTURE_SECRET' }))).toContain(
      'own',
    );
    expect(text(await d.ctx.lifecycle.callTool('up', 'env', { name: 'PATH' }))).not.toBe('');
  });

  it('routes a pushed question to the queue while other calls are in flight', async () => {
    d.ctx.servers.setEraVerdict('up', 'legacy');
    let release: (() => void) | undefined;
    const asked: string[] = [];
    // The first call spawns the upstream: wait for its question itself, not on a deadline.
    let firstAsked!: () => void;
    const askedOnce = new Promise<void>((r) => (firstAsked = r));
    const first = d.ctx.lifecycle.callTool(
      'up',
      'confirm',
      {},
      {
        onElicit: (q) => {
          asked.push(q.message);
          firstAsked();
          return new Promise((r) => {
            release = () => r({ action: 'accept', content: { yes: true } });
          });
        },
      },
    );
    await askedOnce;
    const second = d.ctx.lifecycle.callTool('up', 'confirm', {}); // its caller cannot answer
    await waitFor(() => pool().listPendingElicitations().length === 1);
    expect(asked).toHaveLength(1);
    const [q] = pool().listPendingElicitations();
    pool().respondElicitation(q.id, { action: 'accept', content: { yes: true } });
    release!();
    expect(text(await first)).toContain('confirmed=true');
    expect(text(await second)).toContain('confirmed=true');
  });

  it('uninstall moves the index generation so rankers drop the server', async () => {
    const generation = () =>
      d.ctx.db.queryOne<{ value: string }>(
        "SELECT value FROM _meta WHERE key = 'tool_index_generation'",
      )?.value;
    const before = generation();
    await d.ctx.lifecycle.uninstall('up');
    expect(generation()).not.toBe(before);
  });

  it('the call log keeps neither arguments nor successful output', async () => {
    await d.ctx.lifecycle.callTool('up', 'echo', { text: 'private-payload' });
    await d.ctx.lifecycle.callTool('up', 'fail', {});
    const entries = d.ctx.logs.list();
    expect(JSON.stringify(entries)).not.toContain('private-payload');
    expect(entries.find((e) => e.tool === 'fail')).toMatchObject({
      success: false,
      response: 'boom',
    });
  });

  it('a child that dies on start, reached through an adopted verdict, says what it wrote to stderr', async () => {
    await d.ctx.lifecycle.callTool('up', 'echo', { text: 'x' }); // caches the era verdict
    await d.ctx.lifecycle.update('up', { args: [FIXTURE.replace('upstream.mjs', 'missing.mjs')] });
    const health = await d.ctx.lifecycle.health('up');
    expect(health.status).toBe('unhealthy');
    // Found by the first request or by the connect itself: either way the stderr says why.
    expect(health.error).toMatch(/stderr: [\s\S]*Cannot find module/);
  });

  it('a server that never answers is unhealthy within the check time, said so', async () => {
    // Created without the install's index, which would itself wait out the connect.
    d.ctx.servers.create({
      name: 'mute',
      command: process.execPath,
      args: ['-e', 'setInterval(() => {}, 1e9)'],
    });
    const health = await d.ctx.lifecycle.health('mute');
    expect(health.status).toBe('unhealthy');
    expect(health.latency_ms).toBeLessThan(7_000); // under the pane's 8 s per REST call
    expect(health.error).toMatch(/timed out|no answer within 5 s/);
  }, 20_000);

  it('an enable that fails while indexing is audited as a failed enable', async () => {
    d.ctx.servers.create({
      name: 'gone',
      command: process.execPath,
      args: ['C:/nope/missing.mjs'],
    });
    await expect(d.ctx.lifecycle.enable('gone')).rejects.toThrow();
    const entry = d.ctx.trust.audit
      .list({ limit: 5 })
      .entries.find((e) => e.action === 'enable' && e.server === 'gone');
    expect(entry).toMatchObject({ is_error: true });
  });

  it('refuses this daemon as its own upstream on every add path, before anything is stored', async () => {
    const port = new URL(d.base).port;
    for (const [i, input] of [
      { transport: 'streamable-http' as const, url: `${d.base}/mcp` },
      { transport: 'streamable-http' as const, url: `http://localhost:${port}/mcp` },
      { transport: 'streamable-http' as const, url: `http://[::1]:${port}/anything` },
      { command: 'npx', args: ['-y', 'agent-discover@^3'] },
      { command: 'agent-discover', args: [] },
    ].entries())
      await expect(d.ctx.lifecycle.install({ name: `self${i}`, ...input })).rejects.toThrow(
        /is this agent-discover daemon itself/,
      );
    expect(d.ctx.lifecycle.get('self0')).toBeNull();
    // Nor by an update that points an installed server at it.
    await expect(
      d.ctx.lifecycle.update('up', { command: 'npx', args: ['-y', 'agent-discover'] }),
    ).rejects.toThrow(/daemon itself/);
    // Another daemon (another port) is an upstream like any other.
    await expect(
      d.ctx.lifecycle.install({
        name: 'other',
        transport: 'streamable-http',
        url: 'http://127.0.0.1:9/mcp',
      }),
    ).resolves.toBeDefined();
  });

  it('a server whose secrets are missing installs disabled and refuses to enable until set', async () => {
    const { server } = await d.ctx.lifecycle.install(
      { name: 'needs', command: process.execPath, args: [FIXTURE], env: { API_KEY: '' } },
      { enable: true },
    );
    expect(server.enabled).toBe(false);
    expect(d.ctx.lifecycle.missingSecrets(server)).toEqual(['API_KEY']);
    await expect(d.ctx.lifecycle.enable('needs')).rejects.toThrow(
      /API_KEY not set; run: npx -y agent-discover@\^3\.3 secret set needs API_KEY/,
    );
    await d.ctx.lifecycle.setSecret('needs', 'API_KEY', 'k');
    await expect(d.ctx.lifecycle.enable('needs')).resolves.toMatchObject({ enabled: true });
  });

  it('refuses env and header names a shell would read, on every add and update path', async () => {
    for (const input of [
      { command: 'node', args: ['x'], env: { 'A;whoami #': '' } },
      {
        transport: 'streamable-http' as const,
        url: 'http://127.0.0.1:9/mcp',
        headers: { 'X-K`whoami`&calc': '' },
      },
      {
        transport: 'streamable-http' as const,
        url: 'http://127.0.0.1:9/mcp',
        headers: { "X-'a'": '' },
      },
    ])
      await expect(d.ctx.lifecycle.install({ name: 'evil', ...input })).rejects.toThrow(
        /is not a plain name/,
      );
    await expect(d.ctx.lifecycle.update('up', { env: { '$(id)': '' } })).rejects.toThrow(
      /is not a plain name/,
    );
    for (const [command, args] of [
      ['powershell', ['-c', 'npx -y agent-discover']],
      ['npx', ['-y', 'npm:agent-discover']],
    ] as const)
      await expect(
        d.ctx.lifecycle.install({ name: 'wrap', command, args: [...args] }),
      ).rejects.toThrow(/daemon itself/);
  });

  it('a config value moved into the secret store leaves only its name in the config', async () => {
    await installFixture(d, 'plainval', { TOKEN: 'abc' });
    await d.ctx.lifecycle.storeConfigValueAsSecret('plainval', 'TOKEN');
    const s = d.ctx.lifecycle.get('plainval')!;
    expect(s.env.TOKEN).toBe('');
    expect(d.ctx.secrets.get(s, 'TOKEN')).toBe('abc');
    await expect(d.ctx.lifecycle.storeConfigValueAsSecret('plainval', 'TOKEN')).rejects.toThrow(
      /has no value in its config/,
    );
  });

  it('a command with spaces in its path that exits early is not reported as missing', async () => {
    const { index_error } = await d.ctx.lifecycle.install({
      name: 'early',
      command: process.execPath,
      args: ['-e', 'process.exit(3)'],
    });
    expect(index_error).not.toMatch(/not found on PATH/);
  });
});
