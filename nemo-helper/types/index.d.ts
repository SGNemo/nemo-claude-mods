export type Note = { file: string; type: string; area: string; de: string; en: string }
export type Touched = { path: string; reads: number; edits: number }

declare module 'claude-code' {
  interface PluginState {
    'nemo-helper': {
      files: Shaped<Touched[]>
      git: string
      out: string
      isBusy: boolean
      notes: Shaped<Note[]>
      isAutoOn: boolean
      isGuardOn: boolean
    }
  }
}
