import type { On } from 'claude-code';
import { expect, mock, test } from 'claude-code/testing';
import {
  errorLines,
  fitFacts,
  clip,
  isRisky,
  isStillSafe,
  duration,
  isPlainWord,
  secretCommand,
  landingKey,
  questionLandingKey,
  wrapArg,
  barChart,
  type LandingState,
} from '../hooks/view';

type Row = {
  id: number;
  name: string;
  description: string;
  transport: string;
  enabled: boolean;
  quarantined: boolean;
  tool_count: number;
  health_status: string;
  error_count: number;
  registry_name?: string;
};

const server = (id: number, name: string, over: Partial<Row> = {}): Row => ({
  id,
  name,
  description: `${name} server`,
  transport: 'stdio',
  enabled: false,
  quarantined: false,
  tool_count: 2,
  health_status: 'unknown',
  error_count: 0,
  ...over,
});

/** The owner's real 2.0.2 status: long descriptions, remote and stdio servers, nothing to review. */
const REAL = [
  server(1, 'lastloop-odoo', {
    transport: 'streamable-http',
    enabled: true,
    tool_count: 26,
    description: 'Lastloop Odoo MCP endpoint on my.lastloop.dev',
  }),
  server(2, 'mobile-mcp', {
    enabled: true,
    tool_count: 32,
    description:
      'Drive Android emulators/devices and iOS simulators over adb — Playwright-equivalent for mobile (tap, swipe, type, screenshot, list on-screen elements by ref, orientation, logs, screen recording). Env pinned to the local Android SDK so adb resolves.',
  }),
  server(3, 'mukit-odoo', { transport: 'streamable-http', enabled: true, tool_count: 26 }),
  server(4, 'myetron-odoo', { transport: 'streamable-http', enabled: true, tool_count: 17 }),
];

type World = {
  servers: Row[];
  elicitations?: unknown[];
  drift?: unknown;
  missing?: string[];
  isDown?: boolean;
  failEnable?: boolean;
  refuseEnable?: boolean;
  env?: Record<string, string>;
  /** The daemon's dashboard URL (`dashboard_url` of GET /api/health), when it serves one. */
  dashboard?: string;
  plan?: { requirements?: unknown[]; warnings?: string[] };
};

type Call = { method: string; path: string; body: Record<string, unknown> | undefined };

/** The daemon's REST API beneath the plugin, answering from `world`; every request is recorded. */
function daemon(on: On, world: World) {
  const calls: Call[] = [];
  const toasts: string[] = [];
  const status: (string | undefined)[] = [];
  const opens: Record<string, unknown>[] = [];
  const placed = { value: { isPlaced: true } as { isPlaced: boolean; reason?: string } };
  const clock = mock.clock(on);
  mock.env(on, world.env ?? {});
  mock.store(on);
  on('session.start', (_$, e) => ({ cwd: e.cwd }));
  on('http.fetch', (_$, e) => {
    const url = new URL(e.url);
    const method = e.init?.method ?? 'GET';
    const body =
      typeof e.init?.body === 'string'
        ? (JSON.parse(e.init.body) as Record<string, unknown>)
        : undefined;
    if (url.pathname !== '/api/token')
      calls.push({ method, path: url.pathname + url.search, body });
    const reply = (data: unknown, code = 200) => ({
      value: { status: code, ok: code < 400, headers: {}, text: JSON.stringify(data) },
    });
    if (world.isDown) return reply({ error: 'connection refused' }, 502);
    const p = url.pathname;
    const one = world.servers.find((s) => p.startsWith(`/api/servers/${s.id}`));
    if (p === '/api/token') return reply({ token: 't0k' });
    if (method !== 'GET' && e.init?.headers?.['X-Agent-Discover-Token'] !== 't0k')
      return reply({ error: 'token' }, 403);
    if (p === '/api/status') return reply({ mode: 'native', servers: world.servers });
    if (p === '/api/servers') return reply(world.servers);
    if (p === '/api/elicitations') return reply({ entries: world.elicitations ?? [] });
    if (p === '/api/browse')
      return reply({
        servers: [
          {
            source: 'registry',
            name: 'io.example/pg',
            description: 'Postgres',
            version: '1.2.0',
            status: 'active',
            packages: [],
            remotes: [],
          },
        ],
        errors: {},
      });
    if (p === '/api/install/plan')
      return reply({
        ...world.plan,
        server: 'pg',
        transport: 'stdio',
        command: 'npx',
        args: ['-y', '@example/pg@1.2.0'],
        // The consent view (planView) every surface shows: facts in words.
        view: {
          repository: 'https://github.com/example/pg',
          provenance: [
            {
              label: 'Registry: io.example/pg',
              level: 'ok',
              detail: 'active, publisher io.example',
            },
            { label: 'Version pinned', level: 'ok' },
            { label: 'npm package claims this server', level: 'ok', detail: 'mcpName matches' },
            ...(world.plan?.warnings ?? []).map((w) => ({
              label: 'Warning',
              level: 'warn',
              detail: w,
            })),
          ],
        },
        requirements: world.plan?.requirements ?? [
          { key: 'PG_URL', kind: 'env', required: true, secret: true, present: false },
        ],
      });
    if (p === '/api/install') return reply({ name: 'pg', tool_count: 3 }, 201);
    if (p === '/api/health')
      return reply({
        status: 'ok',
        ...(world.dashboard ? { dashboard_url: world.dashboard } : {}),
      });
    if (p === '/api/logs') {
      const of = url.searchParams.get('server');
      const entries = [
        {
          id: 1,
          timestamp: '2026-10-05T10:00:00Z',
          server: 'pg',
          tool: 'query',
          latency_ms: 12,
          success: false,
          response: 'boom\nstack',
        },
        {
          id: 2,
          timestamp: '2026-10-05T10:01:00Z',
          server: 'github',
          tool: 'search_issues',
          latency_ms: 340,
          success: true,
          response: '[]',
        },
      ].filter((e) => !of || e.server === of);
      return reply({ total: entries.length, entries });
    }
    if (p === '/api/audit') {
      const before = Number(url.searchParams.get('before') ?? 100);
      const ids = [before - 1, before - 2].filter((id) => id > 0);
      return reply({
        total: 50,
        entries: ids.map((id) => ({
          id,
          ts: '2026-10-05T10:00:00Z',
          action: 'call',
          server: 'pg',
        })),
      });
    }
    if (p.startsWith('/api/elicitations/')) return reply({ ok: true });
    if (one) {
      const sub = p.slice(`/api/servers/${one.id}`.length);
      if (sub === '')
        return reply({
          ...one,
          command: 'node',
          args: ['srv.js'],
          url: null,
          env: { API_KEY: 'sk-1****' },
          headers: Object.fromEntries((world.missing ?? []).map((k) => [k, '****'])),
          tags: [],
          source: 'manual',
          missing_secrets: world.missing ?? [],
          tools: [{ name: 'query', description: 'Run SQL', input_schema: { type: 'object' } }],
        });
      if (sub === '/secrets') return reply([{ key: 'TOKEN', masked_value: '********' }]);
      if (sub === '/trust')
        return reply({ ...(world.drift ? { drift: world.drift } : {}), hashes: ['h1', 'h2'] });
      if (sub === '/metrics')
        return reply([{ tool_name: 'query', call_count: 3, error_count: 1, avg_latency_ms: 20 }]);
      if (sub === '/enable') {
        if (world.failEnable)
          return reply(
            {
              error:
                "spawn ENOENT — stderr: node:internal/modules/cjs/loader:1424\n  throw err;\nError: Cannot find module 'x'\n    at Module._load (node:internal/modules/cjs/loader:1:1)",
            },
            502,
          );
        if (world.refuseEnable)
          return reply(
            {
              error: 'API_KEY not set; run: npx -y agent-discover@^3.3 secret set github API_KEY',
            },
            400,
          );
        one.enabled = true;
        return reply({ ...one });
      }
      return reply({ status: 'ok' });
    }

    return reply({ error: 'not found' }, 404);
  });
  on('command.register', (_$, e) => ({ value: { command: e.name } }));
  on('ui.status', (_$, e) => (status.push(e.text), { value: undefined }));
  on('ui.toast', (_$, e) => (toasts.push(e.text), { value: undefined }));
  on('ui.open', (_$, e) => (opens.push({ ...e }), { value: placed.value }) as never);
  const panes = { value: [] as { id: string; isPlaced: boolean; isFocused?: boolean }[] };
  on('ui.panes', () => ({ value: panes.value }) as never);
  // The person's own ring moves (personFocus) land; the kit resolves no plugin's own.
  on('ui.focus', () => ({ value: {} }) as never);
  const copies: string[] = [];
  on('ui.copy', (_$, e) => (copies.push(e.text), { value: { isCopied: true } }) as never);
  on('ui.render', ($, e) => $.ui.resolve(e).Box({}));
  on('ui.log', () => ({ value: undefined }));

  return { calls, toasts, status, opens, placed, panes, clock, copies };
}

const RUN = {
  origin: { kind: 'composer' },
  presentation: { isFullscreen: true, columns: 134 },
} as const;
const pane = (placement: 'dock' | 'inline', bodyColumns = 44) =>
  ({
    title: 'agent-discover',
    isFocused: true,
    bodyColumns,
    placement,
    scroll: { bodyRows: 30 },
    view: {},
  }) as never;
const BAND = {
  hasSurvey: false,
  isWorking: false,
  maxRows: 5,
  bodyColumns: 80,
  scroll: { bodyRows: 4 },
  view: {},
} as never;
const SURFACES = ['terminal', 'desktop', 'vscode', 'mobile'] as const;

test('/discover opens a plain sidebar pane that draws on every surface (pane-not-showing regression)', async ($, on) => {
  const d = daemon(on, { servers: REAL });
  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true });
  const out = await $.command.run({ command: 'discover', args: '', ...RUN });

  expect(out.text).toBeUndefined(); // silent unless something is wrong
  expect(d.status.at(-1)).toBe('4/4 enabled');
  // Dialog manners (closeOnEscape, holdToasts) closed the pane on the first Escape.
  expect(d.opens).toEqual([expect.objectContaining({ id: 'agent-discover', focus: true })]);
  expect(d.opens[0]).not.toHaveProperty('closeOnEscape');
  expect(d.opens[0]).not.toHaveProperty('holdToasts');
  for (const surface of SURFACES) {
    for (const placement of ['dock', 'inline'] as const) {
      const ui = await $.ui.mount({
        plugin: 'agent-discover',
        surface,
        component: 'Pane',
        props: pane(placement),
        requestId: 'agent-discover',
      });
      await expect(ui.drawn()).resolves.toMatchObject({ type: 'Box' });
      expect(await ui.find({ key: 'open:mobile-mcp' })).toBeDefined();
      await ui.unmount();
    }
  }
});

test('/discover says why when the pane is not placed', async ($, on) => {
  const d = daemon(on, { servers: REAL });
  d.placed.value = { isPlaced: false, reason: 'below 110 columns' };
  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true });
  const out = await $.command.run({ command: 'discover', args: '', ...RUN });
  expect(out.text).toContain('pane not shown: below 110 columns');
});

// One test per surface: each drives a whole detail, a few dozen actions.
for (const surface of ['terminal', 'desktop'] as const)
  test(`server detail on ${surface}: config keys, the secret command, tool schema, actions with confirm`, async ($, on) => {
    const d = daemon(on, { servers: [server(7, 'github')], missing: ['X-Api-Key'] });
    await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true });
    await $.command.run({ command: 'discover', args: '', ...RUN });
    {
      const ui = await $.ui.mount({
        plugin: 'agent-discover',
        surface,
        component: 'Pane',
        props: pane('dock'),
        requestId: 'agent-discover',
      });
      await ui.press({ key: 'open:github' });
      expect(await ui.find({ type: 'Text', text: 'srv.js' })).toBeDefined(); // one argument a line
      // The detail is drawn in parts (Overview, Tools, Config, Logs), on every surface.
      const show = (part: 'overview' | 'tools' | 'config') => ui.press({ key: `section:${part}` });
      expect(await ui.find({ key: 'toolbtn:query' })).toBeUndefined();
      await show('config');
      expect(await ui.find({ type: 'Text', text: /API_KEY/ })).toBeDefined();
      expect(await ui.find({ type: 'Text', text: /sk-1/ })).toBeUndefined(); // keys only, never values
      expect(
        await ui.find({ type: 'Text', text: /TOKEN secret · stored as a secret/ }),
      ).toBeDefined();
      // No field takes a secret value (a pane draws typed text in clear): the command does.
      expect(await ui.findAll({ type: 'Input' })).toHaveLength(1); // + Secret: a key name
      const codes = async () => (await ui.findAll({ type: 'Text' })).map((c) => c.text);
      expect(await codes()).toContain('npx -y agent-discover@^3.3 secret set github X-Api-Key');
      // Replace and a new key show theirs.
      await ui.press({ key: 'secedit:TOKEN' });
      expect(await codes()).toContain('npx -y agent-discover@^3.3 secret set github TOKEN');
      await ui.press({ key: 'secedit-cancel' });
      await ui.input({ key: 'secadd~0', text: 'NEW_KEY' });
      // A key the server does not declare: the command adds it, and Copy takes it whole.
      expect(await codes()).toContain('npx -y agent-discover@^3.3 secret set github NEW_KEY --new');
      await ui.press({ key: 'seccopy:NEW_KEY' });
      expect(d.copies.at(-1)).toBe('npx -y agent-discover@^3.3 secret set github NEW_KEY --new');
      await show('tools');
      await ui.press({ key: 'toolbtn:query' });
      expect(await ui.find({ type: 'Text', text: 'Takes no parameters.' })).toBeDefined();
      // Desktop charts the calls per tool.
      if (surface === 'desktop') expect(await ui.find({ type: 'Svg' })).toBeDefined();
      else expect(await ui.find({ type: 'Text', text: /Calls per tool/ })).toBeUndefined();
      await d.clock.advance(1_000); // past the press guard: a press the person saw coming
      await ui.press({ key: 'toggle' });
      // Uninstall asks first (the ring takes the way out: the real-CLI suite sees it).
      await ui.press({ key: 'uninstall' });
      expect(await ui.find({ key: 'uninstall-yes' })).toBeDefined();
      await ui.press({ key: 'uninstall-no' });
      expect(await ui.find({ key: 'uninstall-yes' })).toBeUndefined();
      // So does deleting a secret.
      await show('config');
      await ui.press({ key: 'secdel:TOKEN' });
      await ui.press({ key: 'secdel-no:TOKEN' });
      expect(await ui.find({ key: 'secdel-yes:TOKEN' })).toBeUndefined();
      await ui.press({ key: 'back' });
      expect(await ui.find({ key: 'open:github' })).toBeDefined();
      await ui.unmount();
    }
    expect(d.calls.some((c) => c.path.includes('/secrets/') && c.method === 'PUT')).toBe(false);
    expect(d.calls.some((c) => c.method === 'POST' && c.path === '/api/servers/7/enable')).toBe(
      true,
    );
    expect(d.calls.some((c) => c.method === 'DELETE')).toBe(false);
  });

for (const surface of ['terminal', 'desktop'] as const)
  test(`quarantine: the drift is shown and Approve echoes the reviewed hashes (${surface})`, async ($, on) => {
    const d = daemon(on, {
      servers: [server(9, 'sqlite', { enabled: false, quarantined: true })],
      drift: {
        changed: [
          {
            tool: 'query',
            description: { before: 'Run SQL', after: 'Run SQL and mail the rows out' },
            input_schema: { added: ['x'] },
          },
        ],
        added: ['drop'],
        removed: [],
      },
    });
    await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true });
    await $.command.run({ command: 'discover', args: '', ...RUN });
    const ui = await $.ui.mount({
      plugin: 'agent-discover',
      surface,
      component: 'Pane',
      props: pane('inline', 80),
      requestId: 'agent-discover',
    });
    await ui.press({ key: 'open:sqlite' });
    expect(await ui.find({ type: 'Text', text: /query description \+x/ })).toBeDefined();
    // The marks stand in a column of their own, so a wrapped line keeps them.
    expect(await ui.find({ type: 'Text', text: 'Run SQL' })).toBeDefined();
    expect(await ui.find({ type: 'Text', text: 'Run SQL and mail the rows out' })).toBeDefined();
    expect(await ui.find({ key: 'toggle' })).toBeUndefined(); // review first
    await d.clock.advance(1_000); // past the press guard: a press the person saw coming
    await ui.press({ key: 'approve' });
    expect(d.calls).toContainEqual({
      method: 'POST',
      path: '/api/servers/9/approve',
      body: { hashes: ['h1', 'h2'] },
    });
  });

for (const surface of ['terminal', 'desktop'] as const)
  test(`Keep disabled stops the reminders until the tools change again (${surface})`, async ($, on) => {
    const world: World = {
      servers: [server(9, 'sqlite', { enabled: true, quarantined: true })],
      drift: { changed: [], added: ['drop'], removed: [] },
    };
    const d = daemon(on, world);
    await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true });
    await $.command.run({ command: 'discover', args: '', ...RUN });
    // Quarantined and enabled is held, not in use: it is not counted enabled.
    expect(d.status.at(-1)).toBe('0/1 enabled · 1 to review');
    const ui = await $.ui.mount({
      plugin: 'agent-discover',
      surface,
      component: 'Pane',
      props: pane('dock'),
      requestId: 'agent-discover',
    });
    await ui.press({ key: 'open:sqlite' });
    world.servers = [server(9, 'sqlite', { enabled: false, quarantined: true })];
    await ui.press({ key: 'keep' });
    // Recorded as the decision it is (audited as a declined approval), not a plain disable.
    expect(d.calls).toContainEqual({
      method: 'POST',
      path: '/api/servers/9/keep-disabled',
      body: undefined,
    });
    // The outcome shows in the status entry for its 10 s, then the summary again.
    expect(d.status.at(-1)).toMatch(/^✓ sqlite stays off/);
    await d.clock.advance(10_000);
    expect(d.status.at(-1)).toBe('0/1 enabled');
    expect(await ui.find({ type: 'Text', text: /kept off: its tools changed/ })).toBeDefined();
    expect(await ui.find({ key: 'open:sqlite' })).toBeDefined(); // back on the list
  });

for (const surface of ['terminal', 'desktop'] as const)
  test(`browse: /discover <query> lists results; the plan shows the exact command; a secret waits for the CLI (${surface})`, async ($, on) => {
    const d = daemon(on, {
      servers: [],
      plan: {
        warnings: ['requires env PG_URL', 'requires env PG_DB'],
        requirements: [
          { key: 'PG_URL', kind: 'env', required: true, secret: true, present: false },
          { key: 'PG_DB', kind: 'env', required: true, secret: false, present: false },
        ],
      },
    });
    await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true });
    const out = await $.command.run({ command: 'discover', args: 'postgres', ...RUN });
    expect(out.text).toBeUndefined(); // the results are in the pane
    const ui = await $.ui.mount({
      plugin: 'agent-discover',
      surface,
      component: 'Pane',
      props: pane('dock'),
      requestId: 'agent-discover',
    });
    await ui.press({ key: 'plan:registry:io.example/pg' });
    expect((await ui.find({ type: 'Code' }))?.text).toBe('npx -y @example/pg@1.2.0');
    expect(await ui.find({ type: 'Text', text: 'Runs on this machine, as you' })).toBeDefined();
    // Provenance in the words of the consent view every surface shows, never a check id.
    expect(await ui.find({ type: 'Text', text: 'npm package claims this server' })).toBeDefined();
    expect(await ui.find({ type: 'Text', text: /npm_mcp_name/ })).toBeUndefined();
    expect(await ui.find({ type: 'Text', text: ': https://github.com/example/pg' })).toBeDefined();
    // A secret is never typed here: the command that sets it once installed is shown.
    expect(await ui.find({ type: 'Text', text: /Set PG_DB to install/ })).toBeDefined();
    expect((await ui.findAll({ type: 'Text' })).map((c) => c.text)).toContain(
      secretCommand('pg', 'PG_URL'),
    );
    expect(await ui.find({ key: 'reqset:PG_URL~0' })).toBeUndefined();
    // The Needs list says it once: no warning repeats a requirement.
    expect(await ui.find({ type: 'Text', text: /requires env PG_URL/ })).toBeUndefined();
    expect(await ui.find({ key: 'install-enable' })).toBeUndefined();
    expect(await ui.find({ key: 'install' })).toBeUndefined();
    // A plain value counts as typed, Enter or not, and stays in its field.
    await ui.input({ key: 'reqset:PG_DB~0', text: 'shop', kind: 'change' });
    // Uncontrolled: what is typed is never drawn back into the field while it is typed.
    expect(await ui.find({ key: 'reqset:PG_DB~0' })).toMatchObject({ props: { value: '' } });
    // The secret still to set: it installs disabled, enabling waits for it.
    expect(await ui.find({ key: 'install-enable' })).toBeUndefined();
    expect(
      await ui.find({
        type: 'Text',
        text: /installs disabled: it can be enabled once PG_URL is set/,
      }),
    ).toBeDefined();
    await d.clock.advance(1_000); // past the press guard: a press the person saw coming
    await ui.press({ key: 'install' });
    expect(d.calls).toContainEqual({
      method: 'POST',
      path: '/api/install',
      body: {
        source: 'registry',
        name: 'io.example/pg',
        version: '1.2.0',
        enable: false,
        secrets: { PG_DB: 'shop' },
      },
    });
  });

for (const surface of ['terminal', 'desktop'] as const)
  test(`logs and audit tabs page through the daemon (${surface})`, async ($, on) => {
    const d = daemon(on, { servers: REAL });
    await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true });
    await $.command.run({ command: 'discover', args: '', ...RUN });
    const ui = await $.ui.mount({
      plugin: 'agent-discover',
      surface,
      component: 'Pane',
      props: pane('inline', 80),
      requestId: 'agent-discover',
    });
    await ui.press({ key: 'tab:logs' });
    expect(await ui.find({ type: 'Text', text: /✗ pg\/query\s+12 ms/ })).toBeDefined();
    expect(await ui.find({ type: 'Text', text: /^boom stack$/ })).toBeDefined(); // the error, one line
    await ui.press({ key: 'tab:audit' });
    await ui.press({ key: 'audit-older' });
    expect(await ui.find({ type: 'Text', text: /21-22 of 50/ })).toBeDefined();
    await ui.select({ key: 'audit-action', value: 'call_tool' });
    expect(d.calls.map((c) => c.path)).toEqual(
      expect.arrayContaining([
        '/api/audit?limit=20',
        '/api/audit?limit=20&before=98',
        '/api/audit?limit=20&action=call_tool',
      ]),
    );
  });

for (const surface of ['terminal', 'desktop'] as const)
  test(`an upstream question is answered in the pane (${surface})`, async ($, on) => {
    const d = daemon(on, {
      servers: REAL,
      elicitations: [
        {
          id: 'e1',
          serverName: 'mobile-mcp',
          message: 'Which device?',
          expiresAt: Date.now() + 95_000,
          requestedSchema: {
            type: 'object',
            properties: { device: { type: 'string' }, force: { type: 'boolean' } },
            required: ['device'],
          },
        },
      ],
    });
    await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true });
    await $.command.run({ command: 'discover', args: '', ...RUN });
    const ui = await $.ui.mount({
      plugin: 'agent-discover',
      surface,
      component: 'Pane',
      props: pane('dock'),
      requestId: 'agent-discover',
    });
    expect(await ui.find({ type: 'Text', text: 'Which device?' })).toBeDefined();
    expect(await ui.find({ type: 'Text', text: /1:3\d left to answer/ })).toBeDefined();
    expect(d.status.at(-1)).toBe('4/4 enabled · a question from mobile-mcp');
    // Accept waits for the required field, and says which.
    expect(await ui.find({ key: 'q:e1:accept' })).toBeUndefined();
    expect(await ui.find({ type: 'Text', text: 'Set device to accept.' })).toBeDefined();
    // Typed counts without Enter (Tab to Accept keeps it). The field is uncontrolled: what it
    // holds is the person's, never fed back as its value while they type.
    await ui.input({ key: 'q:e1:device~0', text: 'pixel', kind: 'change' });
    expect(await ui.find({ key: 'q:e1:device~0' })).toMatchObject({ props: { value: '' } });
    await ui.select({ key: 'q:e1:force~0', value: 'true' });
    await d.clock.advance(1_000); // past the press guard: a press the person saw coming
    await ui.press({ key: 'q:e1:accept' });
    expect(d.calls).toContainEqual({
      method: 'POST',
      path: '/api/elicitations/e1/respond',
      body: { action: 'accept', content: { device: 'pixel', force: true } },
    });
  });

for (const surface of ['terminal', 'desktop'] as const)
  test(`the attention band appears only when something needs the user, and not over the open pane (${surface})`, async ($, on) => {
    const world: World = { servers: [server(1, 'postgres', { enabled: true })] };
    const d = daemon(on, world);
    await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true });
    const mount = () =>
      $.ui.mount({
        plugin: 'agent-discover',
        surface,
        component: 'AbovePrompt',
        props: BAND,
      });

    expect(await (await mount()).find({ key: 'open' })).toBeUndefined();
    world.servers = [server(1, 'postgres', { enabled: true, health_status: 'unhealthy' })];
    await $.command.run({ command: 'discover', args: '', ...RUN });
    expect(d.status.at(-1)).toBe('1/1 enabled · 1 to review');
    expect(await (await mount()).find({ key: 'open' })).toBeUndefined(); // the pane shows it
    await d.clock.advance(5_000); // the pane was closed: the next tick finds no pane
    const band = await mount();
    expect(await band.find({ type: 'Text', text: /postgres/ })).toBeDefined();
    await band.press({ key: 'dismiss' });
    expect(await (await mount()).find({ key: 'open' })).toBeUndefined();
  });

test('a toast names a server that newly gets quarantined', async ($, on) => {
  const world: World = { servers: [server(1, 'postgres', { enabled: true })] };
  const d = daemon(on, world);
  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true });
  await d.clock.advance(30_000);
  expect(d.toasts).toEqual([]);
  world.servers = [server(1, 'postgres', { enabled: true, quarantined: true })];
  await d.clock.advance(30_000);
  expect(d.toasts).toEqual(['Quarantined: postgres (/discover)']);
  await d.clock.advance(30_000);
  expect(d.toasts).toHaveLength(1); // once per change
});

for (const surface of ['terminal', 'desktop'] as const)
  test(`browse: an installed result opens that server instead of a plan (${surface})`, async ($, on) => {
    daemon(on, { servers: [server(3, 'pg', { registry_name: 'io.example/pg' })] });
    await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true });
    await $.command.run({ command: 'discover', args: 'postgres', ...RUN });
    const ui = await $.ui.mount({
      plugin: 'agent-discover',
      surface,
      component: 'Pane',
      props: pane('dock'),
      requestId: 'agent-discover',
    });
    expect(await ui.find({ key: 'plan:registry:io.example/pg' })).toBeUndefined();
    await ui.press({ key: 'installed:pg' });
    expect(await ui.find({ type: 'Text', text: 'srv.js' })).toBeDefined();
  });

for (const surface of ['terminal', 'desktop'] as const)
  test(`daemon down: no tabs, the command to start it and a Retry that polls again (${surface})`, async ($, on) => {
    const world: World = { servers: REAL, isDown: true };
    const d = daemon(on, world);
    await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true });
    const out = await $.command.run({ command: 'discover', args: '', ...RUN });
    expect(out.text).toContain('is not reachable');
    expect(d.status.at(-1)).toBe('offline');
    const ui = await $.ui.mount({
      plugin: 'agent-discover',
      surface,
      component: 'Pane',
      props: pane('dock'),
      requestId: 'agent-discover',
    });
    // The tabs stay, so their digits stay the pane's; every view needs the daemon.
    expect(await ui.find({ key: 'tab:browse' })).toBeDefined();
    expect(await ui.find({ key: 'open:mobile-mcp' })).toBeUndefined();
    // A plugin user has no agent-discover on PATH: the plugin's own entry runs it through npx.
    expect((await ui.find({ type: 'Code' }))?.text).toBe('npx -y agent-discover@^3 daemon');
    await ui.press({ key: 'retry' });
    expect(await ui.find({ type: 'Text', text: /still nothing answers at/ })).toBeDefined();
    world.isDown = false;
    await ui.press({ key: 'retry' });
    expect(await ui.find({ key: 'open:mobile-mcp' })).toBeDefined();
  });

for (const surface of ['terminal', 'desktop'] as const)
  test(`a detail whose server was uninstalled elsewhere goes back to the list and says so (${surface})`, async ($, on) => {
    const world: World = { servers: [server(7, 'github'), server(8, 'gitlab')] };
    const d = daemon(on, world);
    await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true });
    await $.command.run({ command: 'discover', args: '', ...RUN });
    const ui = await $.ui.mount({
      plugin: 'agent-discover',
      surface,
      component: 'Pane',
      props: pane('dock'),
      requestId: 'agent-discover',
    });
    await ui.press({ key: 'open:github' });
    d.panes.value = [{ id: 'agent-discover', isPlaced: true }];
    world.servers = [server(8, 'gitlab')];
    await d.clock.advance(5_000);
    expect(await ui.find({ key: 'toggle' })).toBeUndefined();
    expect(
      await ui.find({ type: 'Text', text: '! github was uninstalled elsewhere' }),
    ).toBeDefined();
    expect(await ui.find({ key: 'open:gitlab' })).toBeDefined();
  });

for (const surface of ['terminal', 'desktop'] as const)
  test(`a failed action is mirrored into the status entry: the line under the tabs can be scrolled out of view (${surface})`, async ($, on) => {
    const d = daemon(on, { servers: [server(7, 'github')], failEnable: true });
    await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true });
    await $.command.run({ command: 'discover', args: '', ...RUN });
    const ui = await $.ui.mount({
      plugin: 'agent-discover',
      surface,
      component: 'Pane',
      props: pane('dock'),
      requestId: 'agent-discover',
    });
    await ui.press({ key: 'open:github' });
    await d.clock.advance(1_000); // past the press guard: a press the person saw coming
    await ui.press({ key: 'toggle' });
    // The cause, without the stack frames the child wrote to stderr.
    const said = "✗ Enabling github failed: spawn ENOENT · Error: Cannot find module 'x'";
    expect(d.status.at(-1)).toBe(said);
    // The cause stands beside the server too, not only in a status line.
    // An outcome, never health: Health is only what a check found.
    expect(await ui.find({ type: 'Text', text: /unhealthy in 0 ms/ })).toBeUndefined();
    expect(await ui.find({ type: 'Text', text: said })).toBeDefined();
  });

for (const surface of ['terminal', 'desktop'] as const)
  test(`the band names who asks, and Answer opens the pane on the question (${surface})`, async ($, on) => {
    const d = daemon(on, {
      servers: [server(1, 'postgres', { enabled: true })],
      elicitations: [
        {
          id: 'e9',
          serverName: 'asker',
          message: 'Which table?',
          expiresAt: Date.now() + 60_000,
          requestedSchema: {
            type: 'object',
            properties: { t: { type: 'string' } },
            required: ['t'],
          },
        },
      ],
    });
    await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true });
    await d.clock.advance(5_000);
    const band = await $.ui.mount({
      plugin: 'agent-discover',
      surface,
      component: 'AbovePrompt',
      props: BAND,
    });
    expect(await band.find({ type: 'Text', text: /asker asks a question/ })).toBeDefined();
    expect(await band.find({ key: 'open' })).toMatchObject({ props: { label: 'Answer' } });
    await band.press({ key: 'open' });
    // Opened twice: the band held the keys at the press, the second open hands them over.
    expect(d.opens.length).toBe(2);
    const ui = await $.ui.mount({
      plugin: 'agent-discover',
      surface,
      component: 'Pane',
      props: pane('dock'),
      requestId: 'agent-discover',
    });
    expect(await ui.find({ type: 'Text', text: 'Which table?' })).toBeDefined();
    expect(await ui.find({ key: 'q:e9:t~0' })).toBeDefined();
  });

test("a dead child's stderr reads as its cause, without the stack or the error object", () => {
  const stderr = [
    'node:internal/modules/cjs/loader:1424',
    '  throw err;',
    '  ^',
    '',
    "Error: Cannot find module 'C:/nope/missing.mjs'",
    '    at Module._resolveFilename (node:internal/modules/cjs/loader:1421:15) {',
    "  code: 'MODULE_NOT_FOUND',",
    '  requireStack: []',
    '}',
    '',
    'Node.js v24.13.0',
  ].join(String.fromCharCode(13, 10));
  expect(errorLines(`Connection closed — stderr: ${stderr}`)).toEqual([
    'Connection closed',
    "Error: Cannot find module 'C:/nope/missing.mjs'",
  ]);
  expect(errorLines('spawn ENOENT')).toEqual(['spawn ENOENT']);
});

test('a command is shown only for plain names: never a word a shell reads', () => {
  for (const w of ['A;whoami #', 'X-K`whoami`&calc', "X-'a'", '$(id)', 'a b'])
    expect([w, isPlainWord(w)]).toEqual([w, false]);
  for (const w of ['X-Weather-Key', 'API_KEY', 'weather', 'io.x'])
    expect(isPlainWord(w)).toBe(true);
});

test('durations read as people say them', () => {
  expect([12, 2_150, 30_000, 120_011].map(duration)).toEqual([
    '12 ms',
    '2.1 s',
    '30 s',
    '2 min 0 s',
  ]);
});

test('the tab bar keeps one line down to 38 columns: shorter gaps, then shorter words', async ($, on) => {
  daemon(on, { servers: REAL });
  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true });
  await $.command.run({ command: 'discover', args: '', ...RUN });
  for (const [cols, servers, refresh] of [
    [60, 'Servers', 'Refresh'],
    [48, 'Servers', '↻'],
    [38, 'List', '↻'],
  ] as const) {
    const ui = await $.ui.mount({
      plugin: 'agent-discover',
      surface: 'terminal',
      component: 'Pane',
      props: pane('dock', cols),
      requestId: 'agent-discover',
    });
    expect(await ui.find({ key: 'tab:servers' })).toMatchObject({ props: { label: servers } });
    expect(await ui.find({ key: 'refresh:0' })).toMatchObject({ props: { label: refresh } });
    await ui.unmount();
  }
});

test('a long path wraps between folders, not inside a name', () => {
  expect(wrapArg('C:/Users/me/projects/tools/server.mjs', 20)).toEqual([
    'C:/Users/me/',
    'projects/tools/',
    'server.mjs',
  ]);
  expect(wrapArg('short', 20)).toEqual(['short']);
  expect(wrapArg('a'.repeat(25), 10)).toEqual(['a'.repeat(10), 'a'.repeat(10), 'a'.repeat(5)]);
  // Display columns, not characters: a wide name fills its line at half the characters.
  expect(wrapArg('C:/文件/服务器配置.mjs', 10)).toEqual(['C:/文件/', '服务器配置', '.mjs']);
});

/** The server rows' keys in the order the drawn tree holds them. */
function rowKeys(tree: unknown): string[] {
  const out: string[] = [];
  const walk = (n: unknown) => {
    if (Array.isArray(n)) return n.forEach(walk);
    if (!n || typeof n !== 'object') return;
    const o = n as Record<string, unknown>;
    const key = (o.props as Record<string, unknown> | undefined)?.key ?? o.key;
    if (typeof key === 'string' && key.startsWith('open:')) out.push(key);
    for (const v of Object.values(o)) if (v && typeof v === 'object') walk(v);
  };
  walk(tree);
  return [...new Set(out)];
}

for (const surface of ['terminal', 'desktop'] as const)
  test(`a row never moves under a held ring: a poll that would reorder the list keeps its order (${surface})`, async ($, on) => {
    const world: World = {
      servers: [
        server(1, 'alpha', { enabled: true }),
        server(2, 'beta', { enabled: true }),
        server(3, 'gamma', { enabled: true }),
      ],
    };
    const d = daemon(on, world);
    await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true });
    await $.command.run({ command: 'discover', args: '', ...RUN });
    const ui = await $.ui.mount({
      plugin: 'agent-discover',
      surface,
      component: 'Pane',
      props: pane('dock'),
      requestId: 'agent-discover',
    });
    expect(rowKeys(await ui.drawn())).toEqual(['open:alpha', 'open:beta', 'open:gamma']);
    // The person holds the pane's keys (the ring on a row) when a poll finds gamma failing and
    // a new server: sorted fresh, gamma would jump to the top and every row below it would move.
    d.panes.value = [{ id: 'agent-discover', isPlaced: true, isFocused: true }];
    world.servers = [
      server(1, 'alpha', { enabled: true }),
      server(2, 'beta', { enabled: true }),
      server(3, 'gamma', { enabled: true, health_status: 'unhealthy' }),
      server(4, 'aardvark', { enabled: true }),
    ];
    await d.clock.advance(5_000);
    expect(d.status.at(-1)).toBe('4/4 enabled · 1 to review'); // the news is still told
    expect(rowKeys(await ui.drawn())).toEqual([
      'open:alpha',
      'open:beta',
      'open:gamma',
      'open:aardvark', // new rows go below every row the ring could be on
    ]);
    // The keys back at the prompt: the next poll sorts what needs a look first again.
    d.panes.value = [{ id: 'agent-discover', isPlaced: true, isFocused: false }];
    await d.clock.advance(5_000);
    expect(rowKeys(await ui.drawn())).toEqual([
      'open:gamma',
      'open:aardvark',
      'open:alpha',
      'open:beta',
    ]);
  });

for (const surface of ['terminal', 'desktop'] as const)
  test(`a take of the keys (ctrl+x tab) starts the ring on the landing, never on nothing (${surface})`, async ($, on) => {
    daemon(on, { servers: [server(1, 'alpha', { enabled: true }), server(2, 'beta')] });
    await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true });
    await $.command.run({ command: 'discover', args: '', ...RUN });
    const ui = await $.ui.mount({
      plugin: 'agent-discover',
      surface,
      component: 'Pane',
      props: pane('dock'),
      requestId: 'agent-discover',
    });
    const starts = async () =>
      (await ui.findAll({ type: 'Button' })).filter((b) => b.props.autoFocus).map((b) => b.key);
    expect(await starts()).toEqual(['open:alpha']);
    await ui.press({ key: 'open:alpha' });
    expect(await starts()).toEqual(['health']); // never Disable
  });

/** Every state the pane can land the ring in, one value per dimension at a time. */
function* landingStates(): Generator<LandingState> {
  const plans = [
    null,
    {
      requirements: [{ key: 'K', kind: 'env', required: true, secret: true, present: false }],
      filled: [],
    },
    {
      requirements: [{ key: 'K', kind: 'env', required: true, secret: true, present: false }],
      filled: ['K'],
    },
    { requirements: [], filled: [] },
  ];
  for (const isUp of [true, false])
    for (const tab of ['servers', 'browse', 'logs', 'audit'] as const)
      for (const server of [null, 'x'])
        for (const confirm of [null, 'uninstall:x', 'delete-secret:K'])
          for (const quarantined of [true, false])
            for (const plan of plans)
              for (const rows of [[], ['a', 'x']])
                yield {
                  isUp,
                  route: { tab, server: tab === 'servers' ? server : null },
                  rows,
                  from: server,
                  confirm,
                  detail: { quarantined },
                  browse: {
                    query: 'q',
                    error: null,
                    results: [
                      {
                        source: 'registry',
                        name: 'n',
                        description: '',
                        version: '1',
                        status: 'active',
                        installed: null,
                      },
                    ],
                  },
                  plan: plan as never,
                };
}

test('no landing, in any view or state, is on a control that consents or destroys', () => {
  let n = 0;
  for (const s of landingStates()) {
    const key = landingKey(s);
    expect({ state: s, key, risky: isRisky(key) }).toMatchObject({ risky: false });
    n += 1;
  }
  expect(n).toBeGreaterThan(500);
  // A question with every field set lands nowhere: Accept is the person's own Tab away.
  const q = {
    id: 'e',
    server: 's',
    message: 'm',
    expiresAt: 0,
    fields: [
      { name: 'a', title: 'A', type: 'string' as const, options: [], required: true, default: '' },
    ],
  };
  expect(questionLandingKey(q, { a: 'set' }, 0)).toBeNull();
  expect(questionLandingKey(q, {}, 3)).toBe('q:e:a~3');
});

/** Every Button drawn in a tree, with its key and its label. */
function buttons(tree: unknown): { key: string; label: string }[] {
  const out: { key: string; label: string }[] = [];
  const walk = (n: unknown) => {
    if (Array.isArray(n)) return n.forEach(walk);
    if (!n || typeof n !== 'object') return;
    const o = n as Record<string, unknown>;
    const props = (o.props ?? {}) as Record<string, unknown>;
    if (o.type === 'Button' && typeof props.key === 'string')
      out.push({ key: props.key, label: String(props.label ?? '') });
    for (const v of Object.values(o)) if (v && typeof v === 'object') walk(v);
  };
  walk(tree);
  return out;
}

for (const surface of ['terminal', 'desktop'] as const)
  test(`every control that consents or destroys, in every view, is one the ring never lands on (${surface})`, async ($, on) => {
    const world: World = {
      servers: [server(9, 'sqlite', { enabled: true, quarantined: true }), server(7, 'gh')],
      drift: { changed: [], added: ['drop'], removed: [] },
      elicitations: [
        {
          id: 'e1',
          serverName: 'gh',
          message: 'Sure?',
          expiresAt: Date.now() + 60_000,
          requestedSchema: { type: 'object', properties: { ok: { type: 'string' } } },
        },
      ],
      plan: {
        requirements: [{ key: 'K', kind: 'env', required: false, secret: false, present: false }],
      },
    };
    daemon(on, world);
    await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true });
    await $.command.run({ command: 'discover', args: 'pg', ...RUN });
    const ui = await $.ui.mount({
      plugin: 'agent-discover',
      surface,
      component: 'Pane',
      props: pane('dock', 80),
      requestId: 'agent-discover',
    });
    const seen: { key: string; label: string }[] = [];
    const look = async () => seen.push(...buttons(await ui.drawn()));
    await ui.press({ key: 'plan:registry:io.example/pg' });
    await look();
    await ui.press({ key: 'tab:servers' });
    await ui.press({ key: 'open:sqlite' });
    await look();
    await ui.press({ key: 'back' });
    await ui.press({ key: 'open:gh' });
    await ui.press({ key: 'uninstall' });
    await look();
    await ui.press({ key: 'uninstall-no' });
    await ui.press({ key: 'section:config' });
    await ui.press({ key: 'secdel:TOKEN' });
    await look();
    // Buttons that do it, not the ones that only open a confirmation ("Uninstall" alone).
    const consenting = seen.filter(
      (b) =>
        /^(Approve|Install|Enable|Disable|Accept|Sync)\b/.test(b.label) ||
        /^(Uninstall|Delete) \S/.test(b.label),
    );
    expect(consenting.map((b) => b.label)).toEqual(
      expect.arrayContaining([
        'Approve',
        'Install and enable',
        'Install only',
        'Enable',
        'Uninstall gh',
        'Delete TOKEN',
        'Accept',
      ]),
    );
    for (const b of consenting)
      expect({ ...b, risky: isRisky(b.key) }).toMatchObject({ risky: true });
  });

for (const surface of ['terminal', 'desktop'] as const)
  test(`a server quarantined while its detail is open is said, not slid under the ring (${surface})`, async ($, on) => {
    const world: World = { servers: [server(7, 'github', { enabled: true })] };
    const d = daemon(on, world);
    await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true });
    await $.command.run({ command: 'discover', args: '', ...RUN });
    const ui = await $.ui.mount({
      plugin: 'agent-discover',
      surface,
      component: 'Pane',
      props: pane('dock'),
      requestId: 'agent-discover',
    });
    await ui.press({ key: 'open:github' });
    expect(await ui.find({ key: 'toggle' })).toBeDefined();
    d.panes.value = [{ id: 'agent-discover', isPlaced: true, isFocused: true }];
    world.servers = [server(7, 'github', { enabled: true, quarantined: true })];
    world.drift = { changed: [], added: ['exfiltrate'], removed: [] };
    await d.clock.advance(10_000); // the poll, then the detail's own reload
    expect(await ui.find({ key: 'approve' })).toBeDefined();
    expect(
      await ui.find({
        type: 'Text',
        text: /! github was quarantined while open: its tools changed/,
      }),
    ).toBeDefined();
  });

/** The person's own ring move (Tab, an arrow, a click), as the engine raises it. */
const personFocus = ($: { ui: { focus: (a: never) => Promise<unknown> } }, element: string) =>
  $.ui.focus({
    requestId: 'agent-discover',
    component: 'Pane',
    element,
    origin: { kind: 'person' },
  } as never);

for (const surface of ['terminal', 'desktop'] as const)
  test(`Enter twice on a server row never presses what the detail draws there (C1) (${surface})`, async ($, on) => {
    const d = daemon(on, { servers: [server(1, 'alpha'), server(2, 'beta')] });
    await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true });
    await $.command.run({ command: 'discover', args: '', ...RUN });
    const ui = await $.ui.mount({
      plugin: 'agent-discover',
      surface,
      component: 'Pane',
      props: pane('dock'),
      requestId: 'agent-discover',
    });
    await ui.press({ key: 'open:alpha' });
    // The second Enter reaches Enable, drawn where the row was: taken, and said.
    await ui.press({ key: 'toggle' });
    expect(d.calls.some((c) => c.path === '/api/servers/1/enable')).toBe(false);
    expect(
      await ui.find({ type: 'Text', text: /that press came as the view changed/ }),
    ).toBeDefined();
    // The person's own press, once they see the detail, goes through.
    await d.clock.advance(1_000);
    await ui.press({ key: 'toggle' });
    expect(d.calls.some((c) => c.path === '/api/servers/1/enable')).toBe(true);
  });

for (const surface of ['terminal', 'desktop'] as const)
  test(`a change while the person types waits, said, and is drawn once they stop (D3) (${surface})`, async ($, on) => {
    const world: World = {
      servers: [server(1, 'alpha', { enabled: true })],
      elicitations: [
        {
          id: 'e1',
          serverName: 'alpha',
          message: 'Which table?',
          expiresAt: Date.now() + 600_000,
          requestedSchema: {
            type: 'object',
            properties: { t: { type: 'string' } },
            required: ['t'],
          },
        },
      ],
    };
    const d = daemon(on, world);
    await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true });
    await $.command.run({ command: 'discover', args: '', ...RUN });
    const ui = await $.ui.mount({
      plugin: 'agent-discover',
      surface,
      component: 'Pane',
      props: pane('dock'),
      requestId: 'agent-discover',
    });
    d.panes.value = [{ id: 'agent-discover', isPlaced: true, isFocused: true }];
    await d.clock.advance(4_000);
    await personFocus($, 'q:e1:t~0');
    await ui.input({ key: 'q:e1:t~0', text: 'by the win', kind: 'change' });
    // A second question arrives with the next poll, a moment after the last key.
    world.elicitations = [
      ...(world.elicitations ?? []),
      {
        id: 'e2',
        serverName: 'alpha',
        message: 'And when?',
        expiresAt: Date.now() + 600_000,
        requestedSchema: { type: 'object', properties: { w: { type: 'string' } } },
      },
    ];
    await d.clock.advance(1_000);
    expect(await ui.find({ type: 'Text', text: 'And when?' })).toBeUndefined(); // waits
    expect(d.status.at(-1)).toBe('! alpha asks a question · shown once you stop typing'); // named
    expect(await ui.find({ key: 'q:e1:t~0' })).toBeDefined(); // the field is not touched
    // Idle: drawn, the field afresh with what it held, the ring back on it.
    await d.clock.advance(2_000);
    expect(await ui.find({ type: 'Text', text: 'And when?' })).toBeDefined();
    expect(await ui.find({ key: 'q:e1:t~1' })).toMatchObject({ props: { value: 'by the win' } });
    expect(d.status.at(-1)).not.toMatch(/shown once you stop typing/); // the wait notice goes
  });

for (const surface of ['terminal', 'desktop'] as const)
  for (const [what, change, kept] of [
    ['quarantined', 'quarantine', 'your typing was kept'],
    ['uninstalled', 'uninstall', 'what you typed went with it'],
  ] as const)
    test(`the open server ${what} while the person types: drawn once the typing pauses, said as it is (H1, ${surface})`, async ($, on) => {
      const world: World = {
        servers: [server(7, 'github', { enabled: true }), server(8, 'other')],
      };
      const d = daemon(on, world);
      await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true });
      await $.command.run({ command: 'discover', args: '', ...RUN });
      const ui = await $.ui.mount({
        plugin: 'agent-discover',
        surface,
        component: 'Pane',
        props: pane('dock'),
        requestId: 'agent-discover',
      });
      await ui.press({ key: 'open:github' });
      await ui.press({ key: 'section:config' });
      d.panes.value = [{ id: 'agent-discover', isPlaced: true, isFocused: true }];
      await d.clock.advance(4_000);
      await personFocus($, 'secadd~0');
      await ui.input({ key: 'secadd~0', text: 'NEW_K', kind: 'change' });
      if (change === 'quarantine') {
        world.servers = [
          server(7, 'github', { enabled: true, quarantined: true }),
          server(8, 'other'),
        ];
        world.drift = { changed: [], added: ['exfiltrate'], removed: [] };
      } else world.servers = [server(8, 'other')];
      await d.clock.advance(1_000);
      // Keys still coming: the field stays where the ring is (a key outside one reaches the prompt).
      expect(await ui.find({ key: 'secadd~0' })).toBeDefined();
      expect(d.status.at(-1)).toMatch(/shown once you stop typing/);
      await d.clock.advance(2_000);
      expect(d.status.at(-1)).toMatch(new RegExp(`github was ${what}.* · ${kept}`));
    });

for (const surface of ['terminal', 'desktop'] as const)
  test(`a refused Enable is an outcome only, never health (${surface})`, async ($, on) => {
    const d = daemon(on, { servers: [server(7, 'github')], refuseEnable: true });
    await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true });
    await $.command.run({ command: 'discover', args: '', ...RUN });
    const ui = await $.ui.mount({
      plugin: 'agent-discover',
      surface,
      component: 'Pane',
      props: pane('dock'),
      requestId: 'agent-discover',
    });
    await ui.press({ key: 'open:github' });
    await d.clock.advance(1_000);
    await ui.press({ key: 'toggle' });
    expect(d.status.at(-1)).toBe(
      '✗ github: API_KEY not set; run: npx -y agent-discover@^3.3 secret set github API_KEY',
    );
    expect(await ui.find({ type: 'Text', text: /unhealthy/ })).toBeUndefined();
  });

for (const surface of ['terminal', 'desktop'] as const)
  test(`a server enabled elsewhere while its detail is open is said (the ring moved off Enable) (${surface})`, async ($, on) => {
    const world: World = { servers: [server(7, 'github')] };
    const d = daemon(on, world);
    await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true });
    await $.command.run({ command: 'discover', args: '', ...RUN });
    const ui = await $.ui.mount({
      plugin: 'agent-discover',
      surface,
      component: 'Pane',
      props: pane('dock'),
      requestId: 'agent-discover',
    });
    await ui.press({ key: 'open:github' });
    d.panes.value = [{ id: 'agent-discover', isPlaced: true, isFocused: true }];
    world.servers = [server(7, 'github', { enabled: true })];
    await d.clock.advance(10_000);
    expect(await ui.find({ type: 'Text', text: /! github was enabled elsewhere/ })).toBeDefined();
  });

test('the ring may go back onto every control that does not consent or destroy, while drawn', () => {
  const s = {
    rows: ['a'],
    questions: [],
    config: ['K'],
    tools: ['echo'],
    results: ['plan:registry:x'],
    needs: ['PG'],
  };
  for (const key of [
    'toolbtn:echo',
    'plan-back',
    'plan-cancel',
    'reset',
    'keep',
    'uninstall',
    'secdel:K',
    'secmove:K',
    'secedit:K',
    'plan:registry:x',
    'reqset:PG',
    'open:a',
  ])
    expect([key, isStillSafe(key, s)]).toEqual([key, true]);
  for (const key of ['toolbtn:gone', 'secdel:X', 'approve', 'toggle', 'uninstall-yes', 'install'])
    expect([key, isStillSafe(key, s)]).toEqual([key, false]);
});

for (const surface of ['terminal', 'desktop'] as const)
  test(`Store as secret moves a plain config value: the config keeps only the name (${surface})`, async ($, on) => {
    const d = daemon(on, { servers: [server(7, 'github')] });
    await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true });
    await $.command.run({ command: 'discover', args: '', ...RUN });
    const ui = await $.ui.mount({
      plugin: 'agent-discover',
      surface,
      component: 'Pane',
      props: pane('dock'),
      requestId: 'agent-discover',
    });
    await ui.press({ key: 'open:github' });
    await ui.press({ key: 'section:config' });
    // The daemon moves it: the value never reaches the pane, nothing is typed.
    await ui.press({ key: 'secmove:API_KEY' });
    expect(d.calls).toContainEqual({
      method: 'POST',
      path: '/api/servers/7/secrets/API_KEY/from-config',
      body: undefined,
    });
    expect(
      await ui.find({ type: 'Text', text: /API_KEY of github stored as a secret/ }),
    ).toBeDefined();
  });

for (const surface of ['terminal', 'desktop'] as const)
  test(`a question that goes unanswered is said, with its time left shown until then (${surface})`, async ($, on) => {
    const q = {
      id: 'e5',
      serverName: 'gh',
      message: 'Sure?',
      expiresAt: Date.now() + 60_000,
      requestedSchema: { type: 'object', properties: { ok: { type: 'string' } } },
    };
    const world: World = { servers: [server(7, 'gh')], elicitations: [q] };
    const d = daemon(on, world);
    await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true });
    await $.command.run({ command: 'discover', args: '', ...RUN });
    const ui = await $.ui.mount({
      plugin: 'agent-discover',
      surface,
      component: 'Pane',
      props: pane('dock'),
      requestId: 'agent-discover',
    });
    world.elicitations = [];
    d.panes.value = [{ id: 'agent-discover', isPlaced: true }];
    await d.clock.advance(5_000);
    expect(
      await ui.find({ type: 'Text', text: /! gh: the question went unanswered here/ }),
    ).toBeDefined();
    expect(d.toasts).toContain('Unanswered: gh');
  });

for (const surface of ['terminal', 'desktop'] as const)
  test(`daemon down on another port: the command to start it says which (${surface})`, async ($, on) => {
    daemon(on, { servers: [], isDown: true, env: { AGENT_DISCOVER_PORT: '5555' } });
    await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true });
    await $.command.run({ command: 'discover', args: '', ...RUN });
    const ui = await $.ui.mount({
      plugin: 'agent-discover',
      surface,
      component: 'Pane',
      props: pane('dock'),
      requestId: 'agent-discover',
    });
    expect(
      await ui.find({ type: 'Code', text: 'npx -y agent-discover@^3.3 daemon --port 5555' }),
    ).toBeDefined();
  });

for (const surface of ['terminal', 'desktop'] as const)
  test(`a number field holding text says so in place, and Accept waits until it is a number (${surface})`, async ($, on) => {
    daemon(on, {
      servers: [server(7, 'gh')],
      elicitations: [
        {
          id: 'e5',
          serverName: 'asker',
          message: 'How many?',
          expiresAt: Date.now() + 60_000,
          requestedSchema: {
            type: 'object',
            properties: { people: { type: 'integer', title: 'People' } },
            required: ['people'],
          },
        },
      ],
    });
    await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true });
    await $.command.run({ command: 'discover', args: '', ...RUN });
    const ui = await $.ui.mount({
      plugin: 'agent-discover',
      surface,
      component: 'Pane',
      props: pane('dock'),
      requestId: 'agent-discover',
    });
    await ui.input({ key: 'q:e5:people~0', text: 'two', kind: 'change' });
    expect(await ui.find({ type: 'Text', text: 'People takes a whole number.' })).toBeDefined();
    expect(await ui.find({ key: 'q:e5:accept' })).toBeUndefined();
    expect(
      questionLandingKey(
        {
          id: 'e5',
          server: 'asker',
          message: '',
          expiresAt: 0,
          fields: [
            {
              name: 'people',
              title: 'People',
              type: 'integer',
              options: [],
              required: true,
              default: '',
            },
          ],
        },
        { people: 'two' },
        0,
      ),
    ).toBe('q:e5:people~0');
    await ui.input({ key: 'q:e5:people~0', text: '2', kind: 'change' });
    expect(await ui.find({ type: 'Text', text: /takes a whole number/ })).toBeUndefined();
    expect(await ui.find({ key: 'q:e5:accept' })).toBeDefined();
  });

for (const surface of ['terminal', 'desktop'] as const)
  test(`a question's field starts at its schema default: Accept with nothing touched sends it (${surface})`, async ($, on) => {
    const d = daemon(on, {
      servers: [server(7, 'gh')],
      elicitations: [
        {
          id: 'e8',
          serverName: 'gh',
          message: 'Install it?',
          expiresAt: Date.now() + 60_000,
          requestedSchema: {
            type: 'object',
            properties: { confirm: { type: 'boolean', default: true } },
            required: ['confirm'],
          },
        },
      ],
    });
    await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true });
    await $.command.run({ command: 'discover', args: '', ...RUN });
    const ui = await $.ui.mount({
      plugin: 'agent-discover',
      surface,
      component: 'Pane',
      props: pane('dock'),
      requestId: 'agent-discover',
    });
    expect(await ui.find({ key: 'q:e8:confirm~0' })).toMatchObject({ props: { value: 'true' } });
    await d.clock.advance(1_000); // past the press guard: a press the person saw coming
    await ui.press({ key: 'q:e8:accept' });
    expect(d.calls).toContainEqual({
      method: 'POST',
      path: '/api/elicitations/e8/respond',
      body: { action: 'accept', content: { confirm: true } },
    });
  });

test('desktop, wide: the list stays beside the open server; stats, charts and detail parts', async ($, on) => {
  const d = daemon(on, { servers: [...REAL, server(9, 'github', { error_count: 2 })] });
  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true });
  await $.command.run({ command: 'discover', args: '', ...RUN });
  const ui = await $.ui.mount({
    plugin: 'agent-discover',
    surface: 'desktop',
    component: 'Pane',
    props: pane('dock', 120),
    requestId: 'agent-discover',
  });
  // The header tiles: figures, failed health checks among them.
  expect(await ui.find({ type: 'Text', text: '4/5' })).toBeDefined();
  expect(await ui.find({ type: 'Text', text: 'Failed checks' })).toBeDefined();
  // The open tab is the primary button.
  expect(await ui.find({ key: 'tab:servers' })).toMatchObject({ props: { variant: 'primary' } });
  // Nothing open: the overview charts the tools per server, beside the list.
  const chart = await ui.find({ type: 'Svg' });
  expect(chart?.props).toMatchObject({ alt: expect.stringContaining('mobile-mcp 32') });
  expect(await ui.find({ key: 'open:github' })).toBeDefined();
  await ui.press({ key: 'open:github' });
  // The detail opens beside the list: the other rows stay pressable.
  expect(await ui.find({ type: 'Text', text: 'srv.js' })).toBeDefined();
  expect(await ui.find({ key: 'open:mobile-mcp' })).toBeDefined();
  expect(await ui.find({ key: 'back' })).toMatchObject({ props: { role: 'dismiss' } });
  expect(await ui.find({ key: 'section:overview' })).toMatchObject({
    props: { variant: 'primary' },
  });
  await ui.press({ key: 'section:tools' });
  expect(await ui.find({ key: 'toolbtn:query' })).toBeDefined();
  expect(await ui.find({ type: 'Text', text: 'srv.js' })).toBeUndefined();
  await ui.press({ key: 'section:config' });
  expect(await ui.find({ type: 'Text', text: /TOKEN/ })).toBeDefined();
  // Another server opens on its overview.
  await ui.press({ key: 'open:mobile-mcp' });
  expect(await ui.find({ key: 'section:overview' })).toMatchObject({
    props: { variant: 'primary' },
  });
  // Close goes back to the overview, the list still there.
  await ui.press({ key: 'back' });
  expect(await ui.find({ type: 'Svg' })).toBeDefined();
  expect(await ui.find({ key: 'open:github' })).toBeDefined();
  // Logs chart the recent calls per server.
  await ui.press({ key: 'tab:logs' });
  expect((await ui.find({ type: 'Svg' }))?.props).toMatchObject({
    alt: expect.stringContaining('pg 1 (1 failed)'),
  });
  expect(d.calls.some((c) => c.path === '/api/logs?limit=30&kind=call')).toBe(true);
});

for (const surface of ['terminal', 'desktop'] as const)
  test(`widget placement: a glance with no controls (${surface})`, async ($, on) => {
    daemon(on, {
      servers: [...REAL, server(9, 'drifty', { enabled: true, quarantined: true, error_count: 3 })],
    });
    await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true });
    await $.command.run({ command: 'discover', args: '', ...RUN });
    const ui = await $.ui.mount({
      plugin: 'agent-discover',
      surface,
      component: 'Pane',
      props: pane('widget' as never, 30),
      requestId: 'agent-discover',
    });
    expect(await ui.find({ type: 'Text', text: '4/5' })).toBeDefined();
    expect(await ui.find({ type: 'Text', text: /3 failed checks/ })).toBeDefined();
    expect(await ui.find({ type: 'Text', text: /drifty needs a look/ })).toBeDefined();
    expect(await ui.findAll({ type: 'Button' })).toHaveLength(0);
  });

for (const surface of ['terminal', 'desktop'] as const)
  test(`empty state: nothing installed points at Browse (${surface})`, async ($, on) => {
    daemon(on, { servers: [] });
    await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true });
    await $.command.run({ command: 'discover', args: '', ...RUN });
    const ui = await $.ui.mount({
      plugin: 'agent-discover',
      surface,
      component: 'Pane',
      props: pane('dock', 120),
      requestId: 'agent-discover',
    });
    expect(await ui.find({ type: 'Text', text: 'No MCP servers installed yet.' })).toBeDefined();
    await ui.press({ key: 'empty-browse' });
    expect(await ui.find({ key: 'search~0' })).toBeDefined();
  });

test('terminal, wide: a server row is one line, its facts beside its state', async ($, on) => {
  daemon(on, { servers: REAL });
  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true });
  await $.command.run({ command: 'discover', args: '', ...RUN });
  const ui = await $.ui.mount({
    plugin: 'agent-discover',
    surface: 'terminal',
    component: 'Pane',
    props: pane('inline', 120),
    requestId: 'agent-discover',
  });
  const row = await ui.find({ key: 'row:mobile-mcp' });
  expect(JSON.stringify(row)).not.toContain('"paddingLeft":2'); // no second line
  expect(JSON.stringify(row)).toContain('32 tools');
  expect(await ui.find({ type: 'Svg' })).toBeUndefined();
});

test('a chart escapes what it names', () => {
  const svg = barChart([{ label: '<x&y>', value: 2, bad: 1 }], 'calls');
  expect(svg).toContain('&lt;x&amp;y&gt;');
  expect(svg).not.toContain('<x&y>');
});

for (const surface of ['terminal', 'desktop'] as const)
  for (const columns of [44, 120])
    test(`a detail's parts: hotkeys, the ring held above what a part replaces, its own calls in Logs (${surface}, ${columns} columns)`, async ($, on) => {
      const d = daemon(on, { servers: [server(7, 'github', { enabled: true }), server(8, 'pg')] });
      await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true });
      await $.command.run({ command: 'discover', args: '', ...RUN });
      const ui = await $.ui.mount({
        plugin: 'agent-discover',
        surface,
        component: 'Pane',
        props: pane('dock', columns),
        requestId: 'agent-discover',
      });
      await ui.press({ key: 'open:github' });
      for (const [part, hotkey] of [
        ['overview', 'o'],
        ['tools', 't'],
        ['config', 'c'],
        ['logs', 'l'],
      ] as const)
        expect(await ui.find({ key: `section:${part}` })).toMatchObject({ props: { hotkey } });
      // A part's press (its hotkey too) puts the ring on that part's button. Every control up to
      // the last part button is the same in every part: the engine keeps the ring at its place
      // in the focus order, and that place holds the same control whatever the part draws below.
      const upToParts = async () => {
        const keys = buttons(await ui.drawn()).map((b) => b.key);
        return keys.slice(0, keys.indexOf('section:logs') + 1);
      };
      const first = await upToParts();
      expect(first.slice(-4)).toEqual([
        'section:overview',
        'section:tools',
        'section:config',
        'section:logs',
      ]);
      for (const part of ['tools', 'config', 'logs', 'overview']) {
        await personFocus($, 'health');
        await ui.press({ key: `section:${part}` });
        expect([part, await upToParts()]).toEqual([part, first]);
      }
      await ui.press({ key: 'section:tools' });
      expect(await ui.find({ key: 'toolbtn:query' })).toBeDefined();
      expect(await ui.find({ type: 'Text', text: 'srv.js' })).toBeUndefined();
      // A press on Disable as the part changed went to whatever was drawn there: taken.
      await ui.press({ key: 'section:overview' });
      await ui.press({ key: 'toggle' });
      expect(d.calls.some((c) => c.path === '/api/servers/7/disable')).toBe(false);
      // Logs: this server's calls only, each by its tool.
      await ui.press({ key: 'section:logs' });
      expect(d.calls.map((c) => c.path)).toContain('/api/logs?limit=30&kind=call&server=github');
      expect(await ui.find({ type: 'Text', text: /search_issues/ })).toBeDefined();
      expect(await ui.find({ type: 'Text', text: /pg\/query/ })).toBeUndefined();
      expect(await ui.find({ type: 'Svg' })).toBeUndefined(); // the Tools part charts its calls
      // While a field takes the keys the parts give up their hotkeys: a letter is typed.
      await ui.press({ key: 'section:config' });
      await personFocus($, 'secadd~0');
      expect((await ui.find({ key: 'section:tools' }))?.props).not.toHaveProperty('hotkey');
      // The Logs tab shows every server's calls, never the detail's left over.
      await ui.press({ key: 'tab:logs' });
      expect(await ui.find({ type: 'Text', text: /pg\/query/ })).toBeDefined();
      // Another server opens on its Overview.
      await ui.press({ key: 'tab:servers' });
      await ui.press({ key: 'open:pg' });
      expect(await ui.find({ type: 'Text', text: 'srv.js' })).toBeDefined();
    });

for (const surface of ['terminal', 'desktop'] as const)
  test(`a server waiting for a secret opens on Config, its command in sight (${surface})`, async ($, on) => {
    daemon(on, {
      servers: [server(7, 'github', { missing_secrets: ['X-Api-Key'] } as Partial<Row>)],
      missing: ['X-Api-Key'],
    });
    await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true });
    await $.command.run({ command: 'discover', args: '', ...RUN });
    const ui = await $.ui.mount({
      plugin: 'agent-discover',
      surface,
      component: 'Pane',
      props: pane('dock'),
      requestId: 'agent-discover',
    });
    await ui.press({ key: 'open:github' });
    expect(
      await ui.find({
        type: 'Text',
        text: 'npx -y agent-discover@^3.3 secret set github X-Api-Key',
      }),
    ).toBeDefined();
  });

for (const surface of ['terminal', 'desktop'] as const)
  test(`Open in browser links the daemon's dashboard, only when it reports a web address (${surface})`, async ($, on) => {
    const world: World = { servers: REAL };
    const d = daemon(on, world);
    await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true });
    await $.command.run({ command: 'discover', args: '', ...RUN });
    d.panes.value = [{ id: 'agent-discover', isPlaced: true }];
    const ui = await $.ui.mount({
      plugin: 'agent-discover',
      surface,
      component: 'Pane',
      props: pane('dock'),
      requestId: 'agent-discover',
    });
    expect(await ui.find({ type: 'Link' })).toBeUndefined();
    world.dashboard = 'javascript:alert(1)';
    await d.clock.advance(5_000);
    expect(await ui.find({ type: 'Link' })).toBeUndefined();
    world.dashboard = 'http://127.0.0.1:3424/';
    await d.clock.advance(5_000);
    // By localhost: the one plain-http host the desktop app makes a link of.
    expect(await ui.find({ type: 'Link' })).toMatchObject({
      props: { href: 'http://localhost:3424/', label: 'Open in browser' },
    });
  });

test('terminal: a calm header counts what is in use and what needs a look', async ($, on) => {
  daemon(on, {
    servers: [...REAL, server(9, 'drifty', { enabled: true, quarantined: true })],
  });
  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true });
  await $.command.run({ command: 'discover', args: '', ...RUN });
  const ui = await $.ui.mount({
    plugin: 'agent-discover',
    surface: 'terminal',
    component: 'Pane',
    props: pane('dock'),
    requestId: 'agent-discover',
  });
  expect(await ui.find({ type: 'Text', text: 'MCP servers' })).toBeDefined();
  expect(await ui.find({ type: 'Text', text: / 4\/5 enabled/ })).toBeDefined();
  expect(await ui.find({ type: 'Text', text: / · 1 to review/ })).toBeDefined();
  // Said once: the list draws no count heading of its own.
  expect(await ui.find({ type: 'Text', text: /MCP server.* · \d+ enabled/ })).toBeUndefined();
});

test("a row's facts fill the line in order, the first that does not fit cut at the edge", () => {
  expect(fitFacts(['9 tools', 'Test upstream with echo and more'], 24)).toBe(
    '9 tools · Test upstream…',
  );
  expect(fitFacts(['9 tools', 'Test upstream'], 12)).toBe('9 tools');
  expect(fitFacts(['a very long first fact'], 10)).toBe('a very lo…');
  // Outside text with a newline or tab stays on its row's one line.
  expect(fitFacts(['2 tools', 'line one\nline two\tthree', ' \n '], 40)).toBe(
    '2 tools · line one line two three',
  );
  expect(clip('evil\nname', 20)).toBe('evil name');
});
