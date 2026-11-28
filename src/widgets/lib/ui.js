// Shared presentational pieces (chips, badges, links). Pure DOM via h().
import { SAFE_HREF, h } from './dom.js';

const TONE = {
  QUARANTINED: 'danger',
  connected: 'success',
  enabled: 'success',
  installed: 'info',
  available: 'neutral',
};

/** One word for an installed server's state, most significant first (mirrors text.ts). */
export function serverState(s) {
  return s.quarantined
    ? 'QUARANTINED'
    : s.connected
      ? 'connected'
      : s.enabled
        ? 'enabled'
        : 'installed';
}

export function stateChip(state) {
  return h('span', { class: ['chip', TONE[state] ?? 'neutral'] }, state.toLowerCase());
}

const HEALTH = { healthy: 'ok', unhealthy: 'down', unknown: 'unknown' };

export function healthDot(status = 'unknown') {
  return h('span', {
    class: ['dot', `h-${HEALTH[status] ?? 'unknown'}`],
    title: `Health: ${status}`,
    'aria-label': `health ${status}`,
  });
}

export function badge(text, tone = 'neutral', title) {
  return h('span', { class: ['badge', tone], title }, text);
}

export function annotationBadges(a = {}) {
  const out = [];
  if (a.readOnlyHint) out.push(badge('read-only', 'success'));
  if (a.destructiveHint) out.push(badge('destructive', 'danger'));
  if (a.openWorldHint) out.push(badge('open-world', 'info'));
  return out;
}

/** An external link the host opens (repositories, resource links); other schemes stay plain text. */
export function link(ctx, label, url) {
  if (!SAFE_HREF.test(String(url))) return h('span', null, label);
  return h(
    'a',
    {
      class: 'link',
      href: url,
      on: {
        click: (e) => {
          e.preventDefault();
          ctx.openLink(url);
        },
      },
    },
    label,
  );
}

export function plural(n, word) {
  return `${n} ${word}${n === 1 ? '' : 's'}`;
}

export function header(title, subtitle) {
  return h(
    'header',
    { class: 'row between head' },
    h(
      'div',
      null,
      h('div', { class: 'title' }, title),
      subtitle ? h('div', { class: 'muted' }, subtitle) : null,
    ),
  );
}

/** Run an async action from a button: disables it, shows progress, surfaces errors inline. */
export function action(label, fn, opts = {}) {
  const btn = h(
    'button',
    { class: ['btn', opts.kind], type: 'button', title: opts.title, 'aria-label': opts.aria },
    label,
  );
  btn.addEventListener('click', async () => {
    btn.disabled = true;
    const prev = btn.textContent;
    btn.textContent = opts.busy ?? `${label}…`;
    if (btn.nextElementSibling?.classList.contains('inline-error')) btn.nextElementSibling.remove();
    try {
      await fn();
    } catch (err) {
      btn.textContent = prev;
      btn.disabled = false;
      btn.after(h('span', { class: 'inline-error', role: 'alert' }, err.message));
      return;
    }
    if (btn.isConnected) {
      btn.textContent = opts.done ?? prev;
      btn.disabled = Boolean(opts.done);
    }
  });
  return btn;
}
