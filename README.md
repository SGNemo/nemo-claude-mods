# nemo-claude-mods

Claude Code plugins for the Nemo project (`schweizer-taschenmesser`). Marketplace name: `nemo-mods`.

| Plugin | What it does |
| --- | --- |
| `limit-guard` | Band above the prompt with 5h/7d limit usage and a forecast until reset, context fill, cache status, warnings, cost per turn, switches for read guard and trimming of long shell output, auto compact. |
| `nemo-flow` | Suggestions for what to type next (click fills the input, nothing is sent), plan progress bar from the agent's todo list, effort buttons that show and set the thinking effort of every request, and a save mode that lowers it automatically (medium at 80 % limit, low at 95 %); suggestions are off by default. |
| `nemo-helper` | Project pane (`/nemo`): git state, files touched this session, project map, quick commands, change notes of the chat; rule guard from the project's CLAUDE.md; commands `nemo-start`, `nemo-done`, `nemo-note`, `nemo-module`. |

## Install

```text
/plugin marketplace add SGNemo/nemo-claude-mods
/plugin install limit-guard@nemo-mods
/plugin install nemo-helper@nemo-mods
/plugin install nemo-flow@nemo-mods
```

Then `/reload-plugins`. Check a plugin with `dev/check.sh <folder>` (validate, types, ASCII render test). Notes for chats that work on the mods: [CLAUDE.md](CLAUDE.md).

## Notes

- `limit-guard` includes its own cache keep-warm, on by default: after every turn it keeps the prompt cache warm for 2 h with at most 12 small pings per pause, and stops when the cache is already cold. Switch: "Cache halten" in the band. Do not run it together with cache-tax.
- `nemo-helper` asks before saving a learned rule to CLAUDE.md (project or global), never writes on its own, and blocks secrets, secret files and risky delete commands (first attempt is refused with an explanation, an identical repeat goes through).
- Not rebuilt: cc-intelligent-ui (typeset answers need an external binary and image support).
- Only locally validated, not yet confirmed to load in every Claude Code build: the band and the `/nemo` pane need the hooks module of the plugin to run. The `nemo-*` file commands work without it.
- The cost figures are estimates, not a bill.
- No secrets in this repository.
