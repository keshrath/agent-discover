// =============================================================================
// `agent-discover secret set|delete <server> <KEY>` — a server's secret, typed where nothing
// draws it. The Claude Code pane has no masked input (a typed value would be drawn in clear,
// and keys could reach the prompt), so it shows this command instead of a field.
//
//   secret set <server> <KEY>                the value, asked for without echo (a TTY)
//   secret set <server> <KEY> --stdin        the value read from stdin (a pipe)
//   secret set <server> <KEY> --from-config  the value the config holds, moved into the store
//   secret delete <server> <KEY>
//
// The daemon stores it (keychain or encrypted file) and audits it; it is started when down,
// on AGENT_DISCOVER_PORT (`--port`) like every client. Only the outcome is printed.
// =============================================================================

import type { Config } from './config.js';
import { baseUrl, ensureDaemon } from './shim.js';
import { isSecretKey, isServerName } from './domain/servers.js';

/** The secret commands' usage lines, without the leading `usage:`. */
export const SECRET_USAGE = [
  'agent-discover secret set <server> <KEY> [--stdin | --from-config] [--new] [--port <n>]',
  'agent-discover secret delete <server> <KEY> [--port <n>]',
];
const USAGE = `usage: ${SECRET_USAGE.join('\n       ')}`;
const FLAGS = ['--stdin', '--from-config', '--new'];

class Aborted extends Error {}
class MultiLine extends Error {}
/** A daemon answer that is not ok, with its status. */
class Refused extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
  }
}

/** After Enter, how long more input means a paste of several lines rather than a typed Enter. */
const PASTE_MS = 60;

/**
 * Reads one line from a TTY without echo. Backspace edits, Ctrl+U clears, Enter ends, Ctrl+C
 * aborts. A key that sends an escape sequence (an arrow, Home, F1) is consumed whole and does
 * nothing: there is no cursor in a prompt that shows nothing. A paste of several lines is
 * refused (MultiLine): a secret is one line, and the first alone would be stored.
 */
function readHidden(prompt: string): Promise<string> {
  const input = process.stdin;
  // Raw before the prompt shows: a key pressed as soon as it is shown (Ctrl+C) is read, not a signal.
  input.setRawMode(true);
  process.stderr.write(prompt);
  input.resume();
  input.setEncoding('utf8');
  let value = '';
  /** Inside an escape sequence: which part. */
  let seq: 'esc' | 'csi' | 'string' | 'string-esc' | 'one' | null = null;
  /** What came after Enter while waiting whether more lines follow; null before Enter. */
  let tail: string | null = null;
  let timer: NodeJS.Timeout | undefined;
  return new Promise((resolve, reject) => {
    const done = (err: Error | null) => {
      clearTimeout(timer);
      input.setRawMode(false);
      input.pause();
      input.off('data', onData);
      process.stderr.write('\n');
      if (err) reject(err);
      else resolve(value);
    };
    /** One character outside any sequence; true when the read is over. */
    const key = (ch: string): boolean => {
      if (ch === '\u0003' || (ch === '\u0004' && value === '')) {
        done(new Aborted());
        return true;
      }
      if (ch === '\u001b') seq = 'esc';
      else if (ch === '\u009b') seq = 'csi';
      else if ('\u0090\u0098\u009d\u009e\u009f'.includes(ch)) seq = 'string';
      else if (ch === '\r' || ch === '\n') tail = '';
      else if (ch === '\u007f' || ch === '\b') value = [...value].slice(0, -1).join('');
      else if (ch === '\u0015') value = '';
      else if (ch >= ' ' && !(ch >= '\u0080' && ch <= '\u009f')) value += ch;
      return false;
    };
    /** One character inside a sequence (CSI `ESC [ … final`, SS3, OSC and other strings). */
    const inSequence = (ch: string) => {
      if (seq === 'esc')
        seq =
          ch === '['
            ? 'csi'
            : ']PX^_'.includes(ch)
              ? 'string'
              : ch === 'O' || ch === 'N'
                ? 'one'
                : ch >= ' ' && ch <= '/'
                  ? 'esc'
                  : null;
      else if (seq === 'csi') {
        if (ch >= '@' && ch <= '~') seq = null;
        // A control inside a sequence ends it: the key it is (Enter, Ctrl+C) still counts.
        else if (ch < ' ') {
          seq = null;
          return key(ch);
        }
      } else if (seq === 'one') seq = null;
      else if (seq === 'string') {
        if (ch === '\u0007' || ch === '\u009c') seq = null;
        else if (ch === '\u001b') seq = 'string-esc';
      } else if (seq === 'string-esc') seq = ch === '\\' ? null : 'string';
      return false;
    };
    const onData = (chunk: string) => {
      if (tail !== null) {
        // More input right after Enter: a paste. It is all read (none of it reaches the shell
        // after the prompt ends), then judged.
        tail += chunk;
        clearTimeout(timer);
        timer = setTimeout(settle, PASTE_MS);
        return;
      }
      const chars = [...chunk];
      for (let i = 0; i < chars.length; i++) {
        const isOver = seq === null ? key(chars[i]) : inSequence(chars[i]);
        if (isOver) return;
        if (tail !== null) {
          tail = chars.slice(i + 1).join('');
          timer = setTimeout(settle, PASTE_MS);
          return;
        }
      }
      // The Esc key alone: a chunk that ends inside `ESC` sends nothing more.
      if (seq === 'esc') seq = null;
    };
    const settle = () => done(/^[\r\n]*$/.test(tail ?? '') ? null : new MultiLine());
    input.on('data', onData);
  });
}

/** Everything piped in, without the one line ending a shell adds. */
async function readStdin(): Promise<string> {
  let data = '';
  process.stdin.setEncoding('utf8');
  for await (const chunk of process.stdin) data += chunk;
  return data.replace(/\r?\n$/, '');
}

async function api(config: Config, path: string, method = 'GET', body?: unknown) {
  const base = baseUrl(config);
  const headers: Record<string, string> = {};
  if (method !== 'GET') {
    const t = (await (await fetch(`${base}/api/token`)).json()) as { token: string };
    headers['X-Agent-Discover-Token'] = t.token;
  }
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  const res = await fetch(`${base}${path}`, {
    method,
    headers,
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  });
  const data = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  if (!res.ok)
    throw new Refused(String(data.error ?? `${method} ${path}: ${res.status}`), res.status);
  return data;
}

/** Runs the command; its exit code (a failure is said on stderr, never thrown). */
export async function runSecretCli(config: Config, argv: string[]): Promise<number> {
  try {
    return await secret(config, argv);
  } catch (err) {
    process.stderr.write(`agent-discover: ${err instanceof Error ? err.message : String(err)}\n`);
    return 1;
  }
}

/** Why the arguments are no secret command, or null when they are one. */
function misuse(argv: string[]): string | null {
  const [verb, server, key, ...flags] = argv;
  if (verb !== 'set' && verb !== 'delete')
    return verb === undefined ? 'set or delete?' : `unknown secret command "${verb}"`;
  if (!server || !key) return 'a server and a KEY are needed';
  const unknown = flags.find((f) => !FLAGS.includes(f));
  if (unknown !== undefined) return `unknown option "${unknown}"`;
  if (!isServerName(server)) return `"${server}" is not a server name (letters, digits, . _ -)`;
  if (!isSecretKey(key))
    return `"${key}" is not a key name (letters, digits, _; a header also - .)`;
  if (flags.includes('--stdin') && flags.includes('--from-config'))
    return '--stdin and --from-config exclude each other';
  if (verb === 'delete' && flags.length > 0) return 'delete takes no options';
  return null;
}

async function secret(config: Config, argv: string[]): Promise<number> {
  if (argv[0] === '--help' || argv[0] === '-h') {
    process.stdout.write(`${USAGE}\n`);
    return 0;
  }
  const wrong = misuse(argv);
  if (wrong) {
    process.stderr.write(`agent-discover: ${wrong}\n${USAGE}\n`);
    return 2;
  }
  const [verb, server, key, ...flags] = argv;
  const isStdin = flags.includes('--stdin');
  const isNew = flags.includes('--new');
  const isFromConfig = flags.includes('--from-config');
  let value: string | null = null;
  if (verb === 'set' && !isFromConfig) {
    if (!isStdin && !process.stdin.isTTY) {
      process.stderr.write('agent-discover: no terminal to ask in; pipe the value with --stdin\n');
      return 2;
    }
    try {
      value = isStdin
        ? await readStdin()
        : await readHidden(`${key} of ${server} (typed text is not shown): `);
    } catch (err) {
      if (err instanceof Aborted) {
        process.stderr.write('agent-discover: nothing stored\n');
        return 130;
      }
      if (err instanceof MultiLine) {
        process.stderr.write(
          'agent-discover: that was several lines; a secret is one line: nothing stored\n',
        );
        return 1;
      }
      throw err;
    }
    if (value === '') {
      process.stderr.write('agent-discover: empty value; nothing stored\n');
      return 1;
    }
  }
  await ensureDaemon(config);
  const rows = (await api(config, '/api/servers')) as unknown as Array<{
    id: number;
    name: string;
  }>;
  const row = rows.find((s) => s.name === server);
  if (!row) throw new Error(`no server named "${server}" is installed`);
  const at = `/api/servers/${row.id}/secrets/${encodeURIComponent(key)}`;
  if (verb === 'delete') {
    // The daemon matches a header's name in any case, as HTTP does.
    const isGone = await api(config, at, 'DELETE').then(
      () => false,
      (err: unknown) => {
        if (err instanceof Refused && err.status === 404) return true;
        throw err;
      },
    );
    if (isGone) {
      process.stderr.write(`– ${server} has no secret ${key}\n`);
      return 1;
    }
    process.stdout.write(`✓ ${key} of ${server} deleted\n`);
  } else {
    await (isFromConfig
      ? api(config, `${at}/from-config`, 'POST')
      : api(config, `${at}${isNew ? '?new=1' : ''}`, 'PUT', { value }));
    process.stdout.write(`✓ ${key} of ${server} stored\n`);
  }
  return 0;
}
