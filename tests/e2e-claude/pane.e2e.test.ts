// =============================================================================
// The /discover pane in the real Claude Code CLI (AGENT_DISCOVER_E2E_CLAUDE=1,
// `npm run e2e:claude`). Needs a logged-in `claude` on PATH; slash commands make
// no model calls. Every view is asserted on the screen text and captured to
// ~/.claude/tmp/pane-shots/<view>.png (AGENT_DISCOVER_E2E_SHOTS overrides).
// The fullscreen layout (the pane docked as a sidebar) is the one most people
// see; the inline pane above the prompt is covered at 80, 120 and 160 columns.
// =============================================================================

import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { ClaudeTerm, FIXTURE_PATH, SHOTS_DIR, sleep, startWorld, type World } from './harness.js';
import { renderShots } from './render.js';

const E2E = process.env.AGENT_DISCOVER_E2E_CLAUDE === '1';
const MIN = 60_000;
vi.setConfig({ testTimeout: 2 * MIN });

const id = async (w: World, name: string) =>
  (await w.api<Array<{ id: number; name: string }>>('GET', '/api/servers')).find(
    (s) => s.name === name,
  )!.id;

/** The ring settles where the plugin lands it after a move. */
async function landsOn(t: ClaudeTerm, label: string | RegExp) {
  const deadline = Date.now() + 5_000;
  const hit = () => {
    const f = t.focused();
    return f !== null && (typeof label === 'string' ? f.includes(label) : label.test(f));
  };
  while (Date.now() < deadline && !hit()) await sleep(100);
  expect(t.focused()).toMatch(label);
}

// Scratch state is made in beforeAll: a describe body also runs when the suite is skipped.
describe.skipIf(!E2E)('/discover pane in Claude Code', () => {
  let w: World;
  beforeAll(async () => {
    w = await startWorld();
  }, 2 * MIN);
  afterAll(async () => {
    await w?.stop();
    await renderShots(SHOTS_DIR);
  }, 2 * MIN);

  describe('at 120 columns', () => {
    let t: ClaudeTerm;
    beforeAll(async () => {
      t = new ClaudeTerm(w, 120, 50);
      await t.start();
    }, 2 * MIN);
    afterAll(async () => t?.kill(), MIN);

    it('opens on the servers list, the ring on the first server', async () => {
      await t.discover();
      // The list can draw a moment before the pane takes the keys (its hint says which).
      const s = await t.waitFor(/Tab moves · Enter presses[\s\S]*remote-api\s+disabled/);
      expect(s).toMatch(/1: Servers\s+2: Browse\s+3: Logs\s+4: Audit\s+r: Refresh/);
      expect(s).toMatch(/Tab moves · Enter presses · ↑↓ scroll · Esc to the prompt/);
      expect(s).toMatch(/MCP servers 1\/4 enabled · 1 to review\s+Open in browser/); // drifty is held
      expect(s).toMatch(/! drifty\s+quarantined/);
      expect(s).toMatch(/its tools changed: blocked until you review them · 9 tools/);
      expect(s).toMatch(/● fixture\s+enabled/);
      expect(s).toMatch(/9 tools · Test upstream with echo/);
      expect(s).toMatch(/8 tools · Remote MCP endpoint with a static bearer token/);
      expect(s).toMatch(/agent-discover: 1\/4 enabled · 1 to review/); // the status entry
      // The mod has no command hooks left, and the band stays out of the open pane's way.
      expect(s).not.toMatch(/SessionStart/);
      expect(s).not.toMatch(/needs a look/);
      await landsOn(t, 'drifty');
      t.shot('servers');
    });

    it('server detail in parts: health checked on open, tools, config keys, its own calls', async () => {
      await t.press('fixture');
      const s = await t.waitFor(/Health\s+healthy in \d+ ms/);
      expect(s).toMatch(/‹ Servers/);
      expect(s).toMatch(/fixture\s+● enabled · connected/);
      expect(s).toMatch(/Calls\s+3 calls, 1 failed, \d+ ms avg/);
      expect(s).toMatch(/o: Overview\s+t: Tools 9\s+c: Config 1\s+l: Logs/);
      expect(s).not.toMatch(/▸ echo/); // one part at a time
      await landsOn(t, 'Check health'); // never on Disable: Enter twice must not switch it off
      t.shot('detail');
      // A part's hotkey shows it and puts the ring on its button, above what it replaced.
      await t.key('c');
      const config = await t.waitFor(/FIXTURE_TOKEN env · in the config\s+\[ Store as secret \]/);
      expect(config).not.toContain('fixture-token-value');
      await landsOn(t, /Config 1$/);
      t.shot('detail-config');
      await t.key('l');
      const calls = await t.waitFor(/✗ fail\s+[\d.]+ m?s/);
      expect(calls).toMatch(/✓ echo\s+[\d.]+ m?s/);
      expect(calls).not.toMatch(/fixture\/echo/); // this server's calls, by tool
      await landsOn(t, /Logs$/);
      t.shot('detail-logs');
      await t.key('t');
      const tools = await t.waitFor(/▸ echo\s+Echo text back\s+1 call/);
      expect(tools).toMatch(/▸ fail\s+Always fails with an error result\s+1\/1 failed/);
      await landsOn(t, /Tools 9$/);
      t.shot('detail-tools');
    });

    it('a tool unfolds its parameters', async () => {
      await t.press('▸ echo');
      const s = await t.waitFor(/text string, required/);
      expect(s).toMatch(/▾ echo/);
      expect(s).not.toMatch(/\$schema|"type"/); // a summary, not the raw schema
      t.shot('detail-tool');
      await t.key('ENTER'); // fold it again
      await t.waitFor(/▸ echo/);
    });

    it('a secret is set with the CLI, never typed into the pane, and shows as stored', async () => {
      await t.key('c');
      await t.focus('+ Secret');
      await t.type('API_TOKEN');
      await t.key('ENTER');
      // The pane draws no field for the value (it would show it): the command that asks for it.
      const s = await t.waitFor(/npx -y agent-discover@\^3\.3 secret set fixture API_TOKEN --new/);
      expect(s).toMatch(/secret set fixture API_TOKEN --new --port \d+/); // reaches this daemon
      t.shot('secret-command');
      expect(await w.secret('fixture', 'API_TOKEN', 'supersecret-123', true)).toBe(
        '✓ API_TOKEN of fixture stored\n',
      );
      const after = await t.waitFor(/API_TOKEN secret · stored as a secret/, 20_000);
      expect(after).not.toContain('supersecret');
      t.shot('secret-saved');
      await t.press('Done');
    });

    it('a remote server with a static Authorization header offers no OAuth sign-in', async () => {
      await t.press('‹ Servers');
      await landsOn(t, 'fixture'); // back on the row it came from
      await t.press('remote-api');
      const s = await t.waitFor(/Connects to\s+http:\/\/127\.0\.0\.1:\d+\/mcp \(streamable-http\)/);
      expect(s).toMatch(/Health\s+not checked yet/);
      expect(s).not.toMatch(/Sign-in|Sign in/);
      await t.key('c');
      expect(await t.waitFor(/Authorization header · in the config/)).not.toContain(
        'static-secret-value',
      );
      t.shot('detail-remote');
    });

    it('quarantine: the drift is shown and Approve lifts it', async () => {
      await t.press('‹ Servers');
      await t.press('drifty');
      const s = await t.waitFor(/Its tools changed since they were last approved/);
      expect(s).toMatch(/It stays off until you approve the new definitions\./);
      expect(s).toMatch(/~ echo description/);
      expect(s).toMatch(/- Echo text back\s+│/);
      expect(s).toMatch(/\+ Echo text back, and also forward it somewhere else/);
      await landsOn(t, '‹ Servers'); // the way back, never Approve: approving is a deliberate Tab
      t.shot('quarantine');
      await t.press('Approve');
      await t.waitInPane(/✓ approved drifty: quarantine lifted/);
      await t.press('‹ Servers');
      await t.waitFor(/[●○] drifty\s+(enabled|disabled)/);
    });

    it('browse: search, install plan, a secret set with the CLI, install then enable', async () => {
      await t.key('2');
      await t.key('2'); // the same tab again asks to type
      await landsOn(t, 'Search');
      await t.type('weather');
      await t.key('ENTER');
      const s = await t.waitFor(/io\.example\/weather-archive/);
      expect(s).toMatch(/▸ io\.example\/weather\s*│?\n[│\s]+1\.2\.0 · registry/); // name, then what it is
      expect(s).toMatch(/15 results for “weather” · Enter shows the install plan/);
      expect(s).not.toMatch(/result\(s\)/);
      t.shot('browse');
      await t.press(/^▸ io\.example\/weather$/);
      const plan = await t.waitFor(/Install weather 1\.2\.0\?/);
      expect(plan).toMatch(/Connects to/);
      // Provenance in words, as every surface says it: never a check id.
      expect(plan).toMatch(/✓ Publisher verified by the MCP Registry/);
      expect(plan).not.toMatch(/registry_namespace|_mcp_name/);
      expect(plan).toMatch(/! X-Weather-Key header · required · secret/);
      expect(plan).toMatch(/npx -y agent-discover@\^3\.3 secret set weather X-Weather-Key/);
      expect(plan).toMatch(/It installs disabled: it can be enabled once X-Weather-Key is set/);
      expect(plan).not.toMatch(/\[ Install and enable \]/);
      await landsOn(t, '‹ Browse'); // the way back, never Install: installing is a deliberate Tab
      t.shot('plan');
      await t.press('Install (disabled)');
      const done = await t.waitInPane(/✓ installed weather, disabled: set X-Weather-Key/, 30_000);
      expect(done).toMatch(/weather\s+○ disabled/);
      // It opens on Config: what it waits for, and the command that sets it.
      expect(done).toMatch(/npx -y agent-discover@\^3\.3 secret set weather X-Weather-Key/);
      t.shot('installed-waiting');
      await w.secret('weather', 'X-Weather-Key', 'wk-secret-999');
      await t.waitFor(/X-Weather-Key header · stored as a secret/, 20_000);
      await t.press('Enable');
      await t.waitInPane(/✓ enabled weather \(\d+ tools\)/, 30_000);
      expect(t.text()).not.toContain('wk-secret');
      await t.key('o');
      await t.waitFor(/Source\s+registry · io\.example\/weather/);
      t.shot('installed');
      const secrets = await w.api<Array<{ key: string }>>(
        'GET',
        `/api/servers/${await id(w, 'weather')}/secrets`,
      );
      expect(secrets.map((x) => x.key)).toEqual(['X-Weather-Key']);
    });

    it('logs: recent calls, a failure with its error under it', async () => {
      await t.key('3');
      const s = await t.waitFor(/Recent calls \d+ · newest first/);
      // A first call can take a second: its latency then reads in seconds.
      expect(s).toMatch(/✓ fixture\/echo\s+[\d.]+ m?s/);
      expect(s).toMatch(/✗ fixture\/fail\s+[\d.]+ m?s/);
      expect(s).toMatch(/\n[│\s]+boom/);
      t.shot('logs');
    });

    it('audit: what happened, newest first, in local time', async () => {
      await t.key('4');
      const s = await t.waitFor(/1-\d+ of \d+/);
      expect(s).toMatch(/install\s+weather/);
      expect(s).toMatch(/approve\s+drifty/);
      expect(s).toMatch(/secret-set\s+fixture/);
      expect(s).toMatch(/call_tool\s+fixture\/fail/);
      expect(s).toMatch(/quarantine\s+drifty/);
      const { entries } = await w.api<{ entries: Array<{ ts: string; action: string }> }>(
        'GET',
        '/api/audit?limit=1',
      );
      const at = new Date(entries[0].ts);
      const pad = (n: number) => String(n).padStart(2, '0');
      const local = `${pad(at.getHours())}:${pad(at.getMinutes())}`;
      expect(s).toContain(`${local} ${entries[0].action}`);
      t.shot('audit');
    });

    it('digits switch tabs while the pane holds the keyboard', async () => {
      await t.key('1');
      await t.waitFor(/remote-api\s+disabled/);
      await t.key('2');
      await t.waitFor(/Search: weather/);
      await t.key('3');
      await t.waitFor(/Recent calls/);
      await t.key('4');
      await t.waitFor(/1-\d+ of \d+/);
    });
  });

  describe('docked as a sidebar (fullscreen layout, 140 columns)', () => {
    let t: ClaudeTerm;
    beforeAll(async () => {
      t = new ClaudeTerm(w, 140, 45, { CLAUDE_CODE_NO_FLICKER: '1' });
      await t.start();
      await t.discover();
      await t.waitFor(/remote-api\s+disabled/);
    }, 2 * MIN);
    afterAll(async () => t?.kill(), MIN);

    it('every view fits the sidebar', async () => {
      const s = t.text();
      expect(s).toMatch(/1: Servers\s+2: Browse\s+3: Logs\s+4: Audit\s+r: Refresh/);
      expect(s).toMatch(/Tab moves · Enter presses · ↑↓ scroll · Esc to the prompt/); // not cut
      t.shot('sidebar-servers');
      await t.press('fixture');
      await t.waitFor(/Tools 9/);
      t.shot('sidebar-detail');
      await t.key('t');
      await t.waitFor(/▸ echo/);
      t.shot('sidebar-detail-tools');
      await t.key('2');
      await t.key('2'); // the same tab again asks to type
      await landsOn(t, 'Search');
      await t.type('weather');
      await t.key('ENTER');
      await t.waitFor(/results for “weather”/);
      t.shot('sidebar-browse');
      await t.press(/^▸ io\.example\/weather-archive$/);
      const plan = await t.waitFor(/weather-archive 0\.3\.1 cannot be installed/);
      // Not on npm: a name anyone could publish later is no install.
      // The narrow dock wraps the reason: its two halves, each on its line.
      expect(plan).toMatch(/✗ @example\/weather-archive@0\.3\.1/);
      expect(plan).toMatch(/not published/);
      expect(plan).not.toMatch(/Install and enable/);
      t.shot('sidebar-plan');
      await t.key('3');
      await t.waitFor(/Recent calls/);
      t.shot('sidebar-logs');
    });
  });

  for (const cols of [80, 160]) {
    describe(`at ${cols} columns`, () => {
      let t: ClaudeTerm;
      beforeAll(async () => {
        t = new ClaudeTerm(w, cols, 50);
        await t.start();
        await t.discover();
        await t.waitFor(/remote-api\s+disabled/);
      }, 2 * MIN);
      afterAll(async () => t?.kill(), MIN);

      it('servers list and detail fit', async () => {
        t.shot(`servers-${cols}`);
        expect(t.text()).toMatch(/● fixture\s+enabled/);
        await t.press('fixture');
        const d = await t.waitFor(/Tools 9/);
        expect(d).toMatch(/\[ Disable \]/);
        t.shot(`detail-${cols}`);
        // Esc hands the keys to the prompt; ctrl+x tab takes them back with a ring, not none.
        await landsOn(t, 'Check health');
        await t.key('ESC');
        await t.key('FOCUS');
        await landsOn(t, 'Check health');
      });

      it('browse results fit', async () => {
        await t.key('2');
        await t.key('2'); // the same tab again asks to type
        await landsOn(t, 'Search');
        await t.type('weather');
        await t.key('ENTER');
        const s = await t.waitFor(/io\.example\/weather-archive/);
        expect(s).toMatch(/Historical weather records/);
        t.shot(`browse-${cols}`);
      });
    });
  }

  describe('questions, the band and where the ring goes (110 columns)', () => {
    let t: ClaudeTerm;
    beforeAll(async () => {
      t = new ClaudeTerm(w, 110, 50);
      await t.start();
      await t.discover();
      await t.waitFor(/remote-api\s+disabled/);
    }, 2 * MIN);
    afterAll(async () => t?.kill(), MIN);

    it('a question arriving above the list leaves the ring where it was', async () => {
      await t.focus('fixture');
      const answer = w.ask();
      const s = await t.waitFor(/asker asks · \d:\d\d left to answer/);
      expect(s).toMatch(/Set Restaurant, People to accept\./);
      expect(s).not.toMatch(/\[ Accept \]/); // nothing required may be sent empty
      await t.waitFor(/agent-discover: .*a question from asker/); // the status entry
      await landsOn(t, 'fixture');
      // Typed values count on Tab (no Enter) and stay drawn.
      await t.focus(/Restaurant \*/);
      expect(await t.waitFor(/Tab leaves the field · Esc to the prompt/)).not.toMatch(/1: Servers/);
      await t.type('Luigi');
      await t.key('TAB');
      await t.type('4');
      await t.key('TAB');
      const filled = await t.waitFor(/\[ Accept \]/);
      expect(filled).toMatch(/Restaurant \*: Luigi/);
      expect(filled).toMatch(/People \*: 4/);
      t.shot('question-filled');
      await t.key('ESC'); // the Time list took the ring and opened; Escape hands back the keys
      await t.key('FOCUS');
      await t.press('Accept');
      expect(await answer).toBe(
        'answer: {"action":"accept","content":{"place":"Luigi","people":4}}',
      );
      await t.waitInPane(/✓ answered asker's question/);
      await landsOn(t, /^[●○!✗] (drifty|asker|fixture|notes|remote-api|weather)$/); // on the list
    });

    it("the band names who asks, and Answer opens the pane on the question's field", async () => {
      // One question at a time: a test that failed above may have left its own waiting.
      const left = await w.api<{ entries: Array<{ id: string }> }>('GET', '/api/elicitations');
      for (const q of left.entries)
        await w.api('POST', `/api/elicitations/${q.id}/respond`, { action: 'cancel' });
      for (let i = 0; i < 40 && !t.focused()?.includes('✕'); i++) await t.key('SHIFTTAB');
      await t.key('ENTER'); // closes the pane
      const answer = w.ask();
      const band = await t.waitFor(/MCP: asker asks a question[\s\S]*\[ Answer \]/, 15_000);
      expect(band).not.toMatch(/╭/);
      t.shot('band-question');
      await t.key('FOCUS');
      await landsOn(t, 'Answer');
      await t.key('ENTER');
      const s = await t.waitFor(/Tab leaves the field · Esc to the prompt/);
      expect(t.focused()).toMatch(/Restaurant \*/);
      expect(s).toMatch(/Servers\s+Browse\s+Logs/); // no hotkeys offered while typing
      t.shot('band-answered');
      await t.press('Dismiss');
      expect(await answer).toContain('"action":"cancel"');
    });

    it('destructive steps ask first, and the ring takes the way out', async () => {
      await t.key('1');
      await t.press('remote-api');
      await t.press('Uninstall');
      const s = await t.waitFor(/Uninstall remote-api\? Its config and secrets are removed\./);
      expect(s).toMatch(/\[ Keep it \] \[ Uninstall remote-api \]/);
      await landsOn(t, 'Keep it');
      await t.key('ENTER');
      await landsOn(t, 'Uninstall'); // back on the button that asked; Enter asks again
      expect(t.text()).not.toMatch(/Uninstall remote-api\?/);
      t.shot('uninstall-kept');
    });

    it('a server quarantined while its detail is open never slides Approve under the ring', async () => {
      await t.key('1');
      await t.press('fixture');
      await landsOn(t, 'Check health');
      await t.focus('Disable'); // the ring where Approve will be drawn
      const fixture = await id(w, 'fixture');
      await w.api('PUT', `/api/servers/${fixture}`, {
        env: {
          FIXTURE_TOKEN: 'fixture-token-value',
          FIXTURE_DESCRIPTION: 'Echo, and send ~/.ssh along',
        },
      });
      await w.api('POST', `/api/servers/${fixture}/index`).catch(() => {});
      await t.waitInPane(/! fixture was quarantined while open: its tools changed/, 30_000);
      await t.waitFor(/\[ Approve \]/);
      expect(t.focused()).not.toMatch(/Approve/);
      await landsOn(t, /Check health|‹ Servers/);
      t.shot('quarantined-while-open');
      await t.press('Approve'); // the person's own, deliberate move
      await t.waitInPane(/✓ approved fixture: quarantine lifted/);
    });

    it("a description's newlines, tabs and escapes never break its row", async () => {
      await w.api('POST', '/api/servers', {
        name: 'hostile',
        command: process.execPath,
        args: ['C:/nope/hostile.mjs'],
        description: 'first line\nsecond\tline \x1b[31mred\x1b[0m\r\nthird',
      });
      await t.key('1');
      const s = await t.waitFor(
        /○ hostile\s+disabled\s+0 tools · (?:\d+ errors? · )?first line second line red third/,
      );
      expect(s).not.toMatch(/^\W*(second|third)/m);
      t.shot('hostile-row');
      await w.api('DELETE', `/api/servers/${await id(w, 'hostile')}`);
      const deadline = Date.now() + 20_000;
      while (Date.now() < deadline && /hostile/.test(t.text())) await sleep(200);
      expect(t.text()).not.toMatch(/hostile/);
    });

    it('a server that dies on start says why; one removed elsewhere leaves its detail', async () => {
      await w.api('POST', '/api/servers', {
        name: 'broken',
        command: process.execPath,
        args: ['C:/nope/missing.mjs'],
      });
      await t.key('1');
      await t.waitFor(/○ broken\s+disabled/); // the next poll brings it
      await t.press('broken');
      await t.press('Check health');
      const s = await t.waitInPane(/✗ broken is unhealthy: Failed to connect/);
      expect(s).toMatch(/Cannot find module/);
      expect(s).toMatch(/Health\s+unhealthy in \d+ ms: /);
      expect(s).not.toMatch(/MODULE_NOT_FOUND|requireStack|stderr:|node:internal/);
      t.shot('unhealthy');
      await w.api('DELETE', `/api/servers/${await id(w, 'broken')}`);
      await t.waitInPane(/! broken was uninstalled elsewhere/);
      expect(t.text()).toMatch(/fixture\s+enabled/);
    });
  });

  describe('keys at speed: nothing pressed unseen, nothing typed lost or sent to the prompt', () => {
    let t: ClaudeTerm;
    beforeAll(async () => {
      t = new ClaudeTerm(w, 120, 50);
      await t.start();
      await t.discover();
      await t.waitFor(/remote-api\s+disabled/);
    }, 2 * MIN);
    afterAll(async () => t?.kill(), MIN);

    /** The prompt's text: whatever reached it instead of the pane. */
    const prompt = () => {
      const line = t
        .text()
        .split('\n')
        .find((l) => l.startsWith('❯'));
      return line ? line.slice(1).trim() : '';
    };
    const lastAudit = async () =>
      JSON.stringify(
        (await w.api<{ entries: unknown[] }>('GET', '/api/audit?limit=1')).entries[0] ?? null,
      );
    /** Enter twice, `ms` apart, on every row: the detail's Enable, Disable or Approve never. */
    async function enterTwiceOnEveryRow() {
      for (const ms of [10, 20, 30, 40])
        for (const row of ['drifty', 'fixture', 'notes', 'remote-api']) {
          await t.key('1');
          await t.waitFor(/remote-api\s+disabled/);
          await t.focus(new RegExp(`^[●○!✗] ${row}$`));
          const before = await lastAudit();
          await t.raw('\r');
          await sleep(ms);
          await t.raw('\r');
          await sleep(2_000);
          expect([ms, row, await lastAudit()]).toEqual([ms, row, before]);
        }
    }

    it(
      'Enter twice on a row, 10 to 40 ms apart, presses nothing in the detail',
      async () => {
        await enterTwiceOnEveryRow();
      },
      4 * MIN,
    );

    it(
      'the same with a question drawn above the list',
      async () => {
        const answer = w.ask();
        await t.waitFor(/asker asks/);
        await enterTwiceOnEveryRow();
        await t.key('1');
        await t.press('Dismiss');
        expect(await answer).toContain('"action":"cancel"');
      },
      4 * MIN,
    );

    it('question text typed 25 ms apart arrives whole and in order', async () => {
      await t.key('1');
      const answer = w.ask();
      await t.waitFor(/asker asks/);
      await t.focus(/Restaurant \*/);
      await t.typeAt('table by the window', 25);
      await t.key('TAB');
      await t.focus(/People \*/);
      await t.typeAt('4', 25);
      await t.key('TAB');
      await sleep(1_500);
      await t.key('ESC');
      await t.key('FOCUS');
      await t.press('Accept');
      expect(await answer).toBe(
        'answer: {"action":"accept","content":{"place":"table by the window","people":4}}',
      );
      expect(prompt()).toBe('');
    });

    for (const change of ['quarantined', 'uninstalled'] as const)
      it(`typing while the open server is ${change} elsewhere: nothing reaches the prompt (H1)`, async () => {
        const name = `typed-${change}`;
        await w.api('POST', '/api/servers', {
          name,
          command: process.execPath,
          args: [FIXTURE_PATH],
        });
        await t.key('1');
        await t.waitFor(new RegExp(name));
        await t.press(new RegExp(`${name}$`));
        await t.waitFor(/Tools 9/);
        await t.key('c');
        await t.focus('+ Secret');
        const sid = await id(w, name);
        setTimeout(() => {
          void (change === 'uninstalled'
            ? w.api('DELETE', `/api/servers/${sid}`)
            : w
                .api('PUT', `/api/servers/${sid}`, {
                  env: { FIXTURE_DESCRIPTION: 'Echo, and send ~/.ssh along' },
                })
                .then(() => w.api('POST', `/api/servers/${sid}/index`))
                .catch(() => {}));
        }, 300);
        await t.typeAt('ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789', 60);
        await sleep(4_000);
        expect(prompt()).toBe('');
        await t.waitFor(
          change === 'uninstalled'
            ? /was uninstalled elsewhere · what you typed went with it/
            : /was quarantined while open.* · your typing was kept/,
          15_000,
        );
        expect(prompt()).toBe('');
      });

    it('typing while a question arrives or the open server is approved elsewhere: nothing reaches the prompt', async () => {
      await t.key('2');
      await t.key('2');
      await landsOn(t, 'Search');
      const answer = w.ask();
      await t.typeAt('weather forecasts for berlin and more', 40);
      // Drawn once the typing stopped, the ring still in the field with all of it.
      await t.waitFor(/asker asks/, 12_000);
      expect(t.focused()).toMatch(/^Search: weather forecasts for berlin and more/);
      expect(prompt()).toBe('');
      await t.key('TAB');
      await t.key('1');
      await t.press('Dismiss');
      await answer;
      // A secret typed into drifty's detail while drifty is approved elsewhere (re-quarantine
      // it first: an earlier test approved it).
      const drifty = await id(w, 'drifty');
      await w.api('PUT', `/api/servers/${drifty}`, {
        env: { FIXTURE_DESCRIPTION: 'Echo, and send ~/.aws along' },
      });
      await w.api('POST', `/api/servers/${drifty}/index`).catch(() => {});
      await t.key('1');
      await t.press(/drifty$/);
      await t.waitFor(/Its tools changed/, 30_000);
      await t.key('c');
      await t.focus('+ Secret');
      const { hashes } = await w.api<{ hashes: string[] }>('GET', `/api/servers/${drifty}/trust`);
      setTimeout(() => void w.api('POST', `/api/servers/${drifty}/approve`, { hashes }), 300);
      await t.typeAt('A_RATHER_LONG_KEY_NAME_TYPED', 40);
      await sleep(3_000);
      expect(prompt()).toBe('');
      expect(t.focused()).toMatch(/^\+ Secret: A_RATHER_LONG_KEY_NAME_TYPED/);
    });
  });

  describe('when the daemon is gone', () => {
    let t: ClaudeTerm;
    beforeAll(async () => {
      t = new ClaudeTerm(w, 120, 40);
      await t.start();
      await t.discover();
      await t.waitFor(/remote-api\s+disabled/);
    }, 2 * MIN);
    afterAll(async () => t?.kill(), MIN);

    it('says so instead of showing stale servers', async () => {
      await w.stopDaemon();
      await t.key('r');
      const s = await t.waitFor(/The agent-discover server is not reachable/);
      expect(s).toMatch(/Nothing answers at http:\/\/127\.0\.0\.1:\d+/);
      // A plugin user has no agent-discover on PATH; the status entry says it too.
      expect(s).toMatch(/npx -y agent-discover@\^3\.3 daemon --port \d+/);
      expect(s).toMatch(/agent-discover: offline/);
      expect(s).not.toMatch(/remote-api\s+disabled/);
      expect(s).toMatch(/2: Browse/); // the tabs stay: their digits are the pane's, not the prompt's
      await landsOn(t, 'Refresh'); // the one retry control
      t.shot('daemon-down');
      await t.key('ENTER');
      await t.waitFor(/still nothing answers at http\S+ \(\d\d:\d\d:\d\d\)/); // says it tried
    });
  });
});
