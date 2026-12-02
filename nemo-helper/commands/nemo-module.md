---
description: Neues Nemo-Modul nach Rezept anlegen (Argumente: <id> "<Name>")
argument-hint: <id> "<Name>"
---
Lege ein neues Modul an: $ARGUMENTS

Lies zuerst `web/src/modules/CLAUDE.md` und `docs/howto/new-module.md`, dann `npm run gen:module -- <id> "<Name>"` in `web/`.
Pflicht laut CLAUDE.md: Widget aus dem Widget-Katalog, `contributions.onboarding`, `area`, `identity`, Seed-Daten. Daten nur über `createRepo`, Tabelle `<moduleId>_<collection>`, keine Imports anderer Module oder von `@/core/db/db`. Texte in `strings.ts` (DE) und englischem Katalog. Danach Done-Check wie bei /nemo-done und Change-Note. Eigener Branch `feat/<id>`, kein PR ohne meine Anweisung.
