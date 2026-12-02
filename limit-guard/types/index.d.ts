export type Turn = { n: number; usd: number; ctx: number; label: string }

declare module 'claude-code' {
  interface PluginState {
    'limit-guard': { turns: Shaped<Turn[]>; isHidden: boolean; isTrimOn: boolean; isOpen: boolean; isAutoCompact: boolean; saved: number }
  }
}
