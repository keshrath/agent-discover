# Tutorial: the /discover pane in Claude Code

A walk through the pane in the real Claude Code CLI, with the pane docked beside the conversation (the fullscreen layout). Every picture below is a frame of a recorded session; `npx tsx tests/e2e-claude/tutorial.ts` records it again and writes a captioned video (`discover-tutorial.webm`) and these stills to `~/.claude/tmp/tutorial/`.

The pane is keyboard-first. Four keys get you everywhere:

| Key                  | Does                                                 |
| -------------------- | ---------------------------------------------------- |
| `1` `2` `3` `4`      | Servers, Browse, Logs, Audit                         |
| `o` `t` `c` `l`      | a server's Overview, Tools, Config, Logs             |
| `Tab` / `shift+Tab`  | move the focus (the highlighted button or field)     |
| `Enter`              | press what has the focus                             |
| `Esc` / `ctrl+x tab` | give the keyboard back to the prompt / take it again |

`r` refreshes. While the focus is in a text field, digits and letters go into the field; `Tab` leaves it. With the mouse (fullscreen layout), a click presses a button.

## 1. Open it

Type `/discover` and press Enter. The pane opens beside the conversation with the keyboard. Its header and the status line say `1/4 enabled · 1 to review`: one of four servers enabled, one needs a look. When the daemon serves its web dashboard, **Open in browser** beside the header opens it.

![/discover opens the pane](images/tutorial/02-open.png)

Servers are listed with what needs a look first. A `!` server is quarantined, `●` enabled, `○` installed but off. The focus starts on the first server; `Tab` moves it, `Enter` opens one.

## 2. A server

The detail shows what you can do with it (Enable or Disable, Check health, Re-index, Uninstall), then one of its four parts. It opens on **Overview**: how it runs, its health and usage. The focus starts on Check health, never on Disable.

![A server's detail](images/tutorial/05-detail.png)

The letters switch the parts: `t` **Tools**, `c` **Config**, `l` **Logs**, `o` back to Overview. The focus moves onto the part's own button.

![Its tools](images/tutorial/06-tools.png)

`Enter` on a tool unfolds its full description and input schema; `Enter` again folds it.

![A tool's input schema](images/tutorial/07-tool.png)

**Config** lists its env vars and headers with where each value comes from; the values are never shown. `+ Secret` takes a new key's name and shows the command that sets it, `npx -y agent-discover@^3.3 secret set <server> <KEY>`: run it in a terminal, which asks for the value without showing it. The pane never takes a secret value: Claude Code panes have no masked input yet: a value typed into a pane is drawn in clear while it is typed, and keys can reach the Claude prompt.

**Logs** is this server's own recent calls, newest first, a failure in red with its error underneath.

![The server's own calls](images/tutorial/08-server-logs.png)

`‹ Servers` or the `1` key goes back to the list, with the focus on the server you came from.

## 3. A quarantined server

When a server's tools change after you approved them (a new description, parameters, added or removed tools), agent-discover hides its tools and quarantines it. Its detail shows exactly what changed, the old text in red and the new in green. The focus starts on the way back, never on Approve: `Tab` to Approve and `Enter` accepts the new definitions; Keep disabled leaves it off.

![The quarantine diff](images/tutorial/10-quarantine.png)

## 4. Find and install a server

The `2` key opens Browse; press it again to put the focus in the search field. Type what you need and press Enter: it searches the MCP Registry, npm and PyPI. The focus moves to the first result; `Enter` opens its install plan.

![Browse results](images/tutorial/12-browse.png)

The plan shows exactly what would run (or which endpoint it connects to), the provenance checks, warnings, and what it needs. A required secret shows the command that sets it once the server is installed; such a server installs disabled (Install (disabled)) and can be enabled once the secret is set. The focus starts on ‹ Browse and never moves onto Install by itself: installing is your own Tab and Enter.

![The install plan: the secret's command, and Install (disabled)](images/tutorial/13-plan.png)

Pressing Install is your consent. The server is installed and indexed, and its detail opens, disabled, on Config, with the command for the missing secret.

![Installed, waiting for its secret](images/tutorial/14-install.png)

These pictures come from a scratch daemon on another port, so the command carries `--port <n>`; on the default port (3424) it has none.

Run that command in a terminal: it asks for the value without showing it and stores it in the keychain (or the encrypted file). The pane shows the key as stored with its next refresh, and Enable is then yours to press.

![The secret stored, the server enabled](images/tutorial/15-secret.png)

## 5. Logs and audit

The `3` key lists the recent tool calls of every server through agent-discover, failures in red with their error underneath.

![Logs](images/tutorial/16-logs.png)

The `4` key is the audit log: installs, approvals, quarantines, secret changes and calls, filtered by action or server, newest first.

![Audit](images/tutorial/17-audit.png)

## 6. Back to the conversation

`Esc` gives the keyboard back to the prompt; the pane stays open and keeps updating. `ctrl+x tab` takes the keyboard again, and `/discover` brings the pane back after you close it.

![Esc hands the keyboard back](images/tutorial/18-esc.png)

When the pane is closed and something needs you (a quarantined or failing server, a question from a server), a band above the prompt says so, with Review and Dismiss.
