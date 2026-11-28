/* global window, URLSearchParams */
// Browse tab: search the MCP Registry mirror, npm and PyPI; open an entry's install plan
// (the exact command or endpoint, checks, what it needs) and install from there. The plan
// is the consent step: nothing runs before Install is pressed, and nothing has the focus
// by default but the plan's heading.
import { h, mount } from '../lib/dom.js';
import { action, badge, link, stateChip } from '../lib/ui.js';
import { planCard } from '../views/install.js';
import { api } from './api.js';
import { ago, field, notify, panel } from './kit.js';

const linkCtx = { openLink: (url) => window.open(url, '_blank', 'noopener,noreferrer') };

export function browseView(app) {
  const query = h('input', {
    type: 'search',
    class: 'input grow',
    placeholder: 'Search servers (e.g. github, postgres, weather)',
    'aria-label': 'Search servers',
  });
  const search = h('button', { class: 'btn primary', type: 'submit' }, 'Search');
  const registry = h('span', { class: 'muted small', 'aria-live': 'polite' });
  const results = h('div', { class: 'results', 'aria-live': 'polite' });
  const form = h(
    'form',
    {
      class: 'search-bar',
      role: 'search',
      on: {
        submit: (e) => {
          e.preventDefault();
          void find();
        },
      },
    },
    query,
    search,
  );
  const sync = action(
    'Sync registry',
    async () => {
      const r = await api('/api/registry/sync', 'POST');
      notify(`Registry mirror: ${r.mode} sync, ${r.fetched} entries`);
      await paintRegistry();
    },
    { busy: 'Syncing…', kind: 'ghost' },
  );
  const el = h(
    'div',
    { class: 'view browse' },
    panel(null, null, form, h('div', { class: 'row gap between-wrap' }, registry, sync)),
    results,
  );

  let last = null;
  const installedSig = () => app.servers.map((s) => `${s.name}:${s.registry_name}`).join('|');
  let sig = installedSig();

  async function paintRegistry() {
    try {
      const r = await api('/api/registry');
      registry.textContent = r.syncing
        ? 'Registry mirror: syncing…'
        : `Registry mirror: ${r.count} servers${r.synced_at ? `, synced ${ago(r.synced_at)}` : ', never synced'}${r.last_error ? ` (last sync failed: ${r.last_error})` : ''}`;
    } catch {
      registry.textContent = '';
    }
  }

  async function find() {
    const q = query.value.trim();
    if (!q) return query.focus();
    mount(results, h('div', { class: 'muted pad' }, `Searching for “${q}”…`));
    try {
      last = { q, r: await api(`/api/browse?query=${encodeURIComponent(q)}&limit=20`) };
      paintResults();
    } catch (err) {
      mount(results, h('div', { class: 'alert danger', role: 'alert' }, err.message));
    }
  }

  const installedAs = (e) =>
    app.servers.find(
      (s) =>
        (s.registry_name && s.registry_name === e.name) ||
        (e.source !== 'registry' && s.package_name === e.name),
    );

  function paintResults() {
    const { q, r } = last;
    mount(
      results,
      Object.entries(r.errors ?? {}).map(([source, err]) =>
        h('div', { class: 'alert warning small' }, `${source} search failed: ${err}`),
      ),
      r.servers.length
        ? h(
            'div',
            null,
            h(
              'h2',
              { class: 'section-title' },
              `${r.servers.length} result${r.servers.length === 1 ? '' : 's'} for “${q}”`,
            ),
            h('ul', { class: 'cards' }, r.servers.map(card)),
          )
        : h('div', { class: 'empty' }, `Nothing found for “${q}”. Try broader terms.`),
    );
  }

  function card(e) {
    const mine = installedAs(e);
    const p = e.packages[0];
    return h(
      'li',
      { class: 'card result' },
      h(
        'div',
        { class: 'result-head' },
        h('span', { class: 'mono name clamp1' }, e.name),
        e.version ? h('span', { class: 'muted small' }, `v${e.version}`) : null,
        badge(
          e.source === 'registry' ? 'MCP Registry' : e.source,
          e.source === 'registry' ? 'info' : 'neutral',
        ),
        e.status !== 'active' ? badge(e.status, 'warning') : null,
        mine ? stateChip('installed') : null,
      ),
      e.title ? h('div', { class: 'small' }, e.title) : null,
      e.description ? h('p', { class: 'desc clamp' }, e.description) : null,
      h(
        'div',
        { class: 'result-foot' },
        h(
          'div',
          { class: 'badges inline' },
          p ? badge(`${p.registry_type} ${p.identifier}`) : null,
          e.remotes.length ? badge(`remote ${e.remotes[0].type}`) : null,
          e.repository ? link(linkCtx, 'source ↗', e.repository) : null,
        ),
        mine
          ? h(
              'a',
              { class: 'btn sm', href: `#/servers/${encodeURIComponent(mine.name)}` },
              `Open ${mine.name}`,
            )
          : p || e.remotes.length
            ? h(
                'button',
                {
                  class: 'btn sm',
                  type: 'button',
                  'aria-label': `Review the install of ${e.name}`,
                  on: { click: () => void showPlan(e) },
                },
                'Review install…',
              )
            : h('span', { class: 'muted small' }, 'no installable package'),
      ),
    );
  }

  async function showPlan(e) {
    mount(results, h('div', { class: 'muted pad' }, `Checking ${e.name}…`));
    try {
      const params = new URLSearchParams({ source: e.source, name: e.name });
      if (e.version) params.set('version', e.version);
      const plan = await api(`/api/install/plan?${params}`);
      mount(results, planView(e, plan));
      results.querySelector('#plan-title')?.focus();
    } catch (err) {
      mount(
        results,
        h('div', { class: 'alert danger', role: 'alert' }, err.message),
        h('button', { class: 'btn', type: 'button', on: { click: paintResults } }, '← Results'),
      );
    }
  }

  function planView(e, plan) {
    const values = new Map();
    const needs = plan.requirements.filter((r) => !r.present);
    const inputs = needs.map((r) => {
      const input = h('input', {
        class: 'input mono',
        type: r.secret ? 'password' : 'text',
        autocomplete: r.secret ? 'new-password' : 'off',
        spellcheck: 'false',
        placeholder: r.secret ? 'secret value' : 'value',
        'data-secret': r.secret ? '1' : null,
        on: {
          input: (ev) =>
            ev.target.value ? values.set(r.key, ev.target.value) : values.delete(r.key),
        },
      });
      return field(
        `${r.key}${r.required ? ' *' : ''}`,
        input,
        [
          r.kind,
          r.required ? 'required' : 'optional',
          r.secret ? 'secret: stored in the OS keychain, never shown' : null,
          r.description,
        ]
          .filter(Boolean)
          .join(' · '),
      );
    });
    const status = h('div', { class: 'plan-status', 'aria-live': 'polite' });
    const install = (enable) =>
      action(
        enable ? 'Install and enable' : 'Install only',
        async () => {
          const missing = needs.filter((r) => r.required && !values.has(r.key));
          if (missing.length) throw new Error(`Set ${missing.map((r) => r.key).join(', ')} first`);
          const r = await api('/api/install', 'POST', {
            source: e.source,
            name: e.name,
            ...(e.version ? { version: e.version } : {}),
            enable,
            secrets: Object.fromEntries(values),
          });
          values.clear();
          for (const i of results.querySelectorAll('input')) i.value = '';
          notify(
            r.index_error
              ? `Installed ${r.name}; indexing failed: ${r.index_error}`
              : `Installed ${r.name} (${r.tool_count} tools${r.enabled ? ', enabled' : ''})`,
            r.index_error ? 'warning' : 'success',
          );
          await app.refresh();
          app.go(`#/servers/${encodeURIComponent(r.name)}`);
        },
        { kind: enable ? 'primary' : null, busy: 'Installing…' },
      );
    return panel(
      null,
      null,
      h(
        'button',
        { class: 'btn ghost sm back-btn', type: 'button', on: { click: paintResults } },
        '← Results',
      ),
      h(
        'h2',
        { id: 'plan-title', class: 'plan-title', tabindex: '-1' },
        plan.blocked
          ? `${plan.server} cannot be installed`
          : `Install ${plan.server}${(plan.version ?? e.version) ? ` ${plan.version ?? e.version}` : ''}?`,
      ),
      h('div', { class: 'muted small mono' }, `${e.name} · ${e.source}`),
      plan.description ? h('p', { class: 'desc' }, plan.description) : null,
      planCard(plan.view),
      plan.blocked ? h('div', { class: 'alert danger', role: 'alert' }, plan.blocked) : null,
      !plan.blocked && inputs.length
        ? h('div', { class: 'needs' }, h('h3', { class: 'label' }, 'It needs'), inputs)
        : null,
      h(
        'p',
        { class: 'muted small' },
        'Nothing runs until you press Install. Values typed here go only to this daemon over loopback; secrets go to the OS keychain (or the encrypted file) and are never shown again.',
      ),
      h(
        'div',
        { class: 'actions wrap' },
        plan.blocked ? null : install(true),
        plan.blocked ? null : install(false),
        h('button', { class: 'btn ghost', type: 'button', on: { click: paintResults } }, 'Cancel'),
        status,
      ),
    );
  }

  void paintRegistry();
  return {
    el,
    update() {
      // Installed badges follow installs and uninstalls made elsewhere.
      if (sig === installedSig()) return;
      sig = installedSig();
      if (last && results.querySelector('.cards')) paintResults();
    },
  };
}
