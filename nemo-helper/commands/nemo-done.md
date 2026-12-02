---
description: Abschluss-Check nach CLAUDE.md "Done =" (check, test, e2e, Change-Note, Docs)
---
Führe den Abschluss nach CLAUDE.md "Done =" für die aktuelle Arbeit aus und berichte kurz je Punkt (ok / Problem):
1. In `web/`: `npm run check`, `npm test`, `npm run e2e` (Preview vorher stoppen). Bei Server/MCP-Änderungen auch dort `npm test|typecheck|lint`.
2. Wurden UI-Texte geändert: `npm run check:i18n` (DE `web/src/strings.ts` und EN-Katalog mit gleichen Keys).
3. Change-Note in `.changes/` vorhanden (`npm run change`, Deutsch + Englisch, aus Nutzersicht), sonst Label `no-changelog` nur bei Docs/Tests/CI.
4. Docs nur wie in CLAUDE.md Schritt 4 (`docs/decisions/<area>.md`, ARCHITECTURE-MAP/HOW-TO nur bei echter Änderung); `npm run check:docs`.
5. Commit (Conventional Commits) und Push auf den Feature-Branch. Keinen PR öffnen und nichts mergen, außer ich sage es.
Zum Schluss: 3 Punkte, was geändert wurde, plus den Text der Change-Note.
