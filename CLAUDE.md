# CLAUDE.md – nemo-claude-mods

Claude Code plugins (marketplace `nemo-mods`) for the Nemo app repo `SGNemo/schweizer-taschenmesser`. Three plugins: `limit-guard`, `nemo-flow`, `nemo-helper`. The maintainer talks German; answer in German, short. Code, comments, commits English; every UI text in the plugins German.

## Working rules
- **Bump `version` in `<plugin>/.claude-plugin/plugin.json` with every change.** Without a new version `/plugin update` reports "no changes" and the user keeps the old code.
- One commit per plugin, Conventional Commits (`fix(nemo-flow): …`). Push to the session branch; `main` is protected (a direct push is refused), the maintainer merges via PR. After the merge the user runs `/plugin marketplace update nemo-mods`, updates the plugins, starts a new session (`/reload-plugins` does not work over a remote connection).
- No new dependencies. No secrets, no personal data.
- Read the whole hooks file before editing it (`register.tsx` files are 200–850 lines).
- Before you push: `dev/check.sh <plugin>` (validate + tsc + ASCII render test). It prints the band/pane as text; read it. Desktop look cannot be verified here: say so to the user instead of claiming it looks right.
- Ask before adding a new atom or hook when the task was "look only".

## Plugin API pitfalls (learned the hard way)
- Load the `plugin-authoring` skill before larger changes; its `types/claude-code.d.ts` is the API reference (dev/check.sh finds it).
- `update($, atom, fn)` always gets the atom object itself (a literal `atom({ plugin, key } as const, …)` at top level), never a variable picked at runtime. Helpers that use `$` live at top level, not inside `register`.
- State with a shape: `atom(key, [], { shape: 'name-1' })`, type in `types/index.d.ts` as `Shaped<T>`. A new field in a stored object = optional (`steps?: number`), old sessions do not have it.
- `turn.step` is a generator hook: `on('turn.step', async function* ($, e, next) { …; return yield* next(e) })`. It runs for every model request (a "step"), so a turn has many steps.
- `$.process.run(argv, { cwd, timeoutMs })` runs **without a shell**. In the desktop app PATH lacks npm/node → `ENOENT posix_spawn 'npm'`. Use `spawn()` in nemo-helper (falls back to `$SHELL -lic`, then `cmd.exe`). Filter "no job control" noise from its output.
- Rendering (`ui.render`, components `AbovePrompt` = band above the input, `Pane` = side pane):
  - `const { Box, Text, Button } = $.ui.resolve(e)`; width from `e.props.bodyColumns`; `e.surface` is `terminal` | `desktop` | `mobile`.
  - Desktop buttons are taller than a text line: rows need `rowGap={e.surface === 'terminal' ? 0 : 'sm'}` and `alignItems="center"`, else buttons overlap.
  - Block glyphs `█ ░` overrun the line height in the desktop font. Bars use `━` (filled) and `─` (empty) as text, never Box bars (they stretch).
  - Numbers before names in narrow columns (names get truncated, numbers must not). `Text wrap="truncate-end"`, `Box mono overflowX="scroll"` for diffs/logs.
  - Shared layout in all three plugins: label column `LABEL_W = 9`, `PAD = 1`, `glue()` (non-breaking spaces keep value + unit together), `onOff(name, on)` → "Name AN"/"Name aus", `pickLabel` → "● x"/"○ x".
  - `$.ui.invalidate('ui.render')` to redraw from a timer.
- Do not name a local variable `next` inside a hook: it shadows the hook's `next` (parse error).

## The plugins
### limit-guard (`limit-guard/hooks/register.tsx`)
Band: limit row (5h/7d % with forecast to reset, context %, cache status), switches, actions. Pane: Limits, Kosten, Kontext, MCP, Werkzeuge, Spar-Tipps, Läufe (runs = turns) with detail view.
- Atoms: `turns` (Shaped<Turn[]>), `isHidden`, `isTrimOn`, `isAutoCompact`, `isOpen`, `isKeepAsk`, `isKeepAuto` (default true), `saved`, `view`, `keepUntil`, `pings`.
- Cost per run is measured from `startUsd` (session cost at `prompt.submit`) to the end; what happened between runs shows as "außerhalb". Steps counted in `turn.step`.
- Cost split by kind (`costSplit`): read / write / output / input, weights for Opus 5.5 pricing (input $4, output $20, cache read $0.20 = 0.05×, cache write 1 h = 2×, 5 min = 1.25×), scaled so the parts add up to the real `usd`. Tips (`tipsFor`) derive from the split.
- Keep-warm: after every turn the cache is kept warm 2 h (`KEEP_AUTO`), max 12 pings, stops when the cache is already cold. One ping ≈ $0.03–0.05 at 160k context; a cold rewrite ≈ $1–2. Worth it only if the user writes again within 2 h. Never together with the `cache-tax` plugin (user removed it).
### nemo-flow (`nemo-flow/hooks/register.tsx`)
Band rows Aufwand / Plan / Weiter.
- Effort buttons set the effort of every request (`turn.step` rewrites `e.effort`).
- "Limit-Sparen" (`isSaveMode`): at ≥ 80 % of a limit window effort at most medium, ≥ 95 % low. The band shows "nächster …" = what the next request gets.
- "Vorschläge" (`isStepsOn`, off by default): after an answer ≥ 200 chars one Haiku call suggests 2–3 follow-up prompts as buttons; click fills the input, nothing is sent. Skipped at ≥ 90 % limit.
- Plan bar from the agent's `TodoWrite` list.
### nemo-helper (`nemo-helper/hooks/register.tsx`, file commands in `nemo-helper/commands/`)
Pane `/nemo`: git state, switches (Auto-Check, Wächter), actions (Aktualisieren, check, test, chats:status, npm ci), output, changed files with diff, change notes, files touched, project map. Commands run in `web/` of the Nemo repo.
- A failed check with `TS2688` / `Cannot find module 'pkg'` = `node_modules` missing (fresh branch/worktree), the pane says so and offers `npm ci`.
- Guard (`/nemo-guard`): blocks reading secret files and edits that break Nemo's CLAUDE.md rules; asks before saving a learned rule.
- Skills `nemo-start`, `nemo-done`, `nemo-note`, `nemo-module` mirror the Nemo CLAUDE.md steps; keep them in step when that file changes.

## Dev tooling (`dev/`)
- `dev/check.sh <plugin>`: validate, tsc against the API types, render test.
- `dev/look/<plugin>.test.tsx`: mounts the band/pane with fake state (`on('state.get', …)` returns `{ value: { value, version } }`; shaped atoms as `{ shape, value }`), prints it at 120 and 60 columns via `dev/ascii.ts`. Add state there when you add a feature.
- `claude plugin validate` warnings about author/LICENSE are known and harmless.

## Cost background (why the mods exist)
- Every step re-reads the whole context, so cost grows with context × steps. Fixed overhead at start ≈ 75k tokens: MCP tools ~31.6k, system tools ~22k, skill list ~9.8k, system prompt ~6.6k, memory ~4.6k. Nemo's root CLAUDE.md is only ~2.8k of that.
- Biggest levers: disable unused plugins/MCP servers (data, design, engineering, productivity bring many), one work package per chat, compact or restart instead of long chats, no full test suites locally (CI does that), read a PR once.
- Nemo repo side (merged in SGNemo/schweizer-taschenmesser PR 1274): CLAUDE.md steps 6 and 7 = one package per chat, stop at PR or after a compaction, last message hands over the next chat's prompt; lean reads. Start-context budget there: `web/scripts/check-docs.mjs` (2600 tokens, currently ~2781, warning only).
- Moving Nemo's area hard rules into skills was checked and rejected: ~650 tokens saved, but security rules would load only on the model's guess. Area `CLAUDE.md` files (`web/src-tauri`, `extension`, `server`, `web/src/modules`) already load on demand.

## Open / not verified
- Desktop rendering of band and pane only seen via the user's screenshots; ASCII tests cover structure, not pixel look.
- `spawn()` fallback tested with a stripped PATH here, not in the user's desktop app.
- Not rebuilt: cc-intelligent-ui (needs an external binary).
