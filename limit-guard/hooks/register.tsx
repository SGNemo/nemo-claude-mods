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

// ---- layout helpers (shared look with nemo-flow and nemo-helper) ----
const LABEL_W = 9 // label column of every band row
const PAD = 1 // left indent of every band row
const NB = '\u00a0' // keeps "5h 42%" together when a line wraps
const glue = (s: string) => s.replace(/ /g, NB)
const onOff = (name: string, on: boolean) => `${name} ${on ? 'AN' : 'aus'}`
const padR = (s: string, n: number) => (s.length >= n ? s.slice(0, n) : s + ' '.repeat(n - s.length))
const padL = (s: string, n: number) => (s.length >= n ? s : ' '.repeat(n - s.length) + s)
const cut = (s: string, n: number) => (s.length <= n ? s : `${s.slice(0, Math.max(1, n - 1))}…`)
const pctOf = (part: number, all: number) => (all > 0 ? Math.round((part / all) * 100) : 0)
const toolName = (n: string) => n.replace(/^mcp__(.+?)__/, '$1:')
// Bar cells filled for a percent, of a fixed width of 10.
const fill = (pct: number) => Math.max(0, Math.min(10, Math.round(pct / 10)))

// What a run's dollars went to, split by the API's price ratios (input = 1):
// output 5, cache read 0.1 (0.05 on the 5.5/5.2 generation), cache write 1.25 for 5 min, 2 for 1 h.
// A write with no lifetime counts as 1 h (Claude Code's default). The split shares the run's own usd.
type CostSplit = { read: number; write: number; input: number; output: number }
const KINDS: [keyof CostSplit, string][] = [
  ['read', 'Cache lesen'],
  ['write', 'Cache schreiben'],
  ['output', 'Ausgabe + Denken'],
  ['input', 'Eingabe neu'],
]
function costSplit(t: Turn): CostSplit | undefined {
  const k = t.tokens
  if (!k) return undefined
  const readF = /(opus|sonnet)-5-5|(fable|mythos)-5-2/.test(t.model ?? '') ? 0.05 : 0.1
  const w1h = k.w1h ?? k.write
  const w = {
    read: k.read * readF,
    write: w1h * 2 + Math.max(0, k.write - w1h) * 1.25,
    input: k.input,
    output: k.output * 5,
  }
  const sum = w.read + w.write + w.input + w.output
  if (!(sum > 0)) return undefined
  return {
    read: (t.usd * w.read) / sum,
    write: (t.usd * w.write) / sum,
    input: (t.usd * w.input) / sum,
    output: (t.usd * w.output) / sum,
  }
}
function addSplit(list: Turn[]): CostSplit {
  const out: CostSplit = { read: 0, write: 0, input: 0, output: 0 }
  for (const t of list) {
    const c = costSplit(t)
    if (c) for (const [key] of KINDS) out[key] += c[key]
  }
  return out
}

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
  const split = addSplit(list)
  const splitSum = split.read + split.write + split.input + split.output
  if (splitSum > 0.2) {
    const steps = list.reduce((n, t) => n + (t.steps ?? 0), 0)
    if (split.read / splitSum > 0.4)
      out.push(
        `${pctOf(split.read, splitSum)}% der Kosten: Kontext erneut lesen${steps ? ` (${steps} Schritte)` : ''}. Jeder Schritt liest alles: neue Session pro Paket, früher /compact.`,
      )
    if (split.write / splitSum > 0.35)
      out.push(
        `${pctOf(split.write, splitSum)}% der Kosten: Cache schreiben (40× teurer als lesen). Große Werkzeug-Ausgaben, Kompaktieren, Pausen über 1 h und Modellwechsel schreiben neu.`,
      )
    if (split.output / splitSum > 0.3)
      out.push(`${pctOf(split.output, splitSum)}% der Kosten: Ausgabe und Denken. Niedrigerer Aufwand oder Sonnet für Routine.`)
  }
  const sys = list.filter(t => t.isSystem)
  if (sys.length >= 3) {
    const cost = sys.reduce((n, t) => n + t.usd, 0)
    out.push(
      `${sys.length} Läufe (${usd(cost)}) nur durch Hintergrund-Meldungen. Weniger parallele Agenten, PR-Beobachtung beenden.`,
    )
  }
  const cold = list.filter(t => (t.tokens?.write ?? 0) > 60_000)
  if (cold.length > 0) {
    const w = cold.reduce((n, t) => n + (t.tokens?.write ?? 0), 0)
    out.push(
      `${cold.length}× über 60k Tokens in den Cache geschrieben (zusammen ~${kt(w)}): kalter Cache, Kompaktieren oder große Ausgaben.`,
    )
  }
  const top = [...list].sort((a, b) => b.usd - a.usd)[0]
  if (top && top.usd >= 0.5) {
    out.push(`Teuerster Lauf #${top.n}: ${usd(top.usd)}. Unten anklicken für Details.`)
  }
  if (mcpTokens > 8_000) {
    out.push(`MCP-Werkzeuge: ~${kt(mcpTokens)} Tokens pro Schritt. Unnötige Server abschalten.`)
  }
  if (memTokens > 6_000) {
    out.push(`CLAUDE.md u. a.: ~${kt(memTokens)} Tokens pro Schritt. Kürzen lohnt.`)
  }
  const msg = breakdown.find(c => /messages/i.test(c.name))
  const total = breakdown.reduce((n, c) => n + c.tokens, 0)
  if (msg && total > 0 && msg.tokens / total > 0.6) {
    out.push(`${Math.round((msg.tokens / total) * 100)}% des Kontexts ist Verlauf: /compact, bei neuem Thema /clear.`)
  }
  const sum = tools.reduce((n, t) => n + t.chars, 0)
  const big = [...tools].sort((a, b) => b.chars - a.chars)[0]
  if (big && sum > 0 && big.chars / sum > 0.4) {
    out.push(`${big.name} liefert ${Math.round((big.chars / sum) * 100)}% der Werkzeug-Ergebnisse: gezielter suchen (Grep, Zeilenbereiche).`)
  }
  if (ctx >= 65) out.push(`Kontext ${Math.round(ctx)}% voll: jetzt kompaktieren.`)
  out.push('Einfache Aufgaben: kleineres Modell oder niedriger Aufwand.')
  out.push('Große Dateien nicht ganz lesen, Bash-Ausgaben mit head/tail begrenzen.')
  return out
}

export const register: Register = on => {
  let lastUsd = 0
  let startUsd: number | undefined // session cost when the running prompt started
  let steps = 0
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
    steps = 0
    const u0 = await $.session.usage()
    ctxFrom = Math.round(u0.context.percent ?? 0)
    startUsd = u0.cost?.usd
    $.ui.invalidate('ui.render')
    return next(e)
  })

  // Count the model requests of a turn: each one reads the whole context again.
  on('turn.step', async function* ($, e, next) {
    steps += 1
    return yield* next(e)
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
      // From the cost when the prompt started; a run seen without its start (after a reload) falls back.
      usd: startUsd !== undefined ? Math.max(0, now - startUsd) : lastUsd > 0 ? Math.max(0, now - lastUsd) : 0,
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
            w1h: tu.ephemeral_1h_input_tokens,
          }
        : null,
      tools,
      model: tu?.model,
      steps,
    }
    lastUsd = now
    startUsd = undefined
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

  // Band: one row "Limit", unfolding to "Schalter" and "Aktion" rows under the same label column.
  on('ui.render', { component: 'AbovePrompt' }, async ($, e, next) => {
    if (e.props.hasSurvey || (await read($, isHidden))) return next(e)
    const u = await $.session.usage()
    const now = await $.clock.now()
    const { Box, Text, Button } = $.ui.resolve(e)
    const isNarrow = e.props.bodyColumns < 72

    const parts = u.rateLimits.map(r => {
      const f = forecast(r, now)
      let s = `${NAME[r.kind] ?? r.kind} ${Math.round(r.percentUsed)}%`
      if (!isNarrow && f?.projected !== undefined) s += ` →~${Math.round(f.projected)}%`
      if (f) s += ` ↻${fmt(f.resetIn)}`
      return { s: glue(s), hot: r.percentUsed >= 90 || !!f?.early }
    })
    const hot = parts.some(p => p.hot)
    const cache = u.promptCache
    const until = await read($, keepUntil)
    const keepOn = until > now
    const cacheTxt = cache
      ? cache.isWarm && cache.expiresAt
        ? glue(`Cache ${fmt(cache.expiresAt - now)}${keepOn ? ' gehalten' : ''}`)
        : glue('Cache kalt')
      : ''
    const ctxTxt =
      u.context.percent !== undefined
        ? glue(`${isNarrow ? 'Ktx' : 'Kontext'} ${Math.round(u.context.percent)}%`)
        : ''
    const line = [...parts.map(p => p.s), ctxTxt, cacheTxt].filter(Boolean).join(' · ') || 'warte auf Messung'

    const open = await read($, isOpen)
    const trim = await read($, isTrimOn)
    const auto = await read($, isAutoCompact)
    const ask = await read($, isKeepAsk)
    const nPings = await read($, pings)

    return (
      <Box flexDirection="column" paddingLeft={PAD}>
        <Box columnGap={2}>
          <Box width={LABEL_W} flexShrink={0}>
            <Text dimColor>Limit</Text>
          </Box>
          <Box flexGrow={1} flexShrink={1}>
            <Text bold={hot} color={hot ? 'warning' : undefined}>
              {hot ? '⚠ ' : ''}
              {line}
            </Text>
          </Box>
          <Button
            key="toggle"
            dimColor
            label={open ? '▾ weniger' : '▸ mehr'}
            onPress={() => update($, isOpen, v => !v)}
          />
        </Box>
        {open && (
          <Box columnGap={2}>
            <Box width={LABEL_W} flexShrink={0}>
              <Text dimColor>Schalter</Text>
            </Box>
            <Box flexWrap="wrap" columnGap={1} flexShrink={1}>
              <Button key="trim" label={onOff('Kürzen', trim)} onPress={() => update($, isTrimOn, v => !v)} />
              <Button
                key="auto"
                label={onOff(`Auto-Compact ${AUTO_AT}%`, auto)}
                onPress={() => update($, isAutoCompact, v => !v)}
              />
              {keepOn ? (
                <Button
                  key="keepoff"
                  label={`Cache halten AN · ${fmt(until - now)} · ${nPings}/${PING_CAP}`}
                  onPress={() => stopKeep($)}
                />
              ) : (
                <Button key="keep" label={onOff('Cache halten', false)} onPress={() => update($, isKeepAsk, () => true)} />
              )}
            </Box>
          </Box>
        )}
        {open && !keepOn && ask && (
          <Box columnGap={2}>
            <Box width={LABEL_W} flexShrink={0}>
              <Text bold>Sicher?</Text>
            </Box>
            <Box flexWrap="wrap" columnGap={1} flexShrink={1}>
              <Text bold>{glue(`⚠ bis ${PING_CAP} Pings,`)} {glue('kosten Tokens')}</Text>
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
              <Button key="keepno" dimColor label="Abbrechen" onPress={() => update($, isKeepAsk, () => false)} />
            </Box>
          </Box>
        )}
        {open && (
          <Box columnGap={2}>
            <Box width={LABEL_W} flexShrink={0}>
              <Text dimColor>Aktion</Text>
            </Box>
            <Box flexWrap="wrap" columnGap={1} flexShrink={1}>
              <Button
                key="compact"
                label="Kompaktieren"
                onPress={() => {
                  void $.session.compact({ instructions: 'Keep: goal, decisions, open tasks, file paths touched.' })
                }}
              />
              <Button
                key="pane"
                label="Details"
                onPress={() => {
                  void update($, view, () => 0)
                  void $.ui.open({ id: PANE, title: 'Limit Guard' })
                }}
              />
              <Button key="hide" dimColor label="Band aus" onPress={() => update($, isHidden, () => true)} />
            </Box>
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
    // Cells across inside the pane (bodyColumns), not the whole window: tables must fit it.
    const W = Math.max(34, Math.min(90, (e.props.bodyColumns ?? e.viewport?.columns ?? 60) - 4))
    // Name column of the tables; numbers stand left of it so a narrow pane only cuts names.
    const NAME_W = Math.max(8, W - 28)

    const heading = (title: string, meta?: string) => (
      <Text>
        <Text bold>{title}</Text>
        {meta ? <Text dimColor>{`  ${meta}`}</Text> : ''}
      </Text>
    )
    // Bar of 10 cells: heavy line for the share, light line for the rest (box-drawing glyphs, one line high
    // in every monospaced face). Readable without color; the color only adds to it.
    const bar = (pct: number, isHot = false) => (
      <Text>
        <Text color={isHot ? 'warning' : 'suggestion'}>{'━'.repeat(fill(pct))}</Text>
        <Text dimColor>{'─'.repeat(10 - fill(pct))}</Text>
      </Text>
    )
    // One table row: bar, right-aligned numbers, then the name (cut first when the pane is narrow).
    const row = (pct: number, nums: string, name: string, isDim = false) => (
      <Text wrap="truncate-end">
        {bar(pct)} {nums} <Text dimColor={isDim}>{cut(name, NAME_W)}</Text>
      </Text>
    )
    const bullet = (x: string) => (
      <Box columnGap={1} alignItems="flex-start">
        <Text dimColor>•</Text>
        <Box flexShrink={1}>
          <Text dimColor>{x}</Text>
        </Box>
      </Box>
    )
    const splitRows = (c: CostSplit) => {
      const sum = c.read + c.write + c.input + c.output
      return KINDS.map(([key, name]) => row(pctOf(c[key], sum), `${padL(usd(c[key]), 7)} ${padL(`${pctOf(c[key], sum)}%`, 4)}`, name))
    }

    // ---- detail of one run ----
    const t = sel > 0 ? list.find(x => x.n === sel) : undefined
    if (t) {
      const sum = t.tools.reduce((n, x) => n + x.chars, 0)
      const delta = t.ctx - t.ctxFrom
      const split = costSplit(t)
      const kv: [string, string][] = [
        ['Kontext', `${t.ctxFrom}% → ${t.ctx}% (${delta >= 0 ? '+' : ''}${delta})`],
        ['Dauer', `${Math.round(t.ms / 1000)} s`],
      ]
      if (t.steps) kv.push(['Schritte', `${t.steps} · Ø ${usd(t.usd / t.steps)}`])
      if (t.model) kv.push(['Modell', t.model])
      if (t.tokens) {
        kv.push(
          ['Cache gel.', kt(t.tokens.read)],
          ['Cache neu', `${kt(t.tokens.write)}${t.tokens.w1h !== undefined ? ` (1 h: ${kt(t.tokens.w1h)})` : ''}`],
          ['Eingabe', kt(t.tokens.input)],
          ['Ausgabe', kt(t.tokens.output)],
        )
      }
      const notesFor: string[] = []
      if ((t.tokens?.write ?? 0) > 60_000)
        notesFor.push(`~${kt(t.tokens?.write ?? 0)} Tokens in den Cache geschrieben: kalter Cache, Kompaktieren oder große Ausgaben.`)
      if (t.steps && t.steps >= 30) notesFor.push(`${t.steps} Schritte: jeder liest den ganzen Kontext erneut.`)
      if (t.isSystem) notesFor.push('Lauf nur wegen einer Meldung. Viele davon: weniger Agenten.')
      if (sum / 4 > 20_000) notesFor.push('Große Werkzeug-Ergebnisse: gezielter suchen, Ausgaben begrenzen.')
      if (notesFor.length === 0) notesFor.push('Unauffällig.')

      return (
        <Box flexDirection="column" rowGap={1}>
          <Box columnGap={2} alignItems="center">
            <Button key="back" label="← Zurück" onPress={() => update($, view, () => 0)} />
            <Text bold>
              {glue(`Lauf #${t.n}`)} · {usd(t.usd)}
            </Text>
          </Box>

          <Box flexDirection="column">
            {heading(t.isSystem ? 'Auslöser' : 'Prompt', t.isSystem ? 'Hintergrund-Meldung' : undefined)}
            <Box paddingLeft={2}>
              <Text dimColor maxLines={6}>
                {t.prompt || t.label}
              </Text>
            </Box>
          </Box>

          {split && (
            <Box flexDirection="column">
              {heading('Kosten nach Art', 'Schätzung')}
              <Box mono flexDirection="column" paddingLeft={2}>
                {splitRows(split)}
              </Box>
            </Box>
          )}

          <Box flexDirection="column">
            {heading('Zahlen')}
            <Box mono flexDirection="column" paddingLeft={2}>
              {kv.map(([k, v]) => (
                <Text wrap="truncate-end">
                  <Text dimColor>{padR(k, 11)}</Text>
                  {v}
                </Text>
              ))}
              {!t.tokens && <Text dimColor>keine Token-Aufteilung</Text>}
            </Box>
          </Box>

          <Box flexDirection="column">
            {heading('Werkzeuge', t.tools.length ? `${t.tools.length} · ~${kt(sum / 4)} Tokens` : undefined)}
            <Box mono flexDirection="column" paddingLeft={2}>
              {t.tools.length === 0 && <Text dimColor>keine</Text>}
              {t.tools.map(x =>
                row(pctOf(x.chars, sum), `${padL(kt(x.chars / 4), 5)} ${padL(`×${x.n}`, 4)}`, toolName(x.name)),
              )}
            </Box>
          </Box>

          <Box flexDirection="column">
            {heading('Hinweise')}
            <Box flexDirection="column" paddingLeft={2}>
              {notesFor.map(bullet)}
            </Box>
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
    const sessionTools: ToolStat[] = [...list]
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
    const TITLE_W = Math.max(10, W - 24)
    const total = u.cost?.usd ?? 0
    const inRuns = list.reduce((n, x) => n + x.usd, 0)
    const outside = Math.max(0, total - inRuns)
    const split = addSplit(list)
    const hasSplit = split.read + split.write + split.input + split.output > 0
    const stepSum = list.reduce((n, x) => n + (x.steps ?? 0), 0)

    return (
      <Box flexDirection="column" rowGap={1}>
        <Box flexDirection="column">
          {heading('Limits', `gekürzt ~${kt(savedChars / 4)} Tokens`)}
          <Box mono flexDirection="column" paddingLeft={2}>
            {u.rateLimits.length === 0 && <Text dimColor>noch keine Messwerte</Text>}
            {u.rateLimits.map(r => {
              const f = forecast(r, now)
              const pct = Math.round(r.percentUsed)
              const isHot = r.percentUsed >= 90 || !!f?.early
              return (
                <Box flexDirection="column">
                  <Text wrap="truncate-end" bold={isHot}>
                    {padR(NAME[r.kind] ?? r.kind, 3)} {bar(pct, isHot)} {padL(`${pct}%`, 4)}
                    <Text dimColor>
                      {f ? `  ↻ ${fmt(f.resetIn)}` : ''}
                      {f?.projected !== undefined ? `  →~${Math.round(f.projected)}%` : ''}
                    </Text>
                  </Text>
                  {f?.early && f.hitIn !== undefined && (
                    <Text bold color="warning">
                      {'    '}⚠ voll in ~{fmt(f.hitIn)}, vor dem Reset
                    </Text>
                  )}
                </Box>
              )
            })}
          </Box>
        </Box>

        <Box flexDirection="column">
          {heading('Kosten', `Session ~${usd(total)} · Schätzung`)}
          <Box mono flexDirection="column" paddingLeft={2}>
            {hasSplit ? splitRows(split) : <Text dimColor>noch kein Lauf gemessen</Text>}
          </Box>
          <Box flexDirection="column" paddingLeft={2}>
            <Text dimColor wrap="truncate-end">
              {glue(`Läufe ${usd(inRuns)}`)}
              {stepSum ? ` · ${glue(`${stepSum} Schritte`)} · ${glue(`Ø ${usd(inRuns / stepSum)}`)}` : ''}
            </Text>
            {outside >= 0.01 && (
              <Text dimColor wrap="truncate-end">
                {glue(`außerhalb ${usd(outside)}`)}: vor Messbeginn, Kompaktieren, Pings
              </Text>
            )}
          </Box>
        </Box>

        <Box flexDirection="column">
          {heading('Kontext', `${Math.round(u.context.percent ?? 0)}% · ~${kt(u.context.tokens ?? catSum)} Tokens je Schritt`)}
          <Box mono flexDirection="column" paddingLeft={2}>
            {cats.length === 0 && <Text dimColor>noch keine Aufteilung</Text>}
            {cats.map(c =>
              row(pctOf(c.tokens, catSum), `${padL(kt(c.tokens), 5)} ${padL(`${pctOf(c.tokens, catSum)}%`, 4)}`, c.name),
            )}
          </Box>
          {mcpTop.length > 0 && (
            <Box flexDirection="column" paddingLeft={2}>
              <Text dimColor>Größte MCP-Werkzeuge</Text>
              <Box mono flexDirection="column" paddingLeft={2}>
                {mcpTop.map(m => (
                  <Text wrap="truncate-end">
                    {padL(kt(m.tokens), 5)} {cut(m.name.replace(/^mcp__.+?__/, ''), NAME_W + 4)}
                    <Text dimColor>{`  ${m.serverName}`}</Text>
                  </Text>
                ))}
              </Box>
            </Box>
          )}
        </Box>

        <Box flexDirection="column">
          {heading('Werkzeuge', sessionTools.length ? `~${kt(toolSum / 4)} Tokens Ergebnis` : undefined)}
          <Box mono flexDirection="column" paddingLeft={2}>
            {sessionTools.length === 0 && <Text dimColor>noch nichts</Text>}
            {sessionTools
              .slice(0, 6)
              .map(x => row(pctOf(x.chars, toolSum), `${padL(kt(x.chars / 4), 5)} ${padL(`×${x.n}`, 4)}`, toolName(x.name)))}
          </Box>
        </Box>

        <Box flexDirection="column">
          {heading('Spar-Tipps')}
          <Box flexDirection="column" paddingLeft={2}>
            {tips.map(bullet)}
          </Box>
        </Box>

        <Box flexDirection="column">
          {heading('Läufe', runs.length ? 'Nr. anklicken für Details' : undefined)}
          <Box flexDirection="column" paddingLeft={2}>
            {runs.length === 0 && !isRunning && <Text dimColor>noch keine</Text>}
            {(runs.length > 0 || isRunning) && (
              <Box columnGap={1}>
                <Box width={6} flexShrink={0}>
                  <Text dimColor>Nr</Text>
                </Box>
                <Box mono>
                  <Text dimColor>{`${padL('Kosten', 6)} ${padL('Schr', 4)} ${padL('Ktx', 4)}  Titel`}</Text>
                </Box>
              </Box>
            )}
            {isRunning && (
              <Box columnGap={1}>
                <Box width={6} flexShrink={0}>
                  <Text bold>▸</Text>
                </Box>
                <Box mono flexShrink={1}>
                  <Text wrap="truncate-end">
                    {padL('läuft', 6)} {padL(`${steps}`, 4)} {padL(`${ctxFrom}%`, 4)}{'  '}
                    <Text dimColor={isSystem}>{cut(label || '(ohne Text)', TITLE_W)}</Text>
                  </Text>
                </Box>
              </Box>
            )}
            {runs.map(x => (
              <Box columnGap={1}>
                <Box width={6} flexShrink={0}>
                  <Button key={`run${x.n}`} label={`#${x.n}`} onPress={() => update($, view, () => x.n)} />
                </Box>
                <Box mono flexShrink={1}>
                  <Text wrap="truncate-end">
                    {padL(usd(x.usd), 6)} {padL(x.steps ? `${x.steps}` : '–', 4)} {padL(`${x.ctx}%`, 4)}{'  '}
                    <Text dimColor={x.isSystem}>{cut(x.label, TITLE_W)}</Text>
                  </Text>
                </Box>
              </Box>
            ))}
          </Box>
        </Box>
      </Box>
    )
  })
}
