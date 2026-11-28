/* global process, console */
// Builds the MCP Apps widget into one self-contained HTML file (inline JS + CSS,
// no external requests) so it works under every host's default sandbox CSP, and the
// web dashboard the daemon serves at / (page template + dashboard.js + dashboard.css,
// separate files so its CSP needs no inline script or style).
import { build } from 'esbuild';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));

// zod (pulled in by ext-apps -> client/core) re-exports ~40 locale bundles via
// `z.locales`; widgets only need the default English messages.
const zodEnglishOnly = {
  name: 'zod-english-only',
  setup(b) {
    b.onResolve({ filter: /\/locales\/index\.js$/ }, (a) =>
      /[\\/]zod[\\/]/.test(a.importer)
        ? { path: resolve(a.resolveDir, a.path), namespace: 'zod-locales' }
        : undefined,
    );
    b.onLoad({ filter: /.*/, namespace: 'zod-locales' }, (a) => ({
      contents: `export { default as en } from ${JSON.stringify(a.path.replace(/index\.js$/, 'en.js').replace(/\\/g, '/'))};`,
      resolveDir: dirname(a.path),
    }));
  },
};

export async function bundle(entry) {
  const r = await build({
    entryPoints: [entry],
    bundle: true,
    minify: true,
    format: 'iife',
    target: 'es2022',
    write: false,
    legalComments: 'none',
    plugins: [zodEnglishOnly],
  });
  return r.outputFiles[0].text;
}

export function page(title, css, js) {
  if (/<\/script/i.test(js) || /<\/style/i.test(css))
    throw new Error('unescaped closing tag in inline asset');
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="color-scheme" content="light dark">
<title>${title}</title>
<style>${css}</style>
</head>
<body>
<main id="root"></main>
<script>${js}</script>
</body>
</html>
`;
}

export function css(...files) {
  return ['styles.css', ...files]
    .map((f) => readFileSync(join(here, f), 'utf8'))
    .join(' ')
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/\s+/g, ' ');
}

export async function buildWidget() {
  return page('agent-discover', css(), await bundle(join(here, 'main.js')));
}

// The daemon fills the __AGENT_DISCOVER_*__ placeholders when it serves the page
// (transport/dashboard.ts): the launch's REST token is the dashboard's CSRF token.
const DASHBOARD_HTML = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="color-scheme" content="light dark">
<meta name="referrer" content="no-referrer">
<meta name="agent-discover-token" content="__AGENT_DISCOVER_TOKEN__">
<meta name="agent-discover-version" content="__AGENT_DISCOVER_VERSION__">
<meta name="agent-discover-pid" content="__AGENT_DISCOVER_PID__">
<title>agent-discover</title>
<link rel="icon" href="data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 16 16'%3E%3Crect width='16' height='16' rx='4' fill='%23059669'/%3E%3C/svg%3E">
<link rel="stylesheet" href="/dashboard.css">
<script src="/dashboard.js" defer></script>
</head>
<body>
<div id="root"></div>
</body>
</html>
`;

export async function buildDashboard() {
  return {
    'dashboard.html': DASHBOARD_HTML,
    'dashboard.js': await bundle(join(here, 'dashboard', 'main.js')),
    'dashboard.css': css(join('dashboard', 'dashboard.css')),
  };
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  const dir = join(here, '..', '..', 'dist', 'widgets');
  mkdirSync(dir, { recursive: true });
  const files = { 'app.html': await buildWidget(), ...(await buildDashboard()) };
  for (const [name, body] of Object.entries(files)) {
    writeFileSync(join(dir, name), body);
    console.error(`widgets: ${name} ${(body.length / 1024).toFixed(1)} KB`);
  }
}
