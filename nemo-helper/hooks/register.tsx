import { atom, read, update } from 'claude-code'
import type { Register } from 'claude-code'

import type { Change, Learn, Note, Touched } from '../types'

const PANE = 'nemo'
const files = atom({ plugin: 'nemo-helper', key: 'files' } as const, [], { shape: 'files-1' })
const git = atom({ plugin: 'nemo-helper', key: 'git' } as const, '')
const out = atom({ plugin: 'nemo-helper', key: 'out' } as const, '')
const isBusy = atom({ plugin: 'nemo-helper', key: 'isBusy' } as const, false)
const notes = atom({ plugin: 'nemo-helper', key: 'notes' } as const, [], { shape: 'notes-1' })
const isAutoOn = atom({ plugin: 'nemo-helper', key: 'isAutoOn' } as const, true)
const changed = atom({ plugin: 'nemo-helper', key: 'changed' } as const, [], { shape: 'changed-1' })
const sel = atom({ plugin: 'nemo-helper', key: 'sel' } as const, '')
const diff = atom({ plugin: 'nemo-helper', key: 'diff' } as const, '')
const learn = atom({ plugin: 'nemo-helper', key: 'learn' } as const, [], { shape: 'learn-1' })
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

// ---- layout helpers (shared look with limit-guard and nemo-flow) ----
const LABEL_W = 9 // label column of every band row
const PAD = 1 // left indent of every band row
const onOff = (name: string, on: boolean) => `${name} ${on ? 'AN' : 'aus'}`
const padR = (s: string, n: number) => (s.length >= n ? s.slice(0, n) : s + ' '.repeat(n - s.length))
const padL = (s: string, n: number) => (s.length >= n ? s : ' '.repeat(n - s.length) + s)
const cut = (s: string, n: number) => (s.length <= n ? s : `${s.slice(0, Math.max(1, n - 1))}…`)
// Shortens a path from the left, keeping whole folder names: "…/modules/x/index.ts".
function shortPath(p: string, n: number): string {
  if (p.length <= n) return p
  const parts = p.split('/')
  let out = parts.pop() ?? p
  while (parts.length > 0 && `…/${parts[parts.length - 1]}/${out}`.length <= n) out = `${parts.pop()}/${out}`
  out = `…/${out}`
  return out.length <= n ? out : `…${out.slice(-(n - 1))}`
}

let isDirty = false // code edited since the last auto check
let isI18nDirty = false

const CODE = /(^|\/)(web|server|mcp|extension|packages)\/(?!.*\.(md|test\.[tj]sx?|spec\.[tj]sx?)$)/
const I18N = /(web\/src\/strings\.ts|web\/src\/i18n\/locales\/en\/)/

const PUSH_MAIN = 'Nie auf main pushen.'

/**
 * True when a `git push` in the command targets main/master. Looks at the push arguments only (not the whole text), so a branch name like
 * `fix/x-main` or the same words inside a commit message do not match. The destination of a refspec counts (`HEAD:main`, `+main`),
 * the source does not (`main:feature`).
 */
function pushesToMain(cmd: string): boolean {
  // Split at ; | && || and newlines, but not inside quotes: separators are found in a copy where quoted text is blanked out.
  const masked = cmd.replace(/"[^"]*"|'[^']*'/g, q => '_'.repeat(q.length))
  const segs: string[] = []
  let from = 0
  for (const s of masked.matchAll(/&&|\|\||[;|\n]/g)) {
    segs.push(cmd.slice(from, s.index))
    from = (s.index ?? 0) + s[0].length
  }
  segs.push(cmd.slice(from))
  for (const seg of segs) {
    const m = seg.trim().match(/^git(?:\s+-C\s+\S+)?\s+push\b(.*)$/)
    if (!m) continue
    const args = m[1].split(/\s+/).map(a => a.replace(/^['"]|['"]$/g, '')).filter(a => a && !a.startsWith('-'))
    for (const ref of args.slice(1)) {
      const dst = (ref.includes(':') ? ref.split(':').pop() ?? ref : ref).replace(/^\+/, '').replace(/^refs\/heads\//, '')
      if (dst === 'main' || dst === 'master') return true
    }
  }
  return false
}

const BASH_RULES: [RegExp, string][] = [
  [/git\s+push\b[^|;&]*(--force|--force-with-lease|\s-f\b)/, 'Kein Force-Push.'],
  [/git\s+tag\b/, 'Tags/Releases nur durch den Maintainer.'],
  [/git\s+rebase\b/, '`develop` per Merge reinholen, kein Rebase.'],
  [/playwright\s+install/, 'Nie `playwright install`; Chromium liegt in /opt/pw-browsers/chromium.'],
  [/gh\s+pr\s+merge\b/, 'PRs nicht selbst mergen.'],
]

const SECRET = /(AKIA[0-9A-Z]{16}|gh[pousr]_[A-Za-z0-9]{30,}|sk-ant-[A-Za-z0-9_-]{20,}|sk-[A-Za-z0-9]{32,}|xox[baprs]-[A-Za-z0-9-]{10,}|-----BEGIN [A-Z ]*PRIVATE KEY-----|AIza[0-9A-Za-z_-]{35})/
const SECRET_FILE = /(^|[\\/])(\.env(\..*)?|id_rsa|id_ed25519|credentials(\.json)?|.*\.pem|.*\.p12|.*\.keystore|.*\.jks)$/i
const RISKY: [RegExp, string][] = [
  [/\brm\s+(-[a-zA-Z]*r[a-zA-Z]*f?|-[a-zA-Z]*f[a-zA-Z]*r)\s+(\/|~|\.\.?\/?|\*|\$HOME|[A-Za-z]:[\\/]?)(\s|$)/, 'Löscht rekursiv Wurzel, Home, Projektordner oder alles.'],
  [/\brm\s+-[a-zA-Z]*r[a-zA-Z]*\s+[^|;&]*\*/, 'Löscht rekursiv mit Platzhalter *.'],
  [/\bgit\s+reset\s+--hard\b/, 'Verwirft alle ungespeicherten Änderungen.'],
  [/\bgit\s+clean\s+-[a-zA-Z]*f/, 'Löscht nicht verfolgte Dateien endgültig.'],
  [/\bgit\s+(checkout|restore)\s+(--\s+)?\.(\s|$)/, 'Verwirft alle Änderungen im Arbeitsordner.'],
  [/Remove-Item\b[^|;&]*-Recurse/i, 'Löscht rekursiv (PowerShell).'],
  [/\b(rd|rmdir)\s+\/s\b|\bdel\s+[^|;&]*\/s\b/i, 'Löscht rekursiv (Windows).'],
  [/\bdrop\s+(table|database)\b/i, 'Löscht eine Datenbank oder Tabelle.'],
]
const warnedCmd = new Set<string>()

function violation(path: string, text: string): string | undefined {
  const p = path.replace(/\\/g, '/')
  if (SECRET.test(text))
    return 'Das sieht nach einem Geheimnis (Schlüssel/Token) aus. Das Repo ist öffentlich: nur über `getPlatform().secrets` oder Umgebungsvariablen, nie in Dateien.'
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

// Runs a program by name. The desktop app starts without the user's shell PATH, so `npm` and `node`
// may be missing (ENOENT): then run the same command through the login shell (macOS/Linux),
// and as a last try through cmd.exe (Windows, where npm is npm.cmd).
const quote = (a: string) => (/^[\w@%+=:,./-]+$/.test(a) ? a : `'${a.replace(/'/g, `'\\''`)}'`)
async function spawn($: any, argv: string[], init?: { cwd?: string; timeoutMs?: number }) {
  try {
    return await $.process.run(argv, init)
  } catch (x) {
    if (!/ENOENT|not found|cannot find/i.test(String((x as Error)?.message ?? x))) throw x
  }
  const line = argv.map(quote).join(' ')
  try {
    return await $.process.run(['/bin/sh', '-c', 'exec "${SHELL:-/bin/sh}" -lic "$1"', 'sh', line], init)
  } catch {
    return await $.process.run(['cmd.exe', '/d', '/s', '/c', argv.join(' ')], init)
  }
}

async function track($: any, path: string, kind: 'r' | 'e') {
  await update($, files, (list: Touched[]) => {
    const one = list.find(f => f.path === path) ?? { path, reads: 0, edits: 0 }
    const next = { ...one, reads: one.reads + (kind === 'r' ? 1 : 0), edits: one.edits + (kind === 'e' ? 1 : 0) }
    return [next, ...list.filter(f => f.path !== path)].slice(0, 60)
  })
}

async function refreshChanges($: any) {
  const st = await $.process.run(['git', 'status', '--porcelain']).catch(() => undefined)
  const ns = await $.process.run(['git', 'diff', '--numstat', 'HEAD']).catch(() => undefined)
  const stat = new Map<string, [number, number]>()
  for (const l of String(ns?.stdout ?? '').split('\n')) {
    const m = l.split('\t')
    if (m.length >= 3) stat.set(m[2]!.replace(/\\/g, '/'), [Number(m[0]) || 0, Number(m[1]) || 0])
  }
  const list: Change[] = []
  for (const l of String(st?.stdout ?? '').split('\n')) {
    if (l.length < 4) continue
    const code = l.slice(0, 2).trim() || 'M'
    const path = l.slice(3).trim().replace(/^"|"$/g, '').replace(/\\/g, '/')
    const [add, del] = stat.get(path) ?? [0, 0]
    list.push({ path, code, add, del })
  }
  await update($, changed, () => list.slice(0, 80))
}

async function showDiff($: any, path: string) {
  await update($, sel, () => path)
  await update($, diff, () => '…lädt')
  let text = ''
  const r = await $.process.run(['git', 'diff', 'HEAD', '--', path]).catch(() => undefined)
  text = String(r?.stdout ?? '')
  if (!text.trim()) {
    const f = await spawn($, ['node', '-e', "const fs=require('fs');try{console.log(fs.readFileSync(process.argv[1],'utf8').split('\\n').slice(0,60).map(x=>'+'+x).join('\\n'))}catch(e){console.log('(keine Vorschau)')}", path])
      .catch(() => undefined)
    text = `Neue oder unveränderte Datei, Anfang:\n${String(f?.stdout ?? '(keine Vorschau)')}`
  }
  const lines = text.split('\n')
  const cut = lines.length > 120 ? [...lines.slice(0, 120), `… (${lines.length - 120} weitere Zeilen)`] : lines
  await update($, diff, () => cut.join('\n'))
}

const LEARN_RE = /\b(nein|nicht so|falsch|immer|nie|niemals|merk dir|ab jetzt|bitte nicht|stattdessen|remember|always|never|from now on|don't|do not)\b/i

async function saveLearn($: any, text: string, isGlobal: boolean) {
  const script =
    "const fs=require('fs'),os=require('os'),path=require('path');" +
    "const [a,t]=process.argv.slice(1);const p=a==='GLOBAL'?path.join(os.homedir(),'.claude','CLAUDE.md'):a;" +
    "let s='';try{s=fs.readFileSync(p,'utf8')}catch{};" +
    "if(!/^## Learned rules/m.test(s)) s=s.replace(/\\s*$/,'')+'\\n\\n## Learned rules\\n';" +
    "s=s.replace(/\\s*$/,'\\n')+'- '+t+'\\n';fs.mkdirSync(path.dirname(p),{recursive:true});fs.writeFileSync(p,s)"
  const r = await spawn($, ['node', '-e', script, isGlobal ? 'GLOBAL' : 'CLAUDE.md', text])
    .catch((x: Error) => ({ exitCode: -1, stderr: x.message }))
  $.ui.toast(r.exitCode === 0 ? `Gespeichert in ${isGlobal ? '~/.claude/CLAUDE.md' : './CLAUDE.md'}` : 'Speichern fehlgeschlagen')
}

async function refreshGit($: any) {
  const r = await $.process.run(['git', 'status', '-sb']).catch(() => undefined)
  if (!r) return
  const lines = String(r.stdout).split('\n').filter(Boolean)
  const head = (lines[0] ?? '').replace(/^## /, '')
  const n = Math.max(0, lines.length - 1)
  await update($, git, () => `${head} · ${n} Änderung${n === 1 ? '' : 'en'}`)
  await refreshChanges($)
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
  const r = await spawn($, argv, { cwd, timeoutMs: 600_000 })
    .catch((x: Error) => ({ exitCode: -1, stdout: '', stderr: x.message }))
  const text = `${r.stdout}\n${r.stderr}`
    .trim()
    .split('\n')
    .filter((l: string) => !/no job control in this shell|cannot set terminal process group|Inappropriate ioctl/.test(l))
    .slice(-25)
    .join('\n')
  // Type files or packages not found = node_modules missing (fresh branch or worktree), not a code error.
  const noDeps = r.exitCode !== 0 && /TS2688|Cannot find module '[^./]|Cannot find package/.test(text)
  const hint = noDeps ? 'Hinweis: Abhängigkeiten fehlen (frischer Branch/Worktree?) → Knopf „npm ci“, dann erneut.\n' : ''
  await update($, out, () => `$ ${argv.join(' ')}  → exit ${r.exitCode}\n${hint}${text}`)
  await update($, isBusy, () => false)
  await refreshGit($)
  if (label) {
    const last = text.split('\n').filter(Boolean).slice(-1)[0] ?? ''
    $.ui.toast(
      r.exitCode === 0 ? `✓ ${label} ok` : noDeps ? `✗ ${label}: Abhängigkeiten fehlen, erst „npm ci“` : `✗ ${label} fehlgeschlagen: ${last.slice(0, 80)}`,
    )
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
    if ((await read($, isGuardOn)) && SECRET_FILE.test(e.file_path.replace(/\\/g, '/'))) {
      return {
        deny: `nemo-helper (secret-guard): ${e.file_path} enthält vermutlich Geheimnisse und würde sie in den Kontext laden. Frag den Nutzer, statt die Datei zu lesen. (Schalter: /nemo-guard)`,
      }
    }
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
      // Notes repo (SGNemo/nemo-scribble): CLAUDE.md allows pushing straight to its main; the main rule only guards the code repo.
      if (pushesToMain(e.command) && !/nemo-scribble/.test(e.command)) return { deny: `nemo-helper: ${PUSH_MAIN} (Schalter: /nemo-guard)` }
      const hit = BASH_RULES.find(([re]) => re.test(e.command))
      if (hit) return { deny: `nemo-helper: ${hit[1]} (Schalter: /nemo-guard)` }
      const risky = RISKY.find(([re]) => re.test(e.command))
      if (risky && !warnedCmd.has(e.command)) {
        warnedCmd.add(e.command)
        return {
          deny: `nemo-helper (blast-radius): ${risky[1]} Prüfe das Ziel. Wenn es wirklich gewollt ist, denselben Befehl noch einmal senden.`,
        }
      }
    }
    return next(e)
  })

  on('prompt.submit', async ($, e, next) => {
    const t = e.text.replace(/\s+/g, ' ').trim()
    if (t.length >= 8 && t.length <= 300 && !t.startsWith('<') && !t.startsWith('/') && LEARN_RE.test(t)) {
      const id = `${t.length}-${t.slice(0, 12)}`
      await update($, learn, (l: Learn[]) => (l.some(x => x.id === id) ? l : [...l, { id, text: t.slice(0, 160) }].slice(-5)))
    }
    return next(e)
  })

  // Band row "Regel?": same label column as limit-guard and nemo-flow; dismiss last and dim.
  on('ui.render', { component: 'AbovePrompt' }, async ($, e, next) => {
    const list = await read($, learn)
    const one = list[0]
    if (!one || e.props.hasSurvey) return next(e)
    const { Box, Text, Button } = $.ui.resolve(e)
    // Native buttons are taller than a text line off the terminal: rows need air between them.
    const gapY = e.surface === 'terminal' ? 0 : 'sm'
    return (
      <Box flexDirection="column" paddingLeft={PAD}>
        <Box columnGap={2}>
          <Box width={LABEL_W} flexShrink={0}>
            <Text dimColor>Regel?</Text>
          </Box>
          <Box flexDirection="column" rowGap={gapY} flexShrink={1}>
            <Text maxLines={2}>„{one.text}“</Text>
            <Box flexWrap="wrap" columnGap={1} rowGap={gapY}>
              <Button
                key="l-here"
                label="Merken: Projekt"
                onPress={() => {
                  void saveLearn($, one.text, false)
                  void update($, learn, (l: Learn[]) => l.filter(x => x.id !== one.id))
                }}
              />
              <Button
                key="l-global"
                label="Merken: Global"
                onPress={() => {
                  void saveLearn($, one.text, true)
                  void update($, learn, (l: Learn[]) => l.filter(x => x.id !== one.id))
                }}
              />
              <Button
                key="l-edit"
                label="Bearbeiten"
                onPress={() => {
                  void $.prompt.fill({ text: `Formuliere diese Regel kurz und allgemein für CLAUDE.md: ${one.text}`, mode: 'replace' })
                  void update($, learn, (l: Learn[]) => l.filter(x => x.id !== one.id))
                }}
              />
              <Button
                key="l-skip"
                dimColor
                label="Verwerfen"
                onPress={() => update($, learn, (l: Learn[]) => l.filter(x => x.id !== one.id))}
              />
            </Box>
          </Box>
        </Box>
      </Box>
    )
  })

  on('ui.render', { component: 'Pane', requestId: PANE }, async ($, e) => {
    const { Box, Text, Button } = $.ui.resolve(e)
    // Native buttons are taller than a text line off the terminal: rows need air between them.
    const gapY = e.surface === 'terminal' ? 0 : 'sm'
    const g = await read($, git)
    const list = await read($, files)
    const output = await read($, out)
    const busy = await read($, isBusy)
    const guard = await read($, isGuardOn)
    const auto = await read($, isAutoOn)
    const mine = await read($, notes)
    const ch = await read($, changed)
    const picked = await read($, sel)
    const text = await read($, diff)
    // Usable cells across: the pane is narrow (about 60).
    const W = Math.max(36, Math.min(100, (e.viewport?.columns ?? 60) - 2))
    const PATH_W = W - 16 // room left of the right-aligned number column

    const heading = (title: string, meta?: string) => (
      <Text>
        <Text bold>{title}</Text>
        {meta ? <Text dimColor>{`  ${meta}`}</Text> : ''}
      </Text>
    )
    // "+12  −3": the sign carries the meaning, color only adds to it.
    const counts = (add: number, del: number) => (
      <Box mono flexShrink={0}>
        <Text>
          <Text color="success">{padL(`+${add}`, 5)}</Text> <Text color="error">{padL(`−${del}`, 5)}</Text>
        </Text>
      </Box>
    )

    if (picked) {
      const c = ch.find(x => x.path === picked)
      return (
        <Box flexDirection="column" rowGap={1}>
          <Box columnGap={2} alignItems="center">
            <Button
              key="back"
              label="← Zurück"
              onPress={() => {
                void update($, sel, () => '')
                void update($, diff, () => '')
              }}
            />
            <Box flexGrow={1} flexShrink={1}>
              <Text bold wrap="truncate-end">
                {shortPath(picked, W - (c ? 26 : 14))}
              </Text>
            </Box>
            {c && counts(c.add, c.del)}
          </Box>
          <Box mono flexDirection="column" overflowX="scroll">
            {text.split('\n').map(l => {
              const isMeta = /^(diff |index |--- |\+\+\+ |new file|deleted file)/.test(l)
              const isHunk = l.startsWith('@@')
              const isAdd = !isMeta && l.startsWith('+')
              const isDel = !isMeta && l.startsWith('-')
              return (
                <Text
                  color={isAdd ? 'success' : isDel ? 'error' : undefined}
                  dimColor={isMeta || isHunk}
                  bold={isHunk}
                >
                  {l === '' ? ' ' : l}
                </Text>
              )
            })}
          </Box>
        </Box>
      )
    }

    const rel = (p: string) => p.replace(/^.*\/schweizer-taschenmesser\//, '').replace(/^.*[\\/]schweizer-taschenmesser[\\/]/, '')
    const inside = list.filter(f => !/^([A-Za-z]:|\/)/.test(rel(f.path)))
    const outside = list.length - inside.length
    const added = ch.reduce((n, c) => n + c.add, 0)
    const removed = ch.reduce((n, c) => n + c.del, 0)
    const dot = g.lastIndexOf(' · ')
    const [branch, count] = dot < 0 ? [g, ''] : [g.slice(0, dot), g.slice(dot + 3)]
    const outLines = output === '' ? [] : output.split('\n')
    const isWide = W >= 70

    return (
      <Box flexDirection="column" rowGap={1}>
        <Box flexDirection="column">
          {heading('Git', count || undefined)}
          <Box paddingLeft={2}>
            <Text wrap="truncate-end">{branch || 'noch nicht geladen'}</Text>
          </Box>
        </Box>

        <Box flexDirection="column" rowGap={gapY}>
          <Box columnGap={2} alignItems="center">
            <Box width={LABEL_W} flexShrink={0}>
              <Text dimColor>Schalter</Text>
            </Box>
            <Box flexWrap="wrap" columnGap={1} rowGap={gapY} flexShrink={1}>
              <Button key="auto" label={onOff('Auto-Check', auto)} onPress={() => update($, isAutoOn, v => !v)} />
              <Button key="guard" label={onOff('Wächter', guard)} onPress={() => update($, isGuardOn, v => !v)} />
            </Box>
          </Box>
          <Box columnGap={2} alignItems="center">
            <Box width={LABEL_W} flexShrink={0}>
              <Text dimColor>Aktion</Text>
            </Box>
            <Box flexWrap="wrap" columnGap={1} rowGap={gapY} flexShrink={1}>
              <Button key="refresh" label="Aktualisieren" onPress={() => { void refreshGit($) }} />
              <Button key="check" label="check" onPress={() => { void run($, ['npm', 'run', 'check'], 'web') }} />
              <Button key="test" label="test" onPress={() => { void run($, ['npm', 'test'], 'web') }} />
              <Button key="chats" label="chats:status" onPress={() => { void run($, ['npm', 'run', 'chats:status'], 'web') }} />
              <Button key="ci" dimColor label="npm ci" onPress={() => { void run($, ['npm', 'ci'], 'web', 'npm ci') }} />
            </Box>
          </Box>
        </Box>
        {(busy || outLines.length > 0) && (
          <Box flexDirection="column">
            {heading('Ausgabe', busy ? '⏳ läuft…' : undefined)}
            <Box mono flexDirection="column" paddingLeft={2} overflowX="scroll">
              {outLines.map((l, i) => (
                <Text dimColor={i > 0} bold={i === 0}>
                  {l === '' ? ' ' : l}
                </Text>
              ))}
            </Box>
          </Box>
        )}

        <Box flexDirection="column">
          {heading('Geändert', ch.length ? `${ch.length} Datei${ch.length === 1 ? '' : 'en'} · +${added} −${removed}` : undefined)}
          <Box flexDirection="column" paddingLeft={2}>
            {ch.length === 0 && <Text dimColor>keine Änderungen</Text>}
            {ch.slice(0, 40).map(c => (
              <Box columnGap={1}>
                <Box flexGrow={1} flexShrink={1}>
                  <Button
                    key={`c-${c.path}`}
                    label={`${padR(c.code, 2)} ${shortPath(c.path, PATH_W)}`}
                    onPress={() => { void showDiff($, c.path) }}
                  />
                </Box>
                {counts(c.add, c.del)}
              </Box>
            ))}
            {ch.length > 40 && <Text dimColor>… und {ch.length - 40} weitere</Text>}
          </Box>
        </Box>

        <Box flexDirection="column">
          {heading('Patchnotes', mine.length ? `${mine.length}` : undefined)}
          <Box flexDirection="column" paddingLeft={2} rowGap={1}>
            {mine.length === 0 && <Text dimColor>noch keine Change-Note · npm run change</Text>}
            {mine.map(n => (
              <Box flexDirection="column">
                <Text>
                  <Text dimColor>{`${n.type}/${n.area}  `}</Text>
                  {n.de}
                </Text>
                {n.en !== '' && (
                  <Box paddingLeft={2}>
                    <Text dimColor>{n.en}</Text>
                  </Box>
                )}
              </Box>
            ))}
          </Box>
        </Box>

        <Box flexDirection="column">
          {heading('Angefasst', inside.length ? '✎ geändert · ◦ gelesen' : undefined)}
          <Box flexDirection="column" paddingLeft={2}>
            {inside.length === 0 && <Text dimColor>noch nichts im Projekt</Text>}
            {inside.slice(0, 25).map(f => (
              <Box columnGap={1}>
                <Box flexGrow={1} flexShrink={1}>
                  <Button
                    key={`f-${f.path}`}
                    dimColor={f.edits === 0}
                    label={`${f.edits > 0 ? '✎' : '◦'} ${shortPath(rel(f.path), PATH_W)}`}
                    onPress={() => { void showDiff($, rel(f.path)) }}
                  />
                </Box>
                <Box mono flexShrink={0}>
                  <Text>
                    {padL(f.edits > 0 ? `✎${f.edits}` : '', 5)} <Text dimColor>{padL(f.reads > 0 ? `◦${f.reads}` : '', 5)}</Text>
                  </Text>
                </Box>
              </Box>
            ))}
            {outside > 0 && <Text dimColor>+ {outside} außerhalb (Scratch, Mods)</Text>}
          </Box>
        </Box>

        <Box flexDirection="column">
          {heading('Projektkarte')}
          <Box flexDirection="column" paddingLeft={2}>
            {MAP.map(([p, d]) =>
              isWide ? (
                <Box columnGap={2}>
                  <Box mono width={36} flexShrink={0}>
                    <Text wrap="truncate-end">{p}</Text>
                  </Box>
                  <Box flexShrink={1}>
                    <Text dimColor>{d}</Text>
                  </Box>
                </Box>
              ) : (
                <Box flexDirection="column">
                  <Text>{p}</Text>
                  <Box paddingLeft={2}>
                    <Text dimColor>{d}</Text>
                  </Box>
                </Box>
              ),
            )}
          </Box>
        </Box>
      </Box>
    )
  })
}
