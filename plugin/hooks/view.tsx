// Trees for the /discover pane and the attention band. Pure: state in, elements out;
// the actions come from register.tsx. One tree for every surface, branching on
// `surface` only where the layout differs. A server's detail is drawn in parts
// (Overview, Tools, Config, Logs) everywhere, each on a hotkey. Terminal: laid out for
// the docked sidebar first (about 38 to 70 columns): a counts line, a one-line tab bar,
// two-line rows (one line from 90 columns), labels beside wrapping values. Desktop:
// figure tiles, native tab buttons, the list beside the open server from 72 columns,
// Svg charts; as a widget, a glance.
import type { Elements, RenderElement } from 'claude-code';

import type {
  AgentDiscoverAudit,
  AgentDiscoverBrowse,
  AgentDiscoverConfigKey,
  AgentDiscoverDetail,
  AgentDiscoverElicitation,
  AgentDiscoverEntry,
  AgentDiscoverField,
  AgentDiscoverLogs,
  AgentDiscoverPlan,
  AgentDiscoverRoute,
  AgentDiscoverSection,
  AgentDiscoverServer,
  AgentDiscoverSnapshot,
  AgentDiscoverTab,
  AgentDiscoverTool,
} from '../types';

/** The elements the pane draws with; mobile has no `Input` or `Select`. */
export type El = Pick<
  Elements['terminal'],
  'Box' | 'Text' | 'Button' | 'Link' | 'Code' | 'Progress'
> &
  Partial<Pick<Elements['terminal'], 'Input' | 'Select'>> &
  Partial<Pick<Elements['desktop'], 'Svg'>>;

export type Actions = {
  refresh: () => void;
  go: (tab: AgentDiscoverTab) => void;
  open: (name: string) => void;
  enable: (name: string) => void;
  disable: (name: string) => void;
  reindex: (name: string) => void;
  health: (name: string) => void;
  resetErrors: (name: string) => void;
  approve: (name: string) => void;
  keepDisabled: (name: string) => void;
  signIn: (name: string) => void;
  askUninstall: (name: string) => void;
  askDeleteSecret: (key: string) => void;
  /** Steps back from the action waiting for its second press. */
  cancel: () => void;
  uninstall: (name: string) => void;
  /** Shows (or with null hides) the command that sets one config key's secret. */
  editSecret: (key: string | null) => void;
  /** Shows the command for a secret under a new key name. */
  addSecret: (key: string) => void;
  /** Puts the command that sets secret `key` on the clipboard, whole. */
  copySecretCommand: (command: string, key: string) => void;
  /** Moves a value written in the config into the secret store (the daemon moves it). */
  moveSecret: (name: string, key: string) => void;
  deleteSecret: (name: string, key: string) => void;
  /** Shows one part of a server's detail (desktop draws it in parts). */
  section: (to: AgentDiscoverSection) => void;
  toggleTool: (name: string, tool: string) => void;
  search: (query: string) => void;
  syncRegistry: () => void;
  showPlan: (entry: AgentDiscoverEntry) => void;
  /** A requirement's field changed: recorded as typed, so Tab past it keeps it. */
  type: (key: string, value: string) => void;
  /** Enter in a requirement's field: recorded, and the ring moves on. */
  fill: (key: string, value: string) => void;
  cancelPlan: () => void;
  install: (enable: boolean) => void;
  reloadLogs: () => void;
  reloadAudit: () => void;
  filterAudit: (field: 'server' | 'action', value: string) => void;
  olderAudit: () => void;
  newerAudit: () => void;
  /** A question's field changed: recorded as typed or picked. */
  answer: (id: string, field: string, value: string) => void;
  /** A question field sent with Enter: recorded, then the ring goes to what is left to fill. */
  next: (id: string, field: string, value: string) => void;
  /** Typed into a field that only counts once sent (Search, a filter, a new secret's name). */
  typing: (base: string, value: string) => void;
  respond: (id: string, action: 'accept' | 'decline' | 'cancel') => void;
  openFromBand: () => void;
  dismiss: () => void;
};

export const needsAttention = (s: AgentDiscoverServer) =>
  (s.quarantined && !s.kept) || (s.enabled && s.health_status === 'unhealthy');

/**
 * Controls that consent to something or destroy it. The ring reaches them only by the
 * person's own Tab or arrow: no landing, re-landing or shift may put it there.
 */
export const isRisky = (key: string) =>
  /^(approve|toggle|uninstall-yes|install(-enable)?|sync|secdel-yes:.*|q:.+:accept)$/.test(key);

/** The Refresh button's key: `rev` while up (a landing can wait on a drawing); `retry` down. */
export const refreshKey = (isUp: boolean, rev = 0) => (isUp ? `refresh:${rev}` : 'retry');

/**
 * A text field's key: its base and the field generation. A new generation draws every field
 * afresh with what was typed (`seeds`): the only time a field's text is set by the pane.
 */
export const textKey = (base: string, gen: number) => `${base}~${gen}`;
/** A key without its generation. */
export const baseKey = (key: string) => key.replace(/~\d+$/, '');
/** A question field's key. */
export const fieldKey = (id: string, field: string, gen: number) =>
  textKey(`q:${id}:${field}`, gen);

/** What decides where the ring lands: the open view's state, as register.tsx reads it. */
export type LandingState = {
  isUp: boolean;
  route: AgentDiscoverRoute;
  /** Server names as the list draws them. */
  rows: string[];
  /** The row the person came back from, landed on again when it is still drawn. */
  from: string | null;
  confirm: string | null;
  detail: { quarantined: boolean } | null;
  browse: AgentDiscoverBrowse | null;
  plan: AgentDiscoverPlan | null;
};

/**
 * Where the ring lands on its own: the control the person most likely wants next, and never
 * one that consents or destroys (isRisky). A quarantined server opens on the way back, an
 * enabled or disabled one on Check health, an install plan on ‹ Browse (its way back).
 */
export function landingKey(s: LandingState): string {
  if (!s.isUp) return 'retry';
  const r = s.route;
  if (r.tab === 'servers' && r.server) {
    if (s.confirm?.startsWith('uninstall:')) return 'uninstall-no';
    if (s.confirm?.startsWith('delete-secret:'))
      return `secdel-no:${s.confirm.slice('delete-secret:'.length)}`;
    return s.detail?.quarantined ? 'back' : 'health';
  }
  if (r.tab === 'servers') {
    const to = s.from && s.rows.includes(s.from) ? s.from : s.rows[0];
    return to ? `open:${to}` : 'empty-browse';
  }
  if (r.tab === 'browse') {
    if (!s.plan) {
      // A field takes the digits: results already shown keep the tab keys working.
      const hit = s.browse?.results.find((x) => !x.installed);
      // A field is entered only when the press asked to type (Browse pressed again): not here.
      return hit ? `plan:${hit.source}:${hit.name}` : 'tab:browse';
    }
    // The way back, never a field or Install: Enter twice neither types nor installs.
    return 'plan-back';
  }
  // Never the audit's Select: holding the ring drops its list open and it takes the digits.
  return r.tab === 'logs' ? 'logs-reload' : 'audit-reload';
}

/** A question's first field still to fill or fix; null when all fit (Accept stays the person's). */
export function questionLandingKey(
  q: AgentDiscoverElicitation,
  given: Record<string, string>,
  gen: number,
): string | null {
  const todo = q.fields.find(
    (f) => missingAnswers(q, given).includes(f) || invalidAnswers(q, given).includes(f),
  );
  return todo ? fieldKey(q.id, todo.name, gen) : null;
}

/**
 * Whether the ring can go back onto `key` after a drawing that changed the controls: it is
 * still drawn and it is safe. A key that went, or a risky one, gets a fresh landing instead.
 */
export function isStillSafe(
  key: string,
  s: {
    rows: string[];
    questions: AgentDiscoverElicitation[];
    config: string[];
    tools: string[];
    results: string[];
    needs: string[];
  },
): boolean {
  if (isRisky(key)) return false;
  // Controls every view of their kind draws; a button that only opens a confirmation is safe.
  if (
    /^(tab:|audit-|logs-reload$|back$|health$|reindex$|reset$|keep$|uninstall$|search$|secadd$|empty-browse$|plan-back$|plan-cancel$|secedit-cancel$|section:)/.test(
      key,
    )
  )
    return true;
  const of = (prefix: string) => (key.startsWith(prefix) ? key.slice(prefix.length) : undefined);
  const row = of('open:');
  if (row !== undefined) return s.rows.includes(row);
  const q = /^q:(.+?):/.exec(key)?.[1];
  if (q !== undefined) return s.questions.some((x) => x.id === q);
  const cfg = of('secedit:') ?? of('secdel:') ?? of('secmove:');
  if (cfg !== undefined) return s.config.includes(cfg);
  const toolName = of('toolbtn:');
  if (toolName !== undefined) return s.tools.includes(toolName);
  if (key.startsWith('plan:')) return s.results.includes(key);
  const need = of('reqset:');
  if (need !== undefined) return s.needs.includes(need);
  return false;
}

/**
 * The focusable controls a drawing has outside what the person is doing, as a signature: when
 * it changes under a held ring the ring must be landed again by key (the engine keeps it at
 * its place in the focus order, which now holds another control).
 */
export function controlSignature(s: {
  route: AgentDiscoverRoute;
  rows: string[];
  questions: AgentDiscoverElicitation[];
  detail: AgentDiscoverDetail | null;
}): string {
  const d = s.detail;
  const view =
    s.route.tab === 'servers' && s.route.server
      ? d
        ? [
            d.name,
            d.quarantined,
            d.enabled,
            d.error_count > 0,
            d.auth?.status ?? '',
            d.config.map((c) => `${c.key}=${c.source}`).join(','),
            d.tools.map((t) => t.name).join(','),
          ].join('|')
        : 'loading'
      : s.route.tab === 'servers'
        ? s.rows.join(',')
        : s.route.tab;
  return [s.questions.map((q) => `${q.id}:${q.fields.map((f) => f.name).join('+')}`), view].join(
    '#',
  );
}

/** A question's required fields with nothing typed or picked yet. */
export const missingAnswers = (q: AgentDiscoverElicitation, given: Record<string, string>) =>
  q.fields.filter((f) => f.required && (given[f.name] ?? f.default).trim() === '');

/** A question's number fields holding text that is no number of their kind. */
export const invalidAnswers = (q: AgentDiscoverElicitation, given: Record<string, string>) =>
  q.fields.filter((f) => {
    const v = (given[f.name] ?? f.default).trim();
    if (v === '') return false;
    if (f.type === 'integer') return !/^[-+]?\d+$/.test(v);
    return f.type === 'number' && !Number.isFinite(Number(v));
  });

type State = 'quarantined' | 'unhealthy' | 'enabled' | 'disabled';

const state = (s: { quarantined: boolean; enabled: boolean; health_status: string }): State =>
  s.quarantined
    ? 'quarantined'
    : s.enabled && s.health_status === 'unhealthy'
      ? 'unhealthy'
      : s.enabled
        ? 'enabled'
        : 'disabled';

// Theme keys, so the pane follows the person's theme (light, dark, colorblind).
const OK = 'success';
const BAD = 'error';
const WARN = 'warning';

const TONE: Record<State, string | undefined> = {
  quarantined: BAD,
  unhealthy: BAD,
  enabled: OK,
  disabled: undefined,
};
const MARK: Record<State, string> = {
  quarantined: '!',
  unhealthy: '✗',
  enabled: '●',
  disabled: '○',
};
const ORDER: State[] = ['quarantined', 'unhealthy', 'enabled', 'disabled'];

/** The list's order: what needs a look first, then enabled, then the rest; by name within. */
export const sortServers = (servers: AgentDiscoverServer[]) =>
  [...servers].sort(
    (a, b) =>
      Number(a.kept) - Number(b.kept) ||
      ORDER.indexOf(state(a)) - ORDER.indexOf(state(b)) ||
      a.name.localeCompare(b.name),
  );
const SOURCE: Record<AgentDiscoverConfigKey['source'], string> = {
  secret: 'stored as a secret',
  value: 'in the config',
  missing: 'missing',
};
const SOURCE_TONE: Record<AgentDiscoverConfigKey['source'], string | undefined> = {
  secret: OK,
  value: undefined,
  missing: WARN,
};
/** A consent fact's level (planView in src/widgets/plan-view.ts): its mark and tone. */
const LEVEL: Record<string, [string, string | undefined]> = {
  ok: ['✓', OK],
  warn: ['!', WARN],
  info: ['·', undefined],
};

/* eslint-disable no-control-regex */
/**
 * A terminal sequence, whole: CSI (`ESC [ … final`), OSC/DCS/SOS/PM/APC strings up to their
 * terminator (or the end), SS2/SS3 and their one character, and any other `ESC x`. As
 * src/domain/trust/hygiene.ts strips them.
 */
const SEQUENCE =
  /(?:\x1b\[|\x9b)[0-?]*[ -/]*[@-~]|(?:\x1b[\]PX^_]|[\x90\x98\x9d\x9e\x9f])[^\x07\x1b\x9c]*(?:\x07|\x1b\\|\x9c|$)|\x1b[NO][^\x00-\x1f\x7f]?|\x1b[ -/]*[0-~]/g;
/** A control character the engine refuses in a drawn text: C0 but tab and newline, DEL, C1. */
const CONTROL = /[\x00-\x08\x0b-\x1f\x7f-\x9f]/g;
/* eslint-enable no-control-regex */

/**
 * Outside text made drawable. Claude Code refuses a whole tree whose text holds a control
 * character (an escape sequence in a server's description would blank the pane), so every
 * string the daemon sends goes through this as it enters the mod. Sequences are dropped whole;
 * with `isVisible` (a quarantine diff, where the reviewer must see the hostile bytes) they stay,
 * shown. What is left is drawn as its control picture (`␛`, `␍`), C1 as `�`.
 */
export function printable(s: string, isVisible = false): string {
  return (isVisible ? s : s.replace(SEQUENCE, '')).replace(/\r\n/g, '\n').replace(CONTROL, (ch) => {
    const c = ch.charCodeAt(0);
    return c < 0x20 ? String.fromCharCode(0x2400 + c) : c === 0x7f ? '␡' : '�';
  });
}

/** Optional props are left out, never passed as undefined: a remote surface refuses undefined. */
const color = (c: string | false | undefined) => (c ? { color: c } : {});
const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;
const pad2 = (n: number) => String(n).padStart(2, '0');
/** Columns one character takes in a terminal: 0 for marks and joiners, 2 for wide ones. */
function charCols(ch: string): number {
  const c = ch.codePointAt(0)!;
  if ((c >= 0x200b && c <= 0x200f) || (c >= 0xfe00 && c <= 0xfe0f) || /\p{M}/u.test(ch)) return 0;
  if (/\p{Emoji_Presentation}/u.test(ch)) return 2;
  return (c >= 0x1100 && c <= 0x115f) ||
    (c >= 0x2e80 && c <= 0xa4cf && c !== 0x303f) ||
    (c >= 0xac00 && c <= 0xd7a3) ||
    (c >= 0xf900 && c <= 0xfaff) ||
    (c >= 0xfe30 && c <= 0xfe4f) ||
    (c >= 0xff00 && c <= 0xff60) ||
    (c >= 0xffe0 && c <= 0xffe6) ||
    (c >= 0x20000 && c <= 0x3fffd)
    ? 2
    : 1;
}
/** Display columns of a text. */
export const cols = (s: string) => [...s].reduce((n, ch) => n + charCols(ch), 0);
/** Outside text on one line: a newline or tab in it would break the row it is drawn in. */
const oneLine = (s: string) => s.replace(/\s+/g, ' ').trim();
/** One line of at most `n` columns, an ellipsis where it was cut. */
export function clip(text: string, n: number): string {
  const s = oneLine(text);
  if (cols(s) <= n) return s;
  let out = '';
  let used = 0;
  for (const ch of s) {
    const w = charCols(ch);
    if (used + w > Math.max(1, n - 1)) break;
    out += ch;
    used += w;
  }
  return `${out}…`;
}
/**
 * The facts that fit `n` columns, joined with ` · `, in order: the first that does not fit whole
 * is cut where it reaches the edge (when a word or so of it fits), and the rest dropped.
 */
export function fitFacts(facts: string[], n: number): string {
  let out = '';
  for (const f of facts.map(oneLine).filter(Boolean)) {
    const next = out ? `${out} · ${f}` : f;
    if (cols(next) <= n) out = next;
    else {
      const room = n - cols(out) - (out ? 3 : 0);
      return room >= 8 ? (out ? `${out} · ${clip(f, room)}` : clip(f, room)) : out;
    }
  }
  return out;
}
/** The longest hint that fits. */
const fitting = (hints: string[], width: number) =>
  hints.find((h) => cols(h) <= width) ?? hints.at(-1)!;

/**
 * Daemon timestamps are UTC (ISO, or SQLite's `YYYY-MM-DD HH:MM:SS`); drawn local:
 * HH:MM:SS today, MM-DD HH:MM before.
 */
export function time(ts: string, now = new Date(), withSeconds = false): string {
  const d = new Date(/(?:[zZ]|[+-]\d\d:?\d\d)$/.test(ts) ? ts : `${ts.replace(' ', 'T')}Z`);
  if (Number.isNaN(d.getTime())) return ts;
  const clock = `${pad2(d.getHours())}:${pad2(d.getMinutes())}${withSeconds ? `:${pad2(d.getSeconds())}` : ''}`;
  return d.toDateString() === now.toDateString()
    ? clock
    : `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())} ${clock}`;
}

/** How long something took: ms below a second, then seconds, then minutes and seconds. */
export function duration(ms: number): string {
  if (ms < 1_000) return `${ms} ms`;
  if (ms < 60_000) return `${(ms / 1_000).toFixed(ms < 10_000 ? 1 : 0)} s`;
  const s = Math.round(ms / 1_000);
  return `${Math.floor(s / 60)} min ${s % 60} s`;
}

/** Time left as m:ss. */
const left = (ms: number) => {
  const s = Math.max(0, Math.round(ms / 1000));
  return `${Math.floor(s / 60)}:${pad2(s % 60)}`;
};

/**
 * A command argument cut into lines of at most `width` columns, at path separators where it
 * can be: a path breaks between folders, not inside a name.
 */
export function wrapArg(arg: string, width: number): string[] {
  if (cols(arg) <= width) return [arg];
  const lines: string[] = [];
  let line = '';
  for (const part of arg.split(/(?<=[\\/])/)) {
    if (line && cols(line) + cols(part) > width) {
      lines.push(line);
      line = '';
    }
    // A name longer than the line is cut by columns, never inside a wide character.
    for (const ch of part) {
      if (line && cols(line) + charCols(ch) > width) {
        lines.push(line);
        line = '';
      }
      line += ch;
    }
  }
  return line ? [...lines, line] : lines;
}

const quote = (a: string) => (/[\s"'`$]/.test(a) || a === '' ? `"${a.replace(/"/g, '\\"')}"` : a);

/**
 * A failure's readable lines: the message, then what a stdio child wrote to stderr without
 * its stack frames, at most four lines in all.
 */
export function errorLines(error: string): string[] {
  const [head, stderr] = error.split(' — stderr: ');
  const lines = (stderr ?? '')
    .split(/\r?\n/)
    // The error object's indented fields, then stack frames, the source line node quotes,
    // closing braces and the version line.
    .filter((l) => !/^\s+[\w$]+: /.test(l))
    .map((l) => l.trim())
    .filter((l) => l && !/^(at |\^+$|throw |node:internal\/|Node\.js v|[{}()[\],]+$)/.test(l));
  return [head ?? error, ...lines].slice(0, 4);
}

/**
 * Text fields are uncontrolled while typed into: a field's `value` is set only when it is
 * drawn afresh (a new `gen`), from `seeds` (what was typed by then), else from the data.
 * Feeding each key back as `value` races the typing: keys are lost or reordered.
 */
export type Fields = { gen: number; seeds: Record<string, string> };

const xml = (v: string) =>
  v.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/**
 * A horizontal bar chart as SVG markup (desktop's `Svg`): one row a label, the bar of `value`
 * with its `bad` part in red at the end, and the figure. Colours read on light and dark.
 */
export function barChart(rows: { label: string; value: number; bad?: number }[], unit: string) {
  const ROW = 22;
  const LABEL = 150;
  const BAR = 230;
  const width = LABEL + BAR + 110;
  const max = Math.max(1, ...rows.map((r) => r.value));
  const bars = rows.map((r, i) => {
    const y = i * ROW + 4;
    const w = Math.max(r.value ? 2 : 0, (r.value / max) * BAR);
    const bad = r.value ? (Math.min(r.bad ?? 0, r.value) / r.value) * w : 0;
    const name = r.label.length > 22 ? `${r.label.slice(0, 21)}…` : r.label;
    const figure = `${r.value} ${unit}${r.bad ? `, ${r.bad} failed` : ''}`;
    return [
      `<text x="${LABEL - 8}" y="${y + 13}" text-anchor="end">${xml(name)}</text>`,
      `<rect x="${LABEL}" y="${y + 2}" width="${BAR}" height="14" rx="3" fill="#8a8f98" fill-opacity="0.15"/>`,
      w > 0
        ? `<rect x="${LABEL}" y="${y + 2}" width="${w - bad}" height="14" rx="3" fill="#5d8da8"/>`
        : '',
      bad > 0
        ? `<rect x="${LABEL + w - bad}" y="${y + 2}" width="${bad}" height="14" rx="3" fill="#d9534f"/>`
        : '',
      `<text x="${LABEL + BAR + 8}" y="${y + 13}">${xml(figure)}</text>`,
    ].join('');
  });
  const height = rows.length * ROW + 8;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" font-family="system-ui, sans-serif" font-size="12" fill="#8a8f98">${bars.join('')}</svg>`;
}

type ViewProps = { el: El; on: Actions; fields: Fields };

/** Keys of the elements that take typed keys: a hotkey pressed there is typed into them. */
export const isField = (key: string | null) =>
  key !== null &&
  /^(search|secadd|reqset:|audit-server|audit-action|q:.+:(?!accept$|decline$|cancel$))/.test(key);

/** A word a shell reads as itself: what a server or key name must be to be shown in a command. */
export const isPlainWord = (w: string) => /^[A-Za-z0-9_][A-Za-z0-9_.-]*$/.test(w);

/** The daemon's port flag when it is not on the default: a copied command reaches this one. */
const portFlag = (port: string | null) => (port ? ` --port ${port}` : '');

/**
 * The command that sets a server's secret. Claude Code panes have no masked input: a value
 * typed here would be drawn in clear, and keys could reach the prompt. The CLI asks for it
 * where nothing draws it, and the daemon stores it. `isNew`: a key the server does not declare.
 */
export const secretCommand = (
  server: string,
  key: string,
  isNew = false,
  port: string | null = null,
) =>
  `npx -y agent-discover@^3.3 secret set ${server} ${key}${isNew ? ' --new' : ''}${portFlag(port)}`;

/** The command a plugin user can run to start the daemon (`--port` came with 3.3). */
export const daemonCommand = (port: string | null) =>
  port ? `npx -y agent-discover@^3.3 daemon${portFlag(port)}` : 'npx -y agent-discover@^3 daemon';

/** The command to run, copyable, with what it does. */
function SecretCommand({
  el,
  on,
  server,
  secret,
  isNew = false,
  port,
  why,
}: {
  el: El;
  on: Actions;
  server: string;
  secret: string;
  /** A key the server does not declare: the command adds it (`--new`). */
  isNew?: boolean;
  /** The daemon's port when it is not the default. */
  port: string | null;
  why: string;
}) {
  const { Box, Text, Button } = el;
  // Never a command with a word a shell reads: the daemon refuses such names now, but a server
  // stored by an older version, or a blocked plan, may still carry one.
  if (!isPlainWord(server) || !isPlainWord(secret))
    return (
      <Box paddingLeft={2}>
        <Text color={BAD}>{secret} is not a plain name: no command is shown for it</Text>
      </Box>
    );
  const command = secretCommand(server, secret, isNew, port);
  // One command: wrapped only between its words (a code block breaks inside them, and a
  // copied half runs another command), and Copy puts it on the clipboard whole.
  return (
    <Box flexDirection="column" paddingLeft={2}>
      <Text dimColor>{why}</Text>
      <Text wrap="wrap">{command}</Text>
      <Box>
        <Button
          key={`seccopy:${secret}`}
          label="Copy command"
          onPress={() => on.copySecretCommand(command, secret)}
        />
      </Box>
    </Box>
  );
}

/** A section heading: bold, with an optional dim count or aside. */
function Heading({ el, title, aside }: { el: El; title: string; aside?: string }) {
  const { Text } = el;
  return (
    <Text wrap="truncate">
      <Text bold>{title}</Text>
      {aside ? <Text dimColor> {aside}</Text> : null}
    </Text>
  );
}

/** A label column beside a value that wraps under itself. */
function Fact({ el, label, children }: { el: El; label: string; children: unknown }) {
  const { Box, Text } = el;
  return (
    <Box columnGap={1}>
      <Box width={11} flexShrink={0}>
        <Text dimColor>{label}</Text>
      </Box>
      <Box flexGrow={1} flexShrink={1} flexDirection="column">
        {children as never}
      </Box>
    </Box>
  );
}

/** A one-glyph mark beside text that wraps under itself, not under the mark. */
function Marked({
  el,
  mark,
  tone,
  text,
  detail = null,
  dim = true,
}: {
  el: El;
  mark: string;
  tone: string | undefined;
  text: string;
  /** Said after the text, dim. */
  detail?: string | null;
  /** Untoned text is drawn dim unless this is false. */
  dim?: boolean;
}) {
  const { Box, Text } = el;
  return (
    <Box>
      <Box width={2} flexShrink={0}>
        <Text {...color(tone)}>{mark}</Text>
      </Box>
      <Box flexShrink={1}>
        <Text>
          <Text {...(tone === undefined && dim ? { dimColor: true } : color(tone))}>{text}</Text>
          {detail ? <Text dimColor>: {detail}</Text> : null}
        </Text>
      </Box>
    </Box>
  );
}

/** "‹ label": the way back to the list a view was opened from. */
function Back({
  el,
  k,
  label,
  onPress,
}: {
  el: El;
  k: string;
  label: string;
  onPress: () => void;
}) {
  const { Button } = el;
  return <Button key={k} label={`‹ ${label}`} plain dimColor onPress={onPress} />;
}

export type PaneProps = ViewProps & {
  snap: AgentDiscoverSnapshot;
  route: AgentDiscoverRoute;
  detail: AgentDiscoverDetail | null;
  tool: AgentDiscoverTool | null;
  confirm: string | null;
  browse: AgentDiscoverBrowse | null;
  plan: AgentDiscoverPlan | null;
  logs: AgentDiscoverLogs | null;
  audit: AgentDiscoverAudit | null;
  busy: string | null;
  notice: string | null;
  /** The pane holds the keyboard (Tab walks it), as the Pane site reports. */
  isFocused: boolean;
  /** The key of the element the ring is on (ui.focus), to tell a field from a button. */
  focused: string | null;
  /** The pane body's width (`bodyColumns`). */
  columns: number;
  /** The config key whose set command is shown in the server detail. */
  editing: string | null;
  /** What was typed into each question's fields, by question id. */
  answers: Record<string, Record<string, string>>;
  /** The time the tree is drawn at (epoch ms), for a question's time left. */
  now: number;
  /** Bumped when a landing must wait for the next drawing: Refresh's key carries it. */
  rev: number;
  /** The text fields' generation and what they start with when drawn afresh. */
  fields: Fields;
  /** Server names in the order the list draws them (register.tsx keeps it stable). */
  order: string[];
  /** Where the pane is drawn: desktop draws the native layout, every other surface the compact one. */
  surface: string;
  /** `widget` (desktop, a minimized pane) draws the glance alone. */
  placement: string;
  /** The part of a server's detail desktop shows. */
  section: AgentDiscoverSection;
};

/** A desktop pane this wide draws the server list and the open server side by side. */
export const BESIDE_COLUMNS = 72;

/** Tab, label and the hotkey that opens it while the pane holds the keyboard. */
const TABS: [AgentDiscoverTab, string, string][] = [
  ['servers', 'Servers', '1'],
  ['browse', 'Browse', '2'],
  ['logs', 'Logs', '3'],
  ['audit', 'Audit', '4'],
];

/** Every `AuditAction` (src/domain/trust/audit.ts), for the filter. */
const AUDIT_ACTIONS = [
  'install',
  'uninstall',
  'enable',
  'disable',
  'call_tool',
  'approve',
  'deny',
  'quarantine',
  'release',
  'flag',
  'secret-set',
  'secret-delete',
  'shutdown',
  'sampling',
];
export const AUDIT_PAGE = 20;

/** `act` in register.tsx leads a failed outcome with ✗; something to know (not done by the
 * person, not a failure) with !. */
/** ✓ done (green) · ✗ refused or failed (red) · ! changed elsewhere (warning) · – nothing
 * happened, and any unmarked text, in the default colour. */
const noticeTone = (notice: string) =>
  notice.startsWith('✓')
    ? OK
    : notice.startsWith('✗')
      ? BAD
      : notice.startsWith('!')
        ? WARN
        : undefined;

/** The key hint under the tabs, longest first: the longest that fits the pane is drawn. */
const KEYS = [
  'Tab moves · Enter presses · ↑↓ scroll · Esc to the prompt',
  'Tab moves · Enter presses · Esc to the prompt',
  'Tab · Enter · Esc to the prompt',
];
/** On a Select ↑↓ pick its option. */
const CHOOSING = [
  'Tab moves · ↑↓ choose · Enter picks · Esc to the prompt',
  'Tab · ↑↓ choose · Enter picks · Esc',
];
const UNFOCUSED = ['ctrl+x tab to work this pane from the keyboard', 'ctrl+x tab: keyboard'];
/** In a text field the hotkeys type into it: the hint says how out instead. */
const TYPING = ['Tab leaves the field · Esc to the prompt', 'Tab leaves · Esc to the prompt'];

/**
 * The element constructors with `autoFocus` on the element keyed `auto`: a take of the keys
 * starts the ring there instead of on nothing (ui.focus puts it back where it was, if drawn).
 */
function startingOn(el: El, auto: string): El {
  const at =
    <P extends object>(make: (props: P) => RenderElement) =>
    (props: P) =>
      make('key' in props && props.key === auto ? { ...props, autoFocus: true } : props);
  return {
    ...el,
    Button: at(el.Button),
    ...(el.Input ? { Input: at(el.Input) } : {}),
    ...(el.Select ? { Select: at(el.Select) } : {}),
  };
}

export function Pane(p: PaneProps) {
  const { snap, route, on, fields } = p;
  if (p.placement === 'widget') return <Glance el={p.el} snap={snap} />;
  const isDesktop = p.surface === 'desktop';
  const isBeside = isDesktop && p.columns >= BESIDE_COLUMNS;
  // The daemon's port when not the default: the commands the pane shows must reach it.
  const listens = /:(\d+)$/.exec(snap.origin)?.[1] ?? null;
  const port = listens === '3424' ? null : listens;
  const names = new Set(snap.servers.map((s) => s.name));
  // Where a take of the keys (ctrl+x tab, an open with focus) starts the ring: the landing.
  const el = startingOn(
    // Charts are desktop's: another surface's table may carry an Svg it draws as nothing.
    isDesktop ? p.el : { ...p.el, Svg: undefined },
    landingKey({
      isUp: snap.isUp,
      route,
      rows: p.order.filter((n) => names.has(n)),
      from: null,
      confirm: p.confirm,
      detail: p.detail,
      browse: p.browse,
      plan: p.plan,
    }),
  );
  const { Box, Text, Button, Code, Link, Progress } = el;
  const selects = new Set([
    'audit-action',
    ...snap.elicitations.flatMap((q) =>
      q.fields.filter((f) => f.options.length).map((f) => `q:${q.id}:${f.name}`),
    ),
  ]);
  const ring = p.focused === null ? null : baseKey(p.focused);
  const isChoosing = p.isFocused && ring !== null && selects.has(ring);
  // A Select is no text field: its digits stay hotkeys.
  const isTyping = p.isFocused && isField(p.focused) && !isChoosing;
  const status = p.busy ? (
    <Progress label={p.busy} valueText="…" />
  ) : p.notice ? (
    <Text {...color(noticeTone(p.notice))} wrap="wrap">
      {p.notice}
    </Text>
  ) : null;
  const hint = (
    <Text dimColor wrap="truncate">
      {fitting(
        !p.isFocused ? UNFOCUSED : isTyping ? TYPING : isChoosing ? CHOOSING : KEYS,
        p.columns,
      )}
    </Text>
  );
  // One line from 38 columns up: shorter gaps, then shorter words, as the pane narrows.
  const isNarrow = p.columns < 52;
  const isTight = p.columns < 42;
  // The daemon's web dashboard, when it serves one: a link the person opens.
  const web = snap.dashboard ? (
    <Link key="dashboard" href={snap.dashboard} label="Open in browser" />
  ) : null;
  // Desktop draws its native buttons: the open tab is the primary one.
  const tabs = isDesktop ? (
    <Box flexWrap="wrap" columnGap={1} rowGap={1}>
      {TABS.map(([tab, label, hotkey]) => (
        <Button
          key={`tab:${tab}`}
          label={label}
          {...(isTyping ? {} : { hotkey })}
          {...(route.tab === tab ? { variant: 'primary' as const } : {})}
          onPress={() => on.go(tab)}
        />
      ))}
      <Button
        key={refreshKey(snap.isUp, p.rev)}
        label="Refresh"
        {...(isTyping ? {} : { hotkey: 'r' })}
        dimColor
        onPress={on.refresh}
      />
      {web}
    </Box>
  ) : (
    <Box flexWrap="wrap" columnGap={isNarrow ? 1 : 2}>
      {/* Every tab is a Button, the open one too: a digit for it is the pane's, never the prompt's. */}
      {TABS.map(([tab, wide, hotkey]) => {
        const label = isTight && tab === 'servers' ? 'List' : wide;
        const isOpen = snap.isUp && route.tab === tab && !route.server;
        return (
          <Button
            key={`tab:${tab}`}
            label={label}
            {...(isTyping ? {} : { hotkey })}
            plain
            {...(route.tab === tab ? {} : { dimColor: true })}
            onPress={() => on.go(tab)}
          >
            {isOpen ? (
              <Text bold underline>
                {label}
              </Text>
            ) : (
              label
            )}
          </Button>
        );
      })}
      <Button
        key={refreshKey(snap.isUp, p.rev)}
        label={isNarrow ? '↻' : 'Refresh'}
        {...(isTyping ? {} : { hotkey: 'r' })}
        plain
        onPress={on.refresh}
      />
    </Box>
  );
  // Every view needs the daemon: no view then, just what to do about it. The tabs stay, so
  // their digits stay the pane's.
  if (!snap.isUp) {
    // Refresh is the one retry control; what it found goes directly under the tabs.
    return (
      <Box flexDirection="column" gap={1} width={p.columns}>
        <Box flexDirection="column">
          {tabs}
          {status ?? hint}
        </Box>
        <Box flexDirection="column">
          <Text color={BAD} bold>
            The agent-discover server is not reachable
          </Text>
          <Text dimColor>
            Nothing answers at {snap.origin}. The next MCP call starts it, or run:
          </Text>
        </Box>
        <Code source={daemonCommand(port)} language="shell" />
      </Box>
    );
  }
  let body;
  if (route.tab === 'servers' && route.server)
    body =
      p.detail?.name === route.server ? (
        <Detail
          el={el}
          on={on}
          fields={fields}
          d={p.detail}
          tool={p.tool}
          confirm={p.confirm}
          editing={p.editing}
          port={port}
          columns={isBeside ? p.columns - listWidth(p.columns) - 2 : p.columns}
          section={p.section}
          logs={p.logs}
          hasHotkeys={!isTyping}
          isDesktop={isDesktop}
          isBeside={isBeside}
        />
      ) : (
        <Progress label={route.server} valueText="loading…" />
      );
  else if (route.tab === 'servers')
    body =
      isBeside && snap.servers.length > 0 ? (
        <Overview el={el} snap={snap} />
      ) : (
        <Box flexDirection="column" gap={1}>
          <Servers
            el={el}
            on={on}
            fields={fields}
            snap={snap}
            order={p.order}
            columns={p.columns}
          />
          {isDesktop && snap.servers.length > 0 && <Overview el={el} snap={snap} />}
        </Box>
      );
  else if (route.tab === 'browse')
    body = (
      <Browse
        el={el}
        on={on}
        fields={fields}
        browse={p.browse}
        plan={p.plan}
        port={port}
        columns={p.columns}
      />
    );
  else if (route.tab === 'logs')
    body = <Logs el={el} on={on} fields={fields} logs={p.logs} server={null} />;
  else body = <Audit el={el} on={on} fields={fields} audit={p.audit} />;
  // Desktop, wide: the list stays on the left, the open server (or the overview) on the right.
  if (isBeside && route.tab === 'servers' && snap.servers.length > 0)
    body = (
      <Box columnGap={2}>
        <Box flexDirection="column" width={listWidth(p.columns)} flexShrink={0}>
          <Servers
            el={el}
            on={on}
            fields={fields}
            snap={snap}
            order={p.order}
            columns={listWidth(p.columns)}
            selected={route.server ?? ''}
          />
        </Box>
        <Box flexDirection="column" flexGrow={1} flexShrink={1}>
          {body}
        </Box>
      </Box>
    );

  return (
    <Box flexDirection="column" gap={1} width={p.columns}>
      {isDesktop ? <Stats el={el} snap={snap} /> : <Counts el={el} snap={snap} web={web} />}
      <Box flexDirection="column">
        {tabs}
        {/* One status line under the tabs: the action in flight, else its outcome, else the
            keys. Desktop is worked with the pointer: no key hint there. */}
        {status ?? (isDesktop ? null : hint)}
      </Box>
      {snap.elicitations.map((q) => (
        <Question
          key={`q:${q.id}`}
          el={el}
          on={on}
          fields={fields}
          q={q}
          given={p.answers[q.id] ?? {}}
          now={p.now}
        />
      ))}
      {body}
    </Box>
  );
}

function QuestionField({
  el,
  on,
  fields,
  q,
  f,
  value,
}: ViewProps & {
  q: AgentDiscoverElicitation;
  f: AgentDiscoverField;
  /** What is picked (a Select) or typed (an Input; drawn only when the field is new). */
  value: string;
}) {
  const { Input, Select } = el;
  const label = `${f.title}${f.required ? ' *' : ''}`;
  if (f.options.length && Select)
    return (
      <Select
        key={fieldKey(q.id, f.name, fields.gen)}
        label={label}
        value={value}
        options={[
          ...(f.required ? [] : [{ value: '', label: 'none' }]),
          ...f.options.map((o) => ({ value: o, label: o })),
        ]}
        onSelect={(v) => on.answer(q.id, f.name, v)}
      />
    );
  return Input ? (
    <Input
      key={fieldKey(q.id, f.name, fields.gen)}
      label={label}
      value={fields.seeds[`q:${q.id}:${f.name}`] ?? f.default}
      placeholder={f.type === 'string' ? '' : f.type}
      submitLabel="next"
      onInput={(v) => on.answer(q.id, f.name, v)}
      onSubmit={(v) => on.next(q.id, f.name, v)}
    />
  ) : null;
}

function Question({
  el,
  on,
  fields,
  q,
  given,
  now,
}: ViewProps & {
  q: AgentDiscoverElicitation;
  given: Record<string, string>;
  now: number;
}) {
  const { Box, Text, Button } = el;
  const missing = missingAnswers(q, given);
  const invalid = invalidAnswers(q, given);
  return (
    <Box flexDirection="column" borderStyle="round" borderColor={WARN} paddingX={1}>
      <Text wrap="truncate">
        <Text color={WARN} bold>
          {q.server} asks
        </Text>
        {q.expiresAt > 0 && <Text dimColor> · {left(q.expiresAt - now)} left to answer</Text>}
      </Text>
      <Text>{q.message}</Text>
      {q.fields.map((f) => (
        <QuestionField
          key={`qf:${q.id}:${f.name}`}
          el={el}
          on={on}
          fields={fields}
          q={q}
          f={f}
          value={given[f.name] ?? f.default}
        />
      ))}
      {missing.length > 0 && (
        <Text color={WARN}>Set {missing.map((f) => f.title).join(', ')} to accept.</Text>
      )}
      {invalid.map((f) => (
        <Text key={`qbad:${f.name}`} color={BAD}>
          {f.title} takes {f.type === 'integer' ? 'a whole number' : 'a number'}.
        </Text>
      ))}
      <Box flexWrap="wrap" columnGap={1}>
        {missing.length === 0 && invalid.length === 0 && (
          <Button
            key={`q:${q.id}:accept`}
            label="Accept"
            variant="primary"
            onPress={() => on.respond(q.id, 'accept')}
          />
        )}
        <Button
          key={`q:${q.id}:decline`}
          label="Decline"
          onPress={() => on.respond(q.id, 'decline')}
        />
        <Button
          key={`q:${q.id}:cancel`}
          label="Dismiss"
          dimColor
          onPress={() => on.respond(q.id, 'cancel')}
        />
      </Box>
    </Box>
  );
}

function Servers({
  el,
  on,
  snap,
  order,
  columns,
  selected,
}: ViewProps & {
  snap: AgentDiscoverSnapshot;
  order: string[];
  columns: number;
  /** Set (the open server's name, or '') when the list stands beside the detail: one line a row. */
  selected?: string;
}) {
  const { Box, Text, Button } = el;
  const servers = snap.servers;
  if (servers.length === 0)
    return (
      <Box flexDirection="column" gap={1}>
        <Box flexDirection="column">
          <Text>No MCP servers installed yet.</Text>
          <Text dimColor>Browse finds them in the MCP Registry, npm and PyPI.</Text>
        </Box>
        <Button
          key="empty-browse"
          label="Browse for one"
          variant="primary"
          onPress={() => on.go('browse')}
        />
      </Box>
    );
  // In the drawn order; a server the order does not know yet goes last.
  const sorted = [
    ...order.flatMap((n) => servers.filter((s) => s.name === n)),
    ...sortServers(servers.filter((s) => !order.includes(s.name))),
  ];
  if (selected !== undefined)
    return (
      <Box flexDirection="column">
        {sorted.map((s) => {
          const st = state(s);
          const tone = s.kept ? undefined : TONE[st];
          const isOpen = s.name === selected;
          const name = clip(s.name, Math.max(8, columns - 10));
          return (
            <Box key={`row:${s.name}`} columnGap={1}>
              <Box flexGrow={1} flexShrink={1}>
                <Button
                  key={`open:${s.name}`}
                  label={`${MARK[st]} ${name}`}
                  plain
                  onPress={() => on.open(s.name)}
                >
                  <Text {...color(tone)}>{MARK[st]}</Text>{' '}
                  {isOpen ? (
                    <Text bold underline>
                      {name}
                    </Text>
                  ) : (
                    name
                  )}
                </Button>
              </Box>
              <Box flexShrink={0}>
                <Text
                  {...(s.missing.length || st === 'quarantined' || st === 'unhealthy'
                    ? color(tone ?? WARN)
                    : { dimColor: true })}
                >
                  {s.missing.length
                    ? 'needs secret'
                    : st === 'quarantined' || st === 'unhealthy'
                      ? st
                      : plural(s.tool_count, 'tool')}
                </Text>
              </Box>
            </Box>
          );
        })}
      </Box>
    );
  // A wide pane has room for a row on one line: the facts beside the state.
  const isWide = columns >= 90;
  const nameWidth = Math.min(28, Math.max(10, ...servers.map((s) => cols(s.name) + 3)));
  // The states in one column when it fits beside the names.
  const isAligned = columns >= nameWidth + 13;
  return (
    <Box flexDirection="column">
      {sorted.map((s) => {
        const st = state(s);
        // What needs a look first: a narrow pane drops the facts at the end, never the why.
        const facts = [
          s.missing.length
            ? `needs ${s.missing.join(', ')}: its secret command is in its detail`
            : '',
          st === 'quarantined'
            ? s.kept
              ? 'kept off: its tools changed'
              : `its tools changed: blocked until you review them`
            : '',
          st === 'unhealthy' ? 'failing its health check' : '',
          s.registry_status === 'deleted' ? 'removed from the registry' : '',
          plural(s.tool_count, 'tool'),
          s.error_count ? plural(s.error_count, 'failed check') : '',
          s.description,
        ].filter(Boolean);
        const tone = s.kept ? undefined : TONE[st];
        const factText = (
          <Text dimColor wrap="truncate">
            {fitFacts(facts, Math.max(8, isWide ? columns - nameWidth - 16 : columns - 2))}
          </Text>
        );
        return (
          <Box key={`row:${s.name}`} flexDirection="column">
            <Box columnGap={1}>
              <Box flexShrink={1} {...(isAligned ? { width: nameWidth } : {})}>
                <Button
                  key={`open:${s.name}`}
                  label={`${MARK[st]} ${clip(s.name, Math.max(8, columns - cols(st) - 3))}`}
                  plain
                  onPress={() => on.open(s.name)}
                >
                  <Text {...color(tone)}>{MARK[st]}</Text>{' '}
                  {clip(s.name, Math.max(8, columns - cols(st) - 3))}
                </Button>
              </Box>
              <Box flexShrink={0}>
                <Text {...color(tone)} {...(tone ? {} : { dimColor: true })}>
                  {isWide ? st.padEnd(12) : st}
                </Text>
              </Box>
              {isWide && <Box flexShrink={1}>{factText}</Box>}
            </Box>
            {!isWide && <Box paddingLeft={2}>{factText}</Box>}
          </Box>
        );
      })}
    </Box>
  );
}

/** The server list's width beside the detail (desktop, wide). */
const listWidth = (columns: number) => Math.min(34, Math.floor(columns * 0.36));

/** What the servers come to, in one count each. */
function totals(snap: AgentDiscoverSnapshot) {
  const servers = snap.servers;
  return {
    servers: servers.length,
    enabled: servers.filter((s) => s.enabled && !s.quarantined).length,
    tools: servers.reduce((n, s) => n + s.tool_count, 0),
    /** Health checks failed in a row (error_count), summed. */
    failedChecks: servers.reduce((n, s) => n + s.error_count, 0),
    review: snap.attention.length + servers.filter((s) => s.missing.length).length,
  };
}

/** The terminal's header: what is in use and what needs a look; the dashboard link beside. */
function Counts({
  el,
  snap,
  web,
}: {
  el: El;
  snap: AgentDiscoverSnapshot;
  web: RenderElement | null;
}) {
  const { Box, Text } = el;
  const t = totals(snap);
  return (
    <Box flexWrap="wrap" columnGap={2} justifyContent="space-between">
      <Text wrap="truncate">
        <Text bold>MCP servers</Text>
        <Text dimColor>
          {' '}
          {t.enabled}/{t.servers} enabled
        </Text>
        {t.review > 0 && <Text color={WARN}> · {t.review} to review</Text>}
      </Text>
      {web}
    </Box>
  );
}

/** Desktop's header: one tile a figure, a red or amber one only when it needs a look. */
function Stats({ el, snap }: { el: El; snap: AgentDiscoverSnapshot }) {
  const { Box, Text } = el;
  if (!snap.isUp) return null;
  const t = totals(snap);
  const tiles: [string, string, string | undefined][] = [
    ['Servers', String(t.servers), undefined],
    ['Enabled', `${t.enabled}/${t.servers}`, t.enabled ? OK : undefined],
    ['Tools', String(t.tools), undefined],
    ['Failed checks', String(t.failedChecks), t.failedChecks ? BAD : undefined],
    ...(t.review ? [['To review', String(t.review), WARN] as [string, string, string]] : []),
  ];
  return (
    <Box flexWrap="wrap" columnGap={1} rowGap={1}>
      {tiles.map(([label, figure, tone]) => (
        <Box
          key={`stat:${label}`}
          flexDirection="column"
          borderStyle="round"
          {...(tone ? { borderColor: tone } : {})}
          paddingX={1}
          minWidth={11}
        >
          <Text size="title" weight="semibold" tabular {...color(tone)}>
            {figure}
          </Text>
          <Text size="caption" dimColor>
            {label}
          </Text>
        </Box>
      ))}
    </Box>
  );
}

/** Desktop, no server open: the tools each server brings and what to review. */
function Overview({ el, snap }: { el: El; snap: AgentDiscoverSnapshot }) {
  const { Box, Text, Svg } = el;
  const servers = sortServers(snap.servers);
  return (
    <Box flexDirection="column" gap={1}>
      <Heading el={el} title="Tools per server" />
      {Svg ? (
        <Svg
          source={barChart(
            servers.map((s) => ({ label: s.name, value: s.tool_count })),
            'tools',
          )}
          alt={`Tools per server: ${servers.map((s) => `${s.name} ${s.tool_count}`).join(', ')}`}
        />
      ) : null}
      {snap.attention.map((name) => (
        <Text key={`review:${name}`} color={WARN}>
          ! {name}{' '}
          {snap.servers.find((s) => s.name === name)?.quarantined
            ? 'changed its tools: open it to review them'
            : 'fails its health check'}
        </Text>
      ))}
      <Text dimColor>Open a server for its health, tools and configuration.</Text>
    </Box>
  );
}

/** A minimized pane (desktop widget): servers in use, tools, failed checks, what needs a look. */
export function Glance({ el, snap }: { el: El; snap: AgentDiscoverSnapshot }) {
  const { Box, Text } = el;
  if (!snap.isUp)
    return (
      <Box flexDirection="column">
        <Text weight="semibold">MCP servers</Text>
        <Text color={BAD}>agent-discover is not reachable</Text>
      </Box>
    );
  const t = totals(snap);
  return (
    <Box flexDirection="column">
      <Text weight="semibold">MCP servers</Text>
      <Text>
        <Text color={t.enabled ? OK : undefined} weight="semibold" size="heading" tabular>
          {t.enabled}/{t.servers}
        </Text>
        <Text dimColor> enabled · {plural(t.tools, 'tool')}</Text>
      </Text>
      {t.failedChecks > 0 && <Text color={BAD}>{plural(t.failedChecks, 'failed check')}</Text>}
      {snap.attention.map((name) => (
        <Text key={`glance:${name}`} color={WARN} wrap="truncate">
          ! {name} needs a look
        </Text>
      ))}
      {snap.elicitations.length > 0 && (
        <Text color={WARN}>{snap.elicitations[0]!.server} asks a question</Text>
      )}
    </Box>
  );
}

type DetailProps = ViewProps & {
  d: AgentDiscoverDetail;
  tool: AgentDiscoverTool | null;
  confirm: string | null;
  editing: string | null;
  /** The daemon's port when it is not the default, for the commands the pane shows. */
  port: string | null;
  columns: number;
  /** The part shown. */
  section: AgentDiscoverSection;
  /** The recent calls loaded last: the Logs part draws them when they are this server's. */
  logs: AgentDiscoverLogs | null;
  /** The parts take their hotkeys (not while a field takes the keys). */
  hasHotkeys: boolean;
  isDesktop: boolean;
  /** Drawn beside the server list (a wide desktop pane): closes instead of going back. */
  isBeside: boolean;
};

/** The label column of a Fact (11) and the gap beside it. */
const FACT_INDENT = 12;

function Detail({
  el,
  on,
  fields,
  d,
  tool,
  confirm,
  editing,
  port,
  columns,
  section,
  logs,
  hasHotkeys,
  isDesktop,
  isBeside,
}: DetailProps) {
  const { Box, Text, Button, Input, Link, Svg } = el;
  const st = state(d);
  const pkg = d.package_name
    ? `${d.package_name}${d.package_version ? `@${d.package_version}` : ''}`
    : null;
  const healthStatus = d.health?.status ?? d.health_status;
  const healthLines = d.health
    ? d.health.error
      ? errorLines(d.health.error).map((l, i) =>
          i === 0 ? `${d.health!.status} in ${d.health!.latency_ms} ms: ${l}` : l,
        )
      : [`${d.health.status} in ${d.health.latency_ms} ms`]
    : [
        d.health_status === 'unknown'
          ? 'not checked yet'
          : `${d.health_status}${d.last_health_check ? `, checked ${time(d.last_health_check)}` : ''}`,
      ];
  const calls = d.metrics.reduce((n, m) => n + m.calls, 0);
  const failed = d.metrics.reduce((n, m) => n + m.errors, 0);
  const avg = calls ? d.metrics.reduce((n, m) => n + m.avg_ms * m.calls, 0) / calls : 0;
  const usage = calls
    ? `${plural(calls, 'call')}${failed ? `, ${failed} failed` : ''}, ${Math.round(avg)} ms avg`
    : 'no calls yet';
  const toolWidth = Math.min(22, Math.max(8, ...d.tools.map((t) => t.name.length + 2)));
  const missing = d.config.filter((c) => c.source === 'missing');
  const source = d.registry_name ? `${d.source} · ${d.registry_name}` : d.source;
  const value = (text: string, tone?: string) => (
    <Text {...color(tone)} wrap="wrap">
      {text}
    </Text>
  );
  const isAsked = confirm === `uninstall:${d.name}`;

  // Beside the list (desktop) the detail is a panel the list stays next to: it closes.
  const back = isBeside ? (
    <Box justifyContent="flex-end">
      <Button key="back" label="Close" role="dismiss" dimColor onPress={() => on.go('servers')} />
    </Box>
  ) : (
    <Back el={el} k="back" label="Servers" onPress={() => on.go('servers')} />
  );
  const head = (
    <Box key="d-head" flexDirection="column" gap={1}>
      <Box flexDirection="column">
        {back}
        <Text wrap="truncate">
          <Text bold>{d.name}</Text>
          <Text {...color(TONE[st])}>
            {'  '}
            {MARK[st]} {st}
          </Text>
          {d.connected && st === 'enabled' && <Text dimColor> · connected</Text>}
        </Text>
        {d.description && <Text dimColor>{d.description}</Text>}
      </Box>

      {d.drift && (
        <Box flexDirection="column" borderStyle="round" borderColor={BAD} paddingX={1}>
          <Text color={BAD} bold>
            Its tools changed since they were last approved
          </Text>
          <Text dimColor>
            It stays off until you approve the new definitions. Keep disabled stops the reminders
            until they change again.
          </Text>
          {d.drift.changed.map((c) => (
            <Box key={`chg:${c.tool}`} flexDirection="column" marginTop={1}>
              <Text>
                <Text color={WARN}>~ </Text>
                <Text bold>{c.tool}</Text>
                <Text dimColor> {c.what}</Text>
              </Text>
              {c.description && (
                <Box flexDirection="column" paddingLeft={2}>
                  <Marked el={el} mark="-" tone={BAD} text={c.description.before} />
                  <Marked el={el} mark="+" tone={OK} text={c.description.after} />
                </Box>
              )}
            </Box>
          ))}
          {d.drift.added.map((t) => (
            <Text key={`add:${t}`}>
              <Text color={OK}>+ </Text>
              <Text bold>{t}</Text>
              <Text dimColor> new tool</Text>
            </Text>
          ))}
          {d.drift.removed.map((t) => (
            <Text key={`rm:${t}`}>
              <Text color={BAD}>- </Text>
              <Text bold>{t}</Text>
              <Text dimColor> removed</Text>
            </Text>
          ))}
          <Box flexWrap="wrap" columnGap={1} marginTop={1}>
            <Button
              key="approve"
              label="Approve"
              variant="primary"
              onPress={() => on.approve(d.name)}
            />
            <Button key="keep" label="Keep disabled" onPress={() => on.keepDisabled(d.name)} />
          </Box>
        </Box>
      )}

      <Box flexWrap="wrap" columnGap={1}>
        {!d.quarantined && (
          <Button
            key="toggle"
            label={d.enabled ? 'Disable' : 'Enable'}
            {...(d.enabled ? {} : { variant: 'primary' as const })}
            onPress={() => (d.enabled ? on.disable(d.name) : on.enable(d.name))}
          />
        )}
        <Button key="health" label="Check health" onPress={() => on.health(d.name)} />
        <Button key="reindex" label="Re-index" onPress={() => on.reindex(d.name)} />
        {d.error_count > 0 && (
          <Button key="reset" label="Reset count" onPress={() => on.resetErrors(d.name)} />
        )}
        {!isAsked && (
          <Button
            key="uninstall"
            label="Uninstall"
            dimColor
            onPress={() => on.askUninstall(d.name)}
          />
        )}
      </Box>
      {isAsked && (
        <Box flexDirection="column" borderStyle="round" borderColor={BAD} paddingX={1}>
          <Text color={BAD}>Uninstall {d.name}? Its config and secrets are removed.</Text>
          <Box columnGap={1}>
            <Button key="uninstall-no" label="Keep it" variant="primary" onPress={on.cancel} />
            <Button
              key="uninstall-yes"
              label={`Uninstall ${d.name}`}
              onPress={() => on.uninstall(d.name)}
            />
          </Box>
        </Box>
      )}
    </Box>
  );
  const facts = (
    <Box key="d-facts" flexDirection="column" gap={1}>
      <Box flexDirection="column">
        {d.command && (
          <Fact el={el} label="Runs">
            {[d.command, ...d.args]
              .flatMap((a) => wrapArg(quote(a), Math.max(16, columns - FACT_INDENT)))
              .map((line, i) => (
                <Text key={`arg:${i}`} wrap="truncate">
                  {line}
                </Text>
              ))}
          </Fact>
        )}
        {!d.command && d.url && (
          <Fact el={el} label="Connects to">
            {value(`${d.url} (${d.transport})`)}
          </Fact>
        )}
        <Fact el={el} label="Source">
          {value(source)}
        </Fact>
        {d.registry_status === 'deleted' && (
          <Fact el={el} label="Registry">
            {value('taken down by the MCP Registry', BAD)}
          </Fact>
        )}
        {pkg && (
          <Fact el={el} label="Package">
            {value(pkg)}
          </Fact>
        )}
        {d.tags.length > 0 && (
          <Fact el={el} label="Tags">
            {value(d.tags.join(', '))}
          </Fact>
        )}
        <Fact el={el} label="Health">
          {healthLines.map((l, i) => (
            <Text
              key={`health:${i}`}
              {...color(
                healthStatus === 'healthy' ? OK : healthStatus === 'unhealthy' ? BAD : undefined,
              )}
              {...(i > 0 ? { dimColor: true } : {})}
              wrap="wrap"
            >
              {l}
            </Text>
          ))}
          {d.error_count > 0 && value(`${plural(d.error_count, 'failed check')} in a row`, BAD)}
        </Fact>
        <Fact el={el} label="Calls">
          {value(usage)}
        </Fact>
      </Box>

      {d.auth && (
        <Box flexDirection="column">
          <Text>
            <Text bold>Sign-in </Text>
            <Text color={d.auth.status === 'authorized' ? OK : WARN}>
              {d.auth.status === 'authorized' ? 'signed in' : 'required'}
            </Text>
          </Text>
          {d.auth.status !== 'authorized' && (
            <Button
              key="signin"
              label="Sign in"
              variant="primary"
              onPress={() => on.signIn(d.name)}
            />
          )}
          {d.auth.authorize_url && (
            <Link href={d.auth.authorize_url} label="Open the sign-in page in your browser" />
          )}
        </Box>
      )}
    </Box>
  );
  const usedTools = d.metrics.filter((m) => m.calls > 0);
  const tools = (
    <Box key="d-tools" flexDirection="column" gap={1}>
      {Svg && usedTools.length > 0 && (
        <Box flexDirection="column">
          <Heading el={el} title="Calls per tool" aside={usage} />
          <Svg
            source={barChart(
              usedTools.map((m) => ({ label: m.tool, value: m.calls, bad: m.errors })),
              'calls',
            )}
            alt={`Calls per tool: ${usedTools.map((m) => `${m.tool} ${m.calls} (${m.errors} failed)`).join(', ')}`}
          />
        </Box>
      )}
      <Box flexDirection="column">
        {d.tools.length === 0 && <Text dimColor>Not indexed yet: Re-index lists them.</Text>}
        {d.tools.map((t) => {
          const m = d.metrics.find((x) => x.tool === t.name);
          const isOpen = tool?.server === d.name && tool.tool === t.name;
          return (
            <Box key={`tool:${t.name}`} flexDirection="column">
              <Box columnGap={1}>
                <Box width={toolWidth} flexShrink={0}>
                  <Button
                    key={`toolbtn:${t.name}`}
                    label={`${isOpen ? '▾' : '▸'} ${t.name}`}
                    plain
                    onPress={() => on.toggleTool(d.name, t.name)}
                  />
                </Box>
                <Box flexGrow={1} flexShrink={1}>
                  {!isOpen && (
                    <Text dimColor wrap="truncate">
                      {t.description.split('\n')[0]}
                    </Text>
                  )}
                </Box>
                {m && (
                  <Box flexShrink={0}>
                    <Text {...(m.errors ? { color: BAD } : { dimColor: true })}>
                      {m.errors ? `${m.errors}/${m.calls} failed` : plural(m.calls, 'call')}
                    </Text>
                  </Box>
                )}
              </Box>
              {isOpen && (
                <Box flexDirection="column" paddingLeft={2} marginBottom={1}>
                  <Text dimColor>{t.description}</Text>
                  {tool.params.length === 0 && <Text dimColor>Takes no parameters.</Text>}
                  {tool.params.map((x) => (
                    <Text key={`param:${x.name}`} wrap="wrap">
                      <Text bold>{x.name}</Text>
                      <Text dimColor>
                        {' '}
                        {x.type}
                        {x.required ? ', required' : ''}
                      </Text>
                      {x.description ? <Text> {x.description}</Text> : null}
                    </Text>
                  ))}
                </Box>
              )}
            </Box>
          );
        })}
      </Box>
    </Box>
  );
  const config = (
    <Box key="d-config" flexDirection="column">
      <Text dimColor>
        {d.config.length
          ? 'Where each value comes from; the values are never shown.'
          : 'No env vars, headers or secrets.'}
      </Text>
      {d.config.map((c) => (
        <Box key={`cfg:${c.kind}:${c.key}`} flexDirection="column">
          <Box flexWrap="wrap" columnGap={1}>
            <Text wrap="truncate">
              <Text bold>{c.key}</Text>
              <Text dimColor> {c.kind} · </Text>
              <Text {...color(SOURCE_TONE[c.source])}>{SOURCE[c.source]}</Text>
            </Text>
            {c.source === 'secret' && (
              <Button
                key={`secedit:${c.key}`}
                label="Replace"
                dimColor
                onPress={() => on.editSecret(c.key)}
              />
            )}
            {c.source === 'value' && (
              <Button
                key={`secmove:${c.key}`}
                label="Store as secret"
                dimColor
                onPress={() => on.moveSecret(d.name, c.key)}
              />
            )}
            {c.source === 'secret' && confirm !== `delete-secret:${c.key}` && (
              <Button
                key={`secdel:${c.key}`}
                label="Delete"
                dimColor
                onPress={() => on.askDeleteSecret(c.key)}
              />
            )}
          </Box>
          {confirm === `delete-secret:${c.key}` && (
            <Box flexDirection="column" borderStyle="round" borderColor={BAD} paddingX={1}>
              <Text color={BAD}>
                Delete the secret {c.key}? {d.name} gets no value for it from then on.
              </Text>
              <Box columnGap={1}>
                <Button
                  key={`secdel-no:${c.key}`}
                  label="Keep it"
                  variant="primary"
                  onPress={on.cancel}
                />
                <Button
                  key={`secdel-yes:${c.key}`}
                  label={`Delete ${c.key}`}
                  onPress={() => on.deleteSecret(d.name, c.key)}
                />
              </Box>
            </Box>
          )}
        </Box>
      ))}
      {[
        ...missing.map((c) => c.key),
        ...(editing && !missing.some((c) => c.key === editing) ? [editing] : []),
      ].map((key) => (
        <SecretCommand
          key={`seccmd:${key}`}
          el={el}
          on={on}
          isNew={!d.config.some((c) => c.key === key)}
          server={d.name}
          secret={key}
          port={port}
          why={`${key}: run this in a terminal; it asks for the value there, never shown`}
        />
      ))}
      {editing && (
        <Button key="secedit-cancel" label="Done" dimColor onPress={() => on.editSecret(null)} />
      )}
      {Input && !editing && (
        <Input
          key={textKey('secadd', fields.gen)}
          label="+ Secret"
          placeholder="KEY_NAME: shows the command that sets it"
          value={fields.seeds.secadd ?? ''}
          submitLabel="next"
          onInput={(v) => on.typing('secadd', v)}
          onSubmit={on.addSecret}
        />
      )}
    </Box>
  );
  const parts: [AgentDiscoverSection, string, string][] = [
    ['overview', 'Overview', 'o'],
    ['tools', `Tools ${d.tools.length}`, 't'],
    ['config', `Config ${d.config.length}`, 'c'],
    ['logs', 'Logs', 'l'],
  ];
  // Drawn as the tabs are: desktop's native buttons, the open one primary; the terminal's
  // plain hotkey labels, the open one underlined.
  const bar = (
    <Box flexWrap="wrap" columnGap={isDesktop || columns < 52 ? 1 : 2}>
      {parts.map(([part, label, hotkey]) => {
        const isOpen = part === section;
        const press = {
          key: `section:${part}`,
          label,
          ...(hasHotkeys ? { hotkey } : {}),
          onPress: () => on.section(part),
        };
        return isDesktop ? (
          <Button {...press} {...(isOpen ? { variant: 'primary' as const } : { dimColor: true })} />
        ) : (
          <Button {...press} plain {...(isOpen ? {} : { dimColor: true })}>
            {isOpen ? (
              <Text bold underline>
                {label}
              </Text>
            ) : (
              label
            )}
          </Button>
        );
      })}
    </Box>
  );

  return (
    <Box flexDirection="column" gap={1}>
      {head}
      {bar}
      {section === 'overview' ? (
        facts
      ) : section === 'tools' ? (
        tools
      ) : section === 'config' ? (
        config
      ) : (
        <Logs el={el} on={on} fields={fields} logs={logs} server={d.name} />
      )}
    </Box>
  );
}

type BrowseProps = ViewProps & {
  browse: AgentDiscoverBrowse | null;
  plan: AgentDiscoverPlan | null;
  port: string | null;
  columns: number;
};

function Browse({ el, on, fields, browse, plan, port, columns }: BrowseProps) {
  const { Box, Text, Button, Input } = el;
  if (plan) return <Plan el={el} on={on} fields={fields} plan={plan} port={port} />;
  return (
    <Box flexDirection="column" gap={1}>
      <Box flexDirection="column">
        {Input && (
          <Input
            key={textKey('search', fields.gen)}
            label="Search"
            placeholder="what do you need? e.g. postgres"
            value={fields.seeds.search ?? browse?.query ?? ''}
            submitLabel="search"
            onInput={(v) => on.typing('search', v)}
            onSubmit={on.search}
          />
        )}
        {!browse && (
          <Text dimColor>
            The MCP Registry, npm and PyPI. A result shows exactly what it runs before anything is
            installed.
          </Text>
        )}
        {browse && !browse.error && (
          <Text dimColor>
            {browse.results.length
              ? `${plural(browse.results.length, 'result')} for “${browse.query}” · Enter shows the install plan`
              : `Nothing found for “${browse.query}”.`}
          </Text>
        )}
        {browse?.error && <Text color={BAD}>{browse.error}</Text>}
        <Box>
          <Button
            key="sync"
            label="Sync the MCP Registry mirror"
            dimColor
            onPress={on.syncRegistry}
          />
        </Box>
      </Box>
      {browse && browse.results.length > 0 && (
        <Box flexDirection="column">
          {browse.results.map((r) => {
            // Line 1 is the name alone, cut to the pane; line 2 is what it is.
            const label = clip(`${r.installed ? '✓' : '▸'} ${r.name}`, Math.max(12, columns - 2));
            const facts = [
              r.version,
              r.source,
              r.status !== 'active' ? r.status : '',
              r.installed ? 'installed' : '',
              r.description,
            ].filter(Boolean);
            return (
              <Box key={`res:${r.source}:${r.name}`} flexDirection="column">
                {r.installed ? (
                  <Button
                    key={`installed:${r.installed}`}
                    label={label}
                    plain
                    onPress={() => r.installed && on.open(r.installed)}
                  />
                ) : (
                  <Button
                    key={`plan:${r.source}:${r.name}`}
                    label={label}
                    plain
                    onPress={() => on.showPlan(r)}
                  />
                )}
                <Box paddingLeft={2}>
                  <Text dimColor wrap="truncate">
                    {fitFacts(facts, Math.max(12, columns - 4))}
                  </Text>
                </Box>
              </Box>
            );
          })}
        </Box>
      )}
    </Box>
  );
}

function Plan({
  el,
  on,
  fields,
  plan,
  port,
}: ViewProps & { plan: AgentDiscoverPlan; port: string | null }) {
  const { Box, Text, Button, Input, Code } = el;
  const runs = plan.command
    ? [plan.command, ...plan.args].map(quote).join(' ')
    : `${plan.url ?? ''} (${plan.transport})`;
  // The daemon's own consent view, as every surface shows it; a warning the Needs list or the
  // version fact says already is left out.
  const facts = plan.facts.filter(
    (f) => f.label !== 'Warning' || !/^requires \S+ |version is not pinned/.test(f.detail ?? ''),
  );
  // Typed here: what is not secret. A secret is set with the CLI once the server is installed.
  const missing = plan.requirements.filter(
    (r) => r.required && !r.secret && !r.present && !plan.filled.includes(r.key),
  );
  const secrets = plan.requirements.filter((r) => r.required && r.secret && !r.present);
  return (
    <Box flexDirection="column" gap={1}>
      <Box flexDirection="column">
        <Back el={el} k="plan-back" label="Browse" onPress={on.cancelPlan} />
        <Text bold wrap="truncate">
          {plan.blocked
            ? `${plan.server}${plan.version ? ` ${plan.version}` : ''} cannot be installed`
            : `Install ${plan.server}${plan.version ? ` ${plan.version}` : ''}?`}
        </Text>
        <Text dimColor wrap="truncate">
          {plan.name} · {plan.source}
        </Text>
      </Box>
      <Box flexDirection="column">
        <Text dimColor>{plan.command ? 'Runs on this machine, as you' : 'Connects to'}</Text>
        <Code source={runs} language="shell" />
      </Box>
      <Box flexDirection="column">
        <Heading el={el} title="Checks" />
        {facts.map((f) => (
          <Marked
            key={`fact:${f.label}:${f.detail ?? ''}`}
            el={el}
            mark={LEVEL[f.level]?.[0] ?? '·'}
            tone={LEVEL[f.level]?.[1]}
            text={f.label}
            detail={f.detail}
          />
        ))}
        {plan.repository && (
          <Marked el={el} mark="·" tone={undefined} text="Source" detail={plan.repository} />
        )}
        {plan.blocked && <Marked el={el} mark="✗" tone={BAD} text={plan.blocked} />}
      </Box>
      {plan.requirements.length > 0 && (
        <Box flexDirection="column">
          <Heading el={el} title="Needs" />
          {plan.requirements.map((r) => {
            const isTyped = plan.filled.includes(r.key);
            const isSet = r.present || isTyped;
            return (
              <Box key={`req:${r.key}`} flexDirection="column">
                <Text wrap="truncate">
                  <Text {...color(isSet ? OK : r.required ? WARN : undefined)}>
                    {isSet ? '✓' : r.required ? '!' : '·'}{' '}
                  </Text>
                  <Text bold>{r.key}</Text>
                  <Text dimColor>
                    {' '}
                    {[
                      r.kind,
                      r.required ? 'required' : 'optional',
                      r.secret && 'secret',
                      r.present ? 'already set' : isTyped && 'set',
                    ]
                      .filter(Boolean)
                      .join(' · ')}
                  </Text>
                </Text>
                {!r.present &&
                  !plan.blocked &&
                  (r.secret ? (
                    <SecretCommand
                      el={el}
                      on={on}
                      server={plan.server}
                      secret={r.key}
                      port={port}
                      why="set it once installed, in a terminal (the value is asked for there):"
                    />
                  ) : (
                    Input && (
                      <Input
                        key={textKey(`reqset:${r.key}`, fields.gen)}
                        label={`  ${r.key}`}
                        placeholder="value"
                        value={fields.seeds[`reqset:${r.key}`] ?? plan.values[r.key] ?? ''}
                        submitLabel="set"
                        onInput={(v) => on.type(r.key, v)}
                        onSubmit={(v) => on.fill(r.key, v)}
                      />
                    )
                  ))}
              </Box>
            );
          })}
        </Box>
      )}
      {!plan.blocked && missing.length > 0 && (
        <Text color={WARN}>Set {missing.map((r) => r.key).join(', ')} to install.</Text>
      )}
      {!plan.blocked && missing.length === 0 && secrets.length > 0 && (
        <Text color={WARN}>
          It installs disabled: it can be enabled once {secrets.map((r) => r.key).join(', ')}{' '}
          {secrets.length === 1 ? 'is' : 'are'} set.
        </Text>
      )}
      <Box flexWrap="wrap" columnGap={1}>
        {!plan.blocked && missing.length === 0 && secrets.length === 0 && (
          <Button
            key="install-enable"
            label="Install and enable"
            variant="primary"
            onPress={() => on.install(true)}
          />
        )}
        {!plan.blocked && missing.length === 0 && (
          <Button
            key="install"
            label={secrets.length ? 'Install (disabled)' : 'Install only'}
            {...(secrets.length ? { variant: 'primary' as const } : {})}
            onPress={() => on.install(false)}
          />
        )}
        <Button key="plan-cancel" label="Cancel" dimColor onPress={on.cancelPlan} />
      </Box>
    </Box>
  );
}

/** Recent calls: of every server (the tab, charted per server on desktop), or of one (its detail). */
function Logs({
  el,
  on,
  logs: loaded,
  server,
}: ViewProps & { logs: AgentDiscoverLogs | null; server: string | null }) {
  const { Box, Text, Button, Progress, Svg } = el;
  // What was loaded last may be another view's calls: those are no answer here.
  const logs = loaded?.server === server ? loaded : null;
  const call = (e: AgentDiscoverLogs['entries'][number]) =>
    server === null ? `${e.server}/${e.tool}` : e.tool;
  const byServer = new Map<string, { value: number; bad: number }>();
  for (const e of server === null ? (logs?.entries ?? []) : []) {
    const n = byServer.get(e.server) ?? { value: 0, bad: 0 };
    byServer.set(e.server, { value: n.value + 1, bad: n.bad + (e.error ? 1 : 0) });
  }
  const callWidth = Math.max(0, ...(logs?.entries ?? []).map((e) => cols(call(e))));
  return (
    <Box flexDirection="column" gap={1}>
      <Box columnGap={2}>
        <Heading
          el={el}
          title="Recent calls"
          aside={logs ? `${logs.entries.length} · newest first` : undefined}
        />
        <Button key="logs-reload" label="Reload" plain dimColor onPress={on.reloadLogs} />
      </Box>
      {Svg && byServer.size > 0 && (
        <Svg
          source={barChart(
            [...byServer].map(([label, n]) => ({ label, ...n })),
            'calls',
          )}
          alt={`Recent calls per server: ${[...byServer].map(([k, n]) => `${k} ${n.value} (${n.bad} failed)`).join(', ')}`}
        />
      )}
      <Box flexDirection="column">
        {!logs && <Progress label="Recent calls" valueText="loading…" />}
        {logs?.entries.length === 0 && (
          <Text dimColor>
            {server === null
              ? 'No calls yet. Tool calls through agent-discover show here.'
              : `No calls to ${server} yet.`}
          </Text>
        )}
        {logs?.entries.map((e) => (
          <Box key={`log:${e.id}`} flexDirection="column">
            <Text wrap="truncate">
              <Text dimColor>{time(e.time, new Date(), true)} </Text>
              <Text {...color(e.error ? BAD : undefined)}>
                {e.error ? '✗' : '✓'} {call(e).padEnd(callWidth)}
              </Text>
              <Text dimColor> {duration(e.ms).padStart(8)}</Text>
            </Text>
            {e.error && (
              <Box paddingLeft={2}>
                <Text color={BAD} wrap="truncate">
                  {e.error}
                </Text>
              </Box>
            )}
          </Box>
        ))}
      </Box>
    </Box>
  );
}

function Audit({ el, on, fields, audit }: ViewProps & { audit: AgentDiscoverAudit | null }) {
  const { Box, Text, Button, Input, Select, Progress } = el;
  const actionWidth = Math.max(0, ...(audit?.entries ?? []).map((e) => e.action.length));
  /** Entries on this page and every newer one: the cursors are the pages above. */
  const seen = audit ? audit.cursors.length * AUDIT_PAGE + audit.entries.length : 0;
  const isFiltered = Boolean(audit?.server || audit?.action);
  return (
    <Box flexDirection="column" gap={1}>
      <Box flexDirection="column">
        <Box columnGap={2}>
          <Heading el={el} title="Audit log" aside="installs, approvals, secrets, calls" />
          <Button key="audit-reload" label="Reload" plain dimColor onPress={on.reloadAudit} />
        </Box>
        {Select && (
          <Select
            key="audit-action"
            label="Action"
            value={audit?.action ?? ''}
            options={[
              { value: '', label: 'all' },
              ...AUDIT_ACTIONS.map((a) => ({ value: a, label: a })),
            ]}
            onSelect={(v) => on.filterAudit('action', v)}
          />
        )}
        {Input && (
          <Input
            key={textKey('audit-server', fields.gen)}
            label="Server"
            placeholder="all"
            value={fields.seeds['audit-server'] ?? audit?.server ?? ''}
            submitLabel="filter"
            onInput={(v) => on.typing('audit-server', v)}
            onSubmit={(v) => on.filterAudit('server', v.trim())}
          />
        )}
      </Box>
      <Box flexDirection="column">
        {!audit && <Progress label="The audit log" valueText="loading…" />}
        {audit?.entries.length === 0 && (
          <Text dimColor>{isFiltered ? 'No entries match the filter.' : 'No entries yet.'}</Text>
        )}
        {audit?.entries.map((e) => (
          <Text key={`audit:${e.id}`} wrap="truncate">
            <Text dimColor>{time(e.ts)} </Text>
            <Text {...color(e.isError ? BAD : undefined)}>{e.action.padEnd(actionWidth)} </Text>
            <Text>
              {e.server ?? ''}
              {e.tool ? `/${e.tool}` : ''}
            </Text>
            {e.ms !== null && <Text dimColor> {duration(e.ms)}</Text>}
            {e.isError && <Text color={BAD}> ✗ failed</Text>}
          </Text>
        ))}
      </Box>
      {audit && audit.entries.length > 0 && (
        <Box flexWrap="wrap" columnGap={2}>
          <Text dimColor>{`${seen - audit.entries.length + 1}-${seen} of ${audit.total}`}</Text>
          {audit.cursors.length > 0 && (
            <Button key="audit-newer" label="‹ Newer" plain onPress={on.newerAudit} />
          )}
          {seen < audit.total && (
            <Button key="audit-older" label="Older ›" plain onPress={on.olderAudit} />
          )}
        </Box>
      )}
    </Box>
  );
}

export function Band({
  el,
  snap,
  on,
  now,
}: {
  el: El;
  on: Actions;
  snap: AgentDiscoverSnapshot;
  now: number;
}) {
  const { Box, Text, Button } = el;
  const askers = [...new Set(snap.elicitations.map((q) => q.server))];
  const soonest = Math.min(...snap.elicitations.map((q) => q.expiresAt || Infinity));
  const why = (name: string) => {
    const s = snap.servers.find((x) => x.name === name);
    return `${name} ${s?.quarantined ? 'changed its tools' : 'fails its health check'}`;
  };
  const what = [
    askers.length > 0 &&
      `${askers.join(', ')} ${askers.length === 1 && snap.elicitations.length === 1 ? 'asks a question' : 'ask questions'}${Number.isFinite(soonest) ? ` (${left(soonest - now)} left)` : ''}`,
    ...snap.attention.map(why),
  ].filter(Boolean);

  return (
    <Box flexDirection="column">
      <Text color={WARN}>MCP: {what.join(' · ')}</Text>
      <Box columnGap={1}>
        <Button
          key="open"
          label={askers.length > 0 ? 'Answer' : 'Review'}
          variant="primary"
          onPress={on.openFromBand}
        />
        <Button key="dismiss" label="Dismiss" dimColor onPress={on.dismiss} />
      </Box>
    </Box>
  );
}
