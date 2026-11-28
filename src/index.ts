#!/usr/bin/env node

// =============================================================================
// agent-discover — CLI entry
//
//   agent-discover          stdio shim: ensures the daemon, bridges stdio ⇄ /mcp
//   agent-discover daemon   the daemon itself (REST + /mcp)
//   agent-discover secret   set or delete a server's secret (see secret-cli.ts)
//   agent-discover dashboard  ensures the daemon, prints the web dashboard URL, opens it
//
// `--port <n>` anywhere is AGENT_DISCOVER_PORT for this run and a daemon it starts: a command
// copied from the /discover pane carries it, and works the same in every shell.
// =============================================================================

import { spawn } from 'node:child_process';
import { baseUrl, loadConfig } from './config.js';
import { startDaemon } from './daemon.js';
import { readPackageMeta } from './package-meta.js';
import { ensureDaemon, runShim } from './shim.js';
import { SECRET_USAGE, runSecretCli } from './secret-cli.js';

const USAGE = [
  'usage: agent-discover [--port <n>]            the stdio shim an MCP client runs',
  '       agent-discover daemon [--port <n>]     the daemon (REST for the pane, /mcp)',
  ...SECRET_USAGE.map((l) => `       ${l}`),
  '       agent-discover dashboard [--no-open] [--port <n>]  the web dashboard: prints its URL, opens it',
  '       agent-discover --help | --version',
  '--port <n> stands for AGENT_DISCOVER_PORT (default 3424).',
].join('\n');

async function daemonMain(): Promise<void> {
  try {
    const daemon = await startDaemon();
    process.stderr.write(
      `agent-discover daemon: http://${daemon.ctx.config.host}:${daemon.port} (mcp: /mcp, pid ${process.pid})\n`,
    );
    const stop = () => void daemon.close().finally(() => process.exit(0));
    process.on('SIGINT', stop);
    process.on('SIGTERM', stop);
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'EADDRINUSE') {
      process.stderr.write(`agent-discover: port ${loadConfig().port} already in use\n`);
      process.exit(0);
    }
    throw err;
  }
}

/** Starts the daemon when down, prints the dashboard URL and opens it in the default browser. */
async function dashboardMain(rest: string[]): Promise<number> {
  const bad = rest.find((a) => a !== '--no-open');
  if (bad !== undefined) {
    process.stderr.write(`agent-discover: unknown argument "${bad}"\n${USAGE}\n`);
    return 2;
  }
  const config = loadConfig();
  await ensureDaemon(config);
  const url = `${baseUrl(config)}/`;
  process.stdout.write(`${url}\n`);
  if (!rest.includes('--no-open')) {
    const [cmd, args] =
      process.platform === 'win32'
        ? ['rundll32', ['url.dll,FileProtocolHandler', url]]
        : [process.platform === 'darwin' ? 'open' : 'xdg-open', [url]];
    const child = spawn(cmd, args, { detached: true, stdio: 'ignore', windowsHide: true });
    child.on('error', () => process.stderr.write('agent-discover: open the URL in a browser\n'));
    child.unref();
  }
  return 0;
}

/** The arguments without `--port <n>` (or `--port=<n>`), which goes into the environment. */
function takePort(argv: string[]): string[] | string {
  const rest: string[] = [];
  for (let i = 0; i < argv.length; i++) {
    const m = /^--port(?:=(.*))?$/.exec(argv[i]);
    if (!m) {
      rest.push(argv[i]);
      continue;
    }
    const n = m[1] ?? argv[++i] ?? '';
    if (!/^\d+$/.test(n) || Number(n) < 1 || Number(n) > 65535)
      return `--port takes a port number (1-65535), not "${n}"`;
    // The environment, so a daemon this run starts (a detached child) listens there too.
    process.env.AGENT_DISCOVER_PORT = n;
  }
  return rest;
}

/** Runs the command line; its exit code, or null while it serves (the shim, the daemon). */
async function main(argv: string[]): Promise<number | null> {
  const args = takePort(argv);
  if (typeof args === 'string') {
    process.stderr.write(`agent-discover: ${args}\n${USAGE}\n`);
    return 2;
  }
  const [command, ...rest] = args;
  if (command === '--help' || command === '-h' || command === 'help') {
    process.stdout.write(`${USAGE}\n`);
    return 0;
  }
  if (command === '--version' || command === '-v') {
    process.stdout.write(`${readPackageMeta().version}\n`);
    return 0;
  }
  if (command === 'secret') return runSecretCli(loadConfig(), rest);
  if (command === 'dashboard') return dashboardMain(rest);
  if (command === 'daemon' && rest.length === 0) return daemonMain().then(() => null);
  if (command === undefined) return runShim(loadConfig()).then(() => null);
  // An unknown command (a typo, `secrets set`) says so instead of starting the shim.
  const what = command === 'daemon' ? `argument "${rest[0]}"` : `command "${command}"`;
  process.stderr.write(`agent-discover: unknown ${what}\n${USAGE}\n`);
  return 2;
}

main(process.argv.slice(2))
  .then((code) => {
    if (code !== null) process.exitCode = code;
  })
  .catch((err: unknown) => {
    process.stderr.write(`agent-discover: ${err instanceof Error ? err.message : String(err)}\n`);
    process.exit(1);
  });
