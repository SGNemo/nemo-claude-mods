# nemo-claude-mods

Claude Code plugins for the Nemo project (`schweizer-taschenmesser`). Marketplace name: `nemo-mods`.

| Plugin | What it does |
| --- | --- |
| `limit-guard` | Band above the prompt with 5h/7d limit usage and a forecast until reset, context fill, cache status, warnings, cost per turn, switches for read guard and trimming of long shell output, auto compact. |
| `nemo-helper` | Project pane (`/nemo`): git state, files touched this session, project map, quick commands, change notes of the chat; rule guard from the project's CLAUDE.md; commands `nemo-start`, `nemo-done`, `nemo-note`, `nemo-module`. |

## Install

```text
/plugin marketplace add SGNemo/nemo-claude-mods
/plugin install limit-guard@nemo-mods
/plugin install nemo-helper@nemo-mods
```

Then `/reload-plugins`. Check a plugin with `claude plugin validate <folder>`.

## Notes

- Only locally validated, not yet confirmed to load in every Claude Code build: the band and the `/nemo` pane need the hooks module of the plugin to run. The `nemo-*` file commands work without it.
- The cost figures are estimates, not a bill.
- No secrets in this repository.
