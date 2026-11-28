/* global URLSearchParams */
// Logs tab: the daemon's in-memory call log (newest first), live, with calls per minute
// over the last half hour. A failed call shows its error text; arguments and successful
// output are never logged (domain/log.ts).
import { h, mount } from '../lib/dom.js';
import { timeline } from '../lib/charts.js';
import { api } from './api.js';
import { clock, field, keyed, panel, parseTime } from './kit.js';

const MINUTES = 30;
const ROWS = 100;
const KINDS = [
  ['call', 'Tool calls'],
  ['', 'Everything'],
  ['elicitation', 'Questions'],
  ['notification', 'Notifications'],
  ['progress', 'Progress'],
  ['ping', 'Health checks'],
  ['sampling', 'Sampling'],
];

/** Calls per minute, oldest first, the last `MINUTES` minutes up to now. */
export function perMinute(entries, now = Date.now()) {
  const end = Math.floor(now / 60_000);
  const buckets = Array.from({ length: MINUTES }, (_, i) => {
    const m = end - MINUTES + 1 + i;
    const d = new Date(m * 60_000);
    return {
      m,
      label: d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
      ok: 0,
      bad: 0,
    };
  });
  for (const e of entries) {
    const t = parseTime(e.timestamp);
    if (!t) continue;
    const b = buckets[Math.floor(t.getTime() / 60_000) - (end - MINUTES + 1)];
    if (b) b[e.success ? 'ok' : 'bad']++;
  }
  return buckets;
}

export function logsView(app) {
  const server = h('select', { class: 'input', on: { change: () => void load() } });
  const kind = h(
    'select',
    { class: 'input', on: { change: () => void load() } },
    KINDS.map(([v, l]) => h('option', { value: v }, l)),
  );
  const chart = h('div', { class: 'chart-slot' });
  const total = h('span', { class: 'muted small' });
  const table = h('div', { class: 'table-wrap' });
  const el = h(
    'div',
    { class: 'view logs' },
    panel(
      'Calls per minute',
      h(
        'span',
        { class: 'legend' },
        h('i', { class: 'sw ok' }),
        'ok',
        h('i', { class: 'sw bad' }),
        'failed',
        total,
      ),
      chart,
    ),
    panel(
      'Log',
      h('div', { class: 'filters' }, field('Server', server), field('Kind', kind)),
      table,
    ),
  );

  let names = '';
  function paintServers() {
    const list = app.servers.map((s) => s.name).sort();
    if (list.join('|') === names) return;
    names = list.join('|');
    const keep = server.value;
    mount(
      server,
      h('option', { value: '' }, 'All servers'),
      list.map((n) => h('option', { value: n }, n)),
    );
    server.value = list.includes(keep) ? keep : '';
  }

  async function load() {
    const q = new URLSearchParams({ limit: '500' });
    if (kind.value) q.set('kind', kind.value);
    if (server.value) q.set('server', server.value);
    let r;
    try {
      r = await api(`/api/logs?${q}`);
    } catch {
      return; // the header says the daemon is down
    }
    const recent = perMinute(r.entries);
    const sum = recent.reduce((n, b) => n + b.ok + b.bad, 0);
    total.textContent = ` · ${sum} in ${MINUTES} min · ${r.total} kept`;
    keyed(chart, JSON.stringify(recent), () =>
      timeline(recent, {
        caption: `Calls per minute over the last ${MINUTES} minutes: ${sum} in total, ${recent.reduce((n, b) => n + b.bad, 0)} failed`,
      }),
    );
    const shown = r.entries.slice(0, ROWS);
    keyed(table, JSON.stringify(shown), () =>
      r.entries.length
        ? h(
            'table',
            { class: 'tbl' },
            h(
              'thead',
              null,
              h(
                'tr',
                null,
                ['Time', 'Server', 'Tool', 'Kind', 'Latency', 'Result'].map((c) =>
                  h('th', { scope: 'col' }, c),
                ),
              ),
            ),
            h(
              'tbody',
              null,
              shown.map((e) =>
                h(
                  'tr',
                  { class: e.success ? null : 'is-bad' },
                  h('td', { class: 'nowrap' }, clock(e.timestamp)),
                  h('td', { class: 'mono' }, e.server),
                  h('td', { class: 'mono' }, e.tool),
                  h('td', null, e.kind),
                  h('td', { class: 'num' }, e.latency_ms ? `${e.latency_ms} ms` : '—'),
                  h(
                    'td',
                    { class: 'result-cell' },
                    e.success
                      ? h('span', { class: 't-ok' }, 'ok')
                      : h('span', { class: 't-bad' }, 'failed'),
                    e.response
                      ? h('span', { class: 'muted clamp1 resp', title: e.response }, e.response)
                      : null,
                  ),
                ),
              ),
            ),
          )
        : h('div', { class: 'empty' }, 'Nothing logged yet. Calls show up here as they happen.'),
    );
  }

  paintServers();
  void load();
  return {
    el,
    async update() {
      paintServers();
      await load();
    },
  };
}
