/* global document, fetch */
// REST client of the dashboard. Same origin only; state-changing requests carry the
// per-launch token the daemon embedded in the page (<meta name="agent-discover-token">).
// The page never asks /api/token for it: a page that has no token was not served by
// this daemon launch.

const meta = (name) => document.querySelector(`meta[name="${name}"]`)?.getAttribute('content');

export const TOKEN = meta('agent-discover-token') ?? '';
export const VERSION = meta('agent-discover-version') ?? '';
/** pid of the daemon that served the page: another pid is another launch, with another token. */
export const PID = Number(meta('agent-discover-pid'));

export class ApiError extends Error {
  constructor(message, status, code) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

/** One /api call; JSON in and out. Throws ApiError (status 0: the daemon is unreachable). */
export async function api(path, method = 'GET', body) {
  const headers = {};
  if (method !== 'GET') headers['X-Agent-Discover-Token'] = TOKEN;
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  let res;
  try {
    res = await fetch(path, {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
      cache: 'no-store',
      credentials: 'omit',
      redirect: 'error',
    });
  } catch {
    throw new ApiError('agent-discover is not reachable', 0);
  }
  const data = await res.json().catch(() => null);
  if (!res.ok) {
    const code = data?.code;
    const message =
      code === 'TOKEN_REQUIRED'
        ? 'The daemon restarted since this page loaded. Reload the page.'
        : (data?.error ?? `${method} ${path} answered ${res.status}`);
    throw new ApiError(message, res.status, code);
  }
  return data;
}

export const at = (id, sub = '') => `/api/servers/${encodeURIComponent(id)}${sub}`;
