/* global window, URL */
// Servers tab: tiles, the server list beside the open server (Overview / Tools / Config),
// or the overview charts when none is open. Every upstream string (names, descriptions,
// schemas, errors) only ever becomes a text node (lib/dom.js).
import { h, mount } from '../lib/dom.js';
import {
  action,
  annotationBadges,
  badge,
  healthDot,
  link,
  plural,
  serverState,
  stateChip,
} from '../lib/ui.js';
import { barRows } from '../lib/charts.js';
import { renderTester } from '../views/tester.js';
import { api, at } from './api.js';
import { ago, confirmDialog, copyable, field, isEditing, keyed, notify, panel } from './kit.js';

const PARTS = [
  ['overview', 'Overview'],
  ['tools', 'Tools'],
  ['config', 'Config'],
];

const quote = (a) => (/[\s"'`$]/.test(a) || a === '' ? `"${a.replace(/"/g, '\\"')}"` : a);
const linkCtx = { openLink: (url) => window.open(url, '_blank', 'noopener,noreferrer') };

/** Sorted: what needs a look first, then enabled, then by name. */
function sorted(servers) {
  const rank = (s) => (s.quarantined ? 0 : s.health_status === 'unhealthy' ? 1 : s.enabled ? 2 : 3);
  return [...servers].sort((a, b) => rank(a) - rank(b) || a.name.localeCompare(b.name));
}

function needsLook(s) {
  if (s.quarantined) return 'changed its tools since you approved them';
  if (s.missing_secrets?.length) return `needs ${s.missing_secrets.join(', ')}`;
  if (s.health_status === 'unhealthy') return 'fails its health check';
  return null;
}

/** The CLI that sets a secret without the page (`--port` when not the default). */
export function secretCommand(server, key = '<KEY>') {
  const port =
    window.location.port && window.location.port !== '3424'
      ? ` --port ${window.location.port}`
      : '';
  return `npx agent-discover secret set ${quote(server)} ${quote(key)}${port}`;
}

export function serversView(app) {
  const tiles = h('div', { class: 'tiles', role: 'list', 'aria-label': 'Totals' });
  const filter = h('input', {
    type: 'search',
    class: 'input',
    placeholder: 'Filter servers',
    'aria-label': 'Filter servers',
    on: { input: () => paintList() },
  });
  const list = h('ul', { class: 'srv-list', 'aria-label': 'Installed servers' });
  const side = h(
    'aside',
    { class: 'side', 'aria-label': 'Servers' },
    h('div', { class: 'side-head' }, filter),
    list,
  );
  const detail = h('section', { class: 'detail', 'aria-label': 'Server detail', tabindex: '-1' });
  const overview = h('div', { class: 'overview' });
  const split = h('div', { class: 'split' }, side, detail);
  const el = h('div', { class: 'view servers' }, tiles, split);

  /** The open server: its name, part, and the signature its body was drawn from. */
  let open = null;
  const byName = (name) => app.servers.find((s) => s.name === name);

  function paintTiles() {
    const s = app.servers;
    const enabled = s.filter((x) => x.enabled && !x.quarantined).length;
    const failed = app.metrics.reduce((n, m) => n + m.total_errors, 0);
    const review = s.filter(needsLook).length;
    const figures = [
      ['Servers', String(s.length)],
      ['Enabled', `${enabled}/${s.length}`, enabled ? 'ok' : null],
      ['Tools', String(s.reduce((n, x) => n + x.tool_count, 0))],
      ['Calls', String(app.metrics.reduce((n, m) => n + m.total_calls, 0))],
      ['Failed calls', String(failed), failed ? 'bad' : null],
      review ? ['To review', String(review), 'warn'] : null,
    ].filter(Boolean);
    keyed(tiles, JSON.stringify(figures), () =>
      figures.map(([label, figure, tone]) =>
        h(
          'div',
          { class: ['tile', tone], role: 'listitem' },
          h('div', { class: 'tile-figure' }, figure),
          h('div', { class: 'tile-label' }, label),
        ),
      ),
    );
  }

  function paintList() {
    const q = filter.value.trim().toLowerCase();
    const shown = sorted(app.servers).filter(
      (s) => !q || s.name.toLowerCase().includes(q) || s.description.toLowerCase().includes(q),
    );
    const key = JSON.stringify([
      open?.name,
      app.servers.length,
      shown.map((s) => [
        s.name,
        s.description,
        s.health_status,
        serverState(s),
        s.tool_count,
        s.error_count,
        Boolean(needsLook(s)),
        s.transport,
      ]),
    ]);
    keyed(list, key, () =>
      shown.length
        ? shown.map((s) =>
            h(
              'li',
              null,
              h(
                'a',
                {
                  class: ['srv', s.name === open?.name ? 'is-open' : null],
                  href: `#/servers/${encodeURIComponent(s.name)}`,
                  'aria-current': s.name === open?.name ? 'true' : null,
                  dataset: { name: s.name },
                },
                h(
                  'div',
                  { class: 'srv-top' },
                  healthDot(s.health_status),
                  h('span', { class: 'srv-name mono clamp1' }, s.name),
                  stateChip(serverState(s)),
                ),
                s.description ? h('div', { class: 'srv-desc clamp1' }, s.description) : null,
                h(
                  'div',
                  { class: 'srv-meta' },
                  h('span', null, plural(s.tool_count, 'tool')),
                  s.error_count
                    ? h('span', { class: 't-bad' }, plural(s.error_count, 'failed check'))
                    : null,
                  needsLook(s) ? h('span', { class: 't-warn' }, 'review') : null,
                  h('span', null, s.transport),
                ),
              ),
            ),
          )
        : h(
            'li',
            { class: 'srv-none' },
            app.servers.length ? 'No server matches.' : 'Nothing installed yet.',
          ),
    );
  }

  // -- overview (no server open) ---------------------------------------------

  function paintOverview() {
    if (!detail.contains(overview)) mount(detail, overview);
    const s = sorted(app.servers);
    const looks = s.filter(needsLook);
    const key = JSON.stringify([
      s.map((x) => [x.name, x.tool_count, needsLook(x)]),
      app.metrics.map((m) => [m.server_name, m.total_calls, m.total_errors]),
    ]);
    keyed(overview, key, () => overviewBody(s, looks));
  }

  function overviewBody(s, looks) {
    if (!s.length) {
      return h(
        'div',
        { class: 'empty big' },
        h('h2', null, 'No MCP servers yet'),
        h(
          'p',
          null,
          'Search the MCP Registry, npm and PyPI, check the install plan, and install with one click.',
        ),
        h('a', { class: 'btn primary', href: '#/browse' }, 'Browse servers'),
      );
    }
    return [
      looks.length
        ? panel(
            'Needs a look',
            null,
            h(
              'ul',
              { class: 'looks' },
              looks.map((x) =>
                h(
                  'li',
                  null,
                  h(
                    'a',
                    { class: 'mono', href: `#/servers/${encodeURIComponent(x.name)}` },
                    x.name,
                  ),
                  ' ',
                  needsLook(x),
                ),
              ),
            ),
          )
        : null,
      h(
        'div',
        { class: 'grid2' },
        panel(
          'Tools per server',
          null,
          barRows(
            s.map((x) => ({ label: x.name, value: x.tool_count })),
            { caption: 'Tools per server' },
          ),
        ),
        panel(
          'Calls per server',
          h(
            'span',
            { class: 'legend' },
            h('i', { class: 'sw ok' }),
            'calls',
            h('i', { class: 'sw bad' }),
            'failed',
          ),
          barRows(
            app.metrics.map((m) => ({
              label: m.server_name,
              value: m.total_calls,
              bad: m.total_errors,
            })),
            { caption: 'Calls per server', empty: 'No tool calls yet.' },
          ),
        ),
      ),
      h('p', { class: 'muted hint' }, 'Open a server for its health, tools and configuration.'),
    ];
  }

  // -- the open server ---------------------------------------------------------

  const signature = (s) =>
    JSON.stringify([
      s.quarantined,
      s.enabled,
      s.indexed_at,
      s.tool_count,
      s.missing_secrets,
      s.updated_at,
    ]);

  const head = h('div', { class: 'detail-head' });
  const parts = h('nav', { class: 'parts', 'aria-label': 'Server sections' });
  const body = h('div', { class: 'detail-body' });

  function paintHead(s) {
    const health = `${s.health_status}${s.last_health_check ? ` · ${ago(s.last_health_check)}` : ''}`;
    keyed(head, JSON.stringify([s, health]), () => headBody(s, health));
    keyed(parts, JSON.stringify([s.name, open.part, s.tool_count]), () =>
      PARTS.map(([id, label]) =>
        h(
          'a',
          {
            class: 'part',
            href: `#/servers/${encodeURIComponent(s.name)}${id === 'overview' ? '' : `/${id}`}`,
            'aria-current': open.part === id ? 'page' : null,
          },
          id === 'tools' ? `${label} ${s.tool_count}` : label,
        ),
      ),
    );
  }

  function headBody(s, health) {
    const busy = (label, fn, opts) => action(label, fn, opts);
    const after = async (note) => {
      if (note) notify(note);
      await app.refresh();
    };
    const missing = s.missing_secrets ?? [];
    return [
      h('a', { class: 'back', href: '#/servers' }, '← All servers'),
      h(
        'div',
        { class: 'detail-title' },
        healthDot(s.health_status),
        h('h1', { class: 'mono' }, s.name),
        stateChip(serverState(s)),
        s.registry_name ? badge('MCP Registry', 'info', s.registry_name) : null,
      ),
      s.description ? h('p', { class: 'desc' }, s.description) : null,
      h(
        'dl',
        { class: 'facts' },
        [
          ['Transport', s.transport],
          ['Source', s.source],
          ['Tools', s.indexed_at ? String(s.tool_count) : 'not indexed'],
          ['Health', health],
          ['Connected', s.connected ? 'yes' : 'no'],
          ['Failed checks', String(s.error_count)],
        ].map(([k, v]) => h('div', null, h('dt', null, k), h('dd', null, v))),
      ),
      h(
        'div',
        { class: 'actions wrap' },
        s.quarantined
          ? null
          : s.enabled
            ? busy('Disable', async () => {
                await api(at(s.id, '/disable'), 'POST');
                await after(`${s.name} disabled`);
              })
            : missing.length
              ? h(
                  'a',
                  { class: 'btn primary', href: `#/servers/${encodeURIComponent(s.name)}/config` },
                  `Set ${missing.join(', ')} to enable`,
                )
              : busy(
                  'Enable',
                  async () => {
                    await api(at(s.id, '/enable'), 'POST');
                    await after(`${s.name} enabled`);
                  },
                  { kind: 'primary' },
                ),
        busy(
          'Check health',
          async () => {
            const r = await api(at(s.id, '/health'), 'POST');
            notify(
              r.status === 'healthy'
                ? `${s.name} is healthy (${r.latency_ms} ms)`
                : `${s.name}: ${r.error ?? r.status}`,
              r.status === 'healthy' ? 'success' : 'danger',
            );
            await app.refresh();
          },
          { busy: 'Checking…' },
        ),
        busy(
          'Re-index',
          async () => {
            const d = await api(at(s.id, '/index'), 'POST');
            const changes = d.added.length + d.changed.length + d.removed.length;
            await after(
              changes
                ? `${s.name}: ${d.added.length} added, ${d.changed.length} changed, ${d.removed.length} removed`
                : `${s.name}: tools unchanged`,
            );
          },
          { busy: 'Indexing…' },
        ),
        h(
          'button',
          {
            class: 'btn danger-ghost',
            type: 'button',
            on: {
              click: async () => {
                const yes = await confirmDialog({
                  title: `Uninstall ${s.name}?`,
                  body: [
                    h(
                      'p',
                      null,
                      'This removes the server, its indexed tools, its pins and its stored secrets. The audit log keeps the record.',
                    ),
                    h('p', { class: 'muted' }, 'Its tools stop working in every connected host.'),
                  ],
                  confirm: 'Uninstall',
                });
                if (!yes) return;
                try {
                  await api(at(s.id), 'DELETE');
                  notify(`${s.name} uninstalled`);
                  open = null;
                  await app.refresh();
                  app.go('#/servers');
                } catch (err) {
                  notify(err.message, 'danger');
                }
              },
            },
          },
          'Uninstall',
        ),
      ),
    ];
  }

  async function paintBody(s) {
    open.sig = signature(s);
    const part = open.part;
    const loading = h('div', { class: 'muted pad' }, 'Loading…');
    mount(body, loading);
    try {
      const view =
        part === 'tools'
          ? await toolsPart(s)
          : part === 'config'
            ? await configPart(s, app)
            : await overviewPart(s, app);
      if (open?.name === s.name && open.part === part) mount(body, view);
    } catch (err) {
      mount(body, h('div', { class: 'alert danger', role: 'alert' }, err.message));
    }
  }

  function paintDetail(force) {
    const s = byName(open.name);
    if (!s) {
      return mount(
        detail,
        h(
          'div',
          { class: 'empty big' },
          h('h2', null, `No server named “${open.name}”`),
          h('a', { class: 'btn', href: '#/servers' }, 'All servers'),
        ),
      );
    }
    if (!detail.contains(head)) mount(detail, head, parts, body);
    paintHead(s);
    if (force || (open.sig !== signature(s) && !isEditing(body))) void paintBody(s);
  }

  function route(r) {
    const next = r.server ? { name: r.server, part: r.part, sig: null } : null;
    const same = next && open && next.name === open.name && next.part === open.part;
    open = next;
    split.classList.toggle('has-open', Boolean(open));
    paintList();
    if (!open) paintOverview();
    else if (!same) {
      if (app.servers.length) paintDetail(true);
      detail.focus({ preventScroll: true });
    }
  }

  route(app.route);
  return {
    el,
    route,
    update() {
      paintTiles();
      paintList();
      if (!open) paintOverview();
      else paintDetail(open.sig === null);
    },
  };
}

// -- parts ------------------------------------------------------------------------------

async function overviewPart(s, app) {
  const [trust, metrics, auth] = await Promise.all([
    api(at(s.id, '/trust')),
    api(at(s.id, '/metrics')),
    s.transport !== 'stdio' ? api(at(s.id, '/auth')).catch(() => null) : null,
  ]);
  return [
    s.quarantined ? quarantinePanel(s, trust, app) : null,
    !s.quarantined && trust.flagged_tools?.length ? flaggedPanel(trust.flagged_tools) : null,
    s.missing_secrets?.length
      ? h(
          'div',
          { class: 'alert warning' },
          h('strong', null, `Needs ${s.missing_secrets.join(', ')}. `),
          'It cannot be enabled until ',
          s.missing_secrets.length === 1 ? 'it is' : 'they are',
          ' set: ',
          h('a', { href: `#/servers/${encodeURIComponent(s.name)}/config` }, 'open Config'),
          '.',
        )
      : null,
    auth && auth.status !== 'unknown' ? authPanel(s, auth) : null,
    s.error_count
      ? h(
          'div',
          { class: 'alert danger row between' },
          h('span', null, `${plural(s.error_count, 'failed health check')} in a row.`),
          action('Reset count', async () => {
            await api(at(s.id, '/reset-errors'), 'POST');
            await app.refresh();
          }),
        )
      : null,
    h(
      'div',
      { class: 'grid2' },
      panel(
        s.command ? 'Runs on this machine' : 'Connects to',
        null,
        s.command
          ? h(
              'pre',
              { class: 'code cmd' },
              h('span', { class: 'tok cmd-name' }, quote(s.command)),
              s.args.map((a) => [' ', h('span', { class: 'tok' }, quote(a))]),
            )
          : h('pre', { class: 'code cmd' }, s.url ?? ''),
        h(
          'dl',
          { class: 'facts compact' },
          [
            s.package_name
              ? [
                  'Package',
                  `${s.package_name}${s.package_version ? `@${s.package_version}` : ''}`,
                  true,
                ]
              : null,
            s.registry_name ? ['Registry name', s.registry_name, true] : null,
            ['Installed', ago(s.created_at)],
            ['Indexed', s.indexed_at ? ago(s.indexed_at) : 'never'],
          ]
            .filter(Boolean)
            .map(([k, v, mono]) =>
              h('div', null, h('dt', null, k), h('dd', { class: mono ? 'mono' : null }, v)),
            ),
        ),
        s.repository ? h('div', null, link(linkCtx, 'Source repository ↗', s.repository)) : null,
      ),
      panel(
        'Calls per tool',
        h(
          'span',
          { class: 'legend' },
          h('i', { class: 'sw ok' }),
          'calls',
          h('i', { class: 'sw bad' }),
          'failed',
        ),
        barRows(
          metrics.map((m) => ({ label: m.tool_name, value: m.call_count, bad: m.error_count })),
          { caption: `Calls per tool of ${s.name}`, empty: 'No calls yet.' },
        ),
      ),
    ),
  ];
}

function quarantinePanel(s, trust, app) {
  const d = trust.drift ?? { changed: [], added: [], removed: [] };
  return h(
    'section',
    { class: 'quarantine', 'aria-labelledby': 'q-title' },
    h('h2', { id: 'q-title' }, `${s.name} changed its tools`),
    h(
      'p',
      null,
      'Its tools differ from the ones you approved, so it is quarantined: none of its tools can be called until you review the change. A changed description can carry instructions to the model.',
    ),
    d.changed.map((c) =>
      h(
        'div',
        { class: 'diff' },
        h('div', { class: 'diff-tool mono' }, c.tool),
        c.description
          ? h(
              'div',
              { class: 'diff-desc' },
              h('div', { class: 'label' }, 'Description before'),
              h('pre', { class: 'code del' }, c.description.before),
              h('div', { class: 'label' }, 'Description now'),
              h('pre', { class: 'code ins' }, c.description.after),
            )
          : null,
        c.input_schema
          ? h(
              'div',
              { class: 'small' },
              'Input schema: ',
              [
                c.input_schema.added.length ? `added ${c.input_schema.added.join(', ')}` : null,
                c.input_schema.removed.length
                  ? `removed ${c.input_schema.removed.join(', ')}`
                  : null,
                c.input_schema.changed.length
                  ? `changed ${c.input_schema.changed.join(', ')}`
                  : null,
              ]
                .filter(Boolean)
                .join('; '),
            )
          : null,
        c.annotations
          ? h(
              'div',
              { class: 'small' },
              `Annotations: ${JSON.stringify(c.annotations.before)} → ${JSON.stringify(c.annotations.after)}`,
            )
          : null,
      ),
    ),
    d.added.length
      ? h('div', { class: 'small' }, h('strong', null, 'New tools: '), d.added.join(', '))
      : null,
    d.removed.length
      ? h('div', { class: 'small' }, h('strong', null, 'Removed tools: '), d.removed.join(', '))
      : null,
    trust.flagged_tools?.length ? flaggedPanel(trust.flagged_tools) : null,
    h(
      'div',
      { class: 'actions wrap' },
      action('Keep disabled', async () => {
        await api(at(s.id, '/keep-disabled'), 'POST');
        notify(`${s.name} stays disabled`);
        await app.refresh();
      }),
      h(
        'button',
        {
          class: 'btn warning-solid',
          type: 'button',
          on: {
            click: async () => {
              const yes = await confirmDialog({
                title: `Approve the new tools of ${s.name}?`,
                body: h(
                  'p',
                  null,
                  'Its current tools become the approved ones and it can be enabled again.',
                ),
                confirm: 'Approve changes',
                tone: 'primary',
              });
              if (!yes) return;
              try {
                await api(at(s.id, '/approve'), 'POST', { hashes: trust.hashes });
                notify(`${s.name} approved`);
                await app.refresh();
              } catch (err) {
                notify(err.message, 'danger');
              }
            },
          },
        },
        'Approve changes…',
      ),
    ),
  );
}

const FLAG_TEXT = {
  'invisible-chars': 'invisible characters',
  'instruction-override': 'asks to ignore instructions',
  'hidden-tag': 'hidden markup',
  exfiltration: 'asks to send data elsewhere',
  'secret-access': 'asks for secrets',
  'conceal-from-user': 'asks to hide things from you',
};

function flaggedPanel(flagged) {
  return h(
    'div',
    { class: 'alert warning' },
    h('strong', null, 'Suspicious tool descriptions'),
    h(
      'ul',
      { class: 'list-plain' },
      flagged.map((f) =>
        h(
          'li',
          null,
          h('span', { class: 'mono' }, f.tool),
          `: ${f.flags.map((x) => FLAG_TEXT[x] ?? x).join(', ')}`,
        ),
      ),
    ),
  );
}

function authPanel(s, auth) {
  if (auth.status === 'authorized')
    return h(
      'div',
      { class: 'alert success' },
      `Signed in${auth.issuer ? ` at ${auth.issuer}` : ''}.`,
    );
  const out = h('div', { class: 'row gap' });
  const start = action(
    'Start sign-in',
    async () => {
      const r = await api(at(s.id, '/auth'), 'POST');
      if (r.authorize_url) {
        mount(
          out,
          link(linkCtx, 'Open the sign-in page ↗', r.authorize_url),
          h('span', { class: 'muted small' }, new URL(r.authorize_url).host),
        );
      } else
        mount(
          out,
          h('span', null, r.status === 'authorized' ? 'Signed in.' : 'Nothing to sign in to.'),
        );
    },
    { kind: 'primary', busy: 'Starting…' },
  );
  if (auth.authorize_url) mount(out, link(linkCtx, 'Open the sign-in page ↗', auth.authorize_url));
  return h(
    'div',
    { class: 'alert info' },
    h('strong', null, `${s.name} asks you to sign in.`),
    h('span', null, 'The sign-in page opens in a new tab; it returns here when you are done.'),
    h('div', { class: 'row gap' }, auth.authorize_url ? null : start, out),
  );
}

async function toolsPart(s) {
  const full = await api(at(s.id));
  if (!full.tools.length)
    return h(
      'div',
      { class: 'empty' },
      s.indexed_at
        ? 'This server lists no tools.'
        : 'Not indexed yet: Re-index connects it and lists its tools.',
    );
  const ctx = {
    ...linkCtx,
    async callRaw(_tool, args) {
      return api(at(s.id, '/call'), 'POST', { tool: args.tool, arguments: args.arguments ?? {} });
    },
  };
  return h(
    'ul',
    { class: 'tool-list' },
    full.tools.map((t) => {
      const slot = h('div', { class: 'tool-body' });
      const item = h(
        'details',
        {
          class: 'tool-item',
          on: {
            toggle: () => {
              if (!item.open || slot.childNodes.length) return;
              mount(
                slot,
                renderTester(
                  {
                    found: true,
                    server: s.name,
                    tool: t.name,
                    title: t.title,
                    description: t.description,
                    input_schema: t.input_schema,
                    annotations: t.annotations ?? {},
                    enabled: s.enabled,
                  },
                  ctx,
                ),
                h(
                  'details',
                  { class: 'raw' },
                  h('summary', null, 'Input schema (JSON)'),
                  h('pre', { class: 'code' }, JSON.stringify(t.input_schema, null, 2)),
                ),
                t.output_schema
                  ? h(
                      'details',
                      { class: 'raw' },
                      h('summary', null, 'Output schema (JSON)'),
                      h('pre', { class: 'code' }, JSON.stringify(t.output_schema, null, 2)),
                    )
                  : null,
              );
            },
          },
        },
        h(
          'summary',
          null,
          h('span', { class: 'mono name' }, t.name),
          h('span', { class: 'tool-desc clamp1' }, t.title ?? t.description),
          h('span', { class: 'badges inline' }, annotationBadges(t.annotations ?? {})),
        ),
        slot,
      );
      return h('li', null, item);
    }),
  );
}

async function configPart(s, app) {
  const secrets = await api(at(s.id, '/secrets'));
  const stored = new Map(secrets.map((x) => [x.key.toLowerCase(), x]));
  const keys = [
    ...Object.keys(s.env).map((k) => ({ key: k, kind: 'env', inConfig: s.env[k] !== '' })),
    ...Object.keys(s.headers).map((k) => ({
      key: k,
      kind: 'header',
      inConfig: s.headers[k] !== '',
    })),
  ];
  const extra = secrets.filter(
    (x) =>
      !x.key.startsWith('oauth:') && !keys.some((k) => k.key.toLowerCase() === x.key.toLowerCase()),
  );
  for (const x of extra)
    keys.push({ key: x.key, kind: s.transport === 'stdio' ? 'env' : 'header', inConfig: false });
  const reload = async (note) => {
    notify(note);
    await app.refresh();
  };

  const rows = keys.map((k) => {
    const secret = stored.get(k.key.toLowerCase());
    const missing = s.missing_secrets?.includes(k.key);
    const slot = h('td', { class: 'set-slot', colspan: '4' });
    const slotRow = h('tr', { class: 'set-row', hidden: true }, slot);
    const source = secret
      ? h('span', { class: 't-ok' }, `✓ secret store · ${ago(secret.updated_at)}`)
      : k.inConfig
        ? h('span', null, 'written in the config')
        : missing
          ? h('span', { class: 't-warn' }, '! missing')
          : h('span', { class: 'muted' }, 'empty');
    return [
      h(
        'tr',
        null,
        h('td', { class: 'mono' }, k.key),
        h('td', { class: 'col-kind' }, k.kind),
        h('td', null, source),
        h(
          'td',
          null,
          h(
            'div',
            { class: 'cell-actions' },
            h(
              'button',
              {
                class: 'btn sm',
                type: 'button',
                'aria-expanded': 'false',
                on: {
                  click: (e) => {
                    const show = slotRow.hidden;
                    slotRow.hidden = !show;
                    e.currentTarget.setAttribute('aria-expanded', String(show));
                    if (show) {
                      mount(slot, secretForm(s, k.key, false, reload));
                      slot.querySelector('input')?.focus();
                    }
                  },
                },
              },
              secret ? 'Replace…' : 'Set…',
            ),
            k.inConfig && !secret
              ? action('Move to secret store', async () => {
                  await api(at(s.id, `/secrets/${encodeURIComponent(k.key)}/from-config`), 'POST');
                  await reload(`${k.key} moved to the secret store`);
                })
              : null,
            secret
              ? h(
                  'button',
                  {
                    class: 'btn sm danger-ghost',
                    type: 'button',
                    on: {
                      click: async () => {
                        const yes = await confirmDialog({
                          title: `Delete the secret ${k.key}?`,
                          body: h(
                            'p',
                            null,
                            `${s.name} no longer gets it; the next connection goes without it.`,
                          ),
                          confirm: 'Delete secret',
                        });
                        if (!yes) return;
                        try {
                          await api(at(s.id, `/secrets/${encodeURIComponent(k.key)}`), 'DELETE');
                          await reload(`${k.key} deleted`);
                        } catch (err) {
                          notify(err.message, 'danger');
                        }
                      },
                    },
                  },
                  'Delete',
                )
              : null,
          ),
        ),
      ),
      slotRow,
    ];
  });

  return [
    panel(
      'Environment and headers',
      h('span', { class: 'muted small' }, 'Key names only: values are never shown'),
      keys.length
        ? h(
            'div',
            { class: 'table-wrap' },
            h(
              'table',
              { class: 'tbl' },
              h(
                'thead',
                null,
                h(
                  'tr',
                  null,
                  h('th', { scope: 'col' }, 'Key'),
                  h('th', { scope: 'col', class: 'col-kind' }, 'Kind'),
                  h('th', { scope: 'col' }, 'Value'),
                  h('th', { scope: 'col', class: 'col-actions' }, 'Actions'),
                ),
              ),
              h('tbody', null, rows),
            ),
          )
        : h('div', { class: 'muted' }, 'This server declares no environment variables or headers.'),
    ),
    panel(
      'Add a secret',
      null,
      h(
        'p',
        { class: 'muted small' },
        `For a key the server does not declare yet: ${s.transport === 'stdio' ? 'an environment variable' : 'a header'} it gets on its next connection.`,
      ),
      secretForm(s, null, true, reload),
    ),
    panel(
      'Or in a terminal',
      null,
      h('p', { class: 'muted small' }, 'The CLI asks for the value without echoing it.'),
      copyable(secretCommand(s.name)),
    ),
  ];
}

/**
 * A secret typed into the page: a masked input outside any <form> (no password-manager save,
 * no submit navigation), sent once over loopback with the launch token, then cleared. The
 * answer carries only the key; the value is never shown, logged or put in a URL.
 */
function secretForm(s, key, isNew, reload) {
  const keyInput = key
    ? null
    : h('input', {
        class: 'input mono',
        placeholder: 'KEY_NAME',
        autocomplete: 'off',
        spellcheck: 'false',
      });
  const value = h('input', {
    class: 'input mono',
    type: 'password',
    autocomplete: 'new-password',
    spellcheck: 'false',
    placeholder: 'value',
    'data-secret': '1',
  });
  const save = action(
    'Save secret',
    async () => {
      const k = key ?? keyInput.value.trim();
      if (!k) throw new Error('Name the key first');
      if (!value.value) throw new Error('Type the value first');
      const v = value.value;
      value.value = '';
      await api(at(s.id, `/secrets/${encodeURIComponent(k)}${isNew ? '?new=1' : ''}`), 'PUT', {
        value: v,
      });
      if (keyInput) keyInput.value = '';
      await reload(`${k} saved to the secret store`);
    },
    { kind: 'primary', busy: 'Saving…' },
  );
  value.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') save.click();
  });
  return h(
    'div',
    { class: 'secret-form' },
    keyInput ? field('Key', keyInput) : null,
    field(key ? `Value of ${key}` : 'Value', value),
    h('div', { class: 'secret-save' }, save),
  );
}
