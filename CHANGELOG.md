# Changelog

All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [3.5.0] - 2026-11-27

A web dashboard for every host without the Claude Code pane, and a calmer pane.

### Added

- **Web dashboard** at `http://127.0.0.1:3424/` (`npx agent-discover dashboard [--no-open]`) for Codex, Cursor, OpenCode or any browser: figure tiles, the server list beside the open server (Overview, Tools with a tester, Config), quarantine diff with Approve, registry search with the install plan and consent, Logs with a chart, Audit with filters; light and dark, phone width. Changes need the daemon's launch token embedded in the page; the guard admits only the daemon's own Origin; strict CSP, no framing; every upstream string is drawn as text. A secret can be set through a masked field (sent once over loopback, never echoed or logged) or with the CLI command.
- `GET /api/health` reports `dashboard_url`; `GET /api/logs` takes `server=`; `POST /api/servers/:id/call` (token, audited) for the tool tester; `/api/install/plan` returns the consent card the widget shows.
- **Pane**: a one-line header with the counts and Open in browser, server detail in parts (Overview, Tools, Config, Logs; keys o t c l) on terminal and desktop, per-server logs, aligned list states.

### Changed

- The MCP Apps widget shares the dashboard's look, DOM builder and charts.
- Fallback texts for hosts that cannot show consent point at `npx agent-discover dashboard`.

### Fixed

- An empty env or header value no longer reads as `****` (written in the config).

## [3.4.0] - 2026-11-21

The /discover pane is redesigned for the Claude desktop app's native surface, and the terminal version is calmer.

### Added

- **Desktop layout**: a header of figure tiles (servers, enabled, tools, errors, to review), the tabs as native buttons with the open one primary, and, in a wide pane, the server list beside the open server instead of in its place. With nothing open the right side charts the tools and errors of each server.
- **Server detail in parts on desktop**: Overview (command or endpoint, source, health, calls, errors, sign-in), Tools (with a chart of the calls and failures per tool) and Config (env, header and secret names, never values, and the CLI command that sets a secret). The detail closes with the native close control.
- **Logs chart** on desktop: the recent calls per server, failures in red.
- **Widget glance**: a minimized pane on desktop shows servers enabled out of installed, tools, errors and what needs a look.
- **One-line server rows** in a terminal pane 90 columns or wider: the state and facts beside the name.

## [3.3.0] - 2026-11-13

The plugin is brought up to Claude Code 2.1.323's mod API, and the /discover pane gets a UX pass from a review in the real CLI.

### Added

- **Questions you can answer properly**: what you type in a question's field counts as you type it (Tab to Accept keeps it) and stays drawn; Accept waits until the required fields are set and says which; the box shows the time left before the server's question expires. The status entry and the band name who is asking, a new question is noticed within 5 seconds while the pane is closed, and the band's **Answer** opens the pane with the keyboard on the question's first field.
- **Keep disabled stops the reminders**: a quarantined server you keep disabled is no longer counted "to review" (status entry, band, toasts) until its tools change again.
- **Unhealthy servers say why**: a server whose process dies on start shows what it wrote to stderr (stack frames left out), whether the failure surfaced at the connect or at the first request.
- **This daemon refuses itself as an upstream**: installing agent-discover into itself (its registry entry, npm package or `/mcp` URL) is refused with a clear message, instead of a quarantine and release cycle that never ends.
- **Progress in the pane**: an action in flight and a view still loading draw a `Progress` element instead of `Loading…` text.
- **Plugin icon** and a `documentationUrl` (the user manual) in `plugin.json` for the plugin directory listing.
- **`agent-discover secret set <server> <KEY>`**: sets a server's secret from a terminal. It asks for the value without echo (Backspace edits, Ctrl+C stores nothing), or reads it with `--stdin`; `--from-config` moves a value written in the server's config into the store; `secret delete` removes one. It goes through the daemon (started when down, on `AGENT_DISCOVER_PORT`) and prints only the outcome. A key the server does not declare is refused (a typo would be stored and never reach the server) unless `--new`; deleting a secret that is not there says so and exits 1; an unknown command (`secrets set`) prints the usage and exits 2 instead of starting the stdio shim. Every command shown says `agent-discover@^3.3`: an older 3.x has no `secret` command. Also `POST /api/servers/:id/secrets/:key/from-config`, which also overwrites the freed pages and truncates the WAL, so the moved value leaves no copy in SQLite.

### Fixed

- The mod's tests type-check on Claude Code 2.1.323, where an `http.fetch` body may be binary (`{ base64 }`).
- **Accepting an install or an approval from an MCP client no longer counts as a decline.** The consent form had a required `confirm` boolean with no default; a client that sends untouched fields unset failed validation on a plain Accept and the install was recorded as declined. Accept is now the consent: the field starts set and only an explicit `false` declines. The pane likewise starts every question field at its schema default.
- **A package that is not published blocks its install plan** instead of showing an unknown check: anyone could publish that name later and have it run.
- **Enter twice on a server row never presses Enable, Disable or Approve unseen**: a detail opens loading (never with what it showed last time), the ring waits on Refresh, and a press on a control that consents or destroys within 0.4 s of the view changing is taken and said ("that press came as the view changed").
- **Typing is never cut, reordered or sent to the prompt**: text fields keep what is typed into them (the pane no longer draws each key back), and while you type a change of the view (a question arriving, a server approved elsewhere) waits, said in the status entry, and is drawn when you stop, leave the field or send it. The ring is never parked on Refresh while it is in a field. When the open server is quarantined meanwhile, the detail changes at once, the ring moves to a safe control, and what you typed is kept in its field.
- **One action at a time**: while an action runs, the other action buttons say so instead of starting a second one. An action the pane stops waiting for after 28 s says it is still running in the daemon, instead of a failure with a made-up health; an enable then tells its result when the daemon audits it, and a failed enable is audited.
- **Enter opened the server below the one under the ring** when Tab was pressed while `/discover` was still loading: the late landing moved the ring after the person did. A Tab, or a later press, now wins over a landing still on its way.
- **A Tab during a running action no longer leaves the ring on Enable** when the controls changed meanwhile (a question answered elsewhere): the ring is parked and landed again by key whenever it is not parked already, busy or not.
- **A health check answers within 5 s**, connect included, so a server that never answers is unhealthy with its reason instead of the pane's request giving up.
- **A number field in a question says when it holds text**, in place, and Accept waits until it is a number.
- **ctrl+x tab shows the ring** on the view's landing (or where it was) instead of on nothing.
- **A search refused by npm or PyPI names the host and status** instead of dumping the request URL.
- **Logs lists calls only** (a question's arrival is no call; `GET /api/logs?kind=`), and a failed call in Audit is marked `✗ failed`.
- **Control characters never blank the pane**: Claude Code refuses a whole pane when one drawn text holds an escape sequence, so a server, tool, registry or package description could make the pane (and a quarantine review) unusable. Every daemon answer is cleaned as it enters the pane: sequences are dropped whole, other control characters are drawn as `␛`, `␍` or `�`, and the quarantine diff shows escapes visibly. `cleanText` strips whole sequences the same way.
- **A press on a button the pane just redrew is never lost**: a tab, row, fold, back or Refresh press is carried out by its key; any other says "press it again".
- **The model is told the same enabled count as the status entry**: quarantined servers are no longer counted as enabled.
- **The hidden secret prompt** consumes arrow keys and other escape sequences whole instead of storing their leftovers, Ctrl+U clears the line, and a multi-line paste is refused rather than cut to its first line.

### Changed

- **The /discover pane no longer takes secret values.** Claude Code panes have no masked input yet: a value typed into a pane is drawn in clear while it is typed (for up to seconds per key), and when the field loses the keyboard the keys reach the Claude prompt. The pane now lists each config key with where its value comes from, Delete for a secret, Store as secret for a value written in the config, and for a missing secret, Replace or a new key the command that sets it (`npx -y agent-discover@^3.3 secret set <server> <KEY>`). An install plan with a required secret shows that command and installs the server disabled; enabling a server is refused while a declared secret is missing (`enable_server`, REST and the pane alike), and the key shows as stored with the next refresh.
- **Env var and header names are plain words** (`A-Z a-z 0-9 _`, and `- .` in headers): a name holding what a shell reads (`$`, backquotes, `;`, `|`, `&`, quotes) is refused when a server is added or changed, and blocks a registry install plan before consent, since the secret command shown with it is copied into a shell.
- **A change while you type waits for the pause, urgent or not**: when the open server is quarantined or uninstalled elsewhere mid-typing, the keys keep going into the field (a key typed outside one would reach the Claude prompt), and the change is drawn once typing pauses, saying whether what you typed was kept.
- **This daemon is refused as an upstream wherever a server is added or changed** (REST, `install_server`, the setup file, a plan): its package run by any command (`npx -y agent-discover@^3`, `npm:agent-discover`, inside `powershell -c "…"`), its own entry script, or a loopback URL on its port; nothing is stored.
- **`secret` takes `--port <n>`**, and every command the pane shows or copies carries it when the daemon is not on 3424 (no shell-specific env syntax); `--help` and `--version` work, a refused argument says why, header secrets match in any case, and a stdio server's key must be a valid env var name.
- **The ring never lands on, or is shifted onto, a control that consents or destroys** (Approve, Install, Enable/Disable, Uninstall, Delete, Accept): only the person's own Tab or arrow reaches them. Every drawing that changes the controls (a poll, a detail reloaded, a question, an action's result) parks the ring, lands it back by key when that control is still there and safe, else on a safe one, and says what changed ("! X was quarantined while open"). A server opens on Check health (on the way back when quarantined), and "Keep disabled" is audited as the declined approval it is.
- **The ring lands on the safe choice**: an Uninstall or a Delete of a secret asks first with the ring on **Keep it**; an install plan lands on ‹ Browse, so Enter twice installs nothing; saving a secret lands on its Replace, never on its Delete.
- **The ring stays put**: while you hold the pane's keys the server list keeps its order (new servers go to the end), so a poll never moves another server under the ring; a question appearing or going above the view leaves the ring on the control it was on; after answering, uninstalling, Keep disabled or a server removed elsewhere it lands on the list instead of on nothing.
- **Hotkeys are not offered while typing**: with the ring in a field the tab bar drops its `1:` to `4:` and the line under it says keys type into the field.
- **Failures are toasted** as well as shown in the status line, which a long view can scroll out of sight; a detail whose server was uninstalled elsewhere goes back to the list and says so.
- **The daemon-down view** shows `npx -y agent-discover@^3 daemon` (what a plugin user can run), Retry says when nothing answers yet, and the status entry reads "offline" instead of vanishing.
- **Layout**: Browse rows are the name alone on line 1 (cut to the pane), then version, source and description; long command paths wrap between folders; a tool unfolds to its parameters instead of raw JSON; the pane uses its full width; diff lines keep their `-`/`+` mark when they wrap; a server row leads with why it needs a look, so a narrow pane keeps it; a plan that cannot be installed is titled so.
- **Wording**: `disabled` instead of `installed`; "stored as a secret" whatever the secret backend; "Connects to" for remote servers; provenance checks in words; a plan's requirement is said once; an empty filtered audit says "No entries match the filter."; a toast names its server once.

## [3.2.0] - 2026-10-08

The Claude Code plugin is now skills plus one mod: no command hooks or scripts are left. This release also fixes a set of security and correctness findings from a full review.

### Added

- **Context block** (`prompt.context`): each conversation starts knowing which servers are enabled and that it should call `search_tools` before saying a capability is missing. This replaces the SessionStart command hook.
- **The pane, redesigned for the docked sidebar** (the fullscreen layout, about 45-70 columns), checked view by view in the real CLI:
  - a one-line tab bar with its keys (`1: Servers  2: Browse  3: Logs  4: Audit  r: Refresh`);
  - two-line rows (name and state, then tool count and description) instead of columns cut off at the edge;
  - labels beside values that wrap;
  - the theme's colors;
  - a quarantine card with the old and new definitions as `-`/`+` lines;
  - Browse with the count under the search and `▸` on what opens a plan;
  - the plan's checks with hanging indents and its buttons in one row;
  - failed calls in Logs with the error under them;
  - outcomes marked ✓ or ✗;
  - lines capped at 100 columns on wide panes.
- **The focus ring lands where the next step is**: on the first server, on Approve or Enable in a detail, in the search field (or on the first result after a search), on a missing install secret and then on Install and enable, and back on the row a detail was opened from.
- **The status entry and the context block**: the status entry reads `MCP 2/4 · 1 to review`. The audit action filter is a picker over every action, call rows show their duration, and the page reads `21-40 of 312`. npm and PyPI installs show as installed in Browse.
- **The attention band stays hidden while the pane is open.**
- **Sampling is audited** (`sampling` audit action).
- **The install consent shows the values of env vars that change what code runs** (`NODE_OPTIONS`, `PATH`, `PYTHONPATH`, `LD_PRELOAD`, ...). Other env values stay hidden.

### Changed

- **Removed** `plugin/scripts` (`session-start.mjs`, `statusline.mjs` for builds before function hooks) and `scripts/setup.js`, which wrote a duplicate 1.x entry into `~/.claude.json`.
- **Stdio servers no longer inherit the daemon's environment.** They start with their own env and secrets plus the MCP SDK's safe defaults (`PATH`, `HOME`/`USERPROFILE`, `TEMP`, ...), so tokens in the shell that started the daemon stay out of third-party servers. A server that relied on an inherited variable needs it in its env.
- **Sampling** is enabled only by `AGENT_DISCOVER_OPENAI_API_KEY`. A plain `OPENAI_API_KEY` in the daemon's environment no longer lets upstream servers spend it. Requests send `max_completion_tokens` and no default temperature, which reasoning models reject.
- **Browser pages are refused**: the daemon refuses every request that carries an `Origin` (loopback included) and sends no CORS headers, so no web page can read `/api/*`.
- **The call log keeps no tool arguments and no successful output**; `GET /api/logs` shows a failed call's error text only.
- **Only full semver (npm) or a PEP 440 release (PyPI) counts as a pinned version**. `1.2.x` and dist-tags no longer do.
- **`install_server` refuses `env`/`headers` for registry, npm and PyPI installs** instead of dropping them; the person sets those secrets in `/discover`.

### Fixed

- **Windows keychain**: values over 1280 characters (OAuth tokens and metadata) failed to store, which broke sign-in. Moving such a secret into the keychain on startup could keep the daemon from starting. Long values now span numbered entries.
- **`call_tool` reached tools of an indexed server that were never indexed or approved.**
- **A re-index no longer closes a connection** that another in-flight call is using.
- **Disconnecting during a pending connect** no longer keeps a client with the old config.
- **An upstream question went to the wrong host** while several calls were in flight; it now goes to the pane's queue.
- **The shim reconnects once** when several requests fail against a restarted daemon, instead of failing some with -32603.
- **Uninstall now invalidates the search index**, so removed servers' tools no longer skew rankings.
- **`install_server` reported a different package as already installed** when two packages derive the same local name (`@a/mcp`, `@b/mcp`).
- **Publisher text with newlines could forge lines in the install consent**; widget links with a non-http(s) scheme could still be opened.
- **Required secret env vars from a registry now show as missing** and are not passed empty.
- **A failed npm or PyPI version lookup no longer fails the whole install plan.**
- **A malformed URL escape returned 500 instead of 400.**
- **Older audit pages**: Older showed under a filter when nothing older matched.
- **Times with a UTC offset were not drawn in local time.**
- **A server command under a path with spaces was reported as missing from PATH.**

## [3.1.0] - 2026-10-06

The `/discover` pane, tested in the real Claude Code CLI and reworked where that showed gaps.

### Added

- **Server detail** opens with what matters on screen: the pane asks for 40 rows inline (it took a third of the terminal, so the tools and secrets sat below the fold), an enabled server is health-checked when its detail opens, a Usage line totals calls, failures and average latency, and each tool shows its description's first line and its calls, unfolding to the full description and input schema.
- **Configuration and secrets**: every env var and header key with where its value comes from (keychain secret, a value in the config, or missing), with Set secret, Replace and Delete. Secrets, here and in the install plan, are typed into masked fields drawn as dots; a new secret asks for its key first.
- **The quarantine diff shows a changed description** as the approved text and the new one.
- **A key hint** under the tabs (Tab / shift+Tab, Enter, arrows, Esc; or ctrl+x tab while the pane does not hold the keys). Servers, logs and audit entries line up in columns.
- `npm run e2e:claude`: an end-to-end suite that drives `claude` in a pseudo-terminal against a scratch daemon and plugin copy, asserts every view at 80, 120 and 160 columns and renders screenshots (see CONTRIBUTING.md).

### Fixed

- A remote server with a static `Authorization` header showed "Sign-in: unknown" and a Sign in button. Sign-in now shows only once the server asked for OAuth (`required`) or is signed in.
- Times in the pane were the daemon's UTC drawn as if local; they are local now.
- After an install the new server's detail opened without its data until the next poll.
- `GET /api/servers` and `GET /api/servers/:id` returned header values (a static bearer token) in clear; they are masked like env values, and a masked value sent back to `PUT` keeps the stored one.

## [3.0.0] - 2026-10-05

agent-discover's UI moves into the hosts: the full management UI is the Claude Code `/discover` pane, Claude Desktop, claude.ai and VS Code render the MCP Apps widget, and every other host (OpenCode, Cursor, Codex, ...) uses the MCP tools and their markdown results. The localhost web dashboard is gone.

### Breaking changes

- **The web dashboard is removed**: no pages on `http://127.0.0.1:3424`, no WebSocket `/ws`, no tool tester, presets or transient (ad-hoc) servers. Removed REST routes: static files and the SPA fallback, `POST /api/servers/:id/call` (use the `call_tool` MCP tool), the tester routes `/api/servers/:id/info|tools|resources|resource-templates|resource/read|resource/subscribe|resource/unsubscribe|prompts|prompt/get|ping|logging-level|export`, `/api/transient*`, `/api/presets*`, `/api/prereqs`, `POST /api/sync`, `DELETE /api/logs`, `/api/logs/notifications`, `/api/logs/progress`, `/api/roots`. The REST core the pane uses stays (servers, secrets, trust and approve, audit, logs, metrics, browse, install plan and install, registry sync, OAuth, elicitations).
- **agent-desk support is removed**: `agent-desk-plugin.json` is gone and the request guard no longer admits `Origin: file://`.
- **`GET /api/token` answers only requests without an `Origin`.** The daemon serves no pages, so no browser origin needs it.
- **Tool results carry no dashboard links** (`_meta["agent-discover/dashboard"]`, `/#/servers/...` URLs, "Dashboard ↗" in the widget). Where a step needs a person and the host cannot elicit, the text points at `/discover` in Claude Code or the operator opt-in `AGENT_DISCOVER_ALLOW_UNCONFIRMED_INSTALL=1`.
- **The shim's daemon log and spawn lock moved** from the system temp directory (`agent-discover-<port>.log` / `.lock`) to the data directory, beside the database (`daemon-<port>.log` / `.lock`).
- **Schema 11** drops the dashboard's `test_presets` table.
- Host configs and the plugin use `agent-discover@^3`. Dependencies `ws` and `morphdom` are gone.

### Added

- **The `/discover` pane in Claude Code** (plugin, Claude Code 2.1.289+), the full management UI: Servers with their state; a detail view per server (command or URL, tags, source, registry name and status, package and version, env and header key names, a secrets editor whose values are never shown or kept, tools with input schemas and per-tool metrics, health check and error reset, the quarantine diff with Approve and Keep disabled, OAuth sign-in with the authorization URL as a link, Enable, Disable, Re-index and Uninstall with a confirm step); Browse with search, registry sync and the install plan (exact command or URL, provenance, warnings, required keys with secret inputs) that installs on confirm; Logs; a paged, filterable Audit log; upstream questions (elicitations) answered in place. `/discover <query>` opens Browse with results. Toasts now also announce upstream questions.
- `GET /api/servers` and `GET /api/servers/:id` report `missing_secrets` (declared headers with no value and no stored secret).

### Fixed

- **`/discover` printed the status but showed no pane** in an interactive Claude Code session. The pane was opened with dialog manners (`focus` + `closeOnEscape`), which closes it on the first Escape at an idle prompt; it now opens as a plain sidebar, and `/discover` prints `pane not shown: <reason>` whenever Claude Code does not place it. A regression test draws the pane with real data on the terminal, desktop, VS Code and mobile surfaces, docked and inline.
- **Test runs no longer leave temp directories and daemon logs behind**: scratch directories are created only when a suite runs (not when a skipped suite is collected), spawned daemons are killed with their upstream children so their directories can be removed, and the shim's log and lock now live beside the database.

## [2.0.0] - 2026-10-05

agent-discover 2.0 is a rewrite around one shared daemon. The pitch changed with it: hosts now ship their own tool search, so the point is no longer to save prompt tokens. It is to find, install (with consent and provenance) and enable or disable servers that are not installed yet, in the middle of a session, on any MCP host, while feeding the host's native tool search, and to guard what gets installed.

### Breaking changes

- **The `registry` action tool is gone.** It is replaced by eight tools: `search_servers`, `install_server`, `enable_server`, `disable_server`, `server_status`, `search_tools`, `get_tool`, `call_tool`. The old actions map as: `browse` to `search_servers`, `install` to `install_server`, `activate` / `deactivate` to `enable_server` / `disable_server`, `status` to `server_status`, `find_tool` / `find_tools` to `search_tools`, `get_schema` to `get_tool`, `proxy_call` to `call_tool`. `list` is covered by `search_servers` and `server_status`. There is no MCP `uninstall` tool; use the dashboard or `DELETE /api/servers/:id`. `find_tool` no longer auto-activates anything, and the `did_you_mean` error hint is removed.
- **Default bin is the stdio shim.** `agent-discover` now starts (or finds) the shared daemon and relays stdio to its `/mcp` endpoint. `agent-discover daemon` runs the daemon itself. The 1.x per-process proxy with leader election and `dist/server.js` is gone. Host configs keep working but should use `agent-discover@^2`.
- **REST renames and removals.** `/health` is `/api/health`. `/activate` and `/deactivate` are `/enable` and `/disable`. `/preinstall` and `/api/npm-check` are removed (use `POST /api/install`). Servers carry `url` and `headers` fields (remote URLs no longer live in `homepage`), and `active` is now `enabled`. `GET /api/browse` returns `{servers, registry, errors}` with structured `packages` and `remotes`.
- **Every state-changing REST call needs `X-Agent-Discover-Token`** (`GET /api/token`). Without it the response is 403 `TOKEN_REQUIRED`. Scripts that POST, PUT, PATCH or DELETE must fetch the token first.
- **Setup file:** the key `auto_activate` is renamed `enabled`. An entry that still uses `auto_activate` is reported as an error.
- **Data directory moved.** The database and the file secret store now live in the per-user data directory: `AGENT_DISCOVER_DATA_DIR`, else `%LOCALAPPDATA%\agent-discover` (Windows), `~/Library/Application Support/agent-discover` (macOS), `$XDG_DATA_HOME/agent-discover` or `~/.local/share/agent-discover` (Linux). `AGENT_DISCOVER_DB` still overrides the DB file. A 1.x `~/.claude/agent-discover.db` (with `-wal`, `-shm`, `agent-discover-secrets.json` and `.key`) is moved there once on first start, only into the default directory. The daemon refuses to start while another process (a running 1.x) still holds the old database open.
- **Database auto-migrates** from the 1.4 schema to schema 10 on first start.
- **Secrets move to the OS keychain** (or an AES-256-GCM file when no keychain is available). Plaintext secrets from 1.x are moved on first start and wiped from SQLite.
- **Dependencies:** the MCP SDK moved from `@modelcontextprotocol/sdk` 1.x to the v2 packages (`@modelcontextprotocol/server|client|node|core`), and the `agent-common` dependency is removed.
- **Removed:** `AGENT_DISCOVER_ALLOW_REMOTE_TEST` (the tester is loopback-only like everything else), the 1.x VERB_SYNONYMS / singularize ranking, and the `smithery` source (existing rows become `registry`).

### Added

- **One daemon, every host.** `agent-discover daemon` serves the dashboard, REST, WebSocket and MCP Streamable HTTP at `/mcp` on `127.0.0.1:3424`. `/mcp` speaks 2026-07-28 (stateless) and 2025-06-18 / 2025-11-25 (sessionful) on one URL. The shim finds or starts the daemon (health probe, lockfile, detached spawn, replay of the cached handshake after a daemon restart). The daemon exits after `AGENT_DISCOVER_IDLE_MS` (30 minutes) with no MCP streams and no dashboard clients; 2025 sessions with no open stream are closed after `AGENT_DISCOVER_SESSION_IDLE_MS`.
- **Native and proxy modes** (`AGENT_DISCOVER_MODE`). In `native` (default) enabled servers' tools are listed as `<server>__<tool>` with the upstream schema and annotations verbatim, and every enable, disable, uninstall or re-index sends `notifications/tools/list_changed`, so a host's native tool search keeps working. In `proxy` only the meta tools are listed.
- **Prompts** `discover`, `install` and `status`.
- **Install with consent and provenance.** `install_server` elicits confirmation showing the exact command or URL, env and header names, pinned version and provenance checks (registry namespace, npm `mcpName`, PyPI, OCI label). The confirmation is bound to a hash of the config. Clients that cannot elicit get `consent_required`; `AGENT_DISCOVER_ALLOW_UNCONFIRMED_INSTALL=1` is the operator opt-out.
- **Official MCP Registry mirror** (v0.1 API) with incremental `updated_since` sync, `deprecated` / `deleted` status handling, exact-name installs and version pinning. `GET /api/install/plan`, `POST /api/install`, `GET /api/registry`, `POST /api/registry/sync`. npm and PyPI federation is kept.
- **Indexing independent of enablement.** Installing probes the server once, stores its tools with hashes and disconnects. Search covers every installed server; disabling never clears the index.
- **Trust layer.** Tool pinning with quarantine and re-approval (`GET /api/servers/:id/trust`, `POST /api/servers/:id/approve`, readable diff in the `enable_server` prompt); description hygiene (stripped control characters, length caps, six injection heuristics that flag); append-only audit log (`GET /api/audit`); opt-in OpenTelemetry spans and metrics with trace-context propagation; REST token and keychain secrets as above.
- **OAuth 2.1 for remote servers**: discovery, PKCE, refresh, issuer check, dynamic client registration or an operator-hosted client metadata document, loopback callback, URL-mode sign-in elicitation. `GET|POST /api/servers/:id/auth`.
- **Better retrieval.** Fielded FTS5 index (Porter stemming, name / description / argument names), symmetric query and document tokenization, typo repair, server routing, usage prior, query-vector cache and an opt-in local embedding model (`multilingual-e5-small`). On the retrieval bench (50 real servers, 1674 tools, 468 queries, held-out test split) R@10 is .661 zero-config versus .618 for plain BM25 and .642 for 1.x, and .722 with the opt-in embeddings. LLM description enrichment reached .922 offline but is bench-only, not shipped, and an upper bound because the queries were LLM-written too. See `bench/retrieval/README.md`. CI runs `npm run bench:retrieval -- --check`.
- **MCP Apps widget** `ui://agent-discover/app.html` for search results, server cards, install consent and a tool tester. It renders in Claude Desktop, claude.ai and VS Code. Claude Code does not render MCP Apps yet and gets the markdown text. Tools have annotations, titles, output schemas and structured content.
- **Claude Code plugin** (`plugin/`): the stdio shim as MCP server, `find` / `install` / `dashboard` skills, a SessionStart hook, a status line script, and a native UI for Claude Code 2.1.289+: the `/discover` panel, an `MCP n/m` status entry, toasts and an attention band.
- **Upstream handling.** stdio upstreams are probed in place (one spawn) with a legacy fallback; upstream `input_required` and 2025 `elicitation/create` are relayed to the client; connections are pooled with reconnect backoff and idle disconnect; health is a real ping or `server/discover`.
- New endpoints: `/api/token`, `/api/servers/:id/index`, `/trust`, `/approve`, `/auth`, `/api/audit`, `/api/install`, `/api/install/plan`, `/api/registry`, `/api/registry/sync`, `/oauth/callback`. New environment variables: `AGENT_DISCOVER_MODE`, `AGENT_DISCOVER_IDLE_MS`, `AGENT_DISCOVER_CONN_IDLE_MS`, `AGENT_DISCOVER_SESSION_IDLE_MS`, `AGENT_DISCOVER_REGISTRY_URL`, `AGENT_DISCOVER_OAUTH_CLIENT_METADATA_URL`, `AGENT_DISCOVER_ALLOW_UNCONFIRMED_INSTALL`, `AGENT_DISCOVER_SECRETS`, `AGENT_DISCOVER_MAX_TOOL_DESCRIPTION`, `AGENT_DISCOVER_MAX_SERVER_DESCRIPTION`, `AGENT_DISCOVER_AUDIT_ARGS`, `AGENT_DISCOVER_AUDIT_MAX_ROWS`, `AGENT_DISCOVER_OTEL`.

### Changed

- The "every MCP client needs a session restart to see a new server" framing is gone from the README and bench docs. Hosts now support `list_changed`. What is still true is that adding a new server to a host means editing its config and restarting; agent-discover avoids that.
- The dashboard installs through `POST /api/install` and sends the REST token.
- Documentation rewritten for 2.0 (README, USER-MANUAL, SETUP, ARCHITECTURE, API, SECURITY, DASHBOARD, CONTRIBUTING, CLAUDE.md, bench READMEs).

### Not in 2.0

- Sandboxing upstream stdio servers (Docker, sandbox-runtime). Servers run with your user's privileges.
- Dashboard views for quarantine review, the audit log and OAuth sign-in. They exist over REST and, for quarantine, through `enable_server`.

## [1.4.0] - 2026-04-19

### Added

- **MCP Inspector-grade Test panel in the dashboard.** Every active server grows a new **Test** section on its card with seven subtabs — Tools, Info, Resources, Prompts, Events, Export, Diagnostics — covering the same debugging surface the upstream `@modelcontextprotocol/inspector` exposes, without launching a second process or second port.
  - **Tools**: schema-driven form renderer (string/number/integer/boolean/enum/array/object + `oneOf`/`anyOf` raw-JSON fallback, format-aware inputs for `date`/`date-time`/`email`/`uri`), three result modes (Pretty / Raw JSON / cURL), latency pill, success/fail badge, "save as preset" + preset dropdown backed by `localStorage`.
  - **Info**: server name, version, instructions (rendered as markdown), advertised capabilities dump.
  - **Resources**: paginated list (Load more cursor), Read / Subscribe / Unsubscribe buttons, live refresh via WS `resources/updated` notifications.
  - **Prompts**: paginated list, argument form, rendered message chain (user/assistant roles, markdown body).
  - **Events**: live stream of server-sent `notifications/*` and `notifications/progress` scoped to the selected server.
  - **Export**: segmented toggle between `mcp.json` (generic MCP client shape — Claude Desktop, Claude Code, Cursor, Windsurf all consume this) and `agent-discover` (declarative setup-file format). Auto-rendered JSON + one-click Copy.
  - **Diagnostics**: `ping` round-trip, `logging/setLevel`.
- **Pop-out drawer → dedicated browser window.** Each Test drawer has a pop-out button that calls `window.open('/tester/:id', ...)`, spawning a real OS window (resizable, movable, second-monitor-capable) with its own WS connection. Matches Chrome DevTools undock / upstream Inspector UX — no in-page modals. New route `GET /tester/:id` (and `/tester/transient/:handle`) serves a minimal HTML shell that mounts only the tester UI.
- **Transient (ad-hoc) servers.** New `Test ad-hoc` button in the Servers header spins up a throwaway MCP server by pasted command/args/env (or URL). The child is never written to the registry, gets a 15-minute TTL, auto-disconnects on release, and its tools are invisible to the host MCP catalog — matching Inspector's "test without installing" flow.
- **14 new REST endpoints** under `/api/servers/:id/*` and `/api/transient/:handle/*`: `info`, `tools` (live), `resources`, `resource-templates`, `resource/read`, `resource/subscribe`, `resource/unsubscribe`, `prompts`, `prompt/get`, `ping`, `logging-level`, `export`, plus `POST /api/transient`, `DELETE /api/transient/:handle`, `GET /api/roots`, `GET /api/logs/notifications`, `GET /api/logs/progress`.
- **New WebSocket message types.** `notification` and `progress` are broadcast alongside the existing `log_entry` stream so the tester can render events in real time.
- **Roots capability.** agent-discover now advertises `roots/listChanged` toward every child server; the list is configurable via `AGENT_DISCOVER_ROOTS=file:///path1,file:///path2`.
- **Elicitation capability.** agent-discover advertises the `elicitation` client capability at activation time so servers that need user-confirmation round-trips are no longer blocked (UI plumbing is v1.5 scope).
- **`LogKind` taxonomy.** `LogService` entries are now tagged as `call | ping | resource-read | prompt-get | notification | progress | elicitation | sampling` and can be listed / counted per-kind.
- **Elicitation UI (`elicitation/create`)** — when a transient (ad-hoc) MCP server issues an elicitation request from inside a tool call, agent-discover surfaces it as a modal in the dashboard with a schema-driven form (`requestedSchema` rendered via the existing `schema-form.js`). User picks **Accept** / **Decline** / **Cancel**; the tool call resumes with the response. 2-minute server-side timeout auto-cancels stale requests. New REST endpoints: `GET /api/elicitations`, `POST /api/elicitations/:id/respond`. New WS message type: `elicitation_request`.
- **Sampling (`sampling/createMessage`) — OpenAI-backed.** Transient servers that call back into an LLM via MCP sampling are routed to OpenAI Chat Completions using `AGENT_DISCOVER_OPENAI_API_KEY` (falls back to `OPENAI_API_KEY`). Model controlled by `AGENT_DISCOVER_SAMPLING_MODEL` (default `gpt-5-mini`), base URL overridable via `AGENT_DISCOVER_OPENAI_BASE_URL`. Every sampling round-trip logged with `kind: "sampling"`. Without a key, the handler declines cleanly so the server can surface the error. `sampling: {}` capability is advertised only on interactive (transient) connections.
- **Interactive-vs-proxy boundary** — `activate()` threads an `interactive` flag through `ActiveServer`. Elicitation + sampling handlers are registered **only** on `interactive` connections (today: transient only). Registered-active servers stay non-interactive to avoid hijacking the host agent's conversation (documented tradeoff).
- **SQLite-backed presets (schema V6).** New table `test_presets` persists Test-panel tool/prompt presets cross-browser. REST: `GET /api/presets`, `POST /api/presets`, `DELETE /api/presets/:id`. `tester.js` reads/writes via REST. One-shot migration of legacy `localStorage` presets happens on first load after upgrade.

### Security

- **Tester API is localhost-only by default.** The 14 new tester endpoints reject non-loopback request origins with 403. Override with `AGENT_DISCOVER_ALLOW_REMOTE_TEST=1` plus a visible warning.
- **DNS-rebinding protection.** Origin header is validated on all POST/PUT/DELETE tester requests.
- **Transient command allowlist.** The `command` field passed to `/api/transient` is rejected if it contains unsafe characters. `env` values with CR/LF are stripped to prevent header injection.

### Internal

- `McpProxy` grows methods for `getServerInfo`, `listToolsLive`, `listResources`, `listResourceTemplates`, `readResource`, `subscribeResource`, `unsubscribeResource`, `listPrompts`, `getPrompt`, `ping`, `setLoggingLevel`, `exportConfig`, plus `activateTransient` / `releaseTransient` / `resolveTransient` and a pluggable `setRootsProvider`.
- 20 new tests across `tests/proxy-tester.test.ts`, `tests/rest-tester.test.ts`, `tests/log-kinds.test.ts`.
- New UI modules: `src/ui/schema-form.js`, `src/ui/markdown.js`, `src/ui/tester.js`. Zero new npm dependencies.

## [1.3.9] - 2026-04-15

### Changed

- **Bench README rewritten to reflect reproducible current-state numbers.** Headline replaced with the scaling-of-first-turn-tokens table at N ∈ {10, 100, 1000, 3000} on OpenCode + gpt-5-mini: discover flat at ~20.8k, eager linear (20.9k → 32.4k → 160.9k → context overflow at N=3000). Adversarial CRUD pack now shows both arms at 100% accuracy; discover slightly more expensive on end-to-end multi-turn cost ($0.086 vs $0.068) due to `find_tool` output accumulation in conversation history. Added an explicit multi-turn cost caveat section.
- **Top-level README elevates the no-session-restart differentiator.** Prominent callout directly under the intro noting that every MCP client today — including Claude Code — requires a full restart to pick up a newly registered MCP server, and agent-discover is the only path to register a new server and have it become discoverable in the same session.

## [1.3.2] - 2026-04-12

### Changed

- **Time picker redesigned** — replaced native `datetime-local` inputs in the filter bar with a popover dropdown. Default view shows preset time ranges (Last 15 min, 1h, 6h, 24h, 7d, 30d, All time). "Custom range" section at the bottom opens labeled From/To datetime pickers inside the popover. The button label updates to show the selected range (e.g. "Last 1 hour" or "2026-04-12 10:00 – 14:00").
- **Filter bar layout** — search bar is now full-width on its own row with descriptive placeholder. Server, status, and time picker sit on the second row. Title + Clear All on top row.
- **Hash-based tab routing** — active tab is persisted in the URL hash (`#servers`, `#browse`, `#logs`). Refreshing the page restores the last-viewed tab.

## [1.3.1] - 2026-04-12

### Added

- **Log search** — text input in the Logs tab filter bar. Searches across server name, tool name, args JSON, and response text (case-insensitive substring match).
- **Log time range filter** — "From" and "To" datetime-local pickers to narrow logs to a specific window.

### Changed

- **Log timestamps now include date** — format changed from `HH:MM:SS` to `YYYY-MM-DD HH:MM:SS` so entries from different days are distinguishable.

## [1.3.0] - 2026-04-12

### Added

- **Add Server form** in the Servers tab. Collapsible panel with Name, Transport (Local stdio / Remote URL), Command+Args or URL fields, Description, Env vars, and Tags. Submits via `POST /api/servers`.
- **Logs tab** — third dashboard tab showing a real-time call log of all proxied MCP tool calls. Click any row to expand full-width Args and Response panels below. Filter by server or success/fail status. "Clear All" button to wipe the log. Badge in sidebar shows entry count.
- **`LogService`** (`src/domain/log.ts`) — in-memory ring buffer (500 entries, configurable via `AGENT_DISCOVER_LOG_RETENTION_DAYS`, default 30 days auto-prune). New log entries are broadcast to all connected WS clients as `log_entry` messages for real-time streaming.
- **`POST /api/servers/:id/call`** — REST proxy endpoint to call a tool on an active server without going through MCP stdio. Used by the dashboard for testing and generates log entries.
- **`POST /api/servers/:id/reset-errors`** — resets a server's error count to 0.
- **`GET /api/logs`** — returns log entries with pagination (`limit`, `offset`).
- **`DELETE /api/logs`** — clears all log entries.
- **Clear errors button** on server cards when error count > 0.
- **Error count auto-reset** on successful health probe — `HealthService.checkServer()` now sets `error_count = 0` in the healthy branch.

### Changed

- **Logs expand layout** — Args and Response render as stacked full-width panels below the clicked row instead of inline `<details>` elements in table cells.
- **Styled scrollbars** throughout the Logs tab (thin, themed via `--scrollbar-thumb` CSS variable).

## [1.2.5] - 2026-04-12

### Fixed

- **Multi-process hydrate no longer corrupts `servers.active`.** The per-process `McpProxy.activeServers` map used to be rebuilt on every context creation, so every fresh stdio child (one per connected MCP client) raced to spawn a duplicate child for the same server, and whichever lost the race flipped `active = 0` via `setActive(name, false)` in the `catch` branch of the hydrate IIFE. Real symptom: a server that `registry.activate` had just successfully activated would appear as "Inactive" in the dashboard seconds later, even though the stdio child that ran the activate still had a live bridge. Fix: extracted the hydrate logic into an exported `hydrateActiveServers(ctx)` function, removed the auto-invocation from `createContext`, and only call it from `src/index.ts` after `startDashboard` binds successfully — so only the primary process (the one that owns port 3424) rebuilds the map. Secondary stdio children leave the DB flag alone. Hydrate failures in the primary process are now informational log lines only — they never flip `active = 0`, because a failed hydrate is often a transient spawn race and we should not punish the DB state that the REST + WS dashboard depends on.
- **`HEALTH_CHECK_TIMEOUT_MS` raised from 5 s to 60 s** (`src/domain/health.ts`). When a health probe arrives for a server that is not currently in the local process's proxy map, the health service runs a full activate / deactivate cycle — which for an `npx -y mcp-remote …` wrapper involves npm cold-start, package download, HTTP handshake with the remote, and `tools/list`. 5 s was never enough; every cold probe returned `{status:"unhealthy", latency_ms:5141, error:"Health check timed out"}` and the dashboard surfaced the server as Unhealthy even when a plain `proxy_call` round-tripped fine. 60 s matches `ACTIVATE_TIMEOUT_MS` in `src/domain/proxy.ts`.
- **Hydrate is idempotent.** The new `hydrateActiveServers` skips any server where `proxy.isActive(name)` is already true, so calling it twice in the same process (e.g. future use of `hydrateActiveServers` as an imperative refresh) never throws `"Server already active"`.

### Added

- **`tests/domain/hydrate.test.ts`** — unit coverage for `hydrateActiveServers`: empty-DB no-op, does not flip `active = 0` when `proxy.activate` throws, skips already-active servers, and happy-path restores an entry into the in-memory proxy map.

## [1.2.4] - 2026-04-11

### Fixed

- **`src/ui/app.js`** `initTheme()`: added a null-guard before attaching the click handler on `#theme-toggle`. The element is absent when agent-discover's UI is mounted as an embedded plugin inside agent-desk's shadow DOM (the host drives theming), and the unguarded `toggle.addEventListener` was throwing `TypeError: Cannot read properties of null` during plugin init. That crash cascaded into (a) the Discover view rendering completely blank in agent-desk, and (b) every view switch firing a renderer pageerror. The sibling `updateThemeIcon` helper already had the guard; `initTheme` just forgot. One-line fix: `if (!toggle) return;` before the listener wiring.

## [1.2.3] - 2026-04-09

### Documentation

- **README.md**: bumped test count to 179, added the new badge for 11 registry actions, rewrote the "MCP Tools" section to document `find_tool` / `find_tools` / `get_schema` / `proxy_call` with the auto_activate guidance, expanded the Features list to lead with single-call discovery + pluggable embeddings + indirect invocation, added the embeddings env-var section, linked the bench README headline result.
- **CHANGELOG.md**: backfilled v1.1.3 / v1.1.4 / v1.2.0 / v1.2.1 / v1.2.2 entries.
- **docs/API.md**: documented all 4 new registry actions with parameters and example payloads + responses, added the no-match threshold semantics for `find_tool`.
- **docs/ARCHITECTURE.md**: added the embeddings provider layer to the layered diagram, documented the `src/embeddings/` subsystem (none/local/openai), the hybrid retrieval pipeline, the `0.25` no-match threshold, the migration to schema V5, and the new `embedding` / `embedding_model` columns on `server_tools`.
- **docs/USER-MANUAL.md**: new sections for `registry_find_tool` / `registry_find_tools` / `registry_get_schema` / `registry_proxy_call` with usage examples, added the embeddings env-var table to the configuration section.
- **docs/SETUP.md**: added the embeddings env-var table with full enable/disable walkthrough for both local and openai providers.

## [1.2.2] - 2026-04-09

### Fixed

- **`find_tool` / `find_tools` no-match detection.** Hybrid retrieval (introduced in 1.2.0) returned at least one match for every query because cosine similarity is non-zero for every embedded tool, so the existing `matches.length === 0` guard never fired and a query like `"totally nonexistent xyzzy"` would surface a low-confidence garbage tool. Both actions now apply a `MIN_SCORE_THRESHOLD = 0.25` to the top result and return `{ found: false, top_score, hint }` when nothing crosses it. Real queries (typical scores > 0.4) are unaffected; garbage matches (~0.1) are now correctly rejected. Caught by the v1.2.x E2E test pass.

## [1.2.1] - 2026-04-09

### Added

- **Pluggable embedding providers (`src/embeddings/`).** Multi-provider subsystem mirroring agent-knowledge's pattern, with semantic search opt-in via `AGENT_DISCOVER_EMBEDDING_PROVIDER` (default `none` so existing installs without an embedding key keep working with BM25-only ranking). Providers shipped:
  - `none` — `NoopEmbeddingProvider`, returned by default. Reports unavailable so callers transparently fall back to BM25.
  - `openai` — `OpenAIEmbeddingProvider`, `text-embedding-3-small` (1536 dims), native `fetch`, batched 256 inputs per request.
  - `local` — `LocalEmbeddingProvider`, `Xenova/all-MiniLM-L6-v2` (384 dims) via `@huggingface/transformers` (optional peer dep, dynamically imported via indirect string so the package isn't required at compile time). q8 quantized, configurable `AGENT_DISCOVER_EMBEDDING_THREADS` and `AGENT_DISCOVER_EMBEDDING_IDLE_TIMEOUT`.
- **Provider factory** (`src/embeddings/factory.ts`) caches the resolved provider, falls back to `NoopEmbeddingProvider` on any unavailable / API-key-missing / model-load-failure case so the registry never crashes on a misconfiguration.
- **Shared math + encoding helpers** (`cosineSimilarity`, `encodeEmbedding` / `decodeEmbedding`) exported from `src/embeddings/index.ts`.

### Changed

- `RegistryService` constructor no longer eagerly creates the embedding provider — it's lazily resolved via `getEmbeddings()` so the factory's dynamic imports only run when somebody actually saves or searches tools.
- `saveToolsWithEmbeddings()` returns `{ embedded, skipped, provider }` and tolerates per-tool null embeddings cleanly.
- `searchToolsHybrid()` awaits the provider, falls back to plain `searchTools()` when `provider.name === 'none'` or the query embedding fails.

## [1.2.0] - 2026-04-09

### Added

- **`find_tool` registry action — single-call tool discovery.** Hybrid BM25 + semantic ranking returns the top match with a confidence label (`high` / `medium` / `low` derived from the score gap to the runner-up), compact `required_args`, and 4 ranked alternatives in `other_matches`. Auto-activates the owning child server so the agent can call the proxied tool immediately on the next turn. Replaces the old multi-call `search → list → activate` flow that took ~16 round-trips per task in the bench baseline.
- **`find_tools` registry action — batch variant.** Pass `intents: ["intent1", "intent2", …]` to discover N tools in one round-trip for multi-step tasks.
- **`get_schema` registry action.** Returns the full `input_schema` for a tool already discovered via `find_tool`. Use only when the compact `required_args` summary isn't enough (conditional / polymorphic args). Compact-first delivery cuts `find_tool` result tokens 5–10× on heavy registries.
- **`proxy_call` registry action.** Invokes a discovered tool **through** agent-discover without exposing it to the host catalog. Combined with `find_tool({auto_activate: false})`, this keeps the host MCP catalog at exactly 5 agent-discover actions regardless of how many tools the registered child servers actually expose — critical at large catalog sizes where firing `notifications/tools/list_changed` would flood the host with thousands of schemas.
- **`did_you_mean` recovery on tool errors.** When a proxied tool call fails (validation error, missing args, runtime error), the proxy intercepts the response, runs a BM25 search by the failed tool name, and attaches a `did_you_mean` array of similarly-named alternatives. Lets the agent recover from a wrong-tool selection in one extra turn instead of giving up or re-running discovery.
- **FTS5 + BM25 ranking on `server_tools`** (migration v4). Adds a `server_tools_fts` virtual table with name × 4 / description × 1 column weighting, plus a query preprocessor that expands verb synonyms (`fetch → get`, `cancel → delete`, etc.) and singularizes plurals (`subscriptions → subscription`).
- **Embedding columns on `server_tools`** (migration v5). `embedding` (TEXT, base64-encoded float32) and `embedding_model` columns for semantic search. Embeddings are optional; tools without one fall back to BM25 ranking only.
- **Hybrid retrieval (`searchToolsHybrid`).** Brute-force cosine similarity over the entire embedded catalog + BM25 candidate union, scored 70% semantic / 30% lexical. Closes the natural-language gap that pure BM25 misses (e.g. "billing arrangement" → "subscription").
- **Bench harness** under `bench/` comparing eager tool loading vs deferred discovery. Real Claude Code (`bench/drivers/cli.ts`) and OpenCode (`bench/drivers/opencode.ts`) drivers, isolated bench DB, scoring with `success` / `choice_accuracy` / `distractor_call_rate` / `refusal_rate` metrics, and a standalone `bench/rescore.ts` that re-applies the current scoring logic to captured event streams without spending fresh API tokens. Headline reproducible result on OpenCode + gpt-5-mini: discover's first-turn input tokens are flat at ~20.8k across N ∈ {10, 100, 1000, 3000}; eager's grow linearly (20.9k → 32.4k → 160.9k → context overflow at N=3000, where eager can no longer complete the task). Full write-up in `bench/README.md`.

## [1.1.4] - 2026-04-09

### Added

- Bench iteration adding `find_tools` (plural) and `did_you_mean` recovery — both later carried forward into v1.2.0. See `bench/README.md` for the historical context.

## [1.1.3] - 2026-04-09

### Added

- Bench iteration adding BM25 + confidence labels + compact-first schema delivery — later carried forward into v1.2.0.

## [1.1.2] - 2026-04-08

### Fixed

- **Activation error message rewrite for stdio servers.** When a stdio child process exits before the MCP handshake completes, the SDK reports the opaque `MCP error -32000: Connection closed` — equally true for "command not on PATH" and "child crashed because args were wrong". `McpProxy.activate()` now distinguishes the two by probing the command synchronously with `spawnSync(cmd --version, { shell: true })` and rewrites the failure into either:
  - `command "<cmd>" not found on PATH` — with an install hint pointing at uv / Node / Docker docs when the command is one of those, OR
  - `child process for "<cmd> <args>" exited before the MCP handshake completed — verify the package/args are correct and the server actually starts` — when the command IS on PATH but the package failed to start.

  Both messages preserve the original SDK error in `Original: …` for debugging. Verified end-to-end via Playwright against a real `mcp-server-time` install (uvx-spawned Python child, MCP handshake, two tools discovered) plus negative tests for missing-command and bad-args.

### Tests

- `tests/v110-misc.test.ts`: replaced the two earlier friendly-error tests with sharper ones that lock in the rewrite branching — one asserts `not found on PATH` against an unknown binary, the other asserts `exited before the MCP handshake` against `node /__nope__.js` (proves the on-PATH branch is exercised, not just the unknown-command branch).

## [1.1.1] - 2026-04-08

### Fixed

- **Concurrent `McpProxy.activate()` race.** Two parallel `activate(name)` calls used to both pass the `if (activeServers.has(name))` guard before either awaited `client.connect()`, causing two child processes to spawn for the same logical server. The fix reserves the name in a synchronous `activating` set before any await so the second caller rejects immediately. (`src/domain/proxy.ts`, regression test in `tests/proxy-race.test.ts`)

### Tests

- Quality pass on the v1.1.0 backfill — total suite 151 → 177:
  - `tests/marketplace-extra.test.ts` (11) — `searchNpm` / `searchPypi` augmentation via mocked `fetch`. Failure-mode tests now seed a real registry result and assert it survives intact when npm/pypi blow up, instead of the meaningless `Array.isArray` check. Cross-source dedupe asserts exactly two `mcp-server-sqlite` rows from `npm` + `python`, not `>= 1`.
  - `tests/proxy-headers.test.ts` (4) — locks in CRLF header sanitization on streamable-http and SSE. `readHeaders()` throws if it can't locate the SDK's `requestInit` so an upstream rename fails loudly instead of silently turning the file into a no-op.
  - `tests/proxy-race.test.ts` (2) — regression for the activate-race fix above; mocks the MCP SDK Client to hold `connect()` open across two parallel `activate()` calls.
  - `tests/v110-misc.test.ts` (9) — hydration failure path against a real temp DB, `/api/prereqs` with a positive `npx === true` assertion (proves `probe()` actually exits 0 on success rather than always returning false), `RegistryService.getByName` surfacing `SyntaxError` on malformed `args` and `env` JSON columns, `InstallerService` edge cases (scoped npm names, python/docker routing, unicode + shell metachar rejection, prefix stripping).

## [1.1.0] - 2026-04-08

Federated marketplace release: `/api/browse` now spans the official MCP registry, npm, and PyPI in one query, with cross-process activation, prereqs probing, and a `uvx` install path. Full UI/REST/MCP coverage.

### Added

- **PyPI marketplace integration.** `MarketplaceClient.searchPypi()` resolves a curated list of well-known Python MCP servers (`mcp-server-fetch`, `mcp-server-git`, `mcp-server-time`, `mcp-server-postgres`, `mcp-server-sqlite`, `mcp-proxy`, `mcp-cli`, …) against the stable PyPI JSON API (`/pypi/<name>/json`) for live metadata, plus a best-effort HTML scrape of `pypi.org/search` to surface anything beyond the curated list. PyPI hits are tagged `runtime: python` and merged into `/api/browse` results alongside the official registry and npm.
- **npm search fallback in `/api/browse`.** Two parallel npm queries (`<query> keywords:mcp` and `<query> mcp`) merge + dedupe with the official-registry results. The first variant catches packages that opted into the `keywords:mcp` tag; the second catches packages like Microsoft's `@playwright/mcp` that have no `keywords` field at all. Filtered to entries mentioning `mcp` / `model context protocol` in name/keywords/description.
- **Federated dedupe with cross-source visibility.** Browse results are keyed by `<source>:<name>` (`registry:`, `npm:`, `pypi:`) so packages with colliding names across sources (e.g. `mcp-server-sqlite` exists on both npm and PyPI as different projects) all stay visible, while same-source version duplicates still collapse (highest semver wins).
- **uvx install path in the dashboard.** The Browse-tab Install button now branches on `pkg.runtime === 'python'` (or `registry_name === 'pypi'`) and posts `command: 'uvx'`, `args: ['<pkg>']`, `tags: ['marketplace', 'pypi']`. The async pre-download path (`POST /api/servers`) and the explicit `POST /api/servers/:id/preinstall` endpoint both grew a `uv tool install <pkg>` branch alongside the existing `npm cache add`.
- **Prereqs probe (`GET /api/prereqs`).** Spawns `npx --version`, `uvx --version`, `docker --version`, `uv --version` using `spawn` with `shell: true` so Windows `.cmd` shims resolve. Returns `{ npx, uvx, docker, uv }`. The dashboard fetches it on load and renders an orange banner above the Browse list when something needed for an install is missing, with install hints linking to nodejs.org / docs.astral.sh/uv.
- **README/CHANGELOG/USER-MANUAL/API/ARCHITECTURE/DASHBOARD docs** brought fully up to date for the new federated marketplace, hydration, prereqs, and uvx flow.

### Fixed

- **Cross-process activation hydration.** Removed the `UPDATE servers SET active = 0` startup wipe in `context.ts`. Each fresh agent-discover process now reads `WHERE active = 1 AND installed = 1` and re-activates those servers in its own `McpProxy` on boot, with stale entries (failed activate) cleared back to `active = 0` so we don't retry forever. Activation lives in-memory in `McpProxy.activeServers` but the DB-backed `active` flag is the cross-process source of truth, so a tool activated via the dashboard UI is now visible to a freshly-spawned MCP client process without manual re-activation.
- **Scoped npm names rejected by server-name validation.** The Browse-tab install path sanitised `@scope/pkg` → `@scope-pkg`, leaving the leading `@` which fails the registry's `^[a-zA-Z0-9]…$` regex with HTTP 422. Now strips `@` to match the parallel `__installFromNpm` path. Confirmed via Playwright e2e against `@modelcontextprotocol/server-everything`.
- **Marketplace version-duplicates.** `parseResponse` now collapses one-row-per-version results from the official registry (`playwright-wizard-mcp ×3` → `×1`).

### Security

- **CRLF header injection in proxy secret merge.** When activating an SSE / streamable-http remote server, secrets stored for that server are merged into the outbound HTTP headers (`Authorization`, `API_KEY`, plus pass-through). Values containing `\r` or `\n` are now rejected before insertion to prevent HTTP header injection from a poisoned secret value. (`src/domain/proxy.ts`)

[Note: 1.0.28 – 1.0.31 were intermediate dev tags during this work and have been folded into 1.1.0 for the public release.]

## [1.0.27] - 2026-04-08

### Documentation

- Self-documenting release: documents this version + retroactively records the 1.0.26 release whose payload was the 1.0.17 – 1.0.25 backfill.

## [1.0.25] - 2026-04-08

### Changed

- Tidied `.gitignore` with section headers and added `test-results/` + `playwright-report/`.

## [1.0.24] - 2026-04-08

### Added

- **Playwright E2E dashboard test suite** at `tests/e2e-ui/dashboard.pw.ts`. Boots the standalone HTTP+WS server against a temp SQLite DB on a free port, seeds three mock server entries via the registry, and verifies: page loads with no console/page errors, websocket upgrade, REST `/api/servers` returns the seeded entries, the installed list renders the seeded server cards, the Browse tab switches into view. Runnable via `npm run test:e2e:ui`. Devdep `@playwright/test`. Vitest count unchanged at 151.

## [1.0.23] - 2026-04-08

### Changed

- Dropped the `seedMetaFromUserVersion` shim in favour of `agent-common`'s `adoptUserVersion` + `addColumnIfMissing` helpers.

## [1.0.22] - 2026-04-08

### Changed

- Version bump after a tag collision on the database.ts shim release.

## [1.0.21] - 2026-04-08

### Changed

- `storage/database.ts` delegated to `agent-common`'s `createDb`, with a `user_version` → `_meta` seeding shim for in-place migration of existing DBs.

## [1.0.20] - 2026-04-08

### Changed

- `index.ts` MCP dispatcher delegated to `agent-common`'s `startMcpServer`, with `dynamic tools` + `onToolCalled` notify hooks for the proxy lifecycle.

## [1.0.19] - 2026-04-08

### Changed

- `transport/ws.ts` delegated to `agent-common`'s `setupWebSocket`.

## [1.0.18] - 2026-04-08

### Changed

- `transport/rest.ts` `json` / `readBody` / `serveStatic` helpers delegated to `agent-common`, with strict 404 fallback.

## [1.0.17] - 2026-04-08

### Changed

- Added `agent-common` as a runtime dependency for events, package metadata, and the dashboard server primitives.

## [1.0.16] - 2026-04-07

### Changed

- **MCP tool count: 2 → 1.** Folded the former `registry_server` tool (`activate`/`deactivate`) into the existing `registry` tool. activate/deactivate are server-lifecycle actions, not a separate domain — keeping them in one place reduces prompt overhead. New `registry` action enum: `list, install, uninstall, activate, deactivate, browse, status`.
- `index.ts` `tools/list_changed` notification now fires on `registry { activate | deactivate | uninstall }` (was `registry_server` + `registry uninstall`).
- README, USER-MANUAL, API.md and CLAUDE.md updated to reflect the single-tool surface.
- Added a SessionStart hook script (`scripts/hooks/session-start.js`) so Claude Code agents see the dashboard URL alongside the other agent-\* servers. This is an optional adapter — non–Claude-Code hosts ignore it.

### Fixed

- **Three version files now in sync**: `package.json`, `server.json`, AND `agent-desk-plugin.json`. The latter two had silently lagged behind `package.json` for several releases. Going forward, all three must be bumped together as a release rule.
- Repo-wide prettier sweep fixed pre-existing format drift in `README.md`, `src/index.ts`, `src/server.ts`, `src/package-meta.ts`, `src/transport/ws.ts`, `src/version.ts`, `docs/ARCHITECTURE.md`, and `package.json`.

### Tests

- 151 passing (was 152; 1 invalid-action test for the removed `registry_server` tool dropped).

## [1.0.15] - 2026-04-04

### Changed

- Extracted `package-meta.ts` to load `name` and `version` from `package.json` for the MCP `initialize` handshake and WebSocket payloads. No more hardcoded version strings.
- Renamed several internal variables for clarity in MCP stdio entry, standalone server argv parsing, WebSocket client state, MCP handlers, and channel resolution.

## [1.0.14] - 2026-04-03

### Fixed

- Replaced inline `onclick` handlers in the dashboard with delegated event listeners (Content-Security-Policy compliance for agent-desk plugin embedding).
- Hide the dashboard's theme toggle when running inside agent-desk (the host shell controls theming).

## [1.0.13] - 2026-04-03

### Changed

- Standardized `morph` / `esc` / `escAttr` helpers across the dashboard JS modules.
- Bumped `agent-desk-plugin.json` in lockstep with `package.json`.

## [1.0.12] - 2026-04-03

### Changed

- Standardized the CSS variable contract used by the dashboard so it matches the rest of the agent-\* family.
- Switched the theme selector from a body class to `[data-theme='dark']` on `<html>`.

## [1.0.11] - 2026-04-03

### Fixed

- Container-scoped DOM queries so the dashboard works correctly when mounted into agent-desk's shadow DOM via the plugin system.

## [1.0.10] - 2026-04-02

### Fixed

- Include `agent-desk-plugin.json` in the published npm package (`files` field).

## [1.0.9] - 2026-04-02

### Added

- Plugin `mount` / `unmount` API for agent-desk integration. The dashboard can now be embedded into agent-desk as a first-party plugin.

## [1.0.8] - 2026-04-01

### Changed

- Side-by-side dark/light screenshots in the README, matching the agent-comm format.

## [1.0.7] - 2026-03-31

### Added

- Comprehensive README rewrite with screenshots, feature matrix, and full client setup instructions.

## [1.0.6] - 2026-03-30

### Removed

- `approval_status` column from `servers` (schema V3 migration). The approval workflow was unused.

### Added

- npm package-name validation in `installer.ts`.
- Remote transport support (`sse`, `streamable-http`) in `proxy.ts` for connecting to remote MCP servers.
- Activation error display in the dashboard (badge on the server card when the last activation attempt failed).
- npm `npm cache add` pre-download on registration (fire-and-forget).

## [1.0.5] - 2026-03-30

### Removed

- "Approval" badges from the dashboard (column was about to be dropped).

### Changed

- Browse-tab install form is now collapsible.

### Fixed

- Browse-install path now correctly uses `npx` for npm-runtime servers.

## [1.0.4] - 2026-03-30

### Added

- npm install form in the Browse tab (manual install path alongside the marketplace install).

### Changed

- Single status dot per server (merged "active" and "health" indicators).

## [1.0.3] - 2026-03-30

### Changed

- Merged the health and status dots into a single indicator on each server card.
- "npm install" hint shown on the empty Browse tab.

## [1.0.2] - 2026-03-29

### Added

- User Manual (`docs/USER-MANUAL.md`).

### Changed

- README updated with manual link and a clearer feature list.

## [1.0.1] - 2026-03-29

### Changed

- README updated with the npx-based MCP client config format.

## [1.0.0] - 2026-03-29

Initial release.

- 2 action-based MCP tools: `registry` (`list/install/uninstall/browse/status`) and `registry_server` (`activate/deactivate`)
- MCP server proxy: activate/deactivate child servers, expose their tools via `serverName__toolName` namespacing with `tools/list_changed` notifications
- Official MCP registry marketplace browser (`registry.modelcontextprotocol.io`)
- Auto-detect install method (npx, uvx, docker) with package-name validation
- Per-server secrets management (masked values, env merge on activation)
- Per-tool metrics (call count, error count, average latency)
- Health monitoring (connect/disconnect probes for inactive servers, tool-list checks for active ones)
- REST API (16 endpoints) covering CRUD, secrets, health, metrics, browse
- WebSocket real-time dashboard with 2-second DB-fingerprint polling
- Dashboard UI: Servers tab (health dots, expandable Secrets/Metrics/Config sections) and Browse tab (marketplace search with install button)
- SQLite with WAL mode (schema V2: `servers`, `server_tools`, `server_secrets`, `server_metrics`, `servers_fts`)
- 152 tests (unit + integration + e2e)
- Theme sync for agent-desk integration (postMessage + MutationObserver)

[1.0.16]: https://github.com/keshrath/agent-discover/compare/v1.0.15...v1.0.16
[1.0.15]: https://github.com/keshrath/agent-discover/compare/v1.0.14...v1.0.15
[1.0.14]: https://github.com/keshrath/agent-discover/compare/v1.0.13...v1.0.14
[1.0.13]: https://github.com/keshrath/agent-discover/compare/v1.0.12...v1.0.13
[1.0.12]: https://github.com/keshrath/agent-discover/compare/v1.0.11...v1.0.12
[1.0.11]: https://github.com/keshrath/agent-discover/compare/v1.0.10...v1.0.11
[1.0.10]: https://github.com/keshrath/agent-discover/compare/v1.0.9...v1.0.10
[1.0.9]: https://github.com/keshrath/agent-discover/compare/v1.0.8...v1.0.9
[1.0.8]: https://github.com/keshrath/agent-discover/compare/v1.0.7...v1.0.8
[1.0.7]: https://github.com/keshrath/agent-discover/compare/v1.0.6...v1.0.7
[1.0.6]: https://github.com/keshrath/agent-discover/compare/v1.0.5...v1.0.6
[1.0.5]: https://github.com/keshrath/agent-discover/compare/v1.0.4...v1.0.5
[1.0.4]: https://github.com/keshrath/agent-discover/compare/v1.0.3...v1.0.4
[1.0.3]: https://github.com/keshrath/agent-discover/compare/v1.0.2...v1.0.3
[1.0.2]: https://github.com/keshrath/agent-discover/compare/v1.0.1...v1.0.2
[1.0.1]: https://github.com/keshrath/agent-discover/compare/v1.0.0...v1.0.1
[1.0.0]: https://github.com/keshrath/agent-discover/releases/tag/v1.0.0
