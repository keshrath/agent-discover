// `agent-discover dashboard` (built dist/): ensures the daemon and prints the dashboard URL.
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startTestDaemon, type TestDaemon } from './helpers.js';

const BIN = resolve(__dirname, '..', 'dist', 'index.js');

describe.skipIf(!existsSync(BIN))('agent-discover dashboard', () => {
  let d: TestDaemon;
  const run = (args: string[]) =>
    new Promise<{ code: number | null; out: string; err: string }>((done) => {
      const p = spawn(process.execPath, [BIN, 'dashboard', ...args], {
        env: { ...process.env, AGENT_DISCOVER_PORT: String(d.port) },
        windowsHide: true,
      });
      let out = '';
      let err = '';
      p.stdout.on('data', (c) => (out += c));
      p.stderr.on('data', (c) => (err += c));
      p.on('close', (code) => done({ code, out, err }));
    });

  beforeAll(async () => {
    d = await startTestDaemon();
  });
  afterAll(async () => d?.stop());

  it('prints the URL of the running daemon, without the token', async () => {
    const r = await run(['--no-open']);
    expect(r).toMatchObject({ code: 0, out: `http://127.0.0.1:${d.port}/\n` });
    expect(r.out + r.err).not.toContain(d.restToken);
  });

  it('refuses unknown arguments', async () => {
    const r = await run(['--nope']);
    expect(r.code).toBe(2);
    expect(r.err).toContain('unknown argument "--nope"');
  });
});
