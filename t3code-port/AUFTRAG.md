# Originalauftrag (wörtlich, maßgeblich)

Ziel: Die Funktionen meiner Claude-Code-Mods (https://github.com/SGNemo/nemo-claude-mods, öffentlich) sollen auch in T3 Code laufen, und zwar in diesem Repo (mein T3-Code-Fork, lokal angebunden). Setz sie so nah wie möglich am Original um. Wichtiger ist aber, dass alles funktioniert, und es soll nicht unnötig Tokens kosten: lieber wenige Funktionen, die sicher laufen, als alle halb. Am Ende stellst du einen PR. Antworte mir auf Deutsch und kurz. Code, Kommentare und Commits schreibst du auf Englisch.

0. Rahmen (zuerst)

Lies AGENTS.md/CLAUDE.md dieses Repos und halte dich daran. Besonders wichtig: keine Prozesse per Muster killen, ~/.t3/userdata nie beschreiben, kein VITE_HTTP_URL/VITE_WS_URL. Wo es dort heißt „kein PR ohne Auftrag“ und „keine Plan-/Notiz-Dateien committen“, gilt hier mein Auftrag: PR ja, die Dateien unter nemo/ (siehe Schritt 4) ja.
Prüf git remote -v. Der PR geht in meinen Fork (dessen Default-Branch), nie nach pingdotgg/t3code. Ist origin das Upstream-Repo und es gibt keinen Fork von mir: anhalten und mich fragen.
Branch feat/nemo-mods vom aktuellen Default-Branch.
Klon die Mods nach außerhalb des Worktrees (z. B. /tmp/nemo-claude-mods, --depth 1). Lies zuerst nur README.md und CLAUDE.md (beschreiben alle Funktionen). */hooks/register.tsx (200–850 Zeilen) liest du erst, wenn du genau diese Funktion baust, und dann nur die betreffende Datei.
1. Bestandsaufnahme (billig, vor jedem Code)

Was T3 schon sichtbar zeigt oder im Hintergrund über Claude Code erledigt, baust du nicht nach: Skills und Befehle (laufen über mein Claude-Code-Setup), „Suggest next prompt“, Auto-/Idle-Compact, Diffs. Die globale Usage-Seite reicht mir nicht: Ich will alles pro Thread/Agent. Prüf die Datenlage mit grep statt das ganze Repo zu lesen: Welche Daten zu Tokens, Kosten, Cache, Kontext, Limits und Tool-Aufrufen liegen pro Thread/Turn schon im Client oder Server vor (Usage-Scan, Kontextfenster, Turn-Events)? Ergebnis: eine Tabelle mit allen Mod-Funktionen und je einem Status schon in T3 / bauen / nicht sinnvoll, mit einem Halbsatz Begründung. Daraus wird später nemo/FEATURES.md.

2. Bauen (nativ, in dieser Reihenfolge)

Nemo-Leiste über dem Composer, einklappbar (Zustand bleibt gespeichert; eingeklappt bleibt eine schmale Zeile mit den wichtigsten Zahlen). Das Vorbild ist die AbovePrompt-Leiste aus limit-guard und nemo-flow: 5h-/7d-Auslastung mit Hochrechnung bis zum Reset, Kontext-Füllstand, Cache warm/kalt mit Restzeit, Kosten des letzten Laufs, Warnung ab 80 %. Darunter die Schalter und Aktionen, die die Leiste in den Mods hat: Spar-Modus, Effort-Knöpfe, Compact jetzt, Schnellzugriff auf die vorhandene T3-Einstellung „Auto-compact after“ (nicht nachbauen), und ein Knopf, der das Panel rechts öffnet.
Spar-Modus: Ab ≥ 80 % eines Limit-Fensters bekommt die nächste Anfrage höchstens medium, ab ≥ 95 % low. Die Leiste zeigt „nächster: …“. Der Modus setzt auf der vorhandenen Effort-Auswahl auf.
Panel rechts pro Thread (Vorbild ist das limit-guard-Pane). Es hat die Abschnitte Limits, Kosten (aufgeteilt nach Lesen/Schreiben/Ausgabe/Eingabe, wie costSplit), Kontext (wohin die Tokens gehen), MCP, Werkzeuge, Spar-Tipps (tipsFor) und Läufe (Turns mit Kosten und Schritten, mit Detailansicht). Nutz die vorhandenen Seitenpanel-Mechanik von T3, wenn es eine gibt. Kann ein Wert nicht pro Thread gemessen werden, zeig „unbekannt“, statt zu schätzen, und schreib es in die FEATURES-Tabelle.
Stopp-Regel: Die Punkte 1 bis 3 gehören in diesen PR. Wird 3 zu groß, liefer zuerst Limits, Kosten, Kontext und Läufe, der Rest kommt nach nemo/NEXT.md. Nicht bauen (nur als Pakete in NEXT.md): Wächter (Secret-Dateien, riskante Löschbefehle), Nemo-Projekt-Pane (Git, Session-Dateien, Change-Notes), Cache-Keep-Warm wie in limit-guard (nach jedem Turn bis zu 2 h warmhalten, höchstens 12 Pings, stoppt bei kaltem Cache). Das Paket prüft zuerst, ob die Pings im Thread unsichtbar bleiben, und baut nur dann; es beschreibt außerdem, wie es mit T3s „Compact idle threads“ zusammenspielt. Das Nemo-Repo (schweizer-taschenmesser) fasst du nicht an.

Fork-Hygiene (damit Upstream-Merges billig bleiben): Neuer Code liegt gesammelt in eigenen Ordnern (z. B. apps/web/src/components/nemo/, die Server-Seite analog). In bestehende Dateien greifst du nur minimal ein. Alles hängt hinter Schaltern unter Settings → Labs, im Fork standardmäßig an. Keine schweren neuen WebSocket-Payloads, denn Performance ist ein Kernwert von T3; Turn-Daten lädst du erst, wenn das Panel offen ist. Die Oberflächen: Web und Desktop sind Pflicht, für Mobile dokumentierst du eine Entscheidung. Bei anderen Providern als Claude werden Teile ohne Daten ausgeblendet. UI-Texte über gt-react (docs/internals/14_i18n.md), mit deutscher Übersetzung im de-Katalog und der Wortwahl der Mods.

3. Prüfen (gezielt, nicht alles)

Typecheck, Lint und nur die Tests, die deine Dateien betreffen, nach den Befehlen in AGENTS.md. Keine komplette Suite und keine Evals, außer du hast modellseitigen Text geändert.
Ein echter Durchlauf im Web-Client (test-t3-app) mit dem kostenlosen Provider Replay (dev): Leiste ein- und ausklappen, Spar-Modus-Wechsel bei simulierten 80 %/95 %, Panel mit allen Abschnitten, Labs-Schalter an und aus, deutsche Sprache. Screenshots gehören nicht ins Repo. Lassen sie sich nicht in den PR hochladen, beschreib die Prüfung im PR-Text.
4. Dateien für die nächsten Chats (Pflicht, kurz halten)

Leg einen Ordner nemo/ an:

nemo/README.md (≤ 40 Zeilen): Was dieser Fork gegenüber Upstream ergänzt, wo der Code liegt, welche Schalter es gibt, wie Upstream-Updates gemergt werden (Konfliktstellen benennen), welche Regeln aus AGENTS.md dabei gelten.
nemo/FEATURES.md: die Tabelle aus Schritt 1 mit dem aktuellen Status nach diesem PR.
nemo/NEXT.md: jedes offene Paket als eigener Abschnitt mit fertigem Prompt für einen neuen Chat (Ziel, Dateien, Quelle in den Mods, Stopp-Punkt, Prüfung), höchstens ca. 15 Zeilen je Paket, nach Nutzen sortiert.
Eine Zeile in AGENTS.md (Abschnitt „Where code lives“ oder ganz oben): „Fork extensions (Nemo): read nemo/README.md first.“ So findet jeder künftige Chat den Einstieg, ohne nemo/ komplett zu laden.
5. Abschluss

Commits nach Conventional Commits (feat(web): …), gebündelt pushen, nicht für jeden Fix einzeln.
PR in meinen Fork mit Conventional-Titel. Der Body enthält: Problem in 1–2 Sätzen, Lösung, die Feature-Tabelle in Kurzform, die Prüfung (was getestet wurde, was nicht), den Hinweis auf nemo/NEXT.md, am Ende Modell und Harness. Nicht mergen.
Letzte Nachricht an mich: 3 Punkte, was jetzt geht, dann der PR-Link, dann höchstens 4 gebündelte Fragen mit je einer Empfehlung, nur falls nötig.
