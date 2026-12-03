// crude layout: row boxes side by side (wrapping at W when flexWrap), column boxes stacked
const len = (s: string) => [...s].length
function flat(el: any): string {
  if (el == null || el === false || el === true) return ''
  if (typeof el === 'string' || typeof el === 'number') return String(el)
  if (Array.isArray(el)) return el.map(flat).join('')
  return flat(el.props?.children ?? el.children)
}
function kids(el: any): any[] {
  const c = el.props?.children ?? el.children
  return (Array.isArray(c) ? c.flat(9) : [c]).filter((x: any) => x != null && x !== false && x !== '')
}
function wrapText(s: string, w: number): string[] {
  s = s.replace(/ /g, '\u0001')
  const out: string[] = []; let cur = ''
  for (const word of s.split(' ')) {
    const cand = cur ? cur + ' ' + word : word
    if (len(cand) > w && cur) { out.push(cur); cur = word } else cur = cand
  }
  out.push(cur)
  return out.map(l => l.replace(/\u0001/g, ' '))
}
export function ascii(el: any, W: number): string[] {
  if (el == null || el === false) return []
  if (typeof el === 'string') return wrapText(el, W)
  const p = el.props ?? {}
  if (el.type === 'Button') return [`[${p.label}]`]
  if (el.type === 'Text') {
    const s = flat(el)
    if (p.wrap && p.wrap !== 'wrap') return s.split('\n').map(l => (len(l) > W ? [...l].slice(0, W - 1).join('') + '…' : l))
    return s.split('\n').flatMap(l => wrapText(l, W))
  }
  const pl = typeof p.paddingLeft === 'number' ? p.paddingLeft : 0
  const inner = (typeof p.width === 'number' ? p.width : W) - pl
  const col = p.flexDirection === 'column'
  const gapR = col ? (p.rowGap ?? 0) : (p.rowGap ?? 0)
  const gapC = p.columnGap ?? 0
  let lines: string[] = []
  if (col) {
    kids(el).forEach((k, i) => { if (i && gapR) lines.push(...Array(gapR).fill('')); lines.push(...ascii(k, inner)) })
  } else {
    // place children left to right; fixed-width children take width, grow child takes rest
    const ks = kids(el)
    const fixed = ks.map(k => (k?.props?.width as number | undefined))
    const natural = ks.map((k, i) => fixed[i] ?? Math.max(0, ...ascii(k, inner).map(len)))
    const rows: { blocks: string[][]; widths: number[] }[] = [{ blocks: [], widths: [] }]
    let x = 0
    ks.forEach((k, i) => {
      let w = natural[i]!
      const rest = inner - x - (rows.at(-1)!.blocks.length ? gapC : 0)
      if (p.flexWrap === 'wrap' && w > rest && rows.at(-1)!.blocks.length) { rows.push({ blocks: [], widths: [] }); x = 0 }
      const avail = inner - x - (rows.at(-1)!.blocks.length ? gapC : 0) - ks.slice(i + 1).reduce((n, _k, j) => n + (p.flexWrap === 'wrap' ? 0 : natural[i + 1 + j]! + gapC), 0)
      if (w > avail && fixed[i] === undefined) w = Math.max(4, avail)
      const b = ascii(k, w)
      const r = rows.at(-1)!
      r.blocks.push(b); r.widths.push(fixed[i] ?? Math.max(0, ...b.map(len)))
      x += (r.blocks.length > 1 ? gapC : 0) + r.widths.at(-1)!
    })
    for (const r of rows) {
      const h = Math.max(0, ...r.blocks.map(b => b.length))
      for (let y = 0; y < h; y++) lines.push(r.blocks.map((b, i) => (b[y] ?? '').padEnd(r.widths[i]!)).join(' '.repeat(gapC)).trimEnd())
    }
  }
  return lines.map(l => ' '.repeat(pl) + l)
}
