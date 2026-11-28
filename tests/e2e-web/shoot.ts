// `npm run dashboard:shots [outDir]`: screenshots of the web dashboard against the e2e stage
// (light, dark, phone width). Default outDir: docs/images/dashboard.
import { chromium, type Page } from '@playwright/test';
import { mkdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { stage } from './stage.js';

const out = resolve(
  process.argv[2] ?? join(import.meta.dirname, '..', '..', 'docs', 'images', 'dashboard'),
);
mkdirSync(out, { recursive: true });

const s = await stage();
const browser = await chromium.launch();
const shots: string[] = [];

async function open(hash: string, opts: { dark?: boolean; mobile?: boolean } = {}): Promise<Page> {
  const page = await browser.newPage({
    viewport: opts.mobile ? { width: 390, height: 844 } : { width: 1360, height: 860 },
    deviceScaleFactor: 2,
    colorScheme: opts.dark ? 'dark' : 'light',
  });
  await page.goto(`${s.base}/${hash}`);
  await page.locator('.daemon-state, .daemon').first().waitFor();
  await page.waitForTimeout(900);
  return page;
}

async function shot(page: Page, name: string, fullPage = false) {
  const file = join(out, `${name}.png`);
  await page.screenshot({ path: file, fullPage });
  shots.push(file);
  await page.close();
}

try {
  for (const dark of [false, true]) {
    const t = dark ? 'dark' : 'light';
    await shot(await open('#/servers', { dark }), `servers-${t}`);
    const detail = await open('#/servers/fixture', { dark });
    await detail.getByText('Calls per tool').waitFor();
    await shot(detail, `server-${t}`);
    const q = await open('#/servers/drifty', { dark });
    await q.getByText('changed its tools', { exact: false }).first().waitFor();
    await shot(q, `quarantine-${t}`);
  }
  const tools = await open('#/servers/fixture/tools');
  await tools.locator('summary', { hasText: 'structured' }).click();
  await tools.getByLabel('city').fill('Graz');
  await tools.getByRole('button', { name: 'Run' }).click();
  await tools.getByText('structuredContent', { exact: true }).waitFor();
  await shot(tools, 'tools-tester-light');
  const config = await open('#/servers/keys/config');
  await config.getByText('Environment and headers').waitFor();
  await shot(config, 'config-light');
  for (const dark of [false, true]) {
    const browse = await open('#/browse', { dark });
    await browse.getByLabel('Search servers').fill('acme');
    await browse.getByRole('button', { name: 'Search' }).click();
    await browse.locator('.cards').waitFor();
    await shot(browse, `browse-${dark ? 'dark' : 'light'}`);
  }
  const plan = await open('#/browse');
  await plan.getByLabel('Search servers').fill('weather');
  await plan.getByRole('button', { name: 'Search' }).click();
  await plan.getByRole('button', { name: /Review the install of io.github.acme\/weather/ }).click();
  await plan.locator('#plan-title').waitFor();
  await shot(plan, 'install-plan-light');
  await shot(await open('#/logs'), 'logs-light');
  await shot(await open('#/audit'), 'audit-light');
  await shot(await open('#/servers', { mobile: true }), 'mobile-servers', true);
  await shot(
    await open('#/servers/fixture', { mobile: true, dark: true }),
    'mobile-server-dark',
    true,
  );
} finally {
  await browser.close();
  await s.close();
}
console.error(shots.join('\n'));
