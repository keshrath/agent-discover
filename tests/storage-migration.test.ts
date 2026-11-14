// =============================================================================
// v1.4 → 2.0 database migration: data survives, columns move to their 2.0 homes.
// =============================================================================

import { describe, it, expect, afterEach } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import Database from 'better-sqlite3';
import { createDb, migrations, runMigrations } from '../src/storage/database.js';
import { ServerStore } from '../src/domain/servers.js';
import { ToolIndex } from '../src/domain/tool-index.js';
import { SecretsService } from '../src/domain/secrets.js';
import { MemorySecretBackend } from '../src/domain/trust/secret-store.js';
import { NoopEmbeddingProvider } from '../src/embeddings/index.js';
import { toolHash } from '../src/domain/tool-hash.js';

let dir: string;
afterEach(() => rmSync(dir, { recursive: true, force: true }));

function seedV14(path: string): void {
  const raw = new Database(path);
  runMigrations(
    raw,
    migrations.filter((m) => m.version <= 6),
  );
  const insert = raw.prepare(
    `INSERT INTO servers (name, description, source, command, args, env, tags, transport, homepage, installed, active, latest_version)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  );
  insert.run(
    'local-a',
    'stdio server',
    'manual',
    'npx',
    '["-y","pkg"]',
    '{"K":"v"}',
    '["t"]',
    'stdio',
    null,
    1,
    1,
    '1.0.0',
  );
  insert.run(
    'remote-b',
    'remote server',
    'smithery',
    null,
    '[]',
    '{}',
    '[]',
    'streamable-http',
    'https://example.com/mcp',
    1,
    0,
    null,
  );
  raw
    .prepare(
      `INSERT INTO server_tools (server_id, name, description, input_schema) VALUES (1, 'do_it', 'Does it', '{"type":"object"}')`,
    )
    .run();
  raw
    .prepare(
      `INSERT INTO server_secrets (server_id, key, value) VALUES (2, 'AUTHORIZATION', 'Bearer x')`,
    )
    .run();
  raw
    .prepare(`INSERT INTO server_metrics (server_id, tool_name, call_count) VALUES (1, 'do_it', 7)`)
    .run();
  raw.close();
}

describe('migration 7 (v1.4 → 2.0)', () => {
  it('preserves servers, tools, secrets and metrics and moves 1.x columns', async () => {
    dir = mkdtempSync(join(tmpdir(), 'ad-mig-'));
    const path = join(dir, 'v14.db');
    seedV14(path);

    const db = createDb({ path });
    const servers = new ServerStore(db);
    const a = servers.get('local-a')!;
    const b = servers.get('remote-b')!;

    expect(a.enabled).toBe(true); // was active
    expect(a.indexed_at).not.toBeNull(); // had tools persisted
    expect(a.args).toEqual(['-y', 'pkg']);
    expect(a.env).toEqual({ K: 'v' });
    expect(b.enabled).toBe(false);
    expect(b.url).toBe('https://example.com/mcp'); // moved out of homepage
    expect(b.homepage).toBeNull();
    expect(b.source).toBe('registry');
    expect(b.indexed_at).toBeNull(); // will be indexed in the background

    const index = new ToolIndex(db, { embeddings: async () => new NoopEmbeddingProvider() });
    const tool = index.get('local-a', 'do_it')!;
    expect(tool.tool_hash).toBe(
      toolHash({ name: 'do_it', description: 'Does it', inputSchema: { type: 'object' } }),
    );
    expect(await index.search('do it')).toHaveLength(1); // FTS survived

    // Legacy plaintext moves into the backend and is wiped from the row.
    const backend = new MemorySecretBackend();
    expect(new SecretsService(db, backend).getEnvForServer(b)).toEqual({
      AUTHORIZATION: 'Bearer x',
    });
    expect(db.queryOne<{ value: string }>('SELECT value FROM server_secrets')!.value).toBe('');
    expect(
      db.queryOne<{ call_count: number }>('SELECT call_count FROM server_metrics')!.call_count,
    ).toBe(7);

    const cols = db.queryAll<{ name: string }>('PRAGMA table_info(servers)').map((c) => c.name);
    expect(cols).not.toContain('active');
    expect(cols).not.toContain('installed');
    db.close();

    // Re-opening is a no-op (idempotent runner).
    const again = createDb({ path });
    expect(new ServerStore(again).list()).toHaveLength(2);
    again.close();
  });
});

describe('migration 12', () => {
  it('clears protocol verdicts stored before 3.3: they carry no instance id', () => {
    dir = mkdtempSync(join(tmpdir(), 'agent-discover-mig12-'));
    const raw = new Database(join(dir, 'db.sqlite'));
    runMigrations(
      raw,
      migrations.filter((m) => m.version <= 11),
    );
    raw
      .prepare(
        `INSERT INTO servers (name, source, transport, url, protocol_era, discover_result, era_checked_at)
         VALUES ('self', 'manual', 'streamable-http', 'http://127.0.0.1:3424/mcp', 'modern', '{}', '2026-11-01 10:00:00')`,
      )
      .run();
    runMigrations(raw, migrations);
    expect(
      raw.prepare('SELECT protocol_era, discover_result, era_checked_at FROM servers').get(),
    ).toEqual({ protocol_era: null, discover_result: null, era_checked_at: null });
    raw.close();
  });
});
