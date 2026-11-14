// `agent-discover secret set|delete` (built dist/) against a test daemon: the value is read
// without echo on a terminal, or from stdin; only the outcome is printed.
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import pty from 'node-pty';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { installFixture, startTestDaemon, type TestDaemon } from './helpers.js';

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

const BIN = resolve(__dirname, '..', 'dist', 'index.js');

describe.skipIf(!existsSync(BIN))('agent-discover secret', () => {
  let d: TestDaemon;
  const env = () =>
    ({ ...process.env, AGENT_DISCOVER_PORT: String(d.port) }) as Record<string, string>;
  const stored = (key: string) => {
    const s = d.ctx.lifecycle.get('up')!;
    return d.ctx.secrets.get(s, key);
  };
  function run(args: string[], input?: string) {
    return new Promise<{ code: number | null; out: string; err: string }>((done) => {
      const p = spawn(process.execPath, [BIN, 'secret', ...args], {
        env: env(),
        windowsHide: true,
      });
      let out = '';
      let err = '';
      p.stdout.on('data', (c) => (out += c));
      p.stderr.on('data', (c) => (err += c));
      p.on('close', (code) => done({ code, out, err }));
      if (input !== undefined) p.stdin.end(input);
      else p.stdin.end();
    });
  }

  beforeAll(async () => {
    d = await startTestDaemon();
    await installFixture(d, 'up', { PLAIN: 'from-config', API_KEY: '', TTY_KEY: '', NEVER: '' });
  });
  afterAll(async () => d?.stop());

  it('stores a piped value and prints only the outcome', async () => {
    const r = await run(['set', 'up', 'API_KEY', '--stdin'], 's3cr3t-value\n');
    expect(r).toMatchObject({ code: 0, out: '✓ API_KEY of up stored\n' });
    expect(r.out + r.err).not.toContain('s3cr3t');
    expect(stored('API_KEY')).toBe('s3cr3t-value');
  });

  it('asks on a terminal without echo; Backspace edits, Ctrl+C stores nothing', async () => {
    const term = (args: string[]) => {
      const p = pty.spawn(process.execPath, [BIN, 'secret', ...args], {
        cols: 100,
        rows: 10,
        env: env(),
      });
      let screen = '';
      p.onData((c) => (screen += c));
      const exited = new Promise<number>((r) => p.onExit(({ exitCode }) => r(exitCode)));
      return { p, exited, screen: () => screen };
    };
    const a = term(['set', 'up', 'TTY_KEY']);
    while (!/not shown/.test(a.screen())) await sleep(50);
    a.p.write('hunter3\x7f2\r');
    expect(await a.exited).toBe(0);
    expect(a.screen()).not.toMatch(/hunter/);
    expect(a.screen()).toMatch(/✓ TTY_KEY of up stored/);
    expect(stored('TTY_KEY')).toBe('hunter2');

    const b = term(['set', 'up', 'NEVER']);
    while (!/not shown/.test(b.screen())) await sleep(50);
    b.p.write('abc\x03');
    expect(await b.exited).toBe(130);
    expect(stored('NEVER')).toBeNull();
  });

  it('moves a config value into the store, and deletes a secret', async () => {
    expect((await run(['set', 'up', 'PLAIN', '--from-config'])).out).toBe('✓ PLAIN of up stored\n');
    expect(stored('PLAIN')).toBe('from-config');
    expect(d.ctx.lifecycle.get('up')!.env.PLAIN).toBe('');
    expect((await run(['delete', 'up', 'API_KEY'])).out).toBe('✓ API_KEY of up deleted\n');
    expect(stored('API_KEY')).toBeNull();
  });

  it('refuses a key the server does not declare, unless --new; deleting nothing says so', async () => {
    const typo = await run(['set', 'up', 'API_KEYY', '--stdin'], 'v');
    expect(typo.code).toBe(1);
    expect(typo.err).toMatch(/up declares no API_KEYY; to add it anyway: .* --new/);
    expect(stored('API_KEYY')).toBeNull();
    expect((await run(['set', 'up', 'API_KEYY', '--stdin', '--new'], 'v')).code).toBe(0);
    expect(stored('API_KEYY')).toBe('v');
    const none = await run(['delete', 'up', 'NOPE']);
    expect(none).toMatchObject({ code: 1, out: '', err: '– up has no secret NOPE\n' });
  });

  it('refuses names a shell would read, and unknown commands', async () => {
    for (const bad of [
      ['set', 'up', 'A;whoami #'],
      ['set', 'up', 'X-K`whoami`&calc'],
      ['set', 'e$(x)', 'K'],
    ])
      expect((await run([...bad, '--stdin'], 'v')).code).toBe(2);
    const typo = await new Promise<number | null>((done) => {
      const p = spawn(process.execPath, [BIN, 'secrets', 'set', 'up', 'K'], {
        env: env(),
        windowsHide: true,
      });
      p.on('close', done);
    });
    expect(typo).toBe(2);
  });

  it('says what is wrong: usage, an unknown server, an empty value', async () => {
    expect((await run(['set', 'up'])).code).toBe(2);
    const gone = await run(['set', 'nope', 'K', '--stdin'], 'v');
    expect(gone.code).toBe(1);
    expect(gone.err).toMatch(/no server named "nope"/);
    expect((await run(['set', 'up', 'K', '--stdin'], '\n')).code).toBe(1);
  });
});
