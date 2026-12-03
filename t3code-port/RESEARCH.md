# Research for the T3 Code port

Finished research. Do not redo it; read only the section you need. Line numbers are from
upstream commit `7559944b6c` and may be off by a few lines.

## Key technical concepts
- T3 Code monorepo: Effect server, React/Vite web app with React Compiler, zustand stores, `gt-react` i18n, Vite+ (`vp`), pnpm 12.14.0, Node 26.13.1.
- Web rules from `docs/internals/10_web-ui.md`:
  - Use `components/ui` primitives and pick a variant/size. No className restyling (`shadcn/no-restyle`); layout classes go on the parent.
  - No `useMemo`/`useCallback`/`"use memo"` (`t3code/no-manual-memo`). Every file under `apps/web/src` must compile with React Compiler (avoid try/finally and throw inside try; no ref reads in render; no setState in effects).
  - No `use*` function that calls no hook.
  - No static inline styles; runtime-computed values are fine.
  - New composer banners use the `ComposerBanner` slots.
  - In ChatView/ChatComposer, handlers are plain functions, wrapped in `useStableCallback` only where they leave the component.
- AGENTS.md: default to no comments, no `any`, effects only with the `// oxlint-disable-next-line t3code/no-unreasoned-state-sync -- <why>` reason, no continuously repainting animations.
- Server Effect rules (02_effect-services.md): service methods via `Effect.fn("Service.op")`, thin handlers, `import * as X from "effect/X"`. Knip fails CI on an unused export.
- i18n from `docs/internals/14_i18n.md` (now read completely):
  - JSX uses `<T>…</T>` with `<Var>`/`<Plural>`. Strings use `const gt = useGT()` then `` gt`…` ``.
  - Variables: `` gt`${{ shortcut }} to undo` `` or `${{ name: value }}`. The text is literal, no escaping.
  - Plurals: `` gt`${plural({ count }, { one: part`${{ count }} thread`, other: part`${{ count }} threads` })}` ``. Use `${{ count }}`, never `${n}`. Selects: `` select({ term }, { mr: "…", other: "…" }) ``.
  - Context for one- or two-word labels whose part of speech is unclear: `` gt({ context: "verb, opens a file" })`Open` ``.
  - Tables use `msg("…")` + `useMessages()`. `msg("plain")` is a string, `` msg`…${{x}}` `` is a `Msg` object, so type tables as `string | Msg`. Outside React use `m(msg("…"))` from `~/i18n/messages`, never `m()` in render.
  - Never put a tagged template in a default parameter. Never build a sentence from fragments. No tags in templates. Import GT functions directly from `gt-react`.
  - Shared and client-runtime packages use `msg` from `gt-i18n` and a `resolve: M = mFallback` parameter.
  - Product names, model ids, tool names, and key names stay English.
  - Catalogs: `vp run i18n:generate` in `apps/web` (~20 s, offline) adds new keys to every locale with the English text as the value. Translate the `de` values by hand (`apps/web/src/i18n/translations/de.json`); messages with values are trees like `["Hallo ", ["name"], "!"]`, translate only the strings. Never edit `en.json`. A key still holding its English seed renders English, so other locales can stay seeded. Check with `vp run i18n:check`.
  - `t3code/no-untranslated-copy` flags unwrapped copy; exceptions with `// oxlint-disable-next-line t3code/no-untranslated-copy -- <why>`.
- Browser tests are `*.browser.test.tsx` using `await using screen = await render(...)` from `apps/web/test/render.tsx` (optional `{ locale: "de" }`). Plain logic goes in `*.test.ts`. See `docs/internals/15_testing.md`.

## Files and code sections

**DONE: rates RPC `server.getUsageModelRate`**
- `packages/contracts/src/usage.ts`: `UsageModelRateInput {model}`, `UsageModelRate {input, output, cacheRead, cacheWrite, cacheWrite1h}` (all `number`, USD per million tokens), `UsageModelRateResult {rate: NullOr(UsageModelRate)}`.
- `packages/contracts/src/rpc.ts`, server `UsageService.ts`, `usagePricing.ts`, `ws.ts`, `auth/RpcAuthorization.ts`, `observability/RpcInstrumentation.ts`, and the test in `UsageService.test.ts` (passed).
- Client: `packages/client-runtime/src/state/server.ts` `usageModelRate` query atom family (stale time 1 h); `apps/web/src/rpc/requestLatencyState.ts`.
- Use for one model: `useEnvironmentQuery(model === null ? null : serverEnvironment.usageModelRate({ environmentId, input: { model } }))` (`~/state/query`, `~/state/server`); `.data?.rate`. An error, an old server or a missing scope means "unbekannt".
- For several models in the panel, no hooks in loops. Make a derived `Atom.family` keyed by a JSON string of environmentId + models, whose `Atom.make(get => …)` reads `get(serverEnvironment.usageModelRate(...))` per model and unwraps with `AsyncResult.getOrElse(result, () => null)` (`import { AsyncResult, Atom } from "effect/reactivity"`), read with `useAtomValue` from `@effect/atom-react`.

**DONE: settings flags** `nemoBarEnabled`, `nemoSaveModeEnabled`, `nemoPanelEnabled` (default `true`) in `packages/contracts/src/settings.ts` (schema and patch) and in `apps/desktop/src/settings/DesktopClientSettings.test.ts`. Typecheck has not been run yet.

**Mods clone:** this repository. README, CLAUDE.md, `limit-guard/hooks/register.tsx` and `nemo-flow/hooks/register.tsx` are read. `nemo-helper` was deliberately not read in code because it is not being built.

limit-guard logic to port:
- Windows: `five_hour` = 5h, `seven_day` = 168h. Names are "5h" / "7d".
- `forecast(r, now)`:
  - `resetIn = resetsAt - now`, `elapsed = win - resetIn`
  - If `resetIn <= 0` or `elapsed < win*0.03`, return only `{resetIn}`.
  - `projected = percentUsed/elapsed*win`
  - `hitIn = percentUsed > 0 ? elapsed*(100/percentUsed) - elapsed : Infinity`
  - `early = projected > 100 && percentUsed >= 15`
- `fmt(ms)`: `XdYh`, `XhMM` or `Xm`. `kt(n)`: ≥10000 gives `Nk`, ≥1000 gives `N.Nk`. `usd` is `$0.00`. (T3 also has `formatDuration(ms, resolve)` in `@t3tools/shared/usageLimitsCopy`: "2d 3h" / "2h 10m" / "5m", already translated.)
- `costSplit` uses real rates from the RPC: read × cacheRead, write × (TTL 1h ? cacheWrite1h : cacheWrite), uncached input × input, output × output. A write with unknown lifetime counts as 1h; `promptCacheTtlMs` decides when known. Labels: "Cache lesen", "Cache schreiben", "Ausgabe + Denken", "Eingabe neu".
- `tipsFor` rules, German wording:
  - Split tips only if the split sum > $0.2:
    - read > 40 %: "X% der Kosten: Kontext erneut lesen (N Schritte). Jeder Schritt liest alles: neue Session pro Paket, früher /compact."
    - write > 35 %: "X% der Kosten: Cache schreiben (40× teurer als lesen). Große Werkzeug-Ausgaben, Kompaktieren, Pausen über 1 h und Modellwechsel schreiben neu."
    - output > 30 %: "X% der Kosten: Ausgabe und Denken. Niedrigerer Aufwand oder Sonnet für Routine."
  - ≥ 3 system/background runs: "N Läufe ($) nur durch Hintergrund-Meldungen. Weniger parallele Agenten, PR-Beobachtung beenden."
  - Runs with cache write > 60k: "N× über 60k Tokens in den Cache geschrieben (zusammen ~X): kalter Cache, Kompaktieren oder große Ausgaben."
  - Top run ≥ $0.5: "Teuerster Lauf #n: $x. Unten anklicken für Details."
  - No data in T3 for: MCP tokens > 8k, memory > 6k, messages > 60 % of context, one tool > 40 % of result chars.
  - Context ≥ 65 %: "Kontext X% voll: jetzt kompaktieren."
  - Always: "Einfache Aufgaben: kleineres Modell oder niedriger Aufwand." and "Große Dateien nicht ganz lesen, Bash-Ausgaben mit head/tail begrenzen."
- Band:
  - Row "Limit": `5h 42% →~80% ↻2h10 · 7d … · Kontext 35% · Cache 45m` or `Cache kalt`. Fallback text is "warte auf Messung". Toggle is "▾ weniger / ▸ mehr".
  - Rows "Schalter" (Kürzen, Auto-Compact 80%, Cache halten) and "Aktion" (Kompaktieren, Details, Band aus).
- Pane sections:
  - Limits: bar, %, ↻ reset, →~ projection, "⚠ voll in ~X, vor dem Reset".
  - Kosten: "Session ~$ · Schätzung", split rows, "Läufe $ · N Schritte · Ø $", "außerhalb $".
  - Kontext: "% · ~X Tokens je Schritt", category rows, "Größte MCP-Werkzeuge".
  - Werkzeuge: top 6, "~Xk Tokens Ergebnis", ×n.
  - Spar-Tipps.
  - Läufe: columns Nr/Kosten/Schr/Ktx/Titel; a running row says "läuft"; clicking a number opens the detail view.
- Run detail: "← Zurück", "Lauf #n · $", Prompt/Auslöser, "Kosten nach Art", "Zahlen" (Kontext a% → b% (+d), Dauer, Schritte · Ø, Modell, Cache gel., Cache neu, Eingabe, Ausgabe), then tools and notes (>60k write, ≥30 steps "jeder liest den ganzen Kontext erneut", system run, tool results >20k tokens, else "Unauffällig.").
- Not portable as native UI: read guard and Bash trimming (Claude Code hooks, already running through the user's setup). Status: "schon via Claude Code / nicht sinnvoll".
- Keep-warm, for NEXT.md only: 2h after the last turn, max 12 pings, ping ~60s before expiry, stops if the cache is cold. The ping is a forked low-effort request: "Antworte nur mit dem Wort ok. Keine Tools, kein Nachdenken."

nemo-flow logic to port:
- `SAVE_AT=80` caps at medium, `SAVE_HARD=95` caps at low. `ORDER=['low','medium','high','xhigh','max']`. `ultracode` is a separate boolean descriptor in T3 and is left alone (note it in FEATURES).
- `lower(a, cap)` returns cap if `a` is undefined or higher than cap, else `a`. The hot percentage is the max `percentUsed` over all windows.
- Labels: niedrig/mittel/hoch/sehr hoch/maximal.
- Row "Aufwand": "jetzt X" or "nächster X · ⇣ Spar 85%", buttons "● / ○ Standard, niedrig, mittel, hoch", toggle "Limit-Sparen AN/aus". "Vorschläge" exists in T3 (Prompt Suggestions in Labs), do not build.
- Plan bar from TodoWrite: T3 shows the task list in the thread details card (`ThreadDetailsTasks`), so it is "schon in T3".

**Data inventory:**
- `useQuietThreadProjection(ref)?.projection` (type `ThreadStructure`, from `packages/client-runtime/src/state/models.ts`) has:
  - `providerTurns` `{id, providerThreadId, nodeId, runAttemptId|null, ordinal, status, startedAt, completedAt, tokenUsage?, turnTokenUsage?, model?}`
  - `attempts` `{id, runId, providerTurnId|null, …}`. Map a provider turn to its run through `runAttemptId` → attempt → `runId`.
  - `runs` `{id, ordinal, status, modelSelection, providerInstanceId, userMessageId, activeAttemptId, requestedAt, startedAt|null, completedAt|null, delegatedTaskId?, delegatedCompletion?, usageLimitContinuationOfRunId?, …}`. Run statuses: preparing, queued, starting, running, waiting, completed, interrupted, failed, cancelled, rolled_back. Skip queued runs without `startedAt`. Dates are `DateTime.Utc`.
  - `providerThreads`, `thread` (`activeProviderThreadId`, `modelSelection`), `contextTransfers`.
- Items: `useQuietThreadVisibleTurnItems(ref)` from `apps/web/src/state/entities.ts` returns an array with `.item`.
  - Base fields: `runId`, `type`, `status`, `title`, `startedAt`, `providerTurnId`, `deferredWork? {cursor, itemCount, lastOrdinal}`, `toolSource? {key, name, kind}`.
  - `user_message` has `text`, `senderThreadId?`, `linkedSender?`, `scheduledTaskId?`, `idleCompaction?`, `messageId`. `dynamic_tool` has `toolName: string|null`.
  - When any item of a run has `deferredWork`, its tool rows are not all loaded, so show the tool count as "N+".
- On a windowed snapshot the server sends only the provider turns of the loaded history. Kosten and Läufe cover only the loaded history: show "geladener Verlauf" in the panel when `useThreadHistory(ref).hasMoreHistory`, and write it in FEATURES.
- `turnTokenUsage`: `usageStatus`, `inputTokens?` (TOTAL incl. cache), `outputTokens?` (incl. reasoning), `cachedInputTokens?`, `cacheCreationTokens?`, `reasoningTokens?`, `hasSubagents`, `models?`, `localCommand?`, `otherUsage? {inputTokens, outputTokens}`. Uncached input = inputTokens − cached − cacheCreation.
  - Missing cache fields count as 0. Missing input or output tokens means unknown. Skip `localCommand`.
  - Pricing model: `models[0]` when exactly one is reported, else the provider turn's `model`, else `run.modelSelection.model`; more than one reported model means the cost is "unbekannt".
  - `otherUsage` (subagents, compaction) has no cache split, so show its tokens without a price.
- `tokenUsage`: `usedTokens, maxTokens?, promptCacheTtlMs?, promptCacheExpiresAt?, autoCompactThreshold?, updatedAt`.
- Not recorded: model calls (steps) per turn, context breakdown by category, MCP token sizes, mostly tool output sizes. Show "unbekannt"; use the tool-item count labelled "Werkzeug-Aufrufe". The MCP section shows only call counts of `dynamic_tool` items with a `toolName` like `mcp__server__tool`.

**Client helpers:**
- Limits: `resolveThreadDetailsLimits(providerInstanceId, model, providers, sources, now)` from `apps/web/src/components/chat/ThreadDetailsUsage.logic.ts`.
  - Returns `{kind:"instance", limits: ServerProviderUsageLimits} | {kind:"pool", windows: LimitPoolWindow[]} | null`.
  - `ServerProviderUsageWindow {id, kind: session|weekly|monthly|other, label, modelIds?, usedPercent, resetsAt? (ISO), windowDurationMins?}`. Keep a window only if `modelIds` is undefined or includes the model. Drop expired windows (`resetsAt <= now`) from the hot calculation.
  - `LimitPoolWindow {id, kind, label, members, usedPercent, remainingPercent, resets[{at, restoresPercent}]}`; `nextPoolReset(window, now)`.
  - `limitsNotice(limits)` from `@t3tools/shared/usageLimitsCopy` is null when the limits are readable.
  - Window names: session with 300 min is "5h", weekly is "7d", otherwise the label.
- Providers per environment: `useEnvironmentProviders()` (map, `.get(environmentId)`) and non-hook `readEnvironmentProviders(environmentId)` in `apps/web/src/state/environments.ts`. Sources: `useServerConfigs().get(environmentId)?.usageLimitSources` (`state/entities.ts`), or non-hook `appAtomRegistry.get(environmentPresentations.serverConfigsAtom).get(environmentId)` (`appAtomRegistry` from `~/rpc/atomRegistry`).
- Settings: `useClientSettings((s) => s.x)`, non-hook `getClientSettings()`, write `updateClientSettings({ … })`, all from `apps/web/src/hooks/useSettings.ts`.
- Time: `useNowMinute()` from `apps/web/src/hooks/useNowMinute.ts` with `Date.parse(`${nowMinute}:00Z`)`.
- Context: `packages/client-runtime/src/state/contextWindow.ts` exports `latestProviderTurnTokenUsage(turns, projection, providerThread)` and `deriveLatestContextWindowSnapshot(visibleTurnItems, liveUsage, providerThread)`; the import path used by ChatView is `@t3tools/client-runtime/state/context-window`. The snapshot has `usedTokens, maxTokens, usedPercentage, remainingPercentage, promptCacheTtlMs, promptCacheExpiresAt, autoCompactThreshold, updatedAt` (nullable). `activeProviderThread = projection.providerThreads.find(t => t.id === projection.thread.activeProviderThreadId)`.
- Traits: `packages/client-runtime/src/modelTraits.ts` (import `@t3tools/client-runtime/model-traits`): `isReasoningSelect`, `selectableProviderOptionChoices(descriptor)`, `getDescriptorStringValue(descriptor, selection, reportedSelection)`. `getProviderModelCapabilities(models, model, driver)` in `apps/web/src/providerModels.ts`; `getProviderOptionDescriptors({caps, selections})` in `packages/shared/src/model.ts` (`@t3tools/shared/model`).
- Persisted store template: `apps/web/src/worktreeRepositoryChoiceStore.ts` (zustand `create()(persist(…, { name, storage: createJSONStorage(() => resolveStorage(…)) }))`, `resolveStorage` from `./lib/storage`). Store names look like `t3code:closed-views:v2`.
- Ready-made row: `UsageRow` (exported in `ThreadDetailsUsage.tsx`; props label, fill 0–100|null, tone "error"|"warning"|null, tick, value, ariaValue, description, tooltip, muted, opensUsage; needs a 3-column grid parent; check its exact types). Section wrapper: `ThreadDetailsSection({headingId, title, actions?, separated?, showHeading?, children})` in `components/chat/ThreadDetailsSection.tsx`.
- Primitives:
  - `Toggle` sizes xs/compact/segmented/sm/default/lg, variants default/pill/ghost/outline/segmented. `ToggleGroup` default variant segmented.
  - `Button` sizes xs/compact/sm/icon-xs, variants ghost/ghost-muted/outline/secondary/link.

**Composer mounting (`apps/web/src/components/chat/ChatComposer.tsx`):**
- Dock at ~3953: `<ComposerBanner.Dock><ComposerBanner.Column><ComposerBannerStack items={shelfItems} />{showComposerTopDrawer ? …`. Mount the Nemo bar as the FIRST child of `ComposerBanner.Column` with one `<NemoBar … />` element.
- `ComposerBanner` slots:
  - `Root` (`variant` default/error/info/success/warning, `density` default/comfortable/spacious, `width` fill/content).
  - `Row` (`layout` inline/wrap-actions/approval, `render={<button type="button" …/>}`).
  - `Icon`, `Content`, `Separator`, `Actions`, `Children`, `Scroll`, `Count`, `Body`, `Dot`, `ToggleIcon expanded`, `Dismiss`, `Attachment`.
- `NemoBar` should call `resolveComposerTraitsInput` and `useApplyThreadModelPick` itself, as `ComposerControlsBar.tsx` ~140-165 does. The call: `resolveComposerTraitsInput({provider, instanceId, ...(routeKind==="server" ? {threadRef, onDraftModelOptionsChange: applyRouteThreadModelPick} : {}), ...(routeKind==="draft" && draftId ? {draftId} : {}), model, models, modelOptions: composerModelOptions?.[instanceId], reportedModelSelection, promptUltrathink, onPromptEdit})`, with `applyRouteThreadModelPick = useStableCallback(() => applyThreadModelPick(routeThreadRef))`. It returns `TraitsSelectionInput | null`.
  - Pass it these locals from ChatComposer: `routeThreadRef`, `environmentId`, `routeKind` (ControlsBar gets `typeof composerDraftTarget === "string" ? "draft" : routeKind`), draftId, `selectedProvider`, `selectedInstanceId`, `selectedModel`, `selectedProviderModels`, `composerModelOptions`, `reportedModelSelection`, `promptUltrathink`, `editPromptFromTraitsStable`, `selectedModelSelection`, `compactThreadContextStable`, `compactDisabled`/`phase`/`isSendBusy`, `onOpenProviderSetup(instanceId)` (quick access to "Auto-compact after").
- `useTraitsSelection(input)` in `apps/web/src/components/chat/TraitsPicker.tsx:312` returns `selectDescriptors`, `selectValue(descriptor)`, `changeSelect(descriptor, value)`, `modelIsUnavailable`, etc. It already persists sticky choices only on real picks.
- `getSendContext` is at ~3736, its deps list ends ~3835. Consumers: `useComposerSend.ts:815-870`, `useComposerResume.ts:115`, `useThreadLifecycle.tsx:587`, `ChatView.tsx:3187` (side chat). Sends do not write the sticky selection, so the capped value does not leak into new threads.

**Save mode design (final):**
- A plain non-hook function, for example `applyNemoSaveMode(selection, threadRef, environmentId, routeKind)` in `components/nemo/`, reads `getClientSettings()`, `readEnvironmentProviders`, the config atom and `Date.now()`, and is called inside `getSendContext`. The bar uses the same pure planning function.
  - It caps `selectedModelSelection.options`, `selectedPromptEffort` (when it equals the current effort) and each multi-model selection against its own instance limits.
- The pure planner, for example `planEffort({current, cap, choices, restore}) → {wanted, next}`:
  - The restore entry per `scopedThreadKey(routeThreadRef)` is `{instanceId, model, from, to}` in the nemo store.
  - On a server route, when current equals `entry.to` for the same instance and model, wanted is `entry.from`; otherwise wanted is the current effort. Draft routes always treat the current effort as wanted.
  - `next = cap ? lower(wanted, cap) : wanted`. The cap applies only when wanted is in ORDER and above the cap, and the cap option exists among the choices.
  - When `next !== wanted`, store the entry; otherwise delete it. It must be idempotent, because `getSendContext` is called several times.
  - With save mode off there is no cap, but the restore still happens.
- The cap is active only when `nemoBarEnabled && nemoSaveModeEnabled`. The Labs row for save mode is nested under the bar row. The bar's "Spar-Modus AN/aus" toggle writes the same setting.
- Manual effort picks clear the entry: the nemo effort buttons, and native picks with one line in `apps/web/src/components/chat/useApplyThreadModelPick.ts` (in the returned async function right after `if (typeof target === "string") return;`).
- No threshold toasts: the bar turns to the `warning` variant from 80 % and shows "nächster: …".

**Right panel mechanics (new singleton surface, kind `"nemo"`):**
- `apps/web/src/rightPanelStore.ts`: `RIGHT_PANEL_KINDS` (line 23; persisted validation uses this list at ~652), union (line 91, add `| { id: "nemo"; kind: "nemo" }`), `singletonSurface` switch (~328-337, `case "nemo": return { id: "nemo", kind };`). Then `useRightPanelStore.getState().open(threadRef, "nemo")` / `toggle` work.
- `apps/web/src/closedViewStore.ts:64-67`: add `case "nemo":` next to `"pull-requests"`.
- `apps/web/src/components/RightPanelTabs.tsx`: title switch (638, `return resolve(msg("…"))`), icon switch (738, lucide icon `className="size-3 shrink-0"`). Add-surface menu items at ~386-447 are optional.
- `apps/web/src/components/chat/RightPanelSurfaceContent.tsx:233`: next to `case "pull-requests": return <ThreadPullRequestsPanel threadRef={threadRef} />;` add `case "nemo": return <Suspense fallback={null}><NemoPanel threadRef={threadRef} environmentId={props.environmentId} visible={visible} /></Suspense>` with a lazy import.
- `CommandPalette.tsx:1646-1658`: pattern for an action entry (optional).

**Settings UI:**
- `apps/web/src/components/settings/LabsSettingsPanel.tsx`: the section list starts with `<BoringSidebarRow />` (line 41). Copy this pattern into `components/nemo/` and mount it with one line:
```tsx
const searchableSetting = useSearchableSetting(); const settings = useScopedSettings(); const updateSettings = useUpdateScopedSettings(); const gt = useGT();
<SettingsRow {...searchableSetting("boring-sidebar")} devicePreference description={gt`…`} control={<Switch checked={settings.x} onCheckedChange={(checked) => updateSettings({ x: Boolean(checked) })} aria-label={gt`…`} />}>
  {settings.x ? <div className="mt-2 mb-2 border-l-2 border-border/60 ps-3"><NestedRow /></div> : null}
</SettingsRow>
```
  Nested rows use `className="px-0 py-2 sm:px-0"`.
- Search entries in `apps/web/src/components/settings/settingsSearch.ts` (~523): `{id, title: msg(), to: "/settings/labs", targetId?, searchTerms: [msg()]}`. Tests: `settingsSearch.test.ts`, `LabsSettingsPanel*.browser.test.tsx`.
