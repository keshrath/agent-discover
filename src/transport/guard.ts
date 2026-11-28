// =============================================================================
// agent-discover — Request guard (every HTTP request)
//
//   - Host must exactly equal one of the loopback names with the daemon's
//     port (localhost:P, 127.0.0.1:P, [::1]:P), plus the bound host when the
//     operator binds elsewhere. Defeats DNS rebinding.
//   - An Origin is admitted only when it is the daemon's own origin
//     (`http://<Host>`): the web dashboard it serves at `/`. Every other
//     origin, other loopback ports included, is rejected, and so is any
//     Origin on /mcp (no page is an MCP client). No CORS headers,
//     so no other page can read a response. Mutations also need the
//     per-launch token (token.ts), which only the dashboard page carries.
//   - Requests with a body on POST/PUT/PATCH/DELETE must be application/json,
//     so CORS-safelisted form posts never reach a handler.
// =============================================================================

import type { IncomingMessage, ServerResponse } from 'node:http';

const LOOPBACK = ['localhost', '127.0.0.1', '[::1]'];
const MUTATING = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

/** Apply the policy; true when the request was answered (rejected). */
export type RequestGuard = (req: IncomingMessage, res: ServerResponse) => boolean;

function reject(res: ServerResponse, status: number, error: string): void {
  res.writeHead(status, {
    'Content-Type': 'application/json',
    'X-Content-Type-Options': 'nosniff',
  });
  res.end(JSON.stringify({ error }));
}

const isMcp = (req: IncomingMessage) =>
  new URL(req.url ?? '/', 'http://localhost').pathname === '/mcp';

export function createRequestGuard(port: number, bindHost = '127.0.0.1'): RequestGuard {
  const names = new Set(LOOPBACK);
  if (!['0.0.0.0', '::', '[::]'].includes(bindHost)) {
    names.add(bindHost.includes(':') && !bindHost.startsWith('[') ? `[${bindHost}]` : bindHost);
  }
  const hosts = new Set([...names].map((h) => `${h.toLowerCase()}:${port}`));

  const checkHost = (host: string | undefined) => !!host && hosts.has(host.toLowerCase());

  return (req, res) => {
    if (!checkHost(req.headers.host)) {
      reject(res, 403, 'Forbidden host');
      return true;
    }
    const origin = req.headers.origin;
    if (
      origin !== undefined &&
      (isMcp(req) || origin.toLowerCase() !== `http://${req.headers.host}`.toLowerCase())
    ) {
      reject(res, 403, 'Forbidden origin');
      return true;
    }
    const length = req.headers['content-length'];
    const hasBody =
      (length !== undefined && length !== '0') || req.headers['transfer-encoding'] !== undefined;
    const type = String(req.headers['content-type'] ?? '')
      .split(';')[0]
      .trim()
      .toLowerCase();
    if (MUTATING.has(req.method ?? '') && hasBody && type !== 'application/json') {
      reject(res, 415, 'Content-Type must be application/json');
      return true;
    }
    return false;
  };
}
