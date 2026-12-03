import { test } from 'claude-code/testing'
import { ascii } from './ascii'

const NOW = 1_800_000_000_000
const usage = {
  rateLimits: [
    { kind: 'five_hour', percentUsed: 92, resetsAt: new Date(NOW + 80 * 60_000).toISOString() },
    { kind: 'seven_day', percentUsed: 18, resetsAt: new Date(NOW + 4 * 86_400_000).toISOString() },
  ],
  context: {
    percent: 37, tokens: 74000,
    breakdown: {
      categories: [
        { name: 'Messages', tokens: 42000 }, { name: 'System tools', tokens: 12000 },
        { name: 'MCP tools', tokens: 9000 }, { name: 'Memory files', tokens: 3000 }, { name: 'Free space', tokens: 100000 },
      ],
      mcpTools: [{ serverName: 'github', name: 'create_pull_request_review', tokens: 3100 }, { serverName: 'linear', name: 'list', tokens: 900 }],
      memoryFiles: [{ tokens: 3000 }],
    },
  },
  cost: { usd: 9.8 },
  promptCache: { isWarm: true, expiresAt: NOW + 4 * 60_000 },
}
const turns = Array.from({ length: 12 }, (_, i) => ({
  n: i + 1, usd: i === 7 ? 1.234 : 0.05 * i, ctxFrom: 10 + i, ctx: 12 + i * 2,
  label: i % 4 === 3 ? 'Hintergrund-Meldung' : 'Bitte die Einstellungen-Seite überarbeiten und alle Tests reparieren, danach PR', prompt: 'x',
  isSystem: i % 4 === 3, ms: 42000, model: 'claude-opus-5-5', steps: 10 + i * 3, tokens: { input: 1200, output: 3400, read: 1200000, write: i === 7 ? 80000 : 9000, w1h: i === 7 ? 80000 : 9000 },
  tools: [{ name: 'Bash', n: 4, chars: 40000 }, { name: 'Read', n: 9, chars: 22000 }, { name: 'mcp__github__get_file_contents', n: 1, chars: 3000 }],
}))
const state: Record<string, unknown> = { turns: { shape: 'turns-2', value: turns }, isOpen: true }

function dump(el: any, d = 0): string {
  if (el == null || el === false) return ''
  if (typeof el === 'string' || typeof el === 'number') return '  '.repeat(d) + JSON.stringify(el) + '\n'
  if (Array.isArray(el)) return el.map(x => dump(x, d)).join('')
  const { children, onPress, ...p } = el.props ?? {}
  let s = '  '.repeat(d) + `<${el.type} ${JSON.stringify(p)}>\n`
  return s + dump(children ?? el.children, d + 1)
}

test('look', async ($, on) => {
  on('session.usage', () => ({ value: usage }))
  on('clock.now', () => ({ value: NOW }))
  on('state.get', (_, e: any) => (e.key in state ? { value: { value: state[e.key], version: 2 } } : undefined) as any)
  let COLS = 60
  for (const [cols, label] of [[120, 'BAND wide'], [60, 'BAND narrow']] as const) {
    COLS = cols
    const ui = await $.ui.mount({ plugin: 'limit-guard', surface: 'desktop', component: 'AbovePrompt',
      props: { hasSurvey: false, isCollapsed: false, isWorking: false, maxRows: 20, bodyColumns: cols, scroll: { offset: 0, bodyRows: 20 }, view: {} } as any })
    console.log(`===== ${label}\n` + ascii(await ui.drawn(), COLS).join('\n'))
    await ui.unmount()
  }
  COLS = 60
  const ui = await $.ui.mount({ plugin: 'limit-guard', surface: 'desktop', component: 'Pane', requestId: 'limit-guard',
    viewport: { columns: 60, rows: 50 } as any,
    props: { title: 'x', isFocused: false, bodyColumns: 60, placement: 'dock', scroll: { offset: 0, bodyRows: 40 }, view: {} } as any })
  console.log('===== PANE\n' + ascii(await ui.drawn(), COLS).join('\n'))
  const tu = await $.ui.mount({ plugin: 'limit-guard', surface: 'terminal', component: 'Pane', requestId: 'limit-guard',
    viewport: { columns: 60, rows: 50 } as any,
    props: { title: 'x', isFocused: false, bodyColumns: 60, placement: 'dock', scroll: { offset: 0, bodyRows: 40 }, view: {} } as any })
  console.log('===== TERM ok ' + JSON.stringify(await tu.drawn()).length)
  await ui.press({ key: 'run8' })
  console.log('===== DETAIL\n' + ascii(await ui.drawn(), COLS).join('\n'))
})
