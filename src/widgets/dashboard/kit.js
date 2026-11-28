/* global document, navigator, setTimeout */
// Dashboard pieces shared by the views: confirm dialog, toasts, panels, time formats.
import { h, mount } from '../lib/dom.js';

const toasts = h('div', { class: 'toasts', role: 'status', 'aria-live': 'polite' });
document.body.append(toasts);

/** A short-lived note in the corner (outcomes of actions). */
export function notify(text, tone = 'success') {
  const t = h('div', { class: ['toast', tone] }, text);
  toasts.append(t);
  setTimeout(() => t.remove(), 4000);
}

/**
 * Ask before something destructive or consenting. The focus lands on Cancel, never on
 * the confirming button: Enter or Escape right away changes nothing.
 */
export function confirmDialog({ title, body, confirm, tone = 'danger' }) {
  return new Promise((resolve) => {
    const cancel = h('button', { class: 'btn', type: 'button', autofocus: true }, 'Cancel');
    const ok = h('button', { class: ['btn', tone], type: 'button' }, confirm);
    const id = `dlg-${Math.random().toString(36).slice(2)}`;
    const dlg = h(
      'dialog',
      { class: 'dialog', 'aria-labelledby': id },
      h('h2', { id, class: 'dialog-title' }, title),
      h('div', { class: 'dialog-body' }, body),
      h('div', { class: 'dialog-actions' }, cancel, ok),
    );
    const done = (v) => {
      dlg.close();
      dlg.remove();
      resolve(v);
    };
    cancel.addEventListener('click', () => done(false));
    ok.addEventListener('click', () => done(true));
    dlg.addEventListener('cancel', (e) => {
      e.preventDefault();
      done(false);
    });
    document.body.append(dlg);
    dlg.showModal();
    cancel.focus();
  });
}

/** A titled card. */
export function panel(title, aside, ...body) {
  return h(
    'section',
    { class: 'panel' },
    title || aside
      ? h(
          'header',
          { class: 'panel-head' },
          title ? h('h2', { class: 'panel-title' }, title) : null,
          aside ? h('div', { class: 'panel-aside' }, aside) : null,
        )
      : null,
    body,
  );
}

/** A command with a Copy button (clipboard is best effort). */
export function copyable(text, label = 'Copy') {
  const btn = h(
    'button',
    { class: 'btn sm ghost', type: 'button', 'aria-label': 'Copy command' },
    label,
  );
  btn.addEventListener('click', async () => {
    try {
      await navigator.clipboard.writeText(text);
      btn.textContent = 'Copied';
    } catch {
      btn.textContent = 'Select and copy';
    }
  });
  return h('div', { class: 'copyable' }, h('code', { class: 'code cmd' }, text), btn);
}

/** SQLite `datetime('now')` (UTC, no zone) or ISO → Date. */
export function parseTime(ts) {
  if (!ts) return null;
  const d = new Date(/[zZ+]/.test(ts) ? ts : `${ts.replace(' ', 'T')}Z`);
  return Number.isNaN(d.getTime()) ? null : d;
}

export function ago(ts) {
  const d = parseTime(ts);
  if (!d) return '—';
  const s = Math.max(0, Math.round((Date.now() - d.getTime()) / 1000));
  if (s < 60) return 'just now';
  if (s < 3600) return `${Math.round(s / 60)}m ago`;
  if (s < 86400) return `${Math.round(s / 3600)}h ago`;
  return `${Math.round(s / 86400)}d ago`;
}

export function clock(ts) {
  const d = parseTime(ts);
  return d
    ? d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' })
    : '—';
}

export function stamp(ts) {
  const d = parseTime(ts);
  return d
    ? d.toLocaleString([], {
        month: 'short',
        day: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit',
      })
    : '—';
}

const drawn = new WeakMap();
const FOCUSABLE = 'a[href],button,input,select,textarea,summary,[tabindex]';
const ident = (n) => `${n.tagName}|${n.getAttribute('href') ?? n.textContent}`;

/**
 * Draw `build()` into `el` only when `key` differs from the last draw, so a poll that finds
 * the same data leaves focus, text selection and inline errors alone. A redraw keeps the
 * focus on the same control (same label and target, else the same position).
 */
export function keyed(el, key, build) {
  if (drawn.get(el) === key) return;
  drawn.set(el, key);
  const a = document.activeElement;
  const before = a && el.contains(a) ? [...el.querySelectorAll(FOCUSABLE)] : null;
  mount(el, build());
  if (!before) return;
  const now = [...el.querySelectorAll(FOCUSABLE)];
  const target =
    now.find((n) => ident(n) === ident(a)) ??
    now[Math.min(before.indexOf(a), now.length - 1)] ??
    null;
  target?.focus({ preventScroll: true });
}

/** The person is typing in `el` (a poll must not redraw it). */
export function isEditing(el) {
  const a = document.activeElement;
  return Boolean(a && el.contains(a) && /^(INPUT|TEXTAREA|SELECT)$/.test(a.tagName));
}

/** A labelled field. */
export function field(label, control, hint) {
  const id = control.id || `f-${Math.random().toString(36).slice(2)}`;
  control.id = id;
  return h(
    'div',
    { class: 'field' },
    h('label', { for: id, class: 'field-label' }, label),
    control,
    hint ? h('div', { class: 'field-hint' }, hint) : null,
  );
}
