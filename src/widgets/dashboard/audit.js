/* global URLSearchParams */
// Audit tab: the append-only audit log (installs, approvals, enables, secret changes,
// tool calls), filtered by server and action, paged backwards from the newest entry.
// Secret values never reach the log; `detail` holds key names and masked arguments.
import { h, mount } from '../lib/dom.js';
import { badge } from '../lib/ui.js';
import { api } from './api.js';
import { field, panel, stamp } from './kit.js';

const PAGE = 25;
const ACTIONS = [
  'install',
  'uninstall',
  'enable',
  'disable',
  'approve',
  'deny',
  'quarantine',
  'release',
  'flag',
  'secret-set',
  'secret-delete',
  'call_tool',
  'sampling',
  'shutdown',
];
const TONE = {
  install: 'info',
  uninstall: 'warning',
  approve: 'success',
  deny: 'warning',
  quarantine: 'danger',
  flag: 'danger',
  'secret-set': 'info',
  'secret-delete': 'warning',
};

export function auditView(app) {
  const server = h('select', { class: 'input', on: { change: () => restart() } });
  const actionSel = h(
    'select',
    { class: 'input', on: { change: () => restart() } },
    h('option', { value: '' }, 'All actions'),
    ACTIONS.map((a) => h('option', { value: a }, a)),
  );
  const table = h('div', { class: 'table-wrap' });
  const pager = h('nav', { class: 'pager', 'aria-label': 'Audit pages' });
  const el = h(
    'div',
    { class: 'view audit' },
    panel(
      'Audit log',
      h('div', { class: 'filters' }, field('Server', server), field('Action', actionSel)),
      table,
      pager,
    ),
  );

  /** `before` cursors of the pages above this one; the newest page has none. */
  let cursors = [];
  let before = null;
  let names = '';
  /** What the shown page was drawn from: a poll that finds the same redraws nothing. */
  let shown = null;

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

  function restart() {
    cursors = [];
    before = null;
    void load(true);
  }

  async function load(force = false) {
    const q = new URLSearchParams({ limit: String(PAGE) });
    if (server.value) q.set('server', server.value);
    if (actionSel.value) q.set('action', actionSel.value);
    if (before) q.set('before', String(before));
    let r;
    try {
      r = await api(`/api/audit?${q}`);
    } catch {
      return;
    }
    const sig = `${before}:${r.entries[0]?.id}:${r.total}`;
    if (!force && sig === shown) return;
    shown = sig;
    mount(
      table,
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
                ['When', 'Action', 'Server', 'Tool', 'Detail'].map((c) =>
                  h('th', { scope: 'col' }, c),
                ),
              ),
            ),
            h(
              'tbody',
              null,
              r.entries.map((e) =>
                h(
                  'tr',
                  { class: e.is_error ? 'is-bad' : null },
                  h('td', { class: 'nowrap' }, stamp(e.ts)),
                  h('td', null, badge(e.action, TONE[e.action] ?? 'neutral')),
                  h('td', { class: 'mono' }, e.server ?? '—'),
                  h('td', { class: 'mono' }, e.tool ?? '—'),
                  h(
                    'td',
                    { class: 'detail-cell' },
                    e.duration_ms !== undefined && e.duration_ms !== null
                      ? `${e.duration_ms} ms `
                      : '',
                    e.detail
                      ? h(
                          'details',
                          { class: 'audit-detail' },
                          h('summary', { class: 'mono clamp1' }, JSON.stringify(e.detail)),
                          h('pre', { class: 'code' }, JSON.stringify(e.detail, null, 2)),
                        )
                      : null,
                  ),
                ),
              ),
            ),
          )
        : h('div', { class: 'empty' }, 'No audit entries match.'),
    );
    const last = r.entries.at(-1)?.id;
    const first = cursors.length * PAGE + 1;
    mount(
      pager,
      h(
        'button',
        {
          class: 'btn sm',
          type: 'button',
          disabled: cursors.length === 0,
          on: {
            click: () => {
              before = cursors.pop() ?? null;
              void load(true);
            },
          },
        },
        '← Newer',
      ),
      h(
        'span',
        { class: 'muted small' },
        r.total ? `${first}–${first + r.entries.length - 1} of ${r.total}` : '0 entries',
      ),
      h(
        'button',
        {
          class: 'btn sm',
          type: 'button',
          disabled: !last || first + r.entries.length - 1 >= r.total,
          on: {
            click: () => {
              cursors.push(before);
              before = last;
              void load(true);
            },
          },
        },
        'Older →',
      ),
    );
  }

  paintServers();
  void load(true);
  return {
    el,
    async update() {
      paintServers();
      // Only the newest page follows the log live; an older page stays where it is.
      if (before === null) await load();
    },
  };
}
