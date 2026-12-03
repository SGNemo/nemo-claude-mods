import { test } from 'claude-code/testing'
import { ascii } from './ascii'
const base: Record<string, unknown> = {
  git: 'claude/pensive-curie-w85wo8...origin/claude/pensive-curie-w85wo8 [ahead 2] · 4 Änderungen',
  out: '$ npm run check  → exit 1\nsrc/modules/notes/widget.tsx(12,3): error TS2322: Type string is not assignable to type number.\nFound 1 error.',
  isAutoOn: true, isGuardOn: true,
  changed: { shape: 'changed-1', value: [
    { path: 'web/src/modules/notes/components/NoteListWidget.tsx', code: 'M', add: 124, del: 37 },
    { path: 'web/src/strings.ts', code: 'M', add: 3, del: 0 },
    { path: '.changes/2026-12-02-notes.md', code: '??', add: 0, del: 0 },
  ] },
  notes: { shape: 'notes-1', value: [{ file: 'x', type: 'feat', area: 'notes', de: 'Notizen lassen sich jetzt anheften.', en: 'Notes can now be pinned.' }] },
  files: { shape: 'files-1', value: [
    { path: '/home/u/schweizer-taschenmesser/web/src/modules/notes/components/NoteListWidget.tsx', reads: 3, edits: 2 },
    { path: '/home/u/schweizer-taschenmesser/web/src/core/db/db.ts', reads: 1, edits: 0 },
    { path: '/tmp/scratch/x.ts', reads: 1, edits: 1 },
  ] },
  learn: { shape: 'learn-1', value: [{ id: 'a', text: 'Nie Date.now() in Logik, immer now() aus core/time nutzen' }] },
}
const diffText = 'diff --git a/x b/x\nindex 1..2 100644\n--- a/x\n+++ b/x\n@@ -1,3 +1,4 @@\n import x\n-const a = 1\n+const a = 2\n+const b = 3'
test('look', async ($, on) => {
  let state = { ...base }
  on('state.get', (_, e: any) => ({ value: { value: state[e.key], version: e.key in state ? 2 : 0 } }) as any)
  const ui0 = await $.ui.mount({ plugin: 'nemo-helper', surface: 'desktop', component: 'AbovePrompt',
    props: { hasSurvey: false, isCollapsed: false, isWorking: false, maxRows: 20, bodyColumns: 100, scroll: { offset: 0, bodyRows: 20 }, view: {} } as any })
  console.log('===== BAND\n' + ascii(await ui0.drawn(), 100).join('\n'))
  for (const cols of [60, 100]) {
    const ui = await $.ui.mount({ plugin: 'nemo-helper', surface: 'desktop', component: 'Pane', requestId: 'nemo',
      viewport: { columns: cols, rows: 50 } as any,
      props: { title: 'x', isFocused: false, bodyColumns: cols, placement: 'dock', scroll: { offset: 0, bodyRows: 40 }, view: {} } as any })
    console.log(`===== PANE ${cols}\n` + ascii(await ui.drawn(), cols).join('\n'))
    await ui.unmount()
  }
  state = { ...base, sel: 'web/src/modules/notes/components/NoteListWidget.tsx', diff: diffText }
  const ui = await $.ui.mount({ plugin: 'nemo-helper', surface: 'desktop', component: 'Pane', requestId: 'nemo',
    viewport: { columns: 60, rows: 50 } as any,
    props: { title: 'x', isFocused: false, bodyColumns: 60, placement: 'dock', scroll: { offset: 0, bodyRows: 40 }, view: {} } as any })
  console.log('===== DIFF\n' + ascii(await ui.drawn(), 60).join('\n'))
})
