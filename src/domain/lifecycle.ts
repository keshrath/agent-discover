// =============================================================================
// agent-discover — Server lifecycle
//
// The single authority over a server's states (SPEC §2):
//   installed → indexed → enabled → (connected, lazily) ; quarantined
// MCP tools, REST routes (the Claude Code pane) and the setup file all go
// through this service, so every path persists the same way and fires the
// same tools-changed events (which drive tools/list_changed).
//
// Indexing is independent of enablement: install probes the server once
// (connect → tools/list → persist → disconnect), disable never touches the
// index, and an upstream list_changed re-indexes.
//
// Trust extension point (SPEC §4 W2, implemented by trust/TrustService):
// `TrustHooks` run at install, after every index diff (whose verdict sets
// `quarantined`), around every proxied call, on approval, and receive an
// audit event for every state change made here.
// =============================================================================

import type { CallToolResult, InputRequiredResult } from '@modelcontextprotocol/client';
import type { ServerEntry, ServerInput, ServerUpdate } from '../types.js';
import { NotFoundError, RegistryError, ValidationError } from '../types.js';
import { fileURLToPath } from 'node:url';
import { resolve } from 'node:path';
import { readPackageMeta } from '../package-meta.js';

/** The command a person runs to set a secret: one form, everywhere it is shown. */
export const secretCommand = (server: string, key: string) =>
  `npx -y agent-discover@^3.3 secret set ${server} ${key}`;
import { ENV_NAME, ServerStore, isSecretKey, toConfig } from './servers.js';
import type { ToolIndex, IndexDiff } from './tool-index.js';
import type { SecretsService } from './secrets.js';
import type { AuditEvent } from './trust/audit.js';
import type { TrustReport } from './trust/index.js';
import type { MetricsService } from './metrics.js';
import type { LogService } from './log.js';
import type { SamplingProvider } from './sampling.js';
import { ConnectionPool, type CallOptions, type HealthResult } from './pool.js';
import type { RegistryMirror } from './registry.js';
import type { OAuthManager } from './oauth.js';
import type { RegistryStatus } from './install-plan.js';

export type CallResult = CallToolResult | InputRequiredResult;

export interface TrustHooks {
  /** Runs before a server row is created. Throw to refuse the install. */
  beforeInstall?(input: ServerInput): void | Promise<void>;
  /** Runs after each index diff is persisted; the verdict is whether to quarantine. */
  afterIndex?(server: ServerEntry, diff: IndexDiff): boolean | Promise<boolean>;
  /**
   * Wraps every proxied tools/call (throw to refuse). `next` performs the
   * upstream call with `meta` merged into params._meta (trace context).
   */
  aroundCall?(
    server: ServerEntry,
    tool: string,
    args: Record<string, unknown> | undefined,
    next: (meta: Record<string, string>) => Promise<CallResult>,
  ): Promise<CallResult>;
  /** Accept the server's current tools; throws unless `hashes` is exactly that set. */
  approve?(server: ServerEntry, hashes: string[]): void;
  /** Drift + hygiene facts for status views. */
  inspect?(server: ServerEntry): TrustReport;
  /** Audit sink for every lifecycle state change. */
  record?(event: AuditEvent): void;
}

export interface ServerStatus {
  name: string;
  description: string;
  source: string;
  transport: string;
  enabled: boolean;
  quarantined: boolean;
  indexed: boolean;
  indexed_at: string | null;
  connected: boolean;
  tool_count: number;
  health_status: string;
  last_health_check: string | null;
  error_count: number;
  /** Present while quarantined: what changed since the last approval. */
  drift?: TrustReport['drift'];
  flagged_tools: TrustReport['flagged_tools'];
  /** Status of the MCP Registry entry the server was installed from (null: not from the registry or not mirrored). */
  registry_status: RegistryStatus | null;
}

export interface LifecycleDeps {
  /** This daemon's id (AppContext.instance). */
  instance: string;
  /** The port this daemon serves on: a loopback URL on it is this daemon's own /mcp. */
  port: number;
  servers: ServerStore;
  index: ToolIndex;
  secrets: SecretsService;
  metrics: MetricsService;
  logs: LogService;
  registry: RegistryMirror;
  roots: () => Array<{ uri: string; name?: string }>;
  sampling?: SamplingProvider;
  oauth?: OAuthManager;
  connIdleMs: number;
  hooks?: TrustHooks;
}

export class ServerLifecycle {
  readonly pool: ConnectionPool;
  private readonly servers: ServerStore;
  private readonly index: ToolIndex;
  /** Called when the set or shape of exposed tools may have changed → tools/list_changed. */
  private readonly listeners = new Set<() => void>();
  private readonly indexing = new Map<string, Promise<IndexDiff>>();
  hooks: TrustHooks;

  constructor(private readonly deps: LifecycleDeps) {
    this.servers = deps.servers;
    this.index = deps.index;
    this.hooks = deps.hooks ?? {};
    this.pool = new ConnectionPool({
      instance: deps.instance,
      resolveConfig: (name) => this.resolveConfig(name),
      getEraVerdict: (name) => this.servers.getEraVerdict(name),
      setEraVerdict: (name, era, discover) => this.servers.setEraVerdict(name, era, discover),
      onToolsChanged: (name) => {
        if (!this.servers.get(name)) return;
        this.reindex(name).catch((err) =>
          process.stderr.write(`[agent-discover] re-index of "${name}" failed: ${String(err)}\n`),
        );
      },
      recordCall: (server, tool, latency, ok) => {
        const row = this.servers.get(server);
        if (row) deps.metrics.recordCall(row.id, tool, latency, ok);
      },
      logs: deps.logs,
      roots: deps.roots,
      sampling: deps.sampling,
      oauth: deps.oauth,
      idleMs: deps.connIdleMs,
    });
  }

  onToolsChanged(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  /** Fires tools/list_changed when `exposed` (the change touched an enabled server's tools). */
  private changed(exposed: boolean): void {
    if (!exposed) return;
    for (const l of this.listeners) {
      try {
        l();
      } catch {
        /* listener failures never break the lifecycle */
      }
    }
  }

  resolveConfig(name: string) {
    const server = this.servers.require(name);
    return toConfig(server, this.deps.secrets.getEnvForServer(server));
  }

  get(name: string): ServerEntry | null {
    return this.servers.get(name);
  }

  /**
   * Declared env vars and headers left empty with no stored secret to fill them (header names
   * match secrets case-insensitively, env names exactly): what the server cannot start without.
   */
  missingSecrets(server: ServerEntry): string[] {
    const stored = this.deps.secrets.list(server).map((x) => x.key);
    const lower = new Set(stored.map((k) => k.toLowerCase()));
    return [
      ...Object.keys(server.env).filter((k) => server.env[k] === '' && !stored.includes(k)),
      ...Object.keys(server.headers).filter(
        (h) => server.headers[h] === '' && !lower.has(h.toLowerCase()),
      ),
    ];
  }

  /**
   * Refuses this daemon as an upstream before anything is stored, whatever the path (REST,
   * install_server, the setup file, a plan): its package run by any command, its own entry
   * script, or a loopback URL on its port. Connected, it would list every enabled server's
   * tools, so each change re-indexes and quarantines it again, without end.
   */
  private refuseSelf(name: string, input: Partial<ServerInput>): void {
    const pkg = readPackageMeta().name;
    const entry = resolve(fileURLToPath(new URL('../index.js', import.meta.url)));
    const isPackage = (a: string) => a.replace(/(?<=.)@[^@/]*$/, '') === pkg;
    // Wrappers count too: `npx -y npm:agent-discover`, `powershell -c "npx -y agent-discover"`.
    const words = [input.command ?? '', ...(input.args ?? [])]
      .flatMap((w) => w.split(/\s+/))
      .map((w) => w.replace(/^["']|["']$/g, '').replace(/^npm:/, ''));
    const isSelfCommand =
      words.some((w) => isPackage(w) || /^agent-discover(\.cmd|\.exe)?$/i.test(w)) ||
      words.some((w) => {
        try {
          return resolve(w) === entry;
        } catch {
          return false;
        }
      });
    let isSelfUrl = false;
    if (input.url) {
      try {
        const u = new URL(input.url);
        const host = u.hostname.replace(/^\[|\]$/g, '');
        const port = Number(u.port || (u.protocol === 'https:' ? 443 : 80));
        isSelfUrl =
          ['127.0.0.1', 'localhost', '::1', '0.0.0.0'].includes(host) && port === this.deps.port;
      } catch {
        // not a URL: the store's own validation says so
      }
    }
    if (isSelfCommand || isSelfUrl)
      throw new ValidationError(
        `"${name}" is this agent-discover daemon itself; it cannot be its own upstream`,
      );
  }

  // ---------------------------------------------------------------------------
  // install → index → enable / disable → uninstall
  // ---------------------------------------------------------------------------

  /**
   * Persist a server and index it. Consent is the caller's job (MCP elicits,
   * REST (the pane) and the setup file are user/operator driven). An index
   * failure leaves the server installed-but-unindexed and is reported.
   */
  async install(
    input: ServerInput,
    opts: { enable?: boolean; secrets?: Record<string, string> } = {},
  ): Promise<{ server: ServerEntry; diff?: IndexDiff; index_error?: string }> {
    this.refuseSelf(input.name, input);
    await this.hooks.beforeInstall?.(input);
    let server = this.servers.create(input);
    for (const [key, value] of Object.entries(opts.secrets ?? {})) {
      this.deps.secrets.set(server, key, value);
    }
    this.record({
      action: 'install',
      server: server.name,
      detail: {
        source: server.source,
        transport: server.transport,
        ...(server.transport === 'stdio'
          ? { command: [server.command, ...server.args].join(' ') }
          : { url: server.url }),
        ...(opts.secrets ? { secrets: Object.keys(opts.secrets) } : {}),
      },
    });
    let diff: IndexDiff | undefined;
    let indexError: string | undefined;
    try {
      diff = await this.reindex(server.name);
    } catch (err) {
      indexError = err instanceof Error ? err.message : String(err);
    }
    // A server whose secrets are not set yet stays off: enabling it waits for them.
    if (opts.enable && !indexError && this.missingSecrets(server).length === 0)
      await this.enable(server.name);
    server = this.servers.require(server.name);
    return { server, diff, ...(indexError ? { index_error: indexError } : {}) };
  }

  /** connect → tools/list → persist diff → (disconnect if this call opened it). */
  reindex(name: string): Promise<IndexDiff> {
    let running = this.indexing.get(name);
    if (!running) {
      running = this.doIndex(name).finally(() => this.indexing.delete(name));
      this.indexing.set(name, running);
    }
    return running;
  }

  private async doIndex(name: string): Promise<IndexDiff> {
    const server = this.servers.require(name);
    const tools = await this.pool.probe(name, async () => this.pool.listTools(name));
    const diff = await this.index.save(server.id, tools);
    this.servers.markIndexed(server.id);
    const quarantine = await this.hooks.afterIndex?.(this.servers.require(name), diff);
    if (quarantine !== undefined) this.setQuarantined(name, quarantine);
    const after = this.servers.require(name);
    const shapeChanged = diff.added.length + diff.changed.length + diff.removed.length > 0;
    this.changed(after.enabled && shapeChanged);
    return diff;
  }

  async enable(name: string): Promise<ServerEntry> {
    const server = this.servers.require(name);
    if (server.quarantined) throw this.quarantineError(server);
    const missing = this.missingSecrets(server);
    if (missing.length)
      throw new ValidationError(
        `${missing.join(', ')} not set; run: ${secretCommand(name, missing[0])}`,
      );
    if (!server.indexed_at) {
      try {
        await this.reindex(name);
      } catch (err) {
        // Audited as it happened: the caller may have stopped waiting for the answer.
        this.record({
          action: 'enable',
          server: name,
          is_error: true,
          detail: { error: err instanceof Error ? err.message : String(err) },
        });
        throw err;
      }
    }
    if (!server.enabled) {
      this.servers.setEnabled(server.id, true);
      this.record({ action: 'enable', server: name });
      this.changed(true);
    }
    return this.servers.require(name);
  }

  async disable(name: string): Promise<ServerEntry> {
    const server = this.servers.require(name);
    if (server.enabled) {
      this.servers.setEnabled(server.id, false);
      this.record({ action: 'disable', server: name });
      this.changed(true);
    }
    return this.servers.require(name);
  }

  async update(name: string, updates: ServerUpdate): Promise<ServerEntry> {
    const before = this.servers.require(name);
    this.refuseSelf(name, { ...before, ...updates } as Partial<ServerInput>);
    const server = this.servers.update(name, updates);
    await this.pool.disconnect(name);
    this.changed(before.enabled && before.description !== server.description);
    return server;
  }

  async uninstall(name: string): Promise<void> {
    const server = this.servers.require(name);
    await this.pool.disconnect(name);
    this.deps.secrets.deleteAll(server);
    this.index.remove(server.id);
    this.servers.remove(name);
    this.record({ action: 'uninstall', server: name });
    this.changed(server.enabled);
  }

  /**
   * The name a secret is filed under. An env var's case counts; a header's does not (HTTP
   * ignores it), so a header secret takes the spelling the server declares, else the one
   * stored already: `x-api-key` and `X-API-KEY` are the same secret.
   */
  private secretKey(server: ServerEntry, key: string): string {
    if (server.transport === 'stdio') return key;
    const same = (k: string) => k.toLowerCase() === key.toLowerCase();
    return (
      Object.keys(server.headers).find(same) ??
      this.deps.secrets
        .list(server)
        .map((s) => s.key)
        .find(same) ??
      key
    );
  }

  /**
   * Stores a secret. Only a key the server declares (an env var or header in its config) unless
   * `isNew`: a typo would otherwise be stored, reported done, and never reach the server. A new
   * key of a remote server is declared as a header, else it would never be sent; one of a stdio
   * server is an env var, so it must be an env var's name.
   */
  async setSecret(name: string, given: string, value: string, isNew = false): Promise<void> {
    let server = this.servers.require(name);
    if (!isSecretKey(given))
      throw new ValidationError(`"${given}" is not a plain key name (letters, digits, - _ .)`);
    const key = this.secretKey(server, given);
    const isDeclared = key in server.env || key in server.headers;
    if (!isDeclared && !isNew)
      throw new ValidationError(
        `${name} declares no ${key}; to add it anyway: ${secretCommand(name, key)} --new`,
      );
    if (server.transport === 'stdio' && !ENV_NAME.test(key))
      throw new ValidationError(
        `"${key}" is no env var name (letters, digits, _, not starting with a digit): ${name} runs as a process and gets its secrets as env vars`,
      );
    if (!isDeclared && server.transport !== 'stdio')
      server = await this.update(name, { headers: { ...server.headers, [key]: '' } });
    if (!this.deps.secrets.set(server, key, value)) return;
    this.record({ action: 'secret-set', server: name, detail: { key } });
    await this.pool.disconnect(name); // next use reconnects with the new secret
  }

  /**
   * Moves a value written in the config (env or header) into the secret store: the config then
   * keeps only the name. The value never leaves the daemon.
   */
  async storeConfigValueAsSecret(name: string, given: string): Promise<void> {
    const server = this.servers.require(name);
    const key = this.secretKey(server, given);
    const isEnv = key in server.env;
    if (!isEnv && !(key in server.headers))
      throw new ValidationError(`${name} declares no ${given}`);
    const value = isEnv ? server.env[key] : server.headers[key];
    if (!value) throw new ValidationError(`${key} of ${name} has no value in its config`);
    await this.setSecret(name, key, value);
    await this.update(
      name,
      isEnv ? { env: { ...server.env, [key]: '' } } : { headers: { ...server.headers, [key]: '' } },
    );
    // The value was in the config row: no copy may survive in free pages or the WAL.
    this.servers.scrub();
  }

  async deleteSecret(name: string, given: string): Promise<void> {
    const server = this.servers.require(name);
    const key = this.secretKey(server, given);
    if (!this.deps.secrets.list(server).some((s) => s.key === key))
      throw new NotFoundError(`Secret ${given} of`, name);
    this.deps.secrets.delete(server, key);
    this.record({ action: 'secret-delete', server: name, detail: { key } });
    await this.pool.disconnect(name);
  }

  resetErrors(name: string): void {
    this.servers.resetErrorCount(this.servers.require(name).id);
  }

  setQuarantined(name: string, quarantined: boolean): void {
    const server = this.servers.require(name);
    if (server.quarantined === quarantined) return;
    this.servers.setQuarantined(server.id, quarantined);
    const drift = quarantined ? this.hooks.inspect?.(server).drift : undefined;
    this.record({
      action: quarantined ? 'quarantine' : 'release',
      server: name,
      ...(drift ? { detail: { drift } } : {}),
    });
    this.changed(server.enabled);
  }

  /**
   * Re-approve a quarantined server's current tools (`hashes` = the exact
   * tool hash set the user reviewed) and lift the quarantine.
   */
  approve(name: string, hashes: string[]): ServerEntry {
    const server = this.servers.require(name);
    this.hooks.approve?.(server, hashes);
    this.record({ action: 'approve', server: name, detail: { tools: hashes.length } });
    this.setQuarantined(name, false);
    return this.servers.require(name);
  }

  private quarantineError(server: ServerEntry): RegistryError {
    const drift = this.hooks.inspect?.(server).drift;
    const parts = drift
      ? [
          drift.changed.length ? `changed: ${drift.changed.map((c) => c.tool).join(', ')}` : '',
          drift.added.length ? `added: ${drift.added.join(', ')}` : '',
          drift.removed.length ? `removed: ${drift.removed.join(', ')}` : '',
        ].filter(Boolean)
      : [];
    return new RegistryError(
      `Server "${server.name}" is quarantined: its tools changed since they were approved${parts.length ? ` (${parts.join('; ')})` : ''}. Review and re-approve with enable_server, the web dashboard (npx agent-discover dashboard) or the Claude Code /discover pane (POST /api/servers/${server.id}/approve).`,
      'QUARANTINED',
      409,
    );
  }

  private record(event: AuditEvent): void {
    try {
      this.hooks.record?.(event);
    } catch (err) {
      process.stderr.write(`[agent-discover] audit write failed: ${String(err)}\n`);
    }
  }

  /** Index every installed server that has never been indexed (1.x upgrades, setup file). */
  async indexPending(concurrency = 2): Promise<void> {
    const queue = this.servers.list().filter((s) => !s.indexed_at && !s.quarantined);
    const worker = async () => {
      for (let s = queue.shift(); s; s = queue.shift()) {
        await this.reindex(s.name).catch((err) =>
          process.stderr.write(`[agent-discover] indexing "${s!.name}" failed: ${String(err)}\n`),
        );
      }
    };
    await Promise.all(Array.from({ length: concurrency }, worker));
  }

  // ---------------------------------------------------------------------------
  // Calls, status, health
  // ---------------------------------------------------------------------------

  async callTool(
    serverName: string,
    tool: string,
    args: Record<string, unknown> | undefined,
    opts?: CallOptions,
  ): Promise<CallToolResult | InputRequiredResult> {
    const server = this.servers.get(serverName);
    if (!server) throw new NotFoundError('Server', serverName);
    if (server.quarantined) throw this.quarantineError(server);
    // Once indexed, only indexed tools were pinned and approved. A server not indexed yet
    // (sign-in pending) is first pinned by the index that follows this call.
    if (server.indexed_at && !this.index.get(serverName, tool)) {
      throw new NotFoundError('Tool', `${serverName}/${tool}`);
    }
    const call = (meta: Record<string, string>) =>
      this.pool.callTool(serverName, tool, args, {
        ...opts,
        ...(Object.keys(meta).length ? { _meta: meta } : {}),
      });
    return this.hooks.aroundCall ? this.hooks.aroundCall(server, tool, args, call) : call({});
  }

  async health(name: string): Promise<HealthResult> {
    const server = this.servers.require(name);
    const result = await this.pool.health(name);
    this.servers.recordHealth(server.id, result.status);
    return result;
  }

  status(name?: string): ServerStatus[] {
    const rows = name ? [this.servers.require(name)] : this.servers.list();
    const registry = this.deps.registry.statuses(
      rows.flatMap((s) => (s.registry_name ? [s.registry_name] : [])),
    );
    return rows.map((s) => {
      const trust = this.hooks.inspect?.(s);
      return {
        name: s.name,
        description: s.description,
        source: s.source,
        transport: s.transport,
        enabled: s.enabled,
        quarantined: s.quarantined,
        indexed: s.indexed_at !== null,
        indexed_at: s.indexed_at,
        connected: this.pool.isConnected(s.name),
        tool_count: this.index.count(s.id),
        health_status: s.health_status,
        last_health_check: s.last_health_check,
        error_count: s.error_count,
        ...(s.quarantined && trust?.drift ? { drift: trust.drift } : {}),
        flagged_tools: trust?.flagged_tools ?? [],
        registry_status: (s.registry_name && registry.get(s.registry_name)) || null,
      };
    });
  }

  async close(): Promise<void> {
    await this.pool.closeAll();
  }
}

/** Split an exposed `<server>__<tool>` name. Server names never contain `__`. */
export function splitToolName(name: string): { server: string; tool: string } | null {
  const i = name.indexOf('__');
  if (i <= 0 || i + 2 >= name.length) return null;
  return { server: name.slice(0, i), tool: name.slice(i + 2) };
}
