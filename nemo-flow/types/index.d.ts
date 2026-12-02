export type Todo = { content: string; status: 'pending' | 'in_progress' | 'completed'; activeForm: string }

declare module 'claude-code' {
  interface PluginState {
    'nemo-flow': {
      steps: Shaped<string[]>
      todos: Shaped<Todo[]>
      isStepsOn: boolean
      isPlanOpen: boolean
      isSaveMode: boolean
      effortPick: string
      effortNow: string
      limitPct: number
    }
  }
}
