// agent-discover inside Claude Code: the /discover pane (servers, server detail, browse
// and install, logs, audit, upstream questions), a status line entry, toasts, an
// attention band and one context block telling the model what is enabled. Everything
// goes through the daemon's REST API; mutations carry its per-launch token. The pane
// never takes a secret value: it shows the CLI command that asks for one.
import { atom, read, update } from 'claude-code';
import type { EngineInterface, Register } from 'claude-code';

import type {
  AgentDiscoverAudit,
  AgentDiscoverBrowse,
  AgentDiscoverConfigKey,
  AgentDiscoverDetail,
  AgentDiscoverElicitation,
  AgentDiscoverField,
  AgentDiscoverPlan,
  AgentDiscoverRoute,
  AgentDiscoverSection,
  AgentDiscoverServer,
  AgentDiscoverSnapshot,
  AgentDiscoverTab,
} from '../types';
import {
  AUDIT_PAGE,
  Band,
  Pane,
  baseKey,
  controlSignature,
  errorLines,
  invalidAnswers,
  isField,
  isRisky,
  isStillSafe,
  landingKey,
  missingAnswers,
  needsAttention,
  printable,
  questionLandingKey,
  sortServers,
  textKey,
  type Actions,
} from './view';

const PANE = 'agent-discover';
const TICK_MS = 5_000;
const IDLE_TICKS = 6; // 30 s between polls while the pane is closed and nobody is asked
const VIEW_TICKS = 2; // the open view's data every 10 s
const LOG_LIMIT = 30;
const PANE_ROWS = 40; // inline height wanted: detail views run long
/** A fallback only: the band is gone once it draws with the pane open (bandGone). */
const BAND_GONE_MAX_MS = 1_000;
const TAKE_KEYS_TRIES = 20;
const TAKE_KEYS_STEP_MS = 50;
/** Resolves when the band has drawn itself away after its Answer or Review press. */
let bandGone: (() => void) | null = null;
/**
 * $.store key: `<daemon origin> <server name>` -> the tool hashes the person chose to keep
 * disabled. The store is the plugin's, shared by every session: an entry is one daemon's.
 */
const KEPT = 'kept';

const snapshot = atom({ plugin: 'agent-discover', key: 'snapshot' } as const, null);
const route = atom({ plugin: 'agent-discover', key: 'route' } as const, {
  tab: 'servers',
  server: null,
});
const detail = atom({ plugin: 'agent-discover', key: 'detail' } as const, null);
const tool = atom({ plugin: 'agent-discover', key: 'tool' } as const, null);
const confirm = atom({ plugin: 'agent-discover', key: 'confirm' } as const, null);
const browse = atom({ plugin: 'agent-discover', key: 'browse' } as const, null);
const plan = atom({ plugin: 'agent-discover', key: 'plan' } as const, null);
const logs = atom({ plugin: 'agent-discover', key: 'logs' } as const, null);
const audit = atom({ plugin: 'agent-discover', key: 'audit' } as const, null);
const busy = atom({ plugin: 'agent-discover', key: 'busy' } as const, null);
const notice = atom({ plugin: 'agent-discover', key: 'notice' } as const, null);
const dismissed = atom({ plugin: 'agent-discover', key: 'dismissed' } as const, null);
const editing = atom({ plugin: 'agent-discover', key: 'editing' } as const, null);
const paneOpen = atom({ plugin: 'agent-discover', key: 'paneOpen' } as const, false);
const answers = atom({ plugin: 'agent-discover', key: 'answers' } as const, {});
const focused = atom({ plugin: 'agent-discover', key: 'focused' } as const, null);
const rev = atom({ plugin: 'agent-discover', key: 'rev' } as const, 0);
const order = atom({ plugin: 'agent-discover', key: 'order' } as const, []);
const gen = atom({ plugin: 'agent-discover', key: 'gen' } as const, 0);
const seeds = atom({ plugin: 'agent-discover', key: 'seeds' } as const, {});
const section = atom({ plugin: 'agent-discover', key: 'section' } as const, 'overview');

// REST bodies are daemon JSON; read defensively, never trusted for shape.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Json = Record<string, any>;

const list = (v: unknown): Json[] => (Array.isArray(v) ? (v as Json[]) : []);
const text = (v: unknown): string | null => (typeof v === 'string' && v !== '' ? v : null);
const keys = (v: unknown): string[] =>
  v && typeof v === 'object' && !Array.isArray(v) ? Object.keys(v) : [];

const origin = async ($: EngineInterface) =>
  `http://127.0.0.1:${(await $.env.get('AGENT_DISCOVER_PORT')) ?? '3424'}`;

/** Every string of a daemon answer made drawable (`printable`): the one way data enters. */
function drawable(v: unknown, isVisible: boolean): unknown {
  if (typeof v === 'string') return printable(v, isVisible);
  if (Array.isArray(v)) return v.map((x) => drawable(x, isVisible));
  if (v && typeof v === 'object')
    return Object.fromEntries(
      Object.entries(v).map(([k, x]) => [printable(k, isVisible), drawable(x, isVisible)]),
    );
  return v;
}

/**
 * One /api call. State-changing ones carry the daemon's per-launch token (GET /api/token).
 * Upstream text in the answer (descriptions, stderr, registry entries) is made drawable;
 * `isVisible` shows its escape sequences instead of dropping them.
 */
async function api(
  $: EngineInterface,
  path: string,
  method = 'GET',
  body?: unknown,
  isVisible = false,
): Promise<Json> {
  const base = await origin($);
  const headers: Record<string, string> = {};
  if (method !== 'GET') {
    const t = await bounded($, $.http.fetch(`${base}/api/token`));
    if (!t.ok) throw new Error(`GET /api/token: ${t.status}`);
    headers['X-Agent-Discover-Token'] = String((JSON.parse(t.text) as Json).token);
  }
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  const res = await bounded(
    $,
    $.http.fetch(`${base}${path}`, {
      method,
      headers,
      ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
    }),
    method === 'GET' ? API_TIMEOUT_MS : ACTION_TIMEOUT_MS,
  );
  let data: Json = {};
  try {
    data = drawable(JSON.parse(res.text), isVisible) as Json;
  } catch {
    /* not JSON: the status says enough */
  }
  if (!res.ok) throw new Error(text(data.error) ?? `${method} ${path}: ${res.status}`);

  return data;
}

const at = (id: number, sub = '') => `/api/servers/${id}${sub}`;

/** HH:MM:SS now, for an outcome that repeats (a Refresh while down). */
const clockTime = (d = new Date()) =>
  [d.getHours(), d.getMinutes(), d.getSeconds()].map((n) => String(n).padStart(2, '0')).join(':');

/** How long one REST read may take: a hung daemon must not stall a poll or the prompt. */
const API_TIMEOUT_MS = 8_000;
/**
 * How long an action may take: past the daemon's own budgets (a health check 5 s, a connect
 * 30 s are not all; enabling may index first), yet under the engine's 30 s for one fetch.
 */
const ACTION_TIMEOUT_MS = 28_000;

/** An outcome said as it is, without the action's label. */
class Said extends Error {}
/** The pane stopped waiting; the daemon goes on and its result comes with a later poll. */
class StillRunning extends Error {}

/** `p`, or a rejection once `ms` passed; the caller fails open (offline, no block). */
async function bounded<T>($: EngineInterface, p: Promise<T>, ms = API_TIMEOUT_MS): Promise<T> {
  return Promise.race([
    p,
    $.clock.sleep(ms).then(() => {
      throw new StillRunning(`no answer within ${ms / 1000} s`);
    }),
  ]);
}

function fields(schema: Json): AgentDiscoverField[] {
  const required = new Set(list(schema.required).map(String));
  return Object.entries((schema.properties ?? {}) as Record<string, Json>).map(([name, p]) => ({
    name,
    title: String(p.title ?? name),
    type: ['number', 'integer', 'boolean'].includes(p.type) ? p.type : 'string',
    options: p.type === 'boolean' ? ['true', 'false'] : list(p.enum).map(String),
    required: required.has(name),
    default: p.default === undefined || p.default === null ? '' : String(p.default),
  }));
}

async function keptHashes($: EngineInterface): Promise<Record<string, string>> {
  const v = await $.store.get(KEPT);
  return v && typeof v === 'object' ? (v as Record<string, string>) : {};
}

const OUTCOME = { accept: 'answered', decline: 'declined', cancel: 'cancelled' } as const;

const keptKey = async ($: EngineInterface, name: string) => `${await origin($)} ${name}`;

async function setKept($: EngineInterface, name: string, hashes: string | null) {
  const key = await keptKey($, name);
  const { [key]: _, ...rest } = await keptHashes($);
  await $.store.set(KEPT, hashes === null ? rest : { ...rest, [key]: hashes });
}

async function poll($: EngineInterface): Promise<AgentDiscoverSnapshot> {
  const base = await origin($);
  try {
    const [status, rows, pending, health] = await Promise.all([
      api($, '/api/status'),
      api($, '/api/servers'),
      api($, '/api/elicitations').catch((): Json => ({ entries: [] })),
      api($, '/api/health').catch((): Json => ({})),
    ]);
    const byName = new Map(list(rows).map((r) => [String(r.name), r]));
    const kept = await keptHashes($);
    const servers = await Promise.all(
      list(status.servers).map(async (s): Promise<AgentDiscoverServer> => {
        const row = byName.get(String(s.name)) ?? {};
        const name = String(s.name);
        const id = Number(row.id ?? 0);
        const quarantined = Boolean(s.quarantined);
        // Kept off stands for the tools the person saw: a newer change asks again.
        let isKept = false;
        const was = kept[`${base} ${name}`];
        if (quarantined && was !== undefined) {
          const trust = await api($, at(id, '/trust')).catch((): Json => ({}));
          isKept = list(trust.hashes).map(String).join(',') === was;
          if (!isKept) await setKept($, name, null);
        }
        return {
          id,
          name,
          description: String(s.description ?? ''),
          transport: String(s.transport ?? ''),
          enabled: Boolean(s.enabled),
          quarantined,
          tool_count: Number(s.tool_count ?? 0),
          health_status: String(s.health_status ?? 'unknown'),
          error_count: Number(s.error_count ?? 0),
          registry_status: text(s.registry_status),
          registry_name: text(row.registry_name),
          package_name: text(row.package_name),
          kept: isKept,
          missing: list(row.missing_secrets).map(String),
        };
      }),
    );
    const elicitations = list(pending.entries).map(
      (q): AgentDiscoverElicitation => ({
        id: String(q.id),
        server: String(q.serverName ?? ''),
        message: String(q.message ?? ''),
        fields: fields((q.requestedSchema ?? {}) as Json),
        expiresAt: Number(q.expiresAt ?? 0),
      }),
    );

    return {
      isUp: true,
      origin: base,
      servers,
      elicitations,
      attention: servers.filter(needsAttention).map((s) => s.name),
      dashboard: dashboardLink(health.dashboard_url),
    };
  } catch {
    return {
      isUp: false,
      origin: base,
      servers: [],
      elicitations: [],
      attention: [],
      dashboard: null,
    };
  }
}

/**
 * The daemon's dashboard as a link for the person to open (the plugin never opens it): a web
 * address only, a loopback one by `localhost`, the one plain-http host a desktop app links.
 */
function dashboardLink(v: unknown): string | null {
  const url = text(v);
  if (!url || !/^https?:\/\//i.test(url)) return null;
  return url.replace(/^http:\/\/(127\.0\.0\.1|\[::1\])(?=[:/]|$)/i, 'http://localhost');
}

/** Who is asking: one server by name, else how many. */
const askers = (s: AgentDiscoverSnapshot) => {
  const names = [...new Set(s.elicitations.map((q) => q.server))];
  return names.length === 1 ? names[0] : `${names.length} servers`;
};

/** The status line entry: what is enabled, what needs a look, who is asking. */
const summary = (s: AgentDiscoverSnapshot) =>
  [
    `${s.servers.filter((x) => x.enabled && !x.quarantined).length}/${s.servers.length} enabled`,
    s.attention.length ? `${s.attention.length} to review` : '',
    ...s.servers
      .filter((x) => x.missing.length)
      .map((x) => `${x.name} needs ${x.missing[0]}`)
      .slice(0, 1),
    s.elicitations.length
      ? `${s.elicitations.length === 1 ? 'a question' : `${s.elicitations.length} questions`} from ${askers(s)}`
      : '',
  ]
    .filter(Boolean)
    .join(' · ');

/** The context block the model starts with: what is enabled and to search before giving up. */
function contextText(s: AgentDiscoverSnapshot) {
  // A quarantined server is enabled yet held: none of its tools reach the model.
  const on = s.servers.filter((x) => x.enabled && !x.quarantined).map((x) => x.name);
  const shown = on.slice(0, 8).join(', ') + (on.length > 8 ? `, +${on.length - 8}` : '');
  return (
    `agent-discover (MCP gateway): ${on.length} of ${s.servers.length} installed MCP servers are enabled${on.length ? ` (${shown})` : ''}. ` +
    'When a task needs a capability you do not have, call search_tools (or search_servers for uninstalled ones) before saying it is unavailable. ' +
    'The person installs, enables and reviews servers in /discover.'
  );
}

/**
 * The list's order as drawn. The engine keeps the ring at its place in the focus order, so a
 * row that moves under a held ring puts it on another server, and Enter acts on that one.
 * While the pane holds the keys the order stays: rows that remain keep their places, new ones
 * go to the end. A fresh sort (what needs a look first) is taken when the keys are not held.
 */
function rowOrder(prev: string[], servers: AgentDiscoverServer[], isHeld: boolean): string[] {
  const fresh = sortServers(servers).map((s) => s.name);
  if (!isHeld || prev.length === 0) return fresh;
  return [...prev.filter((n) => fresh.includes(n)), ...fresh.filter((n) => !prev.includes(n))];
}

const signature = (s: AgentDiscoverSnapshot) =>
  `${s.attention.join(',')}|${s.elicitations.map((q) => q.id).join(',')}`;

/** Questions answered from this pane: one that goes otherwise expired or was answered elsewhere. */
const responded = new Set<string>();

/** The installed server a registry, npm or PyPI name is, if any. */
function installedAs(snap: AgentDiscoverSnapshot, name: string): string | null {
  return (
    snap.servers.find((s) => [s.name, s.registry_name, s.package_name].includes(name))?.name ?? null
  );
}

/** Polls by number: a poll answering after a newer one was drawn is dropped. */
let polls = 0;
let drawnPoll = 0;

const NOTICE_MS = 10_000;
/** Notices by number: only the one still shown when its time is up is taken away. */
let notices = 0;

/**
 * The status entry: the outcome of the pane's last act while it shows (the line under the tabs
 * can be scrolled out of view; under the prompt it is always in sight), else the summary;
 * `offline` while the daemon does not answer.
 */
async function showStatus($: EngineInterface) {
  const snap = await read($, snapshot);
  if (!snap) return;
  $.ui.status(snap.isUp ? ((await read($, notice)) ?? summary(snap)) : 'offline');
}

/** Puts an outcome under the tabs and in the status entry; it goes by itself after NOTICE_MS. */
async function say($: EngineInterface, said: string | null) {
  const n = ++notices;
  // An outcome can quote an engine error, which no answer of the daemon has cleaned.
  await update($, notice, () => said && printable(said));
  await showStatus($);
  if (said)
    void $.clock
      .sleep(NOTICE_MS)
      .then(async () => (n === notices ? say($, null) : undefined))
      .catch(() => undefined);
}

/** What a poll found changed, in words: the notice that it waits while the person types. */
function whatChanged(prev: AgentDiscoverSnapshot, next: AgentDiscoverSnapshot): string | null {
  const was = new Set(prev.servers.map((s) => s.name));
  const is = new Set(next.servers.map((s) => s.name));
  const parts = [
    ...next.elicitations
      .filter((q) => !prev.elicitations.some((p) => p.id === q.id))
      .map((q) => `${q.server} asks a question`),
    ...prev.elicitations
      .filter((q) => !next.elicitations.some((n) => n.id === q.id))
      .map((q) => `${q.server}'s question went`),
    ...[...is].filter((n) => !was.has(n)).map((n) => `${n} was installed`),
    ...[...was].filter((n) => !is.has(n)).map((n) => `${n} was removed`),
  ];
  return parts.length ? `! ${parts.slice(0, 2).join(' · ')}` : null;
}

/** One toast for what a poll found: `Label: subject` joined, three at most. */
function news(
  prev: AgentDiscoverSnapshot,
  next: AgentDiscoverSnapshot,
  expired: AgentDiscoverElicitation[],
  isOpen: boolean,
): string | null {
  const items = [
    ...next.attention
      .filter((n) => !prev.attention.includes(n))
      .map((n) =>
        next.servers.find((s) => s.name === n)?.quarantined ? `Quarantined: ${n}` : `Failing: ${n}`,
      ),
    ...next.elicitations
      .filter((q) => !prev.elicitations.some((p) => p.id === q.id))
      .map((q) => `Asks: ${q.server}`),
    ...expired.map((q) => `Unanswered: ${q.server}`),
  ];
  if (!items.length) return null;
  const shown =
    items.slice(0, 3).join(' · ') + (items.length > 3 ? ` · +${items.length - 3} more` : '');
  return isOpen ? shown : `${shown} (/discover)`;
}

async function refresh($: EngineInterface) {
  const n = ++polls;
  const next = await poll($);
  const prev = await read($, snapshot);
  if (n < drawnPoll) return prev ?? next;
  drawnPoll = n;
  const rows = rowOrder(await read($, order), next.servers, await hasKeys($));
  const r = await read($, route);
  const isBoth = Boolean(prev?.isUp && next.isUp);
  // A server removed elsewhere (another session, the MCP tools): its detail has nothing left.
  const isGone = isBoth && r.server !== null && !next.servers.some((s) => s.name === r.server);
  const expired = isBoth
    ? (prev?.elicitations ?? []).filter(
        (q) => !responded.has(q.id) && !next.elicitations.some((n) => n.id === q.id),
      )
    : [];
  const said = isGone
    ? `! ${r.server} was uninstalled elsewhere`
    : expired.length
      ? `! ${expired.map((q) => q.server).join(', ')}: the question went unanswered here (it expired, or was answered elsewhere)`
      : null;
  const before = await signatureOf($);
  const after = isGone ? 'gone' : await signatureOf($, { snap: next, rows });
  // What the person must not keep working on, typing or not: the open server went or turned.
  const open = next.servers.find((s) => s.name === r.server);
  const isQuarantined = Boolean(
    isBoth && open?.quarantined && !prev?.servers.find((s) => s.name === r.server)?.quarantined,
  );
  const isUrgent = isGone || isQuarantined;
  const isDrawn = await commit(
    $,
    before,
    after,
    async () => {
      await update($, order, () => rows);
      await update($, snapshot, () => next);
      // Results drawn before an install (here or elsewhere) say what is installed now.
      await update(
        $,
        browse,
        (b) =>
          b && {
            ...b,
            results: b.results.map((x) => ({ ...x, installed: installedAs(next, x.name) })),
          },
      );
      if (expired.length)
        await update($, answers, (all) =>
          Object.fromEntries(
            Object.entries(all).filter(([id]) => !expired.some((q) => q.id === id)),
          ),
        );
      if (isGone) {
        await update($, route, () => ({ tab: 'servers' as const, server: null }));
        await update($, detail, () => null);
        await update($, confirm, () => null);
      }
      // Back up: a failure said while it was down is no longer so.
      if (prev && !prev.isUp && next.isUp) await update($, notice, () => null);
      // With the drawing, not after the ring is landed again: the entry says what is drawn.
      await showStatus($);
    },
    said ??
      (isQuarantined
        ? `! ${r.server} was quarantined while open: its tools changed, review them before use`
        : null),
    isUrgent,
    prev ? whatChanged(prev, next) : null,
  );
  // Held while the person types: drawn (and told) once they leave the field.
  if (!isDrawn) return next;
  // The open server was quarantined: its detail (the diff, Approve) is drawn now, not with the
  // next reload of the view.
  if (isQuarantined && r.server) await loadDetail($, r.server).catch(() => undefined);
  // The daemon came or went: every control the ring could be on was redrawn.
  if (prev && prev.isUp !== next.isUp) void land($);
  // While an action of the pane is in flight what changed is its own: no toast.
  if (isBoth && prev && !(await read($, busy))) {
    const said = news(prev, next, expired, await read($, paneOpen));
    if (said) $.ui.toast(said);
  }

  return next;
}

async function serverId($: EngineInterface, name: string): Promise<number> {
  const found = (await read($, snapshot))?.servers.find((s) => s.name === name);
  if (!found) throw new Error(`${name} is not installed`);

  return found.id;
}

function describeChange(c: Json): string {
  const parts: string[] = [];
  if (c.description) parts.push('description');
  const s = c.input_schema as Json | undefined;
  if (s) {
    for (const [label, names] of [
      ['+', s.added],
      ['-', s.removed],
      ['~', s.changed],
    ] as const) {
      for (const n of list(names)) parts.push(`${label}${String(n)}`);
    }
  }
  if (c.annotations) parts.push('annotations');

  return parts.join(' ') || 'definition';
}

/** Env vars and headers with where their value comes from; OAuth state is not a config key. */
function configKeys(row: Json, secrets: Json[]): AgentDiscoverConfigKey[] {
  const stored = new Map(
    secrets
      .map((s) => String(s.key))
      .filter((k) => !k.startsWith('oauth:'))
      .map((k) => [k.toLowerCase(), k]),
  );
  const missing = new Set(list(row.missing_secrets).map(String));
  const declared = [
    ...keys(row.env).map((key) => ({ key, kind: 'env' as const })),
    ...keys(row.headers).map((key) => ({ key, kind: 'header' as const })),
  ];
  const out: AgentDiscoverConfigKey[] = declared.map(({ key, kind }) => ({
    key,
    kind,
    source: stored.delete(key.toLowerCase()) ? 'secret' : missing.has(key) ? 'missing' : 'value',
  }));
  for (const key of stored.values()) out.push({ key, kind: 'secret', source: 'secret' });

  return out;
}

async function loadDetail($: EngineInterface, name: string) {
  const id = await serverId($, name);
  const [row, secrets, trust, metrics] = await Promise.all([
    api($, at(id)),
    api($, at(id, '/secrets')),
    // The diff shows escape sequences as they are: the reviewer sees what the server sent.
    api($, at(id, '/trust'), 'GET', undefined, true),
    api($, at(id, '/metrics')),
  ]);
  const isRemote = row.transport !== 'stdio' && Boolean(row.url);
  const auth = isRemote ? await api($, at(id, '/auth')).catch(() => null) : null;
  // `unknown` means no sign-in was ever asked for (a static header, or no auth at all).
  const signIn = auth && auth.status !== 'unknown' ? auth : null;
  const prev = await read($, detail);
  const drift = trust.drift as Json | undefined;
  const next: AgentDiscoverDetail = {
    id,
    name,
    description: String(row.description ?? ''),
    transport: String(row.transport ?? ''),
    command: text(row.command),
    args: list(row.args).map(String),
    url: text(row.url),
    tags: list(row.tags).map(String),
    source: String(row.source ?? ''),
    registry_name: text(row.registry_name),
    registry_status:
      (await read($, snapshot))?.servers.find((s) => s.name === name)?.registry_status ?? null,
    package_name: text(row.package_name),
    package_version: text(row.package_version),
    enabled: Boolean(row.enabled),
    quarantined: Boolean(row.quarantined),
    connected: Boolean(row.connected),
    health_status: String(row.health_status ?? 'unknown'),
    last_health_check: text(row.last_health_check),
    error_count: Number(row.error_count ?? 0),
    config: configKeys(row, list(secrets)),
    tools: list(row.tools).map((t) => ({
      name: String(t.name),
      description: String(t.description ?? '').slice(0, 300),
    })),
    metrics: list(metrics).map((m) => ({
      tool: String(m.tool_name),
      calls: Number(m.call_count ?? 0),
      errors: Number(m.error_count ?? 0),
      avg_ms: Number(m.avg_latency_ms ?? 0),
    })),
    drift: drift
      ? {
          changed: list(drift.changed).map((c) => ({
            tool: String(c.tool),
            what: describeChange(c),
            description: c.description
              ? { before: String(c.description.before), after: String(c.description.after) }
              : null,
          })),
          added: list(drift.added).map(String),
          removed: list(drift.removed).map(String),
        }
      : null,
    hashes: list(trust.hashes).map(String),
    auth: signIn
      ? {
          status: String(signIn.status),
          // Shown as a link for the person to open; never opened by the plugin.
          authorize_url: /^https?:\/\//i.test(String(signIn.authorize_url ?? ''))
            ? String(signIn.authorize_url)
            : null,
        }
      : null,
    // A health check is about the server as it ran then: disabled since, it is not drawn.
    health: prev?.name === name && !(prev.enabled && !row.enabled) ? prev.health : null,
  };
  // Said only when it happened elsewhere: the person's own Approve says so itself.
  const isElsewhere = prev?.name === name && !(await read($, busy));
  const flipped = isElsewhere && prev.quarantined !== next.quarantined;
  const switched = isElsewhere && !flipped && prev.enabled !== next.enabled;
  await commit(
    $,
    await signatureOf($),
    await signatureOf($, { detail: next }),
    async () => {
      await update($, detail, () => next);
    },
    flipped
      ? next.quarantined
        ? `! ${name} was quarantined while open: its tools changed, review them before use`
        : `! ${name} was approved elsewhere`
      : switched
        ? `! ${name} was ${next.enabled ? 'enabled' : 'disabled'} elsewhere`
        : null,
    flipped && next.quarantined,
  );
}

/** Recent calls: of one server (its detail's Logs part), else of every server (the tab). */
async function loadLogs($: EngineInterface, server: string | null) {
  // Calls only: the log also keeps a question's arrival and notifications, which are no call.
  const of = server === null ? '' : `&server=${encodeURIComponent(server)}`;
  const r = await api($, `/api/logs?limit=${LOG_LIMIT}&kind=call${of}`);
  await update($, logs, () => ({
    server,
    total: Number(r.total ?? 0),
    entries: list(r.entries).map((e) => ({
      id: Number(e.id),
      time: String(e.timestamp ?? ''),
      server: String(e.server ?? ''),
      tool: String(e.tool ?? ''),
      ms: Number(e.latency_ms ?? 0),
      error: e.success
        ? null
        : String(e.response ?? '')
            .replace(/\s+/g, ' ')
            .slice(0, 200),
    })),
  }));
}

async function checkHealth($: EngineInterface, name: string) {
  const r = await api($, at(await serverId($, name), '/health'), 'POST');
  const health = {
    status: String(r.status),
    latency_ms: Number(r.latency_ms ?? 0),
    error: text(r.error),
  };
  await update($, detail, (d) => (d && d.name === name ? { ...d, health } : d));

  return health;
}

type AuditQuery = Pick<AgentDiscoverAudit, 'server' | 'action' | 'cursors' | 'before'>;
const firstAudit: AuditQuery = { server: '', action: '', cursors: [], before: null };

async function loadAudit($: EngineInterface, q: AuditQuery) {
  const params = new URLSearchParams({ limit: String(AUDIT_PAGE) });
  if (q.before !== null) params.set('before', String(q.before));
  if (q.server) params.set('server', q.server);
  if (q.action) params.set('action', q.action);
  const r = await api($, `/api/audit?${params}`);
  await update($, audit, () => ({
    server: q.server,
    action: q.action,
    cursors: q.cursors,
    before: q.before,
    total: Number(r.total ?? 0),
    entries: list(r.entries).map((e) => ({
      id: Number(e.id),
      ts: String(e.ts ?? ''),
      action: String(e.action ?? ''),
      server: text(e.server),
      tool: text(e.tool),
      isError: e.is_error === true,
      ms: typeof e.duration_ms === 'number' ? e.duration_ms : null,
    })),
  }));
}

/** Reloads what the open view shows. */
async function loadView($: EngineInterface) {
  const r = await read($, route);
  if (r.tab === 'servers' && r.server) {
    await loadDetail($, r.server);
    if ((await read($, section)) === 'logs') await loadLogs($, r.server);
  }
  if (r.tab === 'logs') await loadLogs($, null);
  if (r.tab === 'audit') await loadAudit($, (await read($, audit)) ?? firstAudit);
}

async function find($: EngineInterface, query: string): Promise<AgentDiscoverBrowse> {
  const snap = await read($, snapshot);
  const market = await api($, `/api/browse?query=${encodeURIComponent(query)}&limit=15`).catch(
    (err: Error): Json => ({ error: err.message }),
  );
  const errors = [text(market.error), ...Object.values(market.errors ?? {}).map(text)].filter(
    (e): e is string => e !== null,
  );
  const result: AgentDiscoverBrowse = {
    query,
    results: list(market.servers).map((m) => ({
      source: String(m.source ?? 'registry'),
      name: String(m.name),
      description: String(m.description ?? '').slice(0, 300),
      version: String(m.version ?? ''),
      status: String(m.status ?? 'active'),
      installed: snap ? installedAs(snap, String(m.name)) : null,
    })),
    error: errors.length ? errors.join('; ') : null,
  };
  await update($, browse, () => result);

  return result;
}

/** Values typed for the install plan's requirements: sent with the install, never drawn. */
const planValues = new Map<string, string>();
/** What each plain text field holds, by base key, as it reported it: never drawn back. */
const plain = new Map<string, string>();
/** When the person last typed into a field (`$.clock.now()`). */
let lastTyped = -Infinity;
/** A field typed into less than this long ago holds the pane still (no redraw above it). */
const HOLD_MS = 1_500;

async function typedNow($: EngineInterface) {
  lastTyped = await $.clock.now();
}

/**
 * Draws every text field afresh (a new generation of keys) with what it holds now: the one
 * time a field's text is set while it may be typed into. The ring, on a field, is put on the
 * new one; a focus on a key only the new drawing has waits for that drawing.
 */
async function redrawFields($: EngineInterface) {
  await update($, seeds, () => Object.fromEntries(plain));
  const n = (await read($, gen)) + 1;
  await update($, gen, () => n);
  return n;
}
async function forgetTyped($: EngineInterface) {
  plain.clear();
  await update($, seeds, () => ({}));
  await update($, editing, () => null);
}

/**
 * Records a requirement's value. Typed (`isSubmit` false) it only counts; submitted, a plain
 * value is also what its field starts with when drawn again. A secret is never drawn back.
 */
async function fillPlan(
  $: EngineInterface,
  key: string,
  value: string,
  isSecret: boolean,
  isSubmit = true,
) {
  if (value) planValues.set(key, value);
  else planValues.delete(key);
  await update(
    $,
    plan,
    (p) =>
      p && {
        ...p,
        filled: [...planValues.keys()],
        values:
          isSecret || !isSubmit
            ? p.values
            : Object.fromEntries(
                Object.entries({ ...p.values, [key]: value }).filter(([, v]) => v !== ''),
              ),
      },
  );
}

/**
 * Runs one action with its label in the status line, then its outcome. A failure is also
 * toasted: the status line sits at the top, out of view in a long, scrolled view.
 */
async function act($: EngineInterface, label: string, fn: () => Promise<string>) {
  // The action may take away the control the ring is on, or draw one (Disable after an
  // Approve) where it was: the ring waits on Refresh and goes back by key when it is done.
  const ring = await read($, focused);
  const isHeld = await hasKeys($);
  if (isHeld) await park($);
  await update($, busy, () => label);
  await update($, notice, () => null);
  try {
    const outcome = await fn();
    await say($, outcome ? `✓ ${outcome}` : null);
  } catch (err) {
    await say(
      $,
      err instanceof StillRunning
        ? `– ${label} is still running in the daemon: its result shows here and in the audit log`
        : err instanceof Said
          ? `✗ ${err.message}`
          : `✗ ${label} failed: ${errorLines(err instanceof Error ? err.message : String(err)).join(' · ')}`,
    );
  }
  // Still busy while the view catches up: a poll meanwhile leaves the ring to this action.
  await refresh($);
  await loadView($).catch(() => {});
  await update($, busy, () => null);
  if (isHeld) await reland($, ring).catch(() => undefined);
}

/** Where the focus ring lands after a move: the control the person most likely wants next. */
async function landing($: EngineInterface, from: string | null): Promise<string> {
  const snap = await read($, snapshot);
  const names = new Set(snap?.servers.map((s) => s.name));
  return landingKey({
    isUp: Boolean(snap?.isUp),
    route: await read($, route),
    rows: (await read($, order)).filter((n) => names.has(n)),
    from,
    confirm: await read($, confirm),
    detail: await read($, detail),
    browse: await read($, browse),
    plan: await read($, plan),
  });
}

/** The keys the pane is moving the ring to right now: its own moves, told from an autoFocus. */
const ownMoves = new Set<string>();
/**
 * Every say over where the ring goes, counted: the person's own moves (Tab, arrows, a click)
 * and each press or command that lands it. A landing is decided once its view is loaded, which
 * can take a while; a Tab, or a later press, that came meanwhile wins over it.
 */
let claims = 0;

/**
 * Moves the ring when the pane holds the keys; otherwise the engine refuses and nothing moves.
 * `since`: the claim (`++claims`) of the press or command that asked for this move; the move
 * is dropped once a newer claim came.
 */
async function focusOn($: EngineInterface, key: string, since?: number): Promise<boolean> {
  // The rule every landing keeps: consent and destruction are the person's own Tab away.
  if (isRisky(key)) return false;
  if (since !== undefined && since !== claims) return false;
  ownMoves.add(key);
  try {
    const r = await $.ui.focus({ requestId: PANE, key }).catch(() => ({ deny: 'not drawn' }));
    if ('deny' in r) return false;
    await update($, focused, () => key);
    return true;
  } finally {
    ownMoves.delete(key);
  }
}

/**
 * When the controls last changed (`$.clock.now()`). A press on a control that consents or
 * destroys this soon after went to whatever was at the ring's place: the person never saw it.
 */
let viewChangedAt = -Infinity;
const PRESS_GUARD_MS = 400;

async function viewChanged($: EngineInterface) {
  viewChangedAt = await $.clock.now();
}

/** How long ago the controls last changed, in ms. */
const pressAge = async ($: EngineInterface) => (await $.clock.now()) - viewChangedAt;

/** A press's answer, and the debug line saying what became of it. */
async function pressed($: EngineInterface, element: string, outcome: string) {
  const since = await pressAge($);
  $.ui.log(
    `press ${element}, ${Number.isFinite(since) ? `${Math.round(since)} ms` : 'long'} after the controls changed: ${outcome}`,
    { to: 'debug' },
  );
  return { element };
}

async function land($: EngineInterface, from: string | null = null, since?: number) {
  // Best effort, like every ring move: a pane gone or a module unloading meanwhile is no error.
  await landing($, from)
    .then((key) => focusOn($, key, since))
    .catch(() => undefined);
}

/**
 * Waits until the drawing of what was just written is on screen. The engine keeps the ring at
 * its place in the focus order, so a move made before a drawing that adds or removes controls
 * above it would be shifted by it: focusing a key only that drawing has (Refresh carries
 * `rev`) waits for it. The caller then moves the ring where it belongs.
 */
async function afterDraw($: EngineInterface) {
  try {
    const n = (await read($, rev)) + 1;
    await update($, rev, () => n);
    await focusOn($, `refresh:${n}`);
  } catch {
    // best effort, as land
  }
}

/**
 * Parks the ring on Refresh, above every view, before an action takes away the control it is
 * on: a ring left at a place past the new end of the focus order hands the keys to the prompt.
 */
async function park($: EngineInterface) {
  await read($, rev)
    .then((n) => focusOn($, `refresh:${n}`))
    .catch(() => undefined);
}

/** The signature of the controls drawn now, with `over` in place of what is about to change. */
async function signatureOf(
  $: EngineInterface,
  over: { snap?: AgentDiscoverSnapshot; rows?: string[]; detail?: AgentDiscoverDetail | null } = {},
) {
  return controlSignature({
    route: await read($, route),
    rows: over.rows ?? (await read($, order)),
    questions: (over.snap ?? (await read($, snapshot)))?.elicitations ?? [],
    detail: over.detail !== undefined ? over.detail : await read($, detail),
  });
}

/**
 * Writes state that changes which controls are drawn (a poll, a detail reloaded, a question)
 * without the ring ever sitting where a control slid in: while the person holds the keys and
 * the ring is not parked already (an action in flight parks it and lands it itself), the ring
 * is parked on Refresh first, then the drawing lands, then the ring goes back onto its key
 * when that is still drawn and safe, else to a fresh safe landing; `said` tells what changed.
 * The person's Tab during an action takes the ring off Refresh: it is parked again here, since
 * the engine shifts a ring by place without a `ui.focus` and the action's own landing yields
 * to the person's move.
 */
async function commit(
  $: EngineInterface,
  before: string,
  after: string,
  write: () => Promise<void>,
  said: string | null = null,
  isUrgent = false,
  /** What changed, for the notice that it waits while the person types. */
  what: string | null = null,
): Promise<boolean> {
  const ring = await read($, focused);
  const isParked = ring?.startsWith('refresh:') ?? false;
  const isHeld = before !== after && !isParked && (await hasKeys($));
  if (!isHeld) {
    await write();
    if (before !== after) await viewChanged($);
    if (said) await say($, said);
    return true;
  }
  // A field holds the keys: never parked on Refresh (the keys typed next would be hotkeys, or
  // reach the prompt). While typed into, the drawing waits; once idle it is drawn around it.
  if (ring && isField(ring)) {
    // Urgent or not: while keys come, the ring must stay in a field (a key typed anywhere else
    // goes to the Claude prompt). An urgent change is drawn the moment the typing pauses.
    if ((await $.clock.now()) - lastTyped < HOLD_MS) {
      held.push({ write, said, isUrgent });
      await say($, `${said ?? what ?? '! the view changed'}${WAITING}`);
      scheduleFlush($);
      return false;
    }
    await drawAroundField($, ring, write, said, isUrgent);
    return true;
  }
  await park($);
  await write();
  await viewChanged($);
  if (said) await say($, said);
  // The ring moved off what the person was on: say so, whatever changed.
  if (!(await reland($, ring)) && ring !== null && !said) await say($, MOVED);
  return true;
}

const MOVED = '! the view changed under the ring: it moved to a safe control';

/** Drawings that wait while the person types, in order. */
const held: { write: () => Promise<void>; said: string | null; isUrgent: boolean }[] = [];

function scheduleFlush($: EngineInterface) {
  void $.clock
    .sleep(HOLD_MS)
    .then(() => flushHeld($))
    .catch(() => undefined);
}

/** Draws what waited: when the person stopped typing (`isLeaving`: left the field or sent it). */
async function flushHeld($: EngineInterface, isLeaving = false) {
  if (held.length === 0) return;
  if (!isLeaving && (await $.clock.now()) - lastTyped < HOLD_MS) return scheduleFlush($);
  const waiting = held.splice(0);
  const write = async () => {
    for (const h of waiting) await h.write();
  };
  const said = waiting.map((h) => h.said).findLast((x) => x !== null) ?? null;
  const isUrgent = waiting.some((h) => h.isUrgent);
  const ring = await read($, focused);
  if (ring && isField(ring) && (await hasKeys($)))
    return drawAroundField($, ring, write, said, isUrgent);
  if (await hasKeys($)) await park($);
  await write();
  await viewChanged($);
  if (said) await say($, said);
  else await unsayWaiting($);
  if (await hasKeys($)) await reland($, ring);
}

/**
 * Draws a change around the field the ring is in, never parking it: the change is written,
 * then every field is drawn afresh (keys of a new generation) with what it holds, and the ring
 * is put on the new one, which waits for the drawing that has it. When the change is one the
 * person must not keep working past (`isUrgent`: the open server went or was quarantined), the
 * ring lands on a safe control instead and what was typed waits in its field.
 */
async function drawAroundField(
  $: EngineInterface,
  ring: string,
  write: () => Promise<void>,
  said: string | null,
  isUrgent: boolean,
) {
  await write();
  await viewChanged($);
  const n = await redrawFields($);
  if (isUrgent) {
    // Said as it is: what was typed is kept only when its field is still drawn.
    const isKept = await isSafe($, baseKey(ring));
    // A landing waits for the drawing it lands in (afterDraw), as every re-landing does.
    await afterDraw($);
    await land($);
    await say(
      $,
      `${said ?? '! the view changed'} · ${isKept ? 'your typing was kept' : 'what you typed went with it'}`,
    );
    await loadView($).catch(() => undefined);
    return;
  }
  if (said) await say($, said);
  else await unsayWaiting($);
  const base = baseKey(ring);
  const isBack = (await isSafe($, base)) && (await focusOn($, textKey(base, n)));
  if (!isBack) {
    // The field went (its question answered elsewhere): land once the drawing without it is on.
    await afterDraw($);
    await land($);
    if (!said) await say($, MOVED);
  }
}

const WAITING = ' · shown once you stop typing';

/** Takes the "waits until you stop typing" notice away, never another outcome still shown. */
async function unsayWaiting($: EngineInterface) {
  if ((await read($, notice))?.endsWith(WAITING)) await say($, null);
}

/**
 * After a drawing that changed the controls, with the ring parked on Refresh: back onto `ring`
 * when it is still drawn and safe, else a fresh safe landing.
 */
async function reland($: EngineInterface, ring: string | null): Promise<boolean> {
  // The person moved the ring meanwhile (it is no longer parked): their move stands.
  const isParked = async () => (await read($, focused))?.startsWith('refresh:') ?? true;
  if (!(await isParked())) return true;
  await afterDraw($);
  if (!(await isParked())) return true;
  const base = ring === null ? null : baseKey(ring);
  // A key of a field generation is put on the field's key in the generation drawn now.
  const key = base !== null && ring !== base ? textKey(base, await read($, gen)) : ring;
  if (base !== null && key !== null && (await isSafe($, base)) && (await focusOn($, key)))
    return true;
  await land($);
  return false;
}

/** Whether the ring may go back onto `base` (a key without its generation): drawn and safe. */
async function isSafe($: EngineInterface, base: string) {
  // A detail's own controls are drawn only while a detail is open.
  if (/^(secadd|secedit-cancel|health|reindex|reset|keep|uninstall)$/.test(base)) {
    if ((await read($, route)).server === null) return false;
  }
  const snap = await read($, snapshot);
  const d = await read($, detail);
  const p = await read($, plan);
  return isStillSafe(base, {
    rows: await read($, order),
    questions: snap?.elicitations ?? [],
    config: d?.config.map((c) => c.key) ?? [],
    tools: d?.tools.map((t) => t.name) ?? [],
    results: (await read($, browse))?.results.map((x) => `plan:${x.source}:${x.name}`) ?? [],
    needs: p?.requirements.map((r) => r.key) ?? [],
  });
}

/** A question's first field still to fill; null when all are set. */
async function questionLanding($: EngineInterface, q: AgentDiscoverElicitation) {
  return questionLandingKey(q, (await read($, answers))[q.id] ?? {}, await read($, gen));
}

/** The view a `go` is opening, until its route is written: a key pressed meanwhile sees it. */
let opening: AgentDiscoverRoute | null = null;

/** Opens a view; the ring lands where the view starts, or on `to`. */
async function go(
  $: EngineInterface,
  tab: AgentDiscoverTab,
  server: string | null = null,
  to: string | null = null,
  since = ++claims,
) {
  opening = { tab, server };
  const from = (await read($, route)).server;
  // Every control the ring could be on goes: it waits on Refresh, above every view, for the
  // landing, instead of on whatever the new view draws at its place (Enter twice on a row
  // would press that server's Enable or Approve before the person saw them).
  if (await hasKeys($)) await park($);
  // The list opened anew: a fresh sort, before anything is drawn and landed on.
  if (tab === 'servers' && !server) {
    const fresh = rowOrder([], (await read($, snapshot))?.servers ?? [], false);
    await update($, order, () => fresh);
  }
  // A detail opens loading, never with what it showed the last time it was open.
  if (server !== (await read($, detail))?.name) await update($, tool, () => null);
  if (server !== null) await update($, detail, () => null);
  // A server waiting for a secret opens where its command is.
  if (server !== from) {
    const s = (await read($, snapshot))?.servers.find((x) => x.name === server);
    await update($, section, () => (s?.missing.length ? 'config' : 'overview'));
  }
  await update($, route, () => ({ tab, server }));
  await viewChanged($);
  opening = null;
  await update($, confirm, () => null);
  await update($, notice, () => null);
  await forgetTyped($);
  await loadView($).catch(async (err: Error) => update($, notice, () => `✗ ${err.message}`));
  void (to ? focusOn($, to, since) : land($, from, since));
  // An enabled server is connected anyway: check it so the detail opens with a real answer.
  const d = server ? await read($, detail) : null;
  if (d?.name === server && d.enabled && !d.quarantined && !d.health)
    await checkHealth($, d.name).catch(() => {});
}

/** A failure's own message: its first line, without the stderr the daemon appends. */
const reason = (s: string) => errorLines(s)[0]!.split('\n')[0]!;

const WATCH_MS = 5_000;
const WATCH_TRIES = 24;

/**
 * Servers whose enable the pane stopped waiting for: the daemon goes on (indexing first can
 * take its connect budget) and audits how it ended. That outcome is told when it lands.
 */
const enabling = new Set<string>();

async function watchEnable($: EngineInterface, name: string, since: string) {
  enabling.add(name);
  try {
    await watching($, name, since);
  } finally {
    enabling.delete(name);
  }
}

async function watching($: EngineInterface, name: string, since: string) {
  for (let i = 0; i < WATCH_TRIES; i++) {
    await $.clock.sleep(WATCH_MS);
    const r = await api(
      $,
      `/api/audit?limit=1&action=enable&server=${encodeURIComponent(name)}`,
    ).catch(() => null);
    const e = list(r?.entries)[0];
    if (!e || String(e.ts) < since) continue;
    const error = text((e.detail as Json | undefined)?.error);
    await say(
      $,
      e.is_error
        ? `✗ Enabling ${name} failed: ${reason(error ?? 'no reason given')}`
        : `✓ enabled ${name}`,
    );
    await refresh($);
    await loadView($).catch(() => undefined);
    return;
  }
}

/** Controls that act on a server, a plan or a question: one at a time. */
const isAction = (key: string) =>
  isRisky(key) ||
  /^(health|reindex|reset|keep|uninstall|uninstall-no|secdel:.*|secdel-no:.*|signin|q:.+:(decline|cancel))$/.test(
    key,
  );

/** A plain sidebar, not a dialog: Escape returns the keys and leaves it open. */
async function openPane($: EngineInterface) {
  const opened = await $.ui.open({
    id: PANE,
    title: 'agent-discover',
    focus: true,
    rows: PANE_ROWS,
  });
  await update($, paneOpen, () => opened.isPlaced);

  return opened;
}

const hasKeys = async ($: EngineInterface) =>
  (await $.ui.panes()).some((p) => p.id === PANE && p.isFocused);

/**
 * Opens the pane again with `focus` until it holds the keys. After a band press they reach
 * the prompt only once the engine has drawn the band away, which no event announces; an open
 * before that is refused. Bounded: a person typing meanwhile keeps the prompt.
 */
async function takeKeys($: EngineInterface) {
  for (let i = 0; i < TAKE_KEYS_TRIES && !(await hasKeys($)); i++) {
    await openPane($);
    if (!(await hasKeys($))) await $.clock.sleep(TAKE_KEYS_STEP_MS);
  }
}

/** Parameters of a tool's input schema, one line each, instead of the raw JSON. */
function params(schema: Json) {
  const required = new Set(list(schema.required).map(String));
  return Object.entries((schema.properties ?? {}) as Record<string, Json>).map(([name, p]) => ({
    name,
    type: p.enum
      ? list(p.enum).map(String).join(' | ')
      : String(p.type ?? (p.anyOf ? 'any of several' : 'any')),
    required: required.has(name),
    description: String(p.description ?? '').replace(/\s+/g, ' '),
  }));
}

function actions($: EngineInterface): Actions {
  const run = (label: string, fn: () => Promise<string>) => act($, label, fn);
  const call = async (name: string, sub: string, method = 'POST', body?: unknown) =>
    api($, at(await serverId($, name), sub), method, body);
  /** After a secret changed: its row's button, or the add field when the row went with it. */
  const afterSecret = async (key: string) => {
    const row = (await read($, detail))?.config.find((c) => c.key === key);
    await focusOn(
      $,
      row?.source === 'secret' ? `secedit:${key}` : textKey('secadd', await read($, gen)),
    );
  };

  return {
    refresh: () =>
      void run('Refreshing', async () => {
        const s = await refresh($);
        if (!s.isUp) throw new Said(`still nothing answers at ${s.origin} (${clockTime()})`);
        return '';
      }),
    go: (tab) =>
      void (async () => {
        const r = opening ?? (await read($, route));
        // The same tab pressed again asks to type: Browse's Search takes the ring.
        if (tab === 'browse' && r.tab === 'browse' && !(await read($, plan)))
          return void (await focusOn($, textKey('search', await read($, gen)), ++claims));
        await go($, tab);
      })(),
    open: (name) => void go($, 'servers', name),
    enable: (name) =>
      void run(`Enabling ${name}`, async () => {
        // One enable at a time per server: a second while the daemon still works on the first
        // would start another connect.
        if (enabling.has(name))
          throw new Said(`– ${name} is still being enabled: its result is told when it lands`);
        const since = new Date().toISOString();
        // An outcome only, never health: Health is what a check found.
        const r = await call(name, '/enable').catch(async (err: Error) => {
          if (err instanceof StillRunning) void watchEnable($, name, since);
          else if (/ not set; run: /.test(err.message)) throw new Said(`${name}: ${err.message}`);
          throw err;
        });
        return `enabled ${name} (${r.tool_count ?? 0} tools)`;
      }),
    disable: (name) =>
      void run(`Disabling ${name}`, async () => {
        await call(name, '/disable');
        await update($, detail, (d) => (d && d.name === name ? { ...d, health: null } : d));
        return `disabled ${name}`;
      }),
    reindex: (name) =>
      void run(`Re-indexing ${name}`, async () => {
        const r = await call(name, '/index');
        return `re-indexed ${name}: +${r.added?.length ?? 0} ~${r.changed?.length ?? 0} -${r.removed?.length ?? 0}`;
      }),
    health: (name) =>
      void run(`Checking ${name}`, async () => {
        const health = await checkHealth($, name);
        // The check ran; a failing server is still a failure to say so (and toast it).
        if (health.status !== 'healthy')
          throw new Said(
            `${name} is ${health.status}${health.error ? `: ${reason(health.error)}` : ''}`,
          );
        return `${name}: ${health.status} in ${health.latency_ms} ms`;
      }),
    resetErrors: (name) =>
      void run(`Resetting the failed checks of ${name}`, async () => {
        await call(name, '/reset-errors');
        return `failed checks of ${name} reset`;
      }),
    approve: (name) =>
      void run(`Approving ${name}`, async () => {
        const d = await read($, detail);
        if (d?.name !== name) throw new Error('review the changes first');
        await call(name, '/approve', 'POST', { hashes: d.hashes });
        await setKept($, name, null);
        return `approved ${name}: quarantine lifted`;
      }),
    keepDisabled: (name) =>
      void park($).then(() =>
        run(`Keeping ${name} disabled`, async () => {
          const d = await read($, detail);
          if (d?.name !== name) throw new Error('review the changes first');
          await call(name, '/keep-disabled');
          await setKept($, name, d.hashes.join(','));
          await update($, route, () => ({ tab: 'servers' as const, server: null }));
          await update($, detail, () => null);
          return `${name} stays off until you approve its new tools; it is not asked about again until they change`;
        }),
      ),
    signIn: (name) =>
      void run(`Signing in to ${name}`, async () => {
        const r = await call(name, '/auth');
        if (r.status === 'authorized') return `${name}: signed in`;
        return `${name}: open the sign-in page below, then Refresh`;
      }),
    askUninstall: (name) =>
      void (async () => {
        await update($, confirm, () => `uninstall:${name}`);
        await focusOn($, 'uninstall-no');
      })(),
    askDeleteSecret: (key) =>
      void (async () => {
        await update($, confirm, () => `delete-secret:${key}`);
        await focusOn($, `secdel-no:${key}`);
      })(),
    cancel: () =>
      void (async () => {
        const c = await read($, confirm);
        await update($, confirm, () => null);
        if (c?.startsWith('uninstall:')) await focusOn($, 'uninstall');
        if (c?.startsWith('delete-secret:'))
          await focusOn($, `secdel:${c.slice('delete-secret:'.length)}`);
      })(),
    uninstall: (name) =>
      void park($).then(() =>
        run(`Uninstalling ${name}`, async () => {
          await call(name, '', 'DELETE');
          await setKept($, name, null);
          await update($, confirm, () => null);
          await update($, route, () => ({ tab: 'servers' as const, server: null }));
          await update($, detail, () => null);
          return `uninstalled ${name}`;
        }),
      ),
    moveSecret: (name, key) =>
      void (async () => {
        await run(`Moving ${key} into the secret store`, async () => {
          await call(name, `/secrets/${encodeURIComponent(key)}/from-config`);
          return `${key} of ${name} stored as a secret; the config keeps only its name`;
        });
        await afterSecret(key);
      })(),
    editSecret: (key) =>
      void (async () => {
        await update($, editing, () => key);
        // Done goes back to where a key is typed; Replace lands on what copies the command.
        await focusOn($, key ? `seccopy:${key}` : textKey('secadd', await read($, gen)));
      })(),
    copySecretCommand: (command, key) =>
      void (async () => {
        const r = await $.ui.copy({ text: command }).catch(() => null);
        await say(
          $,
          r?.isCopied
            ? `✓ copied: run it in a terminal; it asks for ${key} there`
            : `– could not copy (${r?.reason ?? 'no clipboard'}): select the command instead`,
        );
      })(),
    addSecret: (key) => {
      const k = key.trim();
      if (!k) return;
      void (async () => {
        plain.delete('secadd');
        await update($, editing, () => k);
        await focusOn($, `seccopy:${k}`);
        await flushHeld($, true);
      })();
    },
    deleteSecret: (name, key) =>
      void (async () => {
        await update($, confirm, () => null);
        await run(`Deleting the secret ${key}`, async () => {
          await call(name, `/secrets/${encodeURIComponent(key)}`, 'DELETE');
          return `secret ${key} of ${name} deleted`;
        });
        await afterSecret(key);
      })(),
    // The ring goes onto the part's own button first: it stays above what the part replaces,
    // so nothing slides under it (a hotkey pressed anywhere in the detail moves it there too).
    section: (to) =>
      void (async () => {
        await focusOn($, `section:${to}`, ++claims);
        await update($, section, () => to);
        await viewChanged($);
        const open = (await read($, route)).server;
        if (to === 'logs' && open) await loadLogs($, open).catch(() => undefined);
      })(),
    toggleTool: (name, toolName) =>
      void (async () => {
        const open = await read($, tool);
        if (open?.server === name && open.tool === toolName) {
          await update($, tool, () => null);
          return;
        }
        const row = await api($, at(await serverId($, name)));
        const def = list(row.tools).find((t) => t.name === toolName);
        await update($, tool, () => ({
          server: name,
          tool: toolName,
          params: params((def?.input_schema ?? {}) as Json),
        }));
      })().catch((err: Error) => update($, notice, () => `✗ ${err.message}`)),
    search: (query) => {
      if (!query.trim()) return;
      plain.set('search', query);
      void run(`Searching for “${query.trim()}”`, async () => {
        await update($, seeds, (x) => ({ ...x, search: query }));
        await update($, plan, () => null);
        await find($, query.trim());
        // Awaited: the action's own re-landing then leaves the ring on the first result.
        await land($);
        return ''; // the results say how many
      });
    },
    syncRegistry: () =>
      void run('Syncing the MCP Registry mirror', async () => {
        const r = await api($, '/api/registry/sync', 'POST');
        return `registry mirror: ${r.mode} sync, ${r.fetched} entries`;
      }),
    showPlan: (entry) =>
      void run(`Checking ${entry.name}`, async () => {
        planValues.clear();
        const params = new URLSearchParams({ source: entry.source, name: entry.name });
        if (entry.version) params.set('version', entry.version);
        const p = await api($, `/api/install/plan?${params}`);
        const next: AgentDiscoverPlan = {
          source: entry.source,
          name: entry.name,
          version: entry.version || null,
          server: String(p.server),
          transport: String(p.transport ?? ''),
          command: text(p.command),
          args: list(p.args).map(String),
          url: text(p.url),
          repository: text(p.view?.repository),
          facts: list(p.view?.provenance).map((f) => ({
            label: String(f.label),
            level: String(f.level),
            detail: text(f.detail),
          })),
          blocked: text(p.blocked),
          requirements: list(p.requirements).map((q) => ({
            key: String(q.key),
            kind: String(q.kind),
            required: Boolean(q.required),
            secret: Boolean(q.secret),
            present: Boolean(q.present),
          })),
          filled: [],
          values: {},
        };
        await update($, plan, () => next);
        void land($);
        return '';
      }),
    type: (key, value) =>
      void (async () => {
        plain.set(`reqset:${key}`, value);
        await typedNow($);
        await fillPlan($, key, value, false, false);
      })(),
    // Once nothing is missing the install buttons are drawn before Cancel: land after that.
    fill: (key, value) =>
      void (async () => {
        plain.set(`reqset:${key}`, value);
        await update($, seeds, (x) => ({ ...x, [`reqset:${key}`]: value }));
        await fillPlan($, key, value, false);
        await afterDraw($);
        await land($);
        await flushHeld($, true);
      })(),
    cancelPlan: () =>
      void (async () => {
        planValues.clear();
        await forgetTyped($);
        await update($, plan, () => null);
        // Search drawn afresh with the query the results are for, not its placeholder.
        await redrawFields($);
        await land($);
      })(),
    install: (enable) =>
      void run(enable ? 'Installing and enabling' : 'Installing', async () => {
        const p = await read($, plan);
        if (!p) throw new Error('no plan to install');
        // Values typed for what is not secret; a secret is set with the CLI once installed.
        const r = await api($, '/api/install', 'POST', {
          source: p.source,
          name: p.name,
          ...(p.version ? { version: p.version } : {}),
          enable,
          secrets: Object.fromEntries(planValues),
        });
        planValues.clear();
        await update($, plan, () => null);
        await refresh($); // the detail looks the new server up in the snapshot
        await go($, 'servers', String(r.name));
        const indexed = r.index_error ? `, indexing failed: ${r.index_error}` : '';
        const waits = list(r.missing_secrets).map(String);
        return waits.length
          ? `installed ${r.name}, disabled: set ${waits.join(', ')} with the command shown, then enable it${indexed}`
          : `installed ${r.name} (${r.tool_count ?? 0} tools${enable ? ', enabled' : ''})${indexed}`;
      }),
    reloadLogs: () => void run('Reloading the calls', async () => ''),
    reloadAudit: () => void run('Reloading the audit log', async () => ''),
    filterAudit: (field, value) =>
      void run('Filtering the audit log', async () => {
        if (field === 'server') await update($, seeds, (x) => ({ ...x, 'audit-server': value }));
        const prev = (await read($, audit)) ?? firstAudit;
        await loadAudit($, { ...prev, [field]: value, cursors: [], before: null });
        void land($); // off the Select, whose list takes the digits
        return '';
      }),
    olderAudit: () =>
      void run('Loading older entries', async () => {
        const prev = await read($, audit);
        const last = prev?.entries.at(-1);
        if (prev && last)
          await loadAudit($, {
            ...prev,
            cursors: [...prev.cursors, prev.before ?? 0],
            before: last.id,
          });
        return '';
      }),
    newerAudit: () =>
      void run('Loading newer entries', async () => {
        const prev = await read($, audit);
        if (prev?.cursors.length) {
          const before = prev.cursors.at(-1) ?? 0;
          await loadAudit($, {
            ...prev,
            cursors: prev.cursors.slice(0, -1),
            before: before === 0 ? null : before,
          });
        }
        return '';
      }),
    typing: (base, value) =>
      void (async () => {
        plain.set(base, value);
        await typedNow($);
      })(),
    answer: (id, field, value) =>
      void (async () => {
        plain.set(`q:${id}:${field}`, value);
        await typedNow($);
        await update($, answers, (all) => ({ ...all, [id]: { ...all[id], [field]: value } }));
      })(),
    next: (id, field, value) =>
      void (async () => {
        plain.set(`q:${id}:${field}`, value);
        await update($, answers, (all) => ({ ...all, [id]: { ...all[id], [field]: value } }));
        const q = (await read($, snapshot))?.elicitations.find((x) => x.id === id);
        // Sent: the field keeps what it holds (nothing is drawn back into it). With nothing left
        // to fill the ring stays on it: Accept is the person's own Tab away.
        const to = q ? await questionLanding($, q) : null;
        if (to) await focusOn($, to);
        await flushHeld($, true);
      })(),
    respond: (id, action) =>
      void park($).then(() =>
        run(`Sending your ${action === 'accept' ? 'answer' : action}`, async () => {
          const q = (await read($, snapshot))?.elicitations.find((x) => x.id === id);
          if (!q) throw new Error('the question is gone: it was answered or expired');
          responded.add(id);
          // A field the person did not touch answers with its default, as the form drew it.
          const given = {
            ...Object.fromEntries(q.fields.map((f) => [f.name, f.default])),
            ...(await read($, answers))[id],
          };
          const missing = missingAnswers(q, given);
          if (action === 'accept' && missing.length)
            throw new Error(`set ${missing.map((f) => f.title).join(', ')} first`);
          const invalid = invalidAnswers(q, given);
          if (action === 'accept' && invalid.length)
            throw new Error(`${invalid.map((f) => f.title).join(', ')}: not a number`);
          const content = Object.fromEntries(
            q.fields
              .filter((f) => (given[f.name] ?? '') !== '')
              .map((f) => [
                f.name,
                f.type === 'boolean'
                  ? given[f.name] === 'true'
                  : f.type === 'string'
                    ? given[f.name]
                    : Number(given[f.name]),
              ]),
          );
          await api($, `/api/elicitations/${encodeURIComponent(id)}/respond`, 'POST', {
            action,
            ...(action === 'accept' ? { content } : {}),
          });
          await update($, answers, ({ [id]: _, ...rest }) => rest);
          return `${OUTCOME[action]} ${q.server}'s question`;
        }),
      ),
    openFromBand: () =>
      void (async () => {
        // First, while the press is behind it: the person's own open is placed at any width.
        // The band holds the keys, so that open cannot take them; once the band has drawn
        // itself away (the pane is open) the keys are the prompt's, and a second open takes them.
        const isGone = new Promise<void>((resolve) => (bandGone = resolve));
        await openPane($);
        await Promise.race([isGone, $.clock.sleep(BAND_GONE_MAX_MS)]);
        await takeKeys($);
        const snap = await read($, snapshot);
        const q = snap?.elicitations[0];
        await go(
          $,
          'servers',
          q ? null : (snap?.attention[0] ?? null),
          q ? await questionLanding($, q) : null,
        );
      })().catch((err: Error) => $.ui.toast(`could not open the pane: ${err.message}`)),
    dismiss: async () => {
      const snap = await read($, snapshot);
      if (snap) await update($, dismissed, () => signature(snap));
    },
  };
}

/**
 * A press that only moves around (a tab, a row, a fold, the way back, Refresh), carried out by
 * the key it was made on; false for any other press.
 */
async function navigate($: EngineInterface, key: string): Promise<boolean> {
  const on = actions($);
  const [kind, ...rest] = key.split(':');
  const arg = rest.join(':');
  const tab = TAB_KEYS.find((t) => key === `tab:${t}`);
  if (tab) on.go(tab);
  else if (kind === 'open' || kind === 'installed') on.open(arg);
  else if (kind === 'toolbtn') {
    const d = await read($, detail);
    if (!d) return false;
    on.toggleTool(d.name, arg);
  } else if (key === 'back' || key === 'empty-browse') on.go(key === 'back' ? 'servers' : 'browse');
  else if (key === 'plan-back') on.cancelPlan();
  else if (kind === 'section' && SECTIONS.includes(arg as AgentDiscoverSection))
    on.section(arg as AgentDiscoverSection);
  else if (kind === 'refresh' || key === 'retry') on.refresh();
  else if (key === 'logs-reload') on.reloadLogs();
  else if (key === 'audit-reload') on.reloadAudit();
  else return false;
  return true;
}

const TAB_KEYS: AgentDiscoverTab[] = ['servers', 'browse', 'logs', 'audit'];
const SECTIONS: AgentDiscoverSection[] = ['overview', 'tools', 'config', 'logs'];

export const register: Register = (on) => {
  let ticks = 0;
  on('session.start', async ($, e, next) => {
    await $.command.register({
      name: 'discover',
      description: 'Manage MCP servers: installed servers, browse and install, logs, audit',
      argumentHint: '[search the registry for]',
    });
    void refresh($);
    $.clock.every(TICK_MS, async () => {
      ticks += 1;
      const isOpen = (await $.ui.panes()).some((p) => p.id === PANE && p.isPlaced);
      if ((await read($, paneOpen)) !== isOpen) await update($, paneOpen, () => isOpen);
      // A question expires in two minutes: one pending is polled at the pane's pace, and a new
      // one is looked for every tick (one cheap request) instead of at the idle poll.
      const isAsked = ((await read($, snapshot))?.elicitations.length ?? 0) > 0;
      if (!(isOpen || isAsked || ticks % IDLE_TICKS === 0)) {
        const pending = await api($, '/api/elicitations').catch(() => null);
        if (list(pending?.entries).length === 0) return;
      }
      try {
        await refresh($);
        if (isOpen && ticks % VIEW_TICKS === 0) await loadView($).catch(() => {});
      } catch {
        // a tick that fails waits for the next one
      }
    });

    return next(e);
  });

  on('command.run', { command: 'discover' }, async ($, e) => {
    const since = ++claims;
    // An open pane is closed first: taking the keys again would put the ring back on the
    // element it last held, not where the view the command sets starts. The remembered key
    // goes too, so the take-restore (ui.focus) does not put it back.
    await $.ui.close({ id: PANE }).catch(() => undefined);
    await update($, focused, () => null);
    const opened = await openPane($);
    const snap = await refresh($);
    // Silent unless something is wrong: the reply reaches the model too.
    const lines = snap.isUp ? [] : [`agent-discover is not reachable at ${snap.origin}`];
    if (!opened.isPlaced) lines.push(`pane not shown: ${opened.reason}`);
    const query = e.args.trim();
    if (snap.isUp && query) {
      await update($, plan, () => null);
      await update($, notice, () => null);
      await update($, route, () => ({ tab: 'browse' as const, server: null }));
      const r = await find($, query);
      void land($, null, since);
      if (r.error) lines.push(`search error: ${r.error}`);
    } else if (snap.isUp) await go($, 'servers', null, null, since);

    return lines.length ? { text: lines.join('\n') } : {};
  });

  // Where the person (Tab, a click) or the engine moves the ring: the status line says when keys
  // go into a field instead of the hotkeys. The pane taking the keyboard back (ctrl+x tab)
  // puts the ring where it was while that is drawn; the plugin's own moves are kept by focusOn.
  on('ui.focus', { requestId: PANE }, async ($, e, next) => {
    const last = await read($, focused);
    if (
      e.origin.kind === 'plugin' &&
      !ownMoves.has(e.element ?? '') &&
      last &&
      last !== e.element
    ) {
      const back = await next({ ...e, element: last });
      if (!('deny' in back)) return back;
    }
    if (e.origin.kind !== 'plugin') claims += 1;
    const r = await next(e);
    if ('deny' in r) return r;
    // Whatever holds the ring now, the take of a key that is no longer drawn included: a
    // stale field here would drop the hotkeys and send digits to the prompt.
    await update($, focused, () => e.element ?? null);
    if (e.origin.kind !== 'plugin' && last && isField(last) && !isField(e.element ?? null))
      void flushHeld($, true);
    return r;
  });

  // A press on a control that consents or destroys, right after the controls changed, went to
  // whatever the new drawing put at the ring's place: taken, and said. While an action runs,
  // the actions wait for it.
  on('ui.press', { requestId: PANE }, async ($, e, next) => {
    if (isRisky(e.element) && (await pressAge($)) < PRESS_GUARD_MS) {
      await say($, '– that press came as the view changed: nothing was done, press it again');
      return pressed($, e.element, 'taken (guard)');
    }
    const running = await read($, busy);
    if (running && isAction(e.element)) {
      await say($, `– ${running} is still running: press it again when it is done`);
      return pressed($, e.element, 'taken (busy)');
    }
    const r = await next(e);
    await pressed($, e.element, 'pressed');
    return r;
  }).catch(async ($, e, next) => {
    // A hook of ours that failed before the press went on: the press goes on without it.
    if (!next.called) return undefined;
    // Every drawing hands the controls fresh handlers: a press that arrived during the swap
    // finds its handler gone. One that only moves around is carried out by its key; one that
    // changes something is the person's to press again, seeing what it now is. Answered here,
    // not in a try around `next`: a failed `next` fails the hook, which the engine reports.
    if (await navigate($, e.element))
      return pressed($, e.element, 'carried out by key (handler redrawn)');
    await say($, '– that button was drawn again as you pressed it: press it again');
    return pressed($, e.element, 'dropped, said (handler redrawn)');
  });

  on('ui.render', { component: 'Pane', requestId: PANE }, async ($, e) => {
    const el = $.ui.resolve(e);
    const snap = await read($, snapshot);
    if (!snap) return <el.Progress label="MCP servers" valueText="loading…" />;

    return (
      <Pane
        el={el}
        snap={snap}
        route={await read($, route)}
        detail={await read($, detail)}
        tool={await read($, tool)}
        confirm={await read($, confirm)}
        browse={await read($, browse)}
        plan={await read($, plan)}
        logs={await read($, logs)}
        audit={await read($, audit)}
        busy={await read($, busy)}
        notice={await read($, notice)}
        surface={e.surface}
        placement={e.props.placement}
        section={await read($, section)}
        isFocused={e.props.isFocused}
        focused={await read($, focused)}
        columns={e.props.bodyColumns}
        editing={await read($, editing)}
        answers={await read($, answers)}
        rev={await read($, rev)}
        order={await read($, order)}
        fields={{ gen: await read($, gen), seeds: await read($, seeds) }}
        now={Date.now()}
        on={actions($)}
      />
    );
  });

  on('prompt.context', async ($, e, next) => {
    const r = await next(e);
    const snap = (await read($, snapshot)) ?? (await refresh($));
    if (!snap.isUp) return r;

    return { ...r, blocks: [...r.blocks, { name: 'agent-discover', text: contextText(snap) }] };
  });

  // The pane shows the same and more: the band is for when it is closed.
  on('ui.render', { component: 'AbovePrompt' }, async ($, e, next) => {
    const snap = await read($, snapshot);
    if (await read($, paneOpen)) {
      bandGone?.();
      bandGone = null;
      return next(e);
    }
    if (
      e.props.hasSurvey ||
      !snap?.isUp ||
      (snap.attention.length === 0 && snap.elicitations.length === 0) ||
      (await read($, dismissed)) === signature(snap)
    ) {
      return next(e);
    }

    return <Band el={$.ui.resolve(e)} snap={snap} on={actions($)} now={Date.now()} />;
  });
};
