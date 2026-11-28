/* global process */
// `npm run e2e:web`: the web dashboard suite (Playwright Chromium) against a scratch daemon.
import { spawnSync } from 'node:child_process';

const r = spawnSync('npx', ['vitest', 'run', 'tests/e2e-web/', ...process.argv.slice(2)], {
  stdio: 'inherit',
  shell: process.platform === 'win32',
  env: { ...process.env, AGENT_DISCOVER_E2E_WEB: '1' },
});
process.exit(r.status ?? 1);
