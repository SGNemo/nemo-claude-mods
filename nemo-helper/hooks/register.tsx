import { atom, read, update } from 'claude-code'
import type { Register } from 'claude-code'

import type { Note, Touched } from '../types'

const PANE = 'nemo'
const files = atom({ plugin: 'nemo-helper', key: 'files' } as const, [], { shape: 'files-1' })
const git = atom({ plugin: 'nemo-helper', key: 'git' } as const, '')
const out = atom({ plugin: 'nemo-helper', key: 'out' } as const, '')
const isBusy = atom({ plugin: 'nemo-helper', key: 'isBusy' } as const, false)
const notes = atom({ plugin: 'nemo-helper', key: 'notes' } as const, [], { shape: 'notes-1' })
const isAutoOn = atom({ plugin: 'nemo-helper', key: 'isAutoOn' } as const, true)
const isGuardOn = atom({ plugin: 'nemo-helper', key: 'isGuardOn' } as const, true)

const MAP: [string, string][] = [
  ['web/src/core', 'Framework: db, sync, time, i18n, platform'],
  ['web/src/modules/<id>', 'Module (Widget, Onboarding, Seed, identity)'],
  ['web/src/ui · layout · home', 'Gemeinsame Komponenten, Layout, Start'],
  ['web/src/strings.ts + i18n/locales/en', 'UI-Texte DE + EN (gleiche Keys)'],
  ['web/src-tauri', 'Tauri-Shell, Rust-Crates'],
  ['server/ · mcp/ · extension/', 'Sync-Server, MCP, Brave-Extension'],
  ['docs/ · .changes/', 'Doku; Change-Note vor jedem PR'],
]

let isDirty = false // code edited since the last auto check
let isI18nDirty = false

const CODE = /(^|\/)(web|server|mcp|extension|packages)\/(?!.*\.(md|test\.[tj]sx?|spec\.[tj]sx?)$)/
const I18N = /(web\/src\/strings\.ts|web\/src\/i18n\/locales\/en\/)/

const BASH_RULES: [RegExp, string][] = [
  [/git\s+push\b[^|;&]*(--force|--force-with-lease|\s-f\b)/, 'Kein Force-Push.'],
  [/git\s+push\b[^|;&]*\b(origin\s+)?(main|master)\b/, 'Nie auf main pushen.'],
  [/git\s+tag\b/, 'Tags/Releases nur durch den Maintainer.'],
  [/git\s+rebase\b/, '`develop` per Merge reinholen, kein Rebase.'],
  [/playwright\s+install/, 'Nie `playwright install`; Chromium liegt in /opt/pw-browsers/chromium.'],
  [/gh\s+pr\s+merge\b/, 'PRs nicht selbst mergen.'],
]

function violation(path: string, text: string): string | undefined {
  const p = path.replace(/\\/g, '/')
  const isTest = /\.(test|spec)\.[tj]sx?$|\/e2e\/|\/tests?\//.test(p)
  const isSrc = /(^|\/)web\/src\//.test(p) && !isTest
  if (isSrc && !/\/core\/time\//.test(p) && /\bDate\.now\(\)/.test(text))
    return '`Date.now()` in Logik verboten: `now()`/`today()` aus core/time/now.ts nutzen.'
  if (/(^|\/)web\/src\/modules\//.test(p) && !isTest && /from\s+['"]@\/core\/db\/db['"]/.test(text))
    return 'Module importieren nie `@/core/db/db`: Schreiben nur über `createRepo`.'
  if (isSrc && !/\/i18n\//.test(p) && /['"]de-DE['"]/.test(text))
    return 'Kein festes `de-DE`: Format über `core/i18n/format`.'
  if (/\.module\.css$/.test(p) && /#[0-9a-fA-F]{3,8}\b/.test(text))
    return 'Keine Hex-Farben in CSS-Modules: Tokens aus `ui/tokens.css`.'
  return undefined
}

async function track($: any, path: string, kind: 'r' | 'e') {
  await update($, files, (list: Touched[]) => {
    const one = list.find(f => f.path === path) ?? { path, reads: 0, edits: 0 }
    const next = { ...one, reads: one.reads + (kind === 'r' ? 1 : 0), edits: one.edits + (kind === 'e' ? 1 : 0) }
    return [next, ...list.filter(f => f.path !== path)].slice(0, 60)
  })
}

async function refreshGit($: any) {
  const r = await $.process.run(['git', 'status', '-sb']).catch(() => undefined)
  if (!r) return
  const lines = String(r.stdout).split('\n').filter(Boolean)
  const head = (lines[0] ?? '').replace(/^## /, '')
  const n = Math.max(0, lines.length - 1)
  await update($, git, () => `${head} · ${n} Änderung${n === 1 ? '' : 'en'}`)
  $.ui.status(`${head.split('...')[0]} · ${n}Δ`)
}

function mark(path: string) {
  const p = path.replace(/\\/g, '/')
  if (CODE.test(p)) isDirty = true
  if (I18N.test(p)) isI18nDirty = true
}

function field(text: string, key: string): string[] {
  return [...text.matchAll(new RegExp(`^${key}:\\s*(.+)$`, 'gm'))].map(m => m[1]!.trim())
}

async function refreshNotes($: any) {
  const st = await $.process.run(['git', 'status', '--porcelain', '--', '.changes']).catch(() => undefined)
  const df = await $.process
    .run(['git', 'diff', '--name-only', 'origin/develop...HEAD', '--', '.changes'])
    .catch(() => undefined)
  const paths = new Set<string>()
  for (const l of String(st?.stdout ?? '').split('\n'))
    if (l.length > 3 && !l.startsWith(' D') && !l.startsWith('D ')) paths.add(l.slice(3).trim())
  for (const l of String(df?.stdout ?? '').split('\n')) if (l.trim()) paths.add(l.trim())
  const found: Note[] = []
  for (const path of [...paths].filter(x => x.endsWith('.md'))) {
    const c = await $.process.run(['cat', path]).catch(() => undefined)
    const text = String(c?.stdout ?? '')
    const de = field(text, 'de')
    const en = field(text, 'en')
    const type = field(text, 'type')
    const area = field(text, 'area')
    de.forEach((d, i) => found.push({ file: path, type: type[i] ?? '', area: area[i] ?? '', de: d, en: en[i] ?? '' }))
  }
  await update($, notes, () => found)
  return found
}

// After a turn: i18n check when strings changed, then check + test when code changed.
async function afterTurn($: any) {
  if (!(await read($, isAutoOn)) || (await read($, isBusy))) return
  if (isI18nDirty) {
    isI18nDirty = false
    await run($, ['npm', 'run', 'check:i18n'], 'web', 'i18n')
  }
  if (isDirty) {
    isDirty = false
    const ok = await run($, ['npm', 'run', 'check'], 'web', 'check')
    if (ok) await run($, ['npm', 'test'], 'web', 'test')
    const found = await refreshNotes($)
    if (found.length === 0)
      $.ui.toast('Keine Change-Note: `npm run change` (oder Label no-changelog bei Doku/Tests/CI)')
  }
}

async function run($: any, argv: string[], cwd?: string, label?: string): Promise<boolean> {
  if (await read($, isBusy)) return false
  await update($, isBusy, () => true)
  await update($, out, () => `$ ${argv.join(' ')}\n…läuft`)
  const r = await $.process
    .run(argv, { cwd, timeoutMs: 600_000 })
    .catch((x: Error) => ({ exitCode: -1, stdout: '', stderr: x.message }))
  const text = `${r.stdout}\n${r.stderr}`.trim().split('\n').slice(-25).join('\n')
  await update($, out, () => `$ ${argv.join(' ')}  → exit ${r.exitCode}\n${text}`)
  await update($, isBusy, () => false)
  await refreshGit($)
  if (label) {
    const last = text.split('\n').filter(Boolean).slice(-1)[0] ?? ''
    $.ui.toast(r.exitCode === 0 ? `✓ ${label} ok` : `✗ ${label} fehlgeschlagen: ${last.slice(0, 80)}`)
  }
  return r.exitCode === 0
}

export const register: Register = on => {
  on('session.start', async ($, e, next) => {
    await $.command.register({ name: 'nemo', description: 'Nemo-Projekt-Pane öffnen' })
    await $.command.register({ name: 'nemo-guard', description: 'Regel-Wächter (CLAUDE.md) ein/aus' })
    await refreshGit($)
    await refreshNotes($)
    void $.ui.open({ id: PANE, title: 'Nemo' })
    return next(e)
  })

  on('command.run', { command: 'nemo' }, async $ => {
    await refreshGit($)
    await refreshNotes($)
    await $.ui.open({ id: PANE, title: 'Nemo' })
    return { text: 'Nemo-Pane geöffnet.' }
  })

  on('command.run', { command: 'nemo-guard' }, async $ => {
    const was = await read($, isGuardOn)
    await update($, isGuardOn, () => !was)
    return { text: was ? 'Regel-Wächter aus.' : 'Regel-Wächter an.' }
  })

  on('turn.complete', async ($, e, next) => {
    await refreshGit($)
    void afterTurn($)
    return next(e)
  })

  on('tool.call', { tool: 'Read' }, async ($, e, next) => {
    await track($, e.file_path, 'r')
    return next(e)
  })

  on('tool.call', { tool: 'Edit' }, async ($, e, next) => {
    await track($, e.file_path, 'e')
    mark(e.file_path)
    const why = (await read($, isGuardOn)) ? violation(e.file_path, e.new_string) : undefined
    return why ? { deny: `nemo-helper: ${why} (Schalter: /nemo-guard)` } : next(e)
  })

  on('tool.call', { tool: 'Write' }, async ($, e, next) => {
    await track($, e.file_path, 'e')
    mark(e.file_path)
    const why = (await read($, isGuardOn)) ? violation(e.file_path, e.content) : undefined
    return why ? { deny: `nemo-helper: ${why} (Schalter: /nemo-guard)` } : next(e)
  })

  on('tool.call', { tool: 'Bash' }, async ($, e, next) => {
    if (await read($, isGuardOn)) {
      const hit = BASH_RULES.find(([re]) => re.test(e.command))
      if (hit) return { deny: `nemo-helper: ${hit[1]} (Schalter: /nemo-guard)` }
    }
    return next(e)
  })

  on('ui.render', { component: 'Pane', requestId: PANE }, async ($, e) => {
    const { Box, Text, Button } = $.ui.resolve(e)
    const g = await read($, git)
    const list = await read($, files)
    const output = await read($, out)
    const busy = await read($, isBusy)
    const guard = await read($, isGuardOn)
    const auto = await read($, isAutoOn)
    const mine = await read($, notes)
    const room = Math.max(4, (e.viewport?.rows ?? 30) - 26)

    return (
      <Box flexDirection="column" rowGap={1}>
        <Box flexDirection="column">
          <Text bold>Git</Text>
          <Text>{g || 'noch nicht geladen'}</Text>
        </Box>

        <Box flexWrap="wrap" columnGap={2}>
          <Button key="refresh" label="Git aktualisieren" onPress={() => { void refreshGit($) }} />
          <Button key="chats" label="chats:status" onPress={() => { void run($, ['npm', 'run', 'chats:status'], 'web') }} />
          <Button key="check" label="check" onPress={() => { void run($, ['npm', 'run', 'check'], 'web') }} />
          <Button key="test" label="test" onPress={() => { void run($, ['npm', 'test'], 'web') }} />
          <Button
            key="auto"
            label={`Auto-Check nach Turn: ${auto ? 'AN' : 'aus'}`}
            onPress={() => update($, isAutoOn, v => !v)}
          />
          <Button
            key="guard"
            label={`Regel-Wächter: ${guard ? 'AN' : 'aus'}`}
            onPress={() => update($, isGuardOn, v => !v)}
          />
        </Box>
        {busy && <Text dimColor>Befehl läuft…</Text>}
        {output !== '' && <Text dimColor>{output}</Text>}

        <Box flexDirection="column">
          <Text bold>Patchnotes dieses Chats</Text>
          {mine.length === 0 && <Text dimColor>Noch keine Change-Note (npm run change).</Text>}
          {mine.map(n => (
            <Box flexDirection="column">
              <Text>
                [{n.type}/{n.area}] {n.de}
              </Text>
              <Text dimColor>      {n.en}</Text>
            </Box>
          ))}
        </Box>

        <Box flexDirection="column">
          <Text bold>Diese Session angefasst</Text>
          {list.length === 0 && <Text dimColor>Noch nichts.</Text>}
          {list.slice(0, room).map(f => (
            <Text>
              {f.edits > 0 ? '✎' : '·'} {f.path.replace(/^.*\/schweizer-taschenmesser\//, '')}
              <Text dimColor> {f.edits > 0 ? `${f.edits}× geändert ` : ''}{f.reads > 0 ? `${f.reads}× gelesen` : ''}</Text>
            </Text>
          ))}
        </Box>

        <Box flexDirection="column">
          <Text bold>Projektkarte</Text>
          {MAP.map(([p, d]) => (
            <Text>
              {p} <Text dimColor>{d}</Text>
            </Text>
          ))}
        </Box>
      </Box>
    )
  })
}
