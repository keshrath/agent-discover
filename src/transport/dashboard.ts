// =============================================================================
// agent-discover — Web dashboard routes (Codex, Cursor, any browser)
//
//   GET /                 the page, with this launch's REST token embedded: it is
//                         the dashboard's CSRF token (token.ts). No other origin can
//                         read the page (no CORS, guard.ts), frame it or script it.
//   GET /dashboard.js     the bundle (src/widgets/dashboard/, built by build.mjs)
//   GET /dashboard.css
//
// The CSP allows scripts, styles and fetches from this origin only, and no inline script.
// =============================================================================

import { readFileSync } from 'node:fs';
import type { ServerResponse } from 'node:http';
import { fileURLToPath } from 'node:url';
import type { RouteHandler } from './http.js';
import type { RestToken } from './token.js';

export const DASHBOARD_CSP = [
  "default-src 'none'",
  "script-src 'self'",
  "style-src 'self'",
  "img-src 'self' data:",
  "connect-src 'self'",
  "base-uri 'none'",
  "form-action 'none'",
  "frame-ancestors 'none'",
].join('; ');

// Same relative path from src/transport (tests) and dist/transport (runtime).
const DIR = new URL('../../dist/widgets/', import.meta.url);
const ASSETS: Record<string, [file: string, type: string]> = {
  '/dashboard.js': ['dashboard.js', 'text/javascript; charset=utf-8'],
  '/dashboard.css': ['dashboard.css', 'text/css; charset=utf-8'],
};
const files = new Map<string, string>();

function read(file: string): string | null {
  if (!files.has(file)) {
    try {
      files.set(file, readFileSync(fileURLToPath(new URL(file, DIR)), 'utf8'));
    } catch {
      return null; // not built: answered as 503, and read again next time
    }
  }
  return files.get(file)!;
}

const attr = (v: string) => v.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

const COMMON = {
  'X-Content-Type-Options': 'nosniff',
  'Cross-Origin-Resource-Policy': 'same-origin',
  'Referrer-Policy': 'no-referrer',
};

function notBuilt(res: ServerResponse): void {
  res.writeHead(503, { ...COMMON, 'Content-Type': 'text/plain; charset=utf-8' });
  res.end('The dashboard is not built: run `npm run build` in agent-discover.\n');
}

export function dashboardRoutes(
  route: (method: string, path: string, handler: RouteHandler) => void,
  token: RestToken,
  meta: { version: string; pid: number },
): void {
  route('GET', '/', (_req, res) => {
    const html = read('dashboard.html');
    if (html === null) return notBuilt(res);
    const values: Record<string, string> = {
      TOKEN: token.value,
      VERSION: meta.version,
      PID: String(meta.pid),
    };
    res.writeHead(200, {
      ...COMMON,
      'Content-Type': 'text/html; charset=utf-8',
      'Content-Security-Policy': DASHBOARD_CSP,
      'X-Frame-Options': 'DENY',
      'Cross-Origin-Opener-Policy': 'same-origin',
      'Cache-Control': 'no-store',
    });
    res.end(
      html.replace(/__AGENT_DISCOVER_(TOKEN|VERSION|PID)__/g, (_m, k: string) => attr(values[k])),
    );
  });
  for (const [path, [file, type]] of Object.entries(ASSETS)) {
    route('GET', path, (_req, res) => {
      const body = read(file);
      if (body === null) return notBuilt(res);
      res.writeHead(200, { ...COMMON, 'Content-Type': type, 'Cache-Control': 'no-cache' });
      res.end(body);
    });
  }
}
