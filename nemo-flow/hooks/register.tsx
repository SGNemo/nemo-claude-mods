import { atom, read, update } from 'claude-code'
import type { Register } from 'claude-code'

import type { Todo } from '../types'

const steps = atom({ plugin: 'nemo-flow', key: 'steps' } as const, [], { shape: 'steps-1' })
const todos = atom({ plugin: 'nemo-flow', key: 'todos' } as const, [], { shape: 'todos-1' })
const isStepsOn = atom({ plugin: 'nemo-flow', key: 'isStepsOn' } as const, true)
const isPlanOpen = atom({ plugin: 'nemo-flow', key: 'isPlanOpen' } as const, false)
const isSaveMode = atom({ plugin: 'nemo-flow', key: 'isSaveMode' } as const, false)
const isSaved = atom({ plugin: 'nemo-flow', key: 'isSaved' } as const, false)

const SAVE_AT = 80 // percent of a limit window
const MIN_ANSWER = 200 // shorter answers get no suggestions

const STEP_SYSTEM =
  'Du schlägst dem Nutzer die nächsten Eingaben vor. Antworte nur mit JSON. ' +
  'Gib 2 bis 3 kurze, konkrete Folge-Prompts (höchstens 70 Zeichen, deutsch, aus Sicht des Nutzers) ' +
  'zu der folgenden Antwort eines Coding-Assistenten.'

async function suggest($: any, answer: string, isAborted: boolean) {
  if (isAborted || answer.length < MIN_ANSWER || !(await read($, isStepsOn))) return
  const u = await $.session.usage()
  if (u.rateLimits.some((r: { percentUsed: number }) => r.percentUsed >= 90)) return
  const r = await $.model
    .complete({
      model: 'haiku',
      system: STEP_SYSTEM,
      prompt: answer.slice(-1500),
      maxTokens: 200,
      schema: {
        type: 'object',
        properties: { steps: { type: 'array', items: { type: 'string' }, maxItems: 3 } },
        required: ['steps'],
      },
    })
    .catch(() => undefined)
  if (!r || !r.isAnswered) return
  try {
    const list = (JSON.parse(r.text).steps as unknown[])
      .filter((x): x is string => typeof x === 'string' && x.trim() !== '')
      .map(x => x.trim().slice(0, 90))
      .slice(0, 3)
    await update($, steps, () => list)
  } catch {}
}

export const register: Register = on => {
  let isMade = false

  on('prompt.submit', async ($, e, next) => {
    await update($, steps, () => [])
    return next(e)
  })

  // Plan progress comes from the agent's own todo list.
  on('tool.call', { tool: 'TodoWrite' }, async ($, e, next) => {
    const list = (e.todos ?? []) as Todo[]
    await update($, todos, () => list.slice(0, 30))
    return next(e)
  })

  on('turn.complete', async ($, e, next) => {
    void suggest($, e.answer, e.isAborted)
    return next(e)
  })

  on('session.measure', async ($, e, next) => {
    if ((await read($, isSaveMode)) && !isMade) {
      const hot = e.rateLimits.some(r => r.percentUsed >= SAVE_AT)
      if (hot) {
        isMade = true
        $.ui.toast('Spar-Modus: setze den Denk-Aufwand auf „mittel“.')
        void $.command.run({ command: 'effort', args: 'medium' }).catch(() => {
          $.ui.toast('Spar-Modus: /effort ließ sich nicht setzen.')
        })
      }
    }
    return next(e)
  })

  on('session.start', async ($, e, next) => {
    await update($, todos, () => [])
    await update($, steps, () => [])
    await $.command.register({ name: 'flow-steps', description: 'Vorschläge fürs Weiterschreiben ein/aus' })
    await $.command.register({ name: 'flow-save', description: 'Spar-Modus (Aufwand mittel ab 80% Limit) ein/aus' })
    return next(e)
  })

  on('command.run', { command: 'flow-steps' }, async $ => {
    const was = await read($, isStepsOn)
    await update($, isStepsOn, () => !was)
    return { text: was ? 'Vorschläge aus.' : 'Vorschläge an (je eine kleine Haiku-Anfrage pro längerer Antwort).' }
  })

  on('command.run', { command: 'flow-save' }, async $ => {
    const was = await read($, isSaveMode)
    isMade = false
    await update($, isSaveMode, () => !was)
    return { text: was ? 'Spar-Modus aus.' : `Spar-Modus an: ab ${SAVE_AT}% Limit wird der Aufwand auf „mittel“ gesetzt.` }
  })

  on('ui.render', { component: 'AbovePrompt' }, async ($, e, next) => {
    if (e.props.hasSurvey) return next(e)
    const { Box, Text, Button } = $.ui.resolve(e)
    const list = await read($, todos)
    const tips = await read($, steps)
    const stepsOn = await read($, isStepsOn)
    const planOpen = await read($, isPlanOpen)
    const save = await read($, isSaveMode)

    const done = list.filter(t => t.status === 'completed').length
    const cur = list.find(t => t.status === 'in_progress')
    const hasPlan = list.length > 0 && done < list.length
    const pct = list.length ? Math.round((done / list.length) * 100) : 0
    const barText = '█'.repeat(Math.round(pct / 10)) + '░'.repeat(10 - Math.round(pct / 10))

    if (!hasPlan && tips.length === 0) {
      return (
        <Box flexWrap="wrap" columnGap={2}>
          <Text dimColor>Aufwand</Text>
          <Button key="e-low" label="niedrig" onPress={() => { void $.command.run({ command: 'effort', args: 'low' }).catch(() => $.ui.toast('/effort nicht verfügbar')) }} />
          <Button key="e-med" label="mittel" onPress={() => { void $.command.run({ command: 'effort', args: 'medium' }).catch(() => $.ui.toast('/effort nicht verfügbar')) }} />
          <Button key="e-high" label="hoch" onPress={() => { void $.command.run({ command: 'effort', args: 'high' }).catch(() => $.ui.toast('/effort nicht verfügbar')) }} />
          <Button key="save" label={`Spar-Modus: ${save ? 'AN' : 'aus'}`} onPress={() => update($, isSaveMode, v => !v)} />
          <Button key="steps" label={`Vorschläge: ${stepsOn ? 'AN' : 'aus'}`} onPress={() => update($, isStepsOn, v => !v)} />
        </Box>
      )
    }

    return (
      <Box flexDirection="column" rowGap={1}>
        {hasPlan && (
          <Box flexDirection="column">
            <Box columnGap={1}>
              <Button key="plan" label={planOpen ? '▾' : '▸'} onPress={() => update($, isPlanOpen, v => !v)} />
              <Text>
                Plan {done}/{list.length} {barText} {pct}%{cur ? ` · ${cur.activeForm}` : ''}
              </Text>
            </Box>
            {planOpen &&
              list.map(t => (
                <Text dimColor={t.status !== 'in_progress'}>
                  {'    '}
                  {t.status === 'completed' ? '✓' : t.status === 'in_progress' ? '▸' : '·'} {t.content}
                </Text>
              ))}
          </Box>
        )}
        {tips.length > 0 && (
          <Box flexDirection="column">
            <Text dimColor>Wie weiter? (Klick füllt das Eingabefeld, gesendet wird nichts)</Text>
            <Box flexWrap="wrap" columnGap={2}>
              {tips.map((s, i) => (
                <Button
                  key={`s${i}`}
                  label={`${i + 1}  ${s}`}
                  onPress={() => {
                    void $.prompt.fill({ text: s, mode: 'replace' })
                    void update($, steps, () => [])
                  }}
                />
              ))}
              <Button key="s-off" label="Ausblenden" onPress={() => update($, steps, () => [])} />
            </Box>
          </Box>
        )}
      </Box>
    )
  })
}
