// =============================================================================
// The consent view of a domain InstallPlan: what the install prompt, the widget,
// the markdown text and the web dashboard show before anything runs (the exact
// command or endpoint, key names only, provenance facts).
// =============================================================================

import { LOADER_ENV, type InstallPlan } from '../domain/install-plan.js';
import type { InstallPlan as PlanView } from './types.js';

type CheckId = InstallPlan['provenance']['checks'][number]['id'];

/** Each provenance check in words: passed, failed, and not checked (skipped or erred). */
const CHECKS: Record<CheckId, Record<'pass' | 'fail' | 'unchecked', string>> = {
  registry_namespace: {
    pass: 'Publisher verified by the MCP Registry',
    fail: 'Publisher not verified',
    unchecked: 'Publisher not checked',
  },
  npm_mcp_name: {
    pass: 'npm package claims this server',
    fail: 'npm package does not claim this server',
    unchecked: 'npm package not checked',
  },
  pypi_mcp_name: {
    pass: 'PyPI package claims this server',
    fail: 'PyPI package does not claim this server',
    unchecked: 'PyPI package not checked',
  },
  oci_label: {
    pass: 'Image is labelled for this server',
    fail: 'Image is not labelled for this server',
    unchecked: 'Image label not checked',
  },
};

/** Presentation view of a domain InstallPlan for the consent prompt, widget and markdown. */
export function planView(plan: InstallPlan): PlanView {
  const p = plan.provenance;
  const facts: PlanView['provenance'] = [];
  if (p.registry) {
    facts.push({
      label: `Registry: ${p.registry.name}`,
      level: p.registry.status === 'active' ? 'ok' : 'warn',
      detail: `${p.registry.status}, publisher ${p.registry.publisher}`,
    });
  } else if (plan.source === 'manual') {
    facts.push({ label: 'Manual configuration', level: 'warn', detail: 'not from a registry' });
  }
  if (p.package) {
    const v = p.package.version;
    facts.push({
      label: `${p.package.ecosystem} ${p.package.name}${v ? `@${v}` : ''}`,
      level: 'info',
    });
  }
  // Only a command run here has a version to pin; a remote endpoint runs what its host serves.
  if (plan.command)
    facts.push(
      p.pinned
        ? { label: 'Version pinned', level: 'ok' }
        : { label: 'Unpinned version', level: 'warn', detail: 'resolves to latest at start' },
    );
  for (const c of p.checks) {
    facts.push({
      label: CHECKS[c.id][c.status === 'pass' || c.status === 'fail' ? c.status : 'unchecked'],
      level: c.status === 'pass' ? 'ok' : c.status === 'skipped' ? 'info' : 'warn',
      detail: c.detail,
    });
  }
  for (const w of plan.warnings) facts.push({ label: 'Warning', level: 'warn', detail: w });
  const loaderEnv = Object.entries(plan.input.env ?? {}).filter(
    ([k, v]) => v !== '' && LOADER_ENV.test(k),
  );
  return {
    name: plan.server,
    transport: plan.transport,
    ...(plan.command ? { command: plan.command, args: plan.args ?? [] } : {}),
    ...(plan.url ? { url: plan.url } : {}),
    ...(p.package ? { package: p.package.name } : {}),
    ...(p.repository ? { repository: p.repository } : {}),
    env_keys: plan.requirements.filter((r) => r.kind === 'env').map((r) => r.key),
    ...(loaderEnv.length ? { loader_env: Object.fromEntries(loaderEnv) } : {}),
    header_keys: plan.requirements.filter((r) => r.kind === 'header').map((r) => r.key),
    provenance: facts,
  };
}
