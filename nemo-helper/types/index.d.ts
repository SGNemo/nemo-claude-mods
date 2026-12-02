export type Note = { file: string; type: string; area: string; de: string; en: string }
export type Change = { path: string; code: string; add: number; del: number }
export type Learn = { id: string; text: string }
export type Touched = { path: string; reads: number; edits: number }

declare module 'claude-code' {
  interface PluginState {
    'nemo-helper': {
      files: Shaped<Touched[]>
      git: string
      out: string
      isBusy: boolean
      changed: Shaped<Change[]>
      learn: Shaped<Learn[]>
      sel: string
      diff: string
      notes: Shaped<Note[]>
      isAutoOn: boolean
      isGuardOn: boolean
    }
  }
}
