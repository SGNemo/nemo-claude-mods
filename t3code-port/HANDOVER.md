# Übergabe: Nemo-Mods nativ in T3 Code

- Code: https://github.com/SGNemo/t3codeNemo, Branch `feat/nemo-mods` (Entwurfs-PR nach `main`)
- Auftrag: `AUFTRAG.md` (wörtlich, maßgeblich)
- Recherche: `RESEARCH.md` (APIs, Dateistellen, i18n-Regeln, deutsche Texte, Design-Entscheidungen)
- Quelle der Funktionen: dieses Repo, `limit-guard/hooks/register.tsx` und `nemo-flow/hooks/register.tsx`

## Einrichten (online)
1. `SGNemo/t3codeNemo` auf `feat/nemo-mods` auschecken. Der Branch existiert schon, darauf weiterarbeiten.
2. Node und pnpm in den Versionen aus der `package.json` nutzen, dann installieren (`docs/operations/00_development.md`).
   `vp` liegt danach in `node_modules/.bin`.
3. Tests aus dem jeweiligen Paket starten, z. B. `cd apps/web && vp test run src/components/nemo`.

## Fertig (im Branch)
- Server-RPC `server.getUsageModelRate` mit Client-Atom `serverEnvironment.usageModelRate` (Preise je Modell).
- Einstellungen `nemoBarEnabled`, `nemoSaveModeEnabled`, `nemoPanelEnabled` (Standard an, noch ohne Schalter in Labs).
- Spar-Modus: `nemoSaveMode.ts` ist in `getSendContext` (`ChatComposer.tsx`) eingebunden. Ab 80 % höchstens `medium`,
  ab 95 % `low`. Danach bekommt der Thread seinen alten Aufwand zurück. Eine manuelle Wahl löscht die Merkhilfe.
- Rechenlogik mit Tests in `apps/web/src/components/nemo/`: `nemoLimits.logic.ts`, `nemoSaveMode.logic.ts`,
  `nemoRuns.logic.ts` (Läufe, Kosten, Werkzeuge, MCP, Tipps). Gespeicherter Zustand: `nemoStore.ts`.

## Offen, in dieser Reihenfolge
1. `NemoBar.tsx`: erstes Kind von `ComposerBanner.Column` in `ChatComposer.tsx`, Props wie bei `ComposerControlsBar`.
   `planSaveMode` liefert „nächster: …“ (dafür in `nemoSaveMode.ts` eine lesende Variante ohne Speichern nutzen).
2. `NemoPanel.tsx` mit Lauf-Details, registriert als Panel-Art `nemo`.
3. Schalter unter Settings → Labs, Such-Einträge, i18n mit deutschen Texten.
4. `nemo/README.md`, `nemo/FEATURES.md`, `nemo/NEXT.md` und die eine Zeile in `AGENTS.md`.
5. `vp run check:changed`, dann ein Durchlauf im Web-Client mit Replay (dev), auch der Spar-Modus bei 80 %/95 %.
6. PR-Text vervollständigen und den PR auf „Ready for review“ stellen. Nicht mergen.

## Fallen
- Der Commit-Hook (`knip`) lehnt unbenutzte Dateien und Exporte ab. Erst einbinden, dann committen, Hook nicht umgehen.
- `server.getUsageModelRate` hat noch keinen Nutzer in der Oberfläche, der kommt mit Leiste und Panel.
- Unter Windows scheitern zwei Tests an fehlenden Rechten (Symlink in `DesktopClientSettings.test.ts`,
  Umbenennen in `UsageService.test.ts`). Unter Linux prüfen, ob sie grün sind.
- Commits mit der GitHub-noreply-Adresse machen, beide Repos sind öffentlich.
