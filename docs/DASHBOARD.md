# Web dashboard

The agent-discover daemon serves a dashboard at `http://127.0.0.1:3424/` (the port is `AGENT_DISCOVER_PORT`). It is the UI for hosts without a Claude Code pane: Codex, Cursor, OpenCode, Aider, or a browser tab next to any terminal. Claude Code users have the same features in `/discover`, which links here.

![Servers, light](images/dashboard/servers-light.png)

## Opening it

```bash
npx agent-discover dashboard            # starts the daemon if it is down, prints the URL, opens the default browser
npx agent-discover dashboard --no-open  # only prints the URL
npx agent-discover dashboard --port 4000
```

`GET /api/health` carries the URL as `dashboard_url`. The daemon exits after 30 idle minutes (`AGENT_DISCOVER_IDLE_MS`); an open dashboard keeps it alive, since it polls every 3 seconds. If the daemon goes away the page says so and keeps retrying.

### Codex

Register agent-discover in `~/.codex/config.toml` (or a trusted project's `.codex/config.toml`):

```toml
[mcp_servers.agent-discover]
command = "npx"
args = ["-y", "agent-discover@^3"]
startup_timeout_sec = 30
```

Codex then has the meta tools (`search_servers`, `install_server`, ...). Run `npx agent-discover dashboard` to manage servers, approve quarantines and set secrets in the browser. A Codex that already has the daemon running can use Streamable HTTP instead:

```toml
[mcp_servers.agent-discover]
url = "http://127.0.0.1:3424/mcp"
```

### Cursor and others

Any host: add agent-discover as in [SETUP.md](SETUP.md#client-setup), then open the dashboard. When a host cannot show the install confirmation itself, `install_server` answers `consent_required`; install the server from the dashboard's Browse tab instead.

## What it shows

**Header**: version, whether the daemon runs, its mode and how many servers are enabled; tabs Servers, Browse, Logs, Audit. Every view has a URL (`#/servers/<name>/tools`, `#/browse`, ...).

**Servers**: totals (servers, enabled, tools, calls, failed calls, what to review), the server list (filterable; quarantined and failing servers first) and, with no server open, tools and calls per server and what needs a look. An open server shows its state, health and connection, actions (Enable or Disable, or **Set KEY to enable** while a declared secret is missing, Check health, Re-index, Uninstall with a confirm) and three parts:

- **Overview**: the command it runs or the URL it connects to, package and registry name, calls per tool (errors in red), failed health checks in a row with Reset, OAuth sign-in when a remote server asked for it, and a warning when its declared secrets are missing or its tool descriptions look suspicious.
- **Tools**: each tool with its annotations; open one for its input and output schema and a tester (a form built from the schema, the verbatim result). Running a tool of a server that is not enabled connects it for that call only.
- **Config**: the env vars and headers it declares, by name, and where each value comes from: the secret store, written in the config, or missing. Set or replace a secret, move a value written in the config into the secret store, delete a stored secret, or add a secret the server does not declare yet.

| Server                                                | Tools and tester                                        |
| ----------------------------------------------------- | ------------------------------------------------------- |
| ![Server overview](images/dashboard/server-light.png) | ![Tool tester](images/dashboard/tools-tester-light.png) |

**Quarantine**: a server whose tools changed since you approved them is quarantined. Its Overview shows the change (description before and now, schema and annotation changes, new and removed tools, hygiene flags) with **Keep disabled** and **Approve changes…**, which asks once more.

![Quarantine, dark](images/dashboard/quarantine-dark.png)

**Browse**: search the MCP Registry mirror, npm and PyPI; Sync registry refreshes the mirror. **Review install…** opens the install plan: the exact command that will run on this machine (or the URL it connects to), the provenance checks (registry publisher, the package declaring the registry name, version pinned), warnings, and what it needs. Values it needs are typed there; secret ones in masked fields. Nothing runs until **Install and enable** or **Install only**. A server missing a secret installs disabled.

![Install plan](images/dashboard/install-plan-light.png)

**Logs**: calls per minute over the last 30 minutes (failed calls in red) and the call log, live, filtered by server and kind. Arguments and successful output are never logged. **Audit**: the append-only audit log filtered by server and action, paged from the newest entry; open a row's detail for the full record.

| Logs                                     | Audit                                      |
| ---------------------------------------- | ------------------------------------------ |
| ![Logs](images/dashboard/logs-light.png) | ![Audit](images/dashboard/audit-light.png) |

It follows the system's light or dark scheme and works from phone width (an open server then replaces the list, with a back link) to wide screens. Everything is reachable by keyboard with a visible focus ring, and the 3-second poll redraws only what changed: focus, text selection and an action's error stay put.

| Dark                                                | Phone                                         |
| --------------------------------------------------- | --------------------------------------------- |
| ![Servers, dark](images/dashboard/servers-dark.png) | ![Phone](images/dashboard/mobile-servers.png) |

## Security

The dashboard can install and run programs, so:

- **Loopback only.** The request guard accepts only a loopback `Host` with the daemon's port (DNS rebinding fails) and refuses every `Origin` except the daemon's own. No response carries CORS headers, so no other page, including dashboards of other tools on other loopback ports, can read anything, and `/mcp` refuses every Origin.
- **CSRF token.** Every install, enable, approval, uninstall and secret change needs the daemon's per-launch random token in `X-Agent-Discover-Token`. The page gets it embedded when the daemon serves it; a page from anywhere else cannot read it. When the daemon restarts the page says so and asks for a reload.
- **Strict page policy.** `Content-Security-Policy: default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self' data:; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'`, plus `X-Frame-Options: DENY` (no clickjacking) and `Referrer-Policy: no-referrer`. No inline script, no CDN, no runtime dependencies.
- **Hostile upstream text.** Server names, descriptions, tool schemas, errors and log lines come from servers you do not control. The page never builds HTML from strings: every such value becomes a text node (`src/widgets/lib/dom.js`), and links open only `http(s)` URLs.
- **Consent.** Nothing consenting or destructive has the focus by default: the install plan focuses its heading, and the Uninstall, Approve and Delete-secret confirmations focus Cancel, so an Enter or Escape right away changes nothing.
- **Secrets.** The page offers a masked password field, because a browser has one (the Claude Code pane does not, so it shows the CLI command instead). The field sits outside any form with `autocomplete="new-password"` (no submit navigation, no password-manager prompt). The value goes once to `PUT /api/servers/:id/secrets/:key` over loopback with the token, is cleared from the field, and is never echoed back, logged, put in the audit log or in a URL; the answer carries only the key. Values are never shown: the Config part lists key names and where each value comes from. The same `npx agent-discover secret set <server> <KEY>` command is shown beside it for anyone who prefers a terminal.

## Development

The dashboard lives in `src/widgets/dashboard/` and shares the DOM builder, badges, charts, schema form, tool tester and install plan card with the MCP Apps widget (`src/widgets/lib/`, `src/widgets/views/`). `npm run build` writes `dist/widgets/dashboard.{html,js,css}`; `src/transport/dashboard.ts` serves them.

```bash
npx tsx tests/e2e-web/serve.ts 47321   # a scratch daemon with fixture servers and a fake registry
npm run e2e:web                        # the Playwright suite (every flow, CSRF, XSS, mobile, dark, daemon down)
npm run dashboard:shots                # these screenshots
```
