export type ToolStat = { name: string; n: number; chars: number }

export type Turn = {
  n: number
  usd: number
  ctxFrom: number
  ctx: number
  label: string
  prompt: string
  isSystem: boolean
  ms: number
  tokens: { input: number; output: number; read: number; write: number; w1h?: number } | null
  tools: ToolStat[]
  model?: string
  steps?: number
}

declare module 'claude-code' {
  interface PluginState {
    'limit-guard': {
      turns: Shaped<Turn[]>
      isHidden: boolean
      isTrimOn: boolean
      isOpen: boolean
      isKeepAsk: boolean
      isKeepAuto: boolean
      isAutoCompact: boolean
      saved: number
      view: number
      keepUntil: number
      pings: number
    }
  }
}
