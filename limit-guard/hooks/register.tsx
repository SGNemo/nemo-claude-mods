import { atom, read, update } from 'claude-code'
import type { Register, SessionRateLimit } from 'claude-code'

import type { Turn } from '../types'

const PANE = 'limit-guard'
const turns = atom({ plugin: 'limit-guard', key: 'turns' } as const, [], {
  shape: 'turns-1',
})
const isHidden = atom({ plugin: 'limit-guard', key: 'isHidden' } as const, false)
const isTrimOn = atom({ plugin: 'limit-guard', key: 'isTrimOn' } as const, true)
const isAutoCompact = atom({ plugin: 'limit-guard', key: 'isAutoCompact' } as const, false)
const isOpen = atom({ plugin: 'limit-guard', key: 'isOpen' } as const, false)
const isKeepAsk = atom({ plugin: 'limit-guard', key: 'isKeepAsk' } as const, false)
const saved = atom({ plugin: 'limit-guard', key: 'saved' } as const, 0)

const BIG_FILE = 80_000 // bytes, about 20k tokens
const KEEP_HEAD = 4_000
const KEEP_TAIL = 6_000
const AUTO_AT = 80 // context percent
const NO_GUARD = /\.(pdf|png|jpe?g|gif|webp|ipynb)$/i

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

export const register: Register = on => {
  let lastUsd = 0
  let label = ''
  const warned = new Set<string>()

  on('prompt.submit', ($, e, next) => {
    label = e.text.replace(/\s+/g, ' ').slice(0, 40)
    return next(e)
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
    const u = await $.session.usage()
    const usd = u.cost?.usd ?? 0
    const t: Turn = {
      n: 0,
      usd: Math.max(0, usd - lastUsd),
      ctx: Math.round(u.context.percent ?? 0),
      label,
    }
    lastUsd = usd
    if ((await read($, isAutoCompact)) && (u.context.percent ?? 0) >= AUTO_AT) {
      $.ui.toast(`Kontext ${Math.round(u.context.percent ?? 0)}% – kompaktiere automatisch…`)
      await $.session.compact({ instructions: 'Keep: goal, decisions, open tasks, file paths touched.' })
    }
    await update($, turns, list =>
      [...list, { ...t, n: (list.at(-1)?.n ?? 0) + 1 }].slice(-100),
    )
    return next(e)
  })

  on('session.start', async ($, e, next) => {
    await $.command.register({
      name: 'limit-guard',
      description: 'Zeigt Limit-Auslastung, Hochrechnung und teuerste Turns',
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
    const { Box, Text } = $.ui.resolve(e)

    const parts = u.rateLimits.map(r => {
      const f = forecast(r, now)
      let s = `${NAME[r.kind] ?? r.kind} ${Math.round(r.percentUsed)}%`
      if (f?.projected !== undefined) s += ` →~${Math.round(f.projected)}%`
      if (f) s += ` (Reset ${fmt(f.resetIn)})`
      return { s, hot: r.percentUsed >= 90 || !!f?.early }
    })
    const hot = parts.some(p => p.hot)
    const cache = u.promptCache
    const cacheTxt = cache
      ? cache.isWarm && cache.expiresAt
        ? `Cache warm ${fmt(cache.expiresAt - now)}`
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
    const { Button } = $.ui.resolve(e)
    const keepName =
      (await $.command.list().catch(() => [])).find(c => c.name.endsWith('keepwarm'))?.name
    const ask = await read($, isKeepAsk)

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
                label="Details"
                onPress={() => {
                  void $.ui.open({ id: PANE, title: 'Limit Guard' })
                }}
              />
              <Button
                key="hide"
                label="Band ausblenden"
                onPress={() => update($, isHidden, () => true)}
              />
            </Box>
            {keepName !== undefined && !ask && (
              <Box flexWrap="wrap" columnGap={2}>
                <Button
                  key="keep"
                  label="Cache warm halten …"
                  onPress={() => update($, isKeepAsk, () => true)}
                />
                <Button
                  key="keepoff"
                  label="Cache-Pings aus"
                  onPress={() => {
                    void $.command.run({ command: keepName, args: 'off' })
                  }}
                />
              </Box>
            )}
            {keepName !== undefined && ask && (
              <Box flexDirection="column" rowGap={1}>
                <Text bold>
                  ⚠ Sendet im Hintergrund Ping-Anfragen (etwa alle 50 Min). Jeder Ping kostet Tokens,
                  die Wirkung auf dein 5h- und Wochenlimit ist unklar.
                </Text>
                <Box flexWrap="wrap" columnGap={2}>
                  <Button
                    key="keep90"
                    label="Ja, 90 Min"
                    onPress={() => {
                      void $.command.run({ command: keepName, args: '90m' })
                      void update($, isKeepAsk, () => false)
                    }}
                  />
                  <Button
                    key="keep3h"
                    label="Ja, 3 Std"
                    onPress={() => {
                      void $.command.run({ command: keepName, args: '3h' })
                      void update($, isKeepAsk, () => false)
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
    const { Box, Text } = $.ui.resolve(e)
    const u = await $.session.usage()
    const now = await $.clock.now()
    const list = await read($, turns)
    const top = [...list].sort((a, b) => b.usd - a.usd).slice(0, 5)
    const room = Math.max(3, (e.viewport?.rows ?? 24) - 16)

    return (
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
              {f?.early && f.hitIn !== undefined
                ? ` – Limit in ~${fmt(f.hitIn)}, VOR dem Reset!`
                : ''}
            </Text>
          )
        })}
        <Text bold>Session</Text>
        <Text>
          Kontext {Math.round(u.context.percent ?? 0)}% · Kosten ~$
          {(u.cost?.usd ?? 0).toFixed(2)} (Schätzung)
        </Text>
        <Text dimColor>
          Kürzen/Read-Schutz {(await read($, isTrimOn)) ? 'an' : 'aus'} · gespart ~
          {Math.round((await read($, saved)) / 4000)}k Tokens · Auto-Compact{' '}
          {(await read($, isAutoCompact)) ? 'an' : 'aus'}
        </Text>
        <Text bold>Teuerste Turns</Text>
        {top.map(t => (
          <Text>
            #{t.n} ${t.usd.toFixed(2)} ctx {t.ctx}% {t.label}
          </Text>
        ))}
        <Text bold>Letzte Turns</Text>
        {list.slice(-room).map(t => (
          <Text dimColor>
            #{t.n} ${t.usd.toFixed(2)} ctx {t.ctx}% {t.label}
          </Text>
        ))}
        <Text bold>Spar-Tipps</Text>
        <Text dimColor>• Kontext &gt;65%: /compact, bei Themenwechsel /clear</Text>
        <Text dimColor>• Pausen &gt;5 min kosten den Cache: Fragen bündeln</Text>
        <Text dimColor>• Einfache Aufgaben mit kleinerem Modell / niedrigem Effort</Text>
      </Box>
    )
  })
}
