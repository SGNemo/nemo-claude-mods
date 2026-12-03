import { test } from 'claude-code/testing'
import { ascii } from './ascii'
const todos = [
  { content: 'Typen lesen', status: 'completed', activeForm: 'Lese Typen' },
  { content: 'Band umbauen', status: 'completed', activeForm: 'Baue Band um' },
  { content: 'Pane umbauen und alle Abschnitte trennen', status: 'in_progress', activeForm: 'Baue das Pane um und trenne alle Abschnitte' },
  { content: 'Validieren', status: 'pending', activeForm: 'Validiere' },
]
const state: Record<string, unknown> = {
  todos: { shape: 'todos-1', value: todos }, isPlanOpen: true, isSaveMode: true, effortPick: 'medium', effortNow: 'medium', limitPct: 86,
  steps: { shape: 'steps-1', value: ['Schreib Tests für den Parser', 'Mach einen PR mit allen Änderungen gegen develop auf und beschreibe sie'] },
}
test('look', async ($, on) => {
  on('state.get', (_, e: any) => ({ value: { value: state[e.key], version: e.key in state ? 2 : 0 } }) as any)
  for (const cols of [120, 60]) {
    const ui = await $.ui.mount({ plugin: 'nemo-flow', surface: 'desktop', component: 'AbovePrompt',
      props: { hasSurvey: false, isCollapsed: false, isWorking: false, maxRows: 20, bodyColumns: cols, scroll: { offset: 0, bodyRows: 20 }, view: {} } as any })
    console.log(`===== BAND ${cols}\n` + ascii(await ui.drawn(), cols).join('\n'))
    await ui.unmount()
  }
})
