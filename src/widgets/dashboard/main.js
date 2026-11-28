/* global document, window, setTimeout, clearTimeout */
// Web dashboard served by the daemon at `/` (Codex, Cursor, OpenCode, any browser).
// Hash routes: #/servers[/<name>[/tools|config]], #/browse, #/logs, #/audit.
// Live: status every POLL_MS; the open view refreshes from the same tick.
import { h, mount } from '../lib/dom.js';
import { api, PID, VERSION } from './api.js';
import { serversView } from './servers.js';
import { browseView } from './browse.js';
import { logsView } from './logs.js';
import { auditView } from './audit.js';

const POLL_MS = 3000;
const TABS = [
  ['servers', 'Servers', serversView],
  ['browse', 'Browse', browseView],
  ['logs', 'Logs', logsView],
  ['audit', 'Audit', auditView],
];

const dark = window.matchMedia('(prefers-color-scheme: dark)');
const theme = () => (document.documentElement.dataset.theme = dark.matches ? 'dark' : 'light');
theme();
dark.addEventListener('change', theme);

/** Shared state every view reads; `go` changes the route. */
const app = {
  health: null,
  servers: [],
  metrics: [],
  down: false,
  /** The daemon answered with another pid than the one that served this page. */
  restarted: false,
  route: parseRoute(),
  go(hash) {
    if (window.location.hash === hash) onRoute();
    else window.location.hash = hash;
  },
  /** Poll now (after an action), not at the next tick. */
  refresh: () => tick(),
};

function parseRoute() {
  const [tab, server, part] = window.location.hash
    .replace(/^#\/?/, '')
    .split('/')
    .map((p) => {
      try {
        return decodeURIComponent(p);
      } catch {
        return '';
      }
    });
  return {
    tab: TABS.some(([id]) => id === tab) ? tab : 'servers',
    server: server || null,
    part: ['tools', 'config'].includes(part) ? part : 'overview',
  };
}

const status = h('div', { class: 'daemon', role: 'status', 'aria-live': 'polite' });
const banner = h('div', { class: 'banner-slot' });
const main = h('main', { id: 'main', class: 'main', tabindex: '-1' });
const nav = h(
  'nav',
  { class: 'tabs', 'aria-label': 'Sections' },
  TABS.map(([id, label]) => h('a', { href: `#/${id}`, class: 'tab', dataset: { tab: id } }, label)),
);

mount(
  document.getElementById('root'),
  h('a', { class: 'skip', href: '#main' }, 'Skip to content'),
  h(
    'header',
    { class: 'topbar' },
    h(
      'div',
      { class: 'brand' },
      h('span', { class: 'logo', 'aria-hidden': 'true' }),
      h('span', { class: 'product' }, 'agent-discover'),
      VERSION ? h('span', { class: 'version' }, `v${VERSION}`) : null,
    ),
    status,
    nav,
  ),
  banner,
  main,
);

let view = null;
let viewTab = null;

function onRoute() {
  app.route = parseRoute();
  for (const a of nav.querySelectorAll('a')) {
    if (a.dataset.tab === app.route.tab) a.setAttribute('aria-current', 'page');
    else a.removeAttribute('aria-current');
  }
  const [, label, make] = TABS.find(([id]) => id === app.route.tab);
  document.title = `${label} · agent-discover`;
  if (viewTab === app.route.tab && view.route) return view.route(app.route);
  view?.destroy?.();
  view = make(app);
  viewTab = app.route.tab;
  mount(main, view.el);
}

function paintStatus() {
  const h0 = app.health;
  const enabled = app.servers.filter((s) => s.enabled && !s.quarantined).length;
  mount(
    status,
    h('span', { class: ['dot', app.down ? 'h-down' : 'h-ok'], 'aria-hidden': 'true' }),
    app.down
      ? h('span', null, 'Daemon not reachable')
      : h(
          'span',
          null,
          h('span', { class: 'daemon-state' }, 'Daemon running'),
          h(
            'span',
            { class: 'muted daemon-facts' },
            ` · ${h0?.mode ?? ''} mode · ${enabled}/${app.servers.length} enabled`,
          ),
        ),
  );
  const notes = [];
  if (app.down)
    notes.push(
      h(
        'div',
        { class: 'banner danger', role: 'alert' },
        h('strong', null, 'agent-discover is not reachable. '),
        'Start it with ',
        h('code', null, 'npx agent-discover dashboard'),
        ` (or any MCP host that runs it). Retrying every ${POLL_MS / 1000} s.`,
      ),
    );
  else if (app.restarted)
    notes.push(
      h(
        'div',
        { class: 'banner warning', role: 'alert' },
        h('strong', null, 'The daemon restarted. '),
        'Reload the page to make changes again: the page carries the old launch’s token.',
        h(
          'button',
          { class: 'btn sm', type: 'button', on: { click: () => window.location.reload() } },
          'Reload',
        ),
      ),
    );
  mount(banner, notes);
}

let timer;
let inflight = null;

async function tick() {
  clearTimeout(timer);
  inflight ??= (async () => {
    try {
      const [health, servers, metrics] = await Promise.all([
        api('/api/health'),
        api('/api/servers'),
        api('/api/metrics'),
      ]);
      Object.assign(app, {
        health,
        servers,
        metrics,
        down: false,
        restarted: health.pid !== PID,
      });
    } catch {
      app.down = true;
    }
    paintStatus();
    await view?.update?.();
  })().finally(() => {
    inflight = null;
    timer = setTimeout(tick, POLL_MS);
  });
  return inflight;
}

window.addEventListener('hashchange', onRoute);
onRoute();
void tick();
