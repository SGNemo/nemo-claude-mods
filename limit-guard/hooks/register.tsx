import { atom, read, update } from 'claude-code'
import type { Register, SessionRateLimit, TurnUsage } from 'claude-code'

import type { ToolStat, Turn } from '../types'

const PANE = 'limit-guard'
const turns = atom({ plugin: 'limit-guard', key: 'turns' } as const, [], {
  shape: 'turns-2',
})
const isHidden = atom({ plugin: 'limit-guard', key: 'isHidden' } as const, false)
const isTrimOn = atom({ plugin: 'limit-guard', key: 'isTrimOn' } as const, true)
const isAutoCompact = atom({ plugin: 'limit-guard', key: 'isAutoCompact' } as const, false)
const isOpen = atom({ plugin: 'limit-guard', key: 'isOpen' } as const, false)
const isKeepAsk = atom({ plugin: 'limit-guard', key: 'isKeepAsk' } as const, false)
const saved = atom({ plugin: 'limit-guard', key: 'saved' } as const, 0)
const view = atom({ plugin: 'limit-guard', key: 'view' } as const, 0)
const keepUntil = atom({ plugin: 'limit-guard', key: 'keepUntil' } as const, 0)
const pings = atom({ plugin: 'limit-guard', key: 'pings' } as const, 0)

const BIG_FILE = 80_000 // bytes, about 20k tokens
const KEEP_HEAD = 4_000
const KEEP_TAIL = 6_000
const AUTO_AT = 80 // context percent
const NO_GUARD = /\.(pdf|png|jpe?g|gif|webp|ipynb)$/i
const PING_CAP = 12
const PING_PROMPT = 'Antworte nur mit dem Wort ok. Keine Tools, kein Nachdenken.'

const HOUR = 3_600_000
const WINDOW_MS: Record<string, number> = {
  five_hour: 5 * HOUR,
  seven_day: 168 * HOUR,
}
const NAME: Record<string, string> = { five_hour: '5h', seven_day: '7d' }

function fmt(ms: number): string {
  const m = Math.max(0, Math.round(ms / 60_000))
  if (m >= 1440) return `${Math.floor(m / 1440)}d${Math.floor((m % 1440) / 60)}h`
  if (m >= 60) return `${Math.floor(m / 60)}h${String(m % 60).padStart(2, '0')}`
  return `${m}m`
}

const kt = (n: number) => (n >= 10_000 ? `${Math.round(n / 1000)}k` : n >= 1000 ? `${(n / 1000).toFixed(1)}k` : `${Math.round(n)}`)
const usd = (n: number) => `$${n.toFixed(2)}`
const bar = (pct: number) => '█'.repeat(Math.max(0, Math.min(20, Math.round(pct / 5)))) || '·'

// Where the window lands at reset if the pace so far holds, and when it hits 100%.
function forecast(r: SessionRateLimit, now: number) {
  const win = WINDOW_MS[r.kind]
  if (!win || !r.resetsAt) return undefined
  const resetIn = Date.parse(r.resetsAt) - now
  const elapsed = win - resetIn
  if (!(resetIn > 0) || elapsed < win * 0.03) return { resetIn }
  const projected = (r.percentUsed / elapsed) * win
  const hitIn =
    r.percentUsed > 0 ? elapsed * (100 / r.percentUsed) - elapsed : Infinity
  return { resetIn, projected, hitIn, early: projected > 100 && r.percentUsed >= 15 }
}

// ---- own cache keep-warm: pings the session's own prefix shortly before it expires ----
let keepTimer: { cancel: () => void } | undefined
let isRunning = false

async function stopKeep($: any, why?: string) {
  keepTimer?.cancel()
  keepTimer = undefined
  await update($, keepUntil, () => 0)
  if (why) $.ui.toast(`Cache-Wächter aus: ${why}`)
}

async function armKeep($: any) {
  keepTimer?.cancel()
  keepTimer = undefined
  const until = await read($, keepUntil)
  const now = await $.clock.now()
  if (until <= now) return
  const u = await $.session.usage()
  const exp = u.promptCache?.expiresAt
  if (!u.promptCache?.isWarm || exp === undefined) return
  keepTimer = $.clock.after(Math.max(5_000, exp - now - 60_000), () => {
    void tickKeep($)
  })
}

async function tickKeep($: any) {
  const until = await read($, keepUntil)
  const now = await $.clock.now()
  if (until <= now) return stopKeep($, 'Zeit abgelaufen')
  if (isRunning) {
    keepTimer = $.clock.after(30_000, () => {
      void tickKeep($)
    })
    return
  }
  if ((await read($, pings)) >= PING_CAP) return stopKeep($, 'Ping-Limit erreicht')
  const u = await $.session.usage()
  if (!u.promptCache?.isWarm) {
    return stopKeep($, 'Cache war schon kalt, ein Ping würde alles neu schreiben')
  }
  const r = await $.model.fork({ prompt: PING_PROMPT, effort: 'low' }).catch(() => undefined)
  if (!r || !r.isAnswered) return stopKeep($, 'Ping fehlgeschlagen')
  await update($, pings, n => n + 1)
  await armKeep($)
}

// ---- tips from the numbers ----
function tipsFor(
  list: Turn[],
  breakdown: { name: string; tokens: number }[],
  mcpTokens: number,
  memTokens: number,
  tools: ToolStat[],
  ctx: number,
): string[] {
  const out: string[] = []
  const sys = list.filter(t => t.isSystem)
  if (sys.length >= 3) {
    const cost = sys.reduce((n, t) => n + t.usd, 0)
    out.push(
      `${sys.length} Läufe (${usd(cost)}) wurden nur durch Hintergrund-Meldungen ausgelöst (Agenten, PR-Ereignisse). Weniger parallele Agenten und beendete PR-Beobachtung sparen Läufe.`,
    )
  }
  const cold = list.filter(t => (t.tokens?.write ?? 0) > 60_000)
  if (cold.length > 0) {
    const w = cold.reduce((n, t) => n + (t.tokens?.write ?? 0), 0)
    out.push(
      `${cold.length}× wurde der Verlauf neu in den Cache geschrieben (zusammen ~${kt(w)} Tokens). Das passiert nach Pausen über 5 Min: Fragen bündeln oder den Cache-Wächter nutzen.`,
    )
  }
  const top = [...list].sort((a, b) => b.usd - a.usd)[0]
  if (top && top.usd >= 0.5) {
    out.push(`Teuerster Lauf: #${top.n} mit ${usd(top.usd)}. Klicke ihn an, um zu sehen, welche Werkzeuge dahinter stecken.`)
  }
  if (mcpTokens > 8_000) {
    out.push(`MCP-Werkzeuge belegen ~${kt(mcpTokens)} Tokens bei jedem Schritt. Nicht benötigte Server in den Einstellungen abschalten.`)
  }
  if (memTokens > 6_000) {
    out.push(`Anweisungsdateien (CLAUDE.md u. a.) belegen ~${kt(memTokens)} Tokens bei jedem Schritt. Kürzen oder aufteilen lohnt.`)
  }
  const msg = breakdown.find(c => /messages/i.test(c.name))
  const total = breakdown.reduce((n, c) => n + c.tokens, 0)
  if (msg && total > 0 && msg.tokens / total > 0.6) {
    out.push(`${Math.round((msg.tokens / total) * 100)}% des Kontexts ist Gesprächsverlauf. /compact oder bei neuem Thema /clear.`)
  }
  const sum = tools.reduce((n, t) => n + t.chars, 0)
  const big = [...tools].sort((a, b) => b.chars - a.chars)[0]
  if (big && sum > 0 && big.chars / sum > 0.4) {
    out.push(`${big.name} liefert ${Math.round((big.chars / sum) * 100)}% aller Werkzeug-Ergebnisse. Gezielter suchen (Grep, Zeilenbereiche) spart Kontext.`)
  }
  if (ctx >= 65) out.push(`Kontext ${Math.round(ctx)}% voll: jetzt kompaktieren, bevor das Limit leidet.`)
  out.push('Einfache Aufgaben mit kleinerem Modell oder niedrigem Aufwand starten.')
  out.push('Lange Dateien nie komplett lesen lassen; Bash-Ausgaben mit head/tail begrenzen.')
  return out
}

export const register: Register = on => {
  let lastUsd = 0
  let label = ''
  let prompt = ''
  let isSystem = false
  let ctxFrom = 0
  let cur = new Map<string, { n: number; chars: number }>()
  const total = new Map<string, { n: number; chars: number }>()
  const warned = new Set<string>()

  on('prompt.submit', async ($, e, next) => {
    const flat = e.text.replace(/\s+/g, ' ').trim()
    isSystem = flat.startsWith('<')
    label = isSystem ? 'Hintergrund-Meldung' : flat.slice(0, 60)
    prompt = isSystem ? flat.slice(0, 300) : e.text.slice(0, 1200)
    cur = new Map()
    isRunning = true
    ctxFrom = Math.round((await $.session.usage()).context.percent ?? 0)
    return next(e)
  })

  // Count what each tool brings back into the context.
  on('tool.call', async ($, e, next) => {
    const ran = await next(e)
    try {
      const chars = JSON.stringify(ran.result ?? ran.deny ?? '').length
      for (const m of [cur, total]) {
        const one = m.get(e.tool) ?? { n: 0, chars: 0 }
        m.set(e.tool, { n: one.n + 1, chars: one.chars + chars })
      }
    } catch {}
    return ran
  })

  // 1) Read guard: a big file without offset/limit is refused once, with the size.
  on('tool.call', { tool: 'Read' }, async ($, e, next) => {
    const isPartial = e.offset !== undefined || e.limit !== undefined || e.pages || e.allow_large
    if (isPartial || NO_GUARD.test(e.file_path) || (await read($, isTrimOn)) === false) {
      return next(e)
    }
    const stat = await $.fs.stat(e.file_path).catch(() => undefined)
    const key = `read:${e.file_path}`
    if (stat && stat.kind === 'file' && stat.size > BIG_FILE && !warned.has(key)) {
      warned.add(key)
      return {
        deny:
          `limit-guard: ${e.file_path} is ${Math.round(stat.size / 1024)} KB (~${Math.round(stat.size / 4000)}k tokens). ` +
          `Use Grep, or Read with offset/limit. If you really need all of it, repeat the same call.`,
      }
    }
    return next(e)
  })

  // 2) Trim huge Bash output: keep head and tail, say what was cut.
  on('tool.call', { tool: 'Bash' }, async ($, e, next) => {
    const ran = await next(e)
    if ((await read($, isTrimOn)) === false || ran.deny !== undefined) return ran
    const r = ran.result as { stdout?: unknown } | undefined
    const out = r?.stdout
    if (typeof out !== 'string' || out.length <= KEEP_HEAD + KEEP_TAIL + 2_000) return ran
    const cut = out.length - KEEP_HEAD - KEEP_TAIL
    await update($, saved, n => n + cut)
    const stdout =
      out.slice(0, KEEP_HEAD) +
      `\n[... limit-guard: ${cut} chars cut. Re-run with grep/head/tail or redirect to a file if you need them ...]\n` +
      out.slice(-KEEP_TAIL)
    return { ...ran, result: { ...(r as object), stdout } } as typeof ran
  })

  on('session.measure', async ($, e, next) => {
    const now = await $.clock.now()
    for (const r of e.rateLimits) {
      for (const level of [75, 90, 98]) {
        const key = `${r.kind}:${r.resetsAt}:${level}`
        if (r.percentUsed >= level && !warned.has(key)) {
          warned.add(key)
          const f = forecast(r, now)
          $.ui.toast(
            `${NAME[r.kind] ?? r.kind}-Limit ${Math.round(r.percentUsed)}%` +
              (f ? ` – Reset in ${fmt(f.resetIn)}` : '') +
              (level >= 90 ? ' · spare Tokens: /compact, /clear, kleineres Modell' : ''),
          )
        }
      }
    }
    const ctx = e.context.percent
    if (ctx !== undefined) {
      const lvl = ctx >= 85 ? 85 : ctx >= 65 ? 65 : 0
      if (lvl && !warned.has(`ctx:${lvl}:${Math.floor(e.context.tokens! / 400_000)}`)) {
        warned.add(`ctx:${lvl}:${Math.floor(e.context.tokens! / 400_000)}`)
        $.ui.toast(
          `Kontext ${Math.round(ctx)}% voll – jeder Schritt liest alles erneut. Jetzt /compact oder /clear spart Limit.`,
        )
      }
    }
    return next(e)
  })

  on('turn.complete', async ($, e, next) => {
    isRunning = false
    const u = await $.session.usage()
    const now = u.cost?.usd ?? 0
    const tu = (e as { usage?: TurnUsage }).usage
    const tools: ToolStat[] = [...cur.entries()]
      .map(([name, s]) => ({ name, n: s.n, chars: s.chars }))
      .sort((a, b) => b.chars - a.chars)
    const t: Turn = {
      n: 0,
      usd: Math.max(0, now - lastUsd),
      ctxFrom,
      ctx: Math.round(u.context.percent ?? 0),
      label: label || '(ohne Text)',
      prompt,
      isSystem,
      ms: e.durationMs,
      tokens: tu
        ? {
            input: tu.input_tokens,
            output: tu.output_tokens,
            read: tu.cache_read_input_tokens,
            write: tu.cache_creation_input_tokens,
          }
        : null,
      tools,
    }
    lastUsd = now
    if ((await read($, isAutoCompact)) && (u.context.percent ?? 0) >= AUTO_AT) {
      $.ui.toast(`Kontext ${Math.round(u.context.percent ?? 0)}% – kompaktiere automatisch…`)
      await $.session.compact({ instructions: 'Keep: goal, decisions, open tasks, file paths touched.' })
    }
    await update($, turns, list =>
      [...list, { ...t, n: (list.at(-1)?.n ?? 0) + 1 }].slice(-100),
    )
    void armKeep($)
    return next(e)
  })

  on('session.start', async ($, e, next) => {
    await $.command.register({
      name: 'limit-guard',
      description: 'Zeigt Limit-Auslastung, Token-Verteilung und Läufe',
    })
    await $.command.register({ name: 'limit-compact', description: 'Jetzt kompaktieren' })
    await $.command.register({ name: 'limit-auto', description: 'Auto-Compact ein/aus' })
    await $.command.register({ name: 'limit-trim', description: 'Read-Schutz + Ausgaben kürzen ein/aus' })
    await $.command.register({
      name: 'limit-band',
      description: 'Limit-Band über dem Prompt ein-/ausblenden',
    })
    return next(e)
  })

  on('command.run', { command: 'limit-guard' }, async $ => {
    await update($, view, () => 0)
    await $.ui.open({ id: PANE, title: 'Limit Guard' })
    return { text: 'Limit-Guard-Pane geöffnet.' }
  })

  on('command.run', { command: 'limit-compact' }, async $ => {
    await $.session.compact({ instructions: 'Keep: goal, decisions, open tasks, file paths touched.' })
    return { text: 'Kompaktiert.' }
  })

  on('command.run', { command: 'limit-auto' }, async $ => {
    const on_ = await read($, isAutoCompact)
    await update($, isAutoCompact, () => !on_)
    return { text: on_ ? `Auto-Compact aus.` : `Auto-Compact an (ab ${AUTO_AT}% Kontext, nach dem Turn).` }
  })

  on('command.run', { command: 'limit-trim' }, async $ => {
    const t = await read($, isTrimOn)
    await update($, isTrimOn, () => !t)
    return { text: t ? 'Read-Schutz und Kürzen aus.' : 'Read-Schutz und Kürzen an.' }
  })

  on('command.run', { command: 'limit-band' }, async $ => {
    const hidden = await read($, isHidden)
    await update($, isHidden, () => !hidden)
    return { text: hidden ? 'Band an.' : 'Band aus.' }
  })

  on('ui.render', { component: 'AbovePrompt' }, async ($, e, next) => {
    if (e.props.hasSurvey || (await read($, isHidden))) return next(e)
    const u = await $.session.usage()
    const now = await $.clock.now()
    const { Box, Text, Button } = $.ui.resolve(e)

    const parts = u.rateLimits.map(r => {
      const f = forecast(r, now)
      let s = `${NAME[r.kind] ?? r.kind} ${Math.round(r.percentUsed)}%`
      if (f?.projected !== undefined) s += ` →~${Math.round(f.projected)}%`
      if (f) s += ` (Reset ${fmt(f.resetIn)})`
      return { s, hot: r.percentUsed >= 90 || !!f?.early }
    })
    const hot = parts.some(p => p.hot)
    const cache = u.promptCache
    const until = await read($, keepUntil)
    const keepOn = until > now
    const cacheTxt = cache
      ? cache.isWarm && cache.expiresAt
        ? `Cache warm ${fmt(cache.expiresAt - now)}${keepOn ? ' (Wächter)' : ''}`
        : 'Cache kalt'
      : ''
    const ctxTxt =
      u.context.percent !== undefined ? `Kontext ${Math.round(u.context.percent)}%` : ''
    const line =
      [...parts.map(p => p.s), ctxTxt, cacheTxt].filter(Boolean).join(' · ') ||
      'Limit-Guard: warte auf die erste Messung'

    const open = await read($, isOpen)
    const trim = await read($, isTrimOn)
    const auto = await read($, isAutoCompact)
    const ask = await read($, isKeepAsk)
    const nPings = await read($, pings)

    return (
      <Box flexDirection="column">
        <Box columnGap={1}>
          <Button
            key="toggle"
            label={open ? '▾' : '▸'}
            onPress={() => update($, isOpen, v => !v)}
          />
          <Text dimColor={!hot} bold={hot}>
            {hot ? '⚠ ' : ''}
            {line}
          </Text>
        </Box>
        {open && (
          <Box flexDirection="column" paddingLeft={4} paddingTop={1} rowGap={1}>
            <Box flexWrap="wrap" columnGap={2}>
              <Button
                key="trim"
                label={`Read-Schutz + Kürzen: ${trim ? 'AN' : 'aus'}`}
                onPress={() => update($, isTrimOn, v => !v)}
              />
              <Button
                key="auto"
                label={`Auto-Compact ab ${AUTO_AT}%: ${auto ? 'AN' : 'aus'}`}
                onPress={() => update($, isAutoCompact, v => !v)}
              />
            </Box>
            <Box flexWrap="wrap" columnGap={2}>
              <Button
                key="compact"
                label="Jetzt kompaktieren"
                onPress={() => {
                  void $.session.compact({ instructions: 'Keep: goal, decisions, open tasks, file paths touched.' })
                }}
              />
              <Button
                key="pane"
                label="Details und Läufe"
                onPress={() => {
                  void update($, view, () => 0)
                  void $.ui.open({ id: PANE, title: 'Limit Guard' })
                }}
              />
              <Button
                key="hide"
                label="Band ausblenden"
                onPress={() => update($, isHidden, () => true)}
              />
            </Box>
            {keepOn && (
              <Box flexWrap="wrap" columnGap={2}>
                <Text>
                  Cache-Wächter aktiv, noch {fmt(until - now)}, {nPings} Pings
                </Text>
                <Button key="keepoff" label="Wächter aus" onPress={() => stopKeep($)} />
              </Box>
            )}
            {!keepOn && !ask && (
              <Box>
                <Button
                  key="keep"
                  label="Cache warm halten …"
                  onPress={() => update($, isKeepAsk, () => true)}
                />
              </Box>
            )}
            {!keepOn && ask && (
              <Box flexDirection="column" rowGap={1}>
                <Text bold>
                  ⚠ Sendet kurz vor Ablauf kleine Anfragen (etwa alle 5 bis 55 Min, höchstens {PING_CAP}).
                  Jede kostet Tokens, die Wirkung auf dein 5h- und Wochenlimit ist unklar. Stoppt von
                  selbst, wenn der Cache schon kalt ist.
                </Text>
                <Box flexWrap="wrap" columnGap={2}>
                  <Button
                    key="keep90"
                    label="Ja, 90 Min"
                    onPress={() => {
                      void update($, pings, () => 0)
                      void update($, keepUntil, () => now + 90 * 60_000)
                      void update($, isKeepAsk, () => false)
                      void armKeep($)
                    }}
                  />
                  <Button
                    key="keep3h"
                    label="Ja, 3 Std"
                    onPress={() => {
                      void update($, pings, () => 0)
                      void update($, keepUntil, () => now + 3 * HOUR)
                      void update($, isKeepAsk, () => false)
                      void armKeep($)
                    }}
                  />
                  <Button
                    key="keepno"
                    label="Abbrechen"
                    onPress={() => update($, isKeepAsk, () => false)}
                  />
                </Box>
              </Box>
            )}
          </Box>
        )}
      </Box>
    )
  })

  on('ui.render', { component: 'Pane', requestId: PANE }, async ($, e) => {
    const { Box, Text, Button } = $.ui.resolve(e)
    const u = await $.session.usage({ breakdown: 'full' })
    const now = await $.clock.now()
    const list = await read($, turns)
    const sel = await read($, view)
    const room = Math.max(8, (e.viewport?.rows ?? 30) - 4)
    const savedChars = await read($, saved)

    // ---- detail of one run ----
    const t = sel > 0 ? list.find(x => x.n === sel) : undefined
    if (t) {
      const sum = t.tools.reduce((n, x) => n + x.chars, 0)
      return (
        <Box flexDirection="column" rowGap={1}>
          <Box columnGap={2}>
            <Button key="back" label="← Zurück" onPress={() => update($, view, () => 0)} />
            <Text bold>
              Lauf #{t.n} · {usd(t.usd)}
            </Text>
          </Box>
          <Text>{t.isSystem ? 'Ausgelöst durch eine Hintergrund-Meldung.' : 'Dein Prompt:'}</Text>
          <Text dimColor>{t.prompt || t.label}</Text>
          <Box flexDirection="column">
            <Text bold>Zahlen</Text>
            <Text>
              Kontext {t.ctxFrom}% → {t.ctx}% ({t.ctx - t.ctxFrom >= 0 ? '+' : ''}
              {t.ctx - t.ctxFrom} Punkte) · Dauer {Math.round(t.ms / 1000)} s
            </Text>
            {t.tokens && (
              <Text>
                Eingabe {kt(t.tokens.input)} · Ausgabe {kt(t.tokens.output)} · Cache gelesen{' '}
                {kt(t.tokens.read)} · Cache geschrieben {kt(t.tokens.write)}
              </Text>
            )}
            {!t.tokens && <Text dimColor>Keine Token-Aufteilung für diesen Lauf.</Text>}
          </Box>
          <Box flexDirection="column">
            <Text bold>Werkzeuge in diesem Lauf</Text>
            {t.tools.length === 0 && <Text dimColor>Keine.</Text>}
            {t.tools.map(x => (
              <Text>
                {x.name} ×{x.n} · ~{kt(x.chars / 4)} Tokens Ergebnis
                {sum > 0 ? ` (${Math.round((x.chars / sum) * 100)}%)` : ''}
              </Text>
            ))}
          </Box>
          <Box flexDirection="column">
            <Text bold>Was das heißt</Text>
            {(t.tokens?.write ?? 0) > 60_000 && (
              <Text dimColor>
                • Hier wurden ~{kt(t.tokens?.write ?? 0)} Tokens neu in den Cache geschrieben: der Cache
                war kalt (Pause über 5 Min oder Modellwechsel).
              </Text>
            )}
            {t.isSystem && (
              <Text dimColor>• Ein Lauf nur wegen einer Meldung. Viele davon: weniger parallele Agenten.</Text>
            )}
            {sum / 4 > 20_000 && (
              <Text dimColor>• Große Werkzeug-Ergebnisse: gezielter suchen oder Ausgaben begrenzen.</Text>
            )}
            {t.usd >= 0.5 && <Text dimColor>• Teurer Lauf: viele Schritte, jeder liest den ganzen Kontext.</Text>}
            {t.usd < 0.5 && (t.tokens?.write ?? 0) <= 60_000 && sum / 4 <= 20_000 && !t.isSystem && (
              <Text dimColor>• Unauffällig.</Text>
            )}
          </Box>
        </Box>
      )
    }

    // ---- overview ----
    const b = u.context.breakdown
    const cats = (b?.categories ?? [])
      .filter(c => c.tokens > 0 && !/free|buffer/i.test(c.name))
      .sort((a, c) => c.tokens - a.tokens)
    const catSum = cats.reduce((n, c) => n + c.tokens, 0)
    const mcpTokens = (b?.mcpTools ?? []).reduce((n, c) => n + c.tokens, 0)
    const memTokens = (b?.memoryFiles ?? []).reduce((n, c) => n + (c as { tokens?: number }).tokens!, 0) || 0
    const mcpTop = [...(b?.mcpTools ?? [])].sort((a, c) => c.tokens - a.tokens).slice(0, 4)
    const sessionTools: ToolStat[] = [...(await read($, turns))]
      .flatMap(x => x.tools)
      .reduce<ToolStat[]>((acc, x) => {
        const one = acc.find(y => y.name === x.name)
        if (one) {
          one.n += x.n
          one.chars += x.chars
        } else acc.push({ ...x })
        return acc
      }, [])
      .sort((a, c) => c.chars - a.chars)
    const toolSum = sessionTools.reduce((n, x) => n + x.chars, 0)
    const tips = tipsFor(list, cats, mcpTokens, memTokens, sessionTools, u.context.percent ?? 0)
    const runs = [...list].reverse().slice(0, Math.max(10, room - 24))

    return (
      <Box flexDirection="column" rowGap={1}>
        <Box flexDirection="column">
          <Text bold>Limits</Text>
          {u.rateLimits.length === 0 && <Text dimColor>Noch keine Messwerte.</Text>}
          {u.rateLimits.map(r => {
            const f = forecast(r, now)
            return (
              <Text>
                {NAME[r.kind] ?? r.kind}: {Math.round(r.percentUsed)}%
                {f ? `, Reset in ${fmt(f.resetIn)}` : ''}
                {f?.projected !== undefined ? `, Prognose ~${Math.round(f.projected)}%` : ''}
                {f?.early && f.hitIn !== undefined ? ` – Limit in ~${fmt(f.hitIn)}, VOR dem Reset!` : ''}
              </Text>
            )
          })}
          <Text dimColor>
            Kosten dieser Session ~{usd(u.cost?.usd ?? 0)} (Schätzung) · Gekürzt: ~{kt(savedChars / 4)} Tokens
          </Text>
        </Box>

        <Box flexDirection="column">
          <Text bold>Wohin gehen die Tokens? (Kontext jetzt: {Math.round(u.context.percent ?? 0)}%)</Text>
          {cats.length === 0 && <Text dimColor>Noch keine Aufteilung.</Text>}
          {cats.map(c => (
            <Text>
              {bar((c.tokens / Math.max(1, catSum)) * 100)} {c.name} {kt(c.tokens)} (
              {Math.round((c.tokens / Math.max(1, catSum)) * 100)}%)
            </Text>
          ))}
          {mcpTop.length > 0 && (
            <Text dimColor>
              Größte MCP-Werkzeuge: {mcpTop.map(m => `${m.serverName}/${m.name} ${kt(m.tokens)}`).join(' · ')}
            </Text>
          )}
        </Box>

        <Box flexDirection="column">
          <Text bold>Was Werkzeuge in den Kontext bringen</Text>
          {sessionTools.length === 0 && <Text dimColor>Noch nichts.</Text>}
          {sessionTools.slice(0, 6).map(x => (
            <Text>
              {bar((x.chars / Math.max(1, toolSum)) * 100)} {x.name} ×{x.n} · ~{kt(x.chars / 4)} Tokens
            </Text>
          ))}
        </Box>

        <Box flexDirection="column">
          <Text bold>Spar-Tipps für diese Session</Text>
          {tips.map(x => (
            <Text dimColor>• {x}</Text>
          ))}
        </Box>

        <Box flexDirection="column">
          <Text bold>Läufe (anklicken für Details)</Text>
          {runs.length === 0 && <Text dimColor>Noch keine.</Text>}
          {runs.map(x => (
            <Button
              key={`run${x.n}`}
              label={`#${x.n}  ${usd(x.usd)}  ctx ${x.ctx}%  ${x.label}`}
              onPress={() => update($, view, () => x.n)}
            />
          ))}
        </Box>
      </Box>
    )
  })
}
