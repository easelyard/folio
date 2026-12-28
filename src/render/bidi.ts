import { arabicJoin } from '../fonts/bidiMetrics.js'

export const bidiScript =
  /[\p{Bidi_Control}\u0590-\u08ff\ufb1d-\ufdff\ufe70-\ufefe\u{10800}-\u{10fff}\u{1e800}-\u{1efff}]/u

// Keep a lam-alef cluster in the lam's ink. Other joiners affect shaping
// only and must never enter search text or selection offsets.
export function joinedForms(previous: string, text: string, sameFace: boolean, ink = previous) {
  if (!arabicJoin(previous, text)) return
  const ligature =
    sameFace && previous.endsWith('\u0644') && /^[\u0622\u0623\u0625\u0627](?!\p{M})/u.test(text)
  return {
    left: ink + (ligature ? text[0] : '\u200d'),
    right: ligature ? text.slice(1) : '\u200d' + text,
    ligature,
  }
}

// Use only relative visual positions. Widths and spacing stay in the
// owning format's layout, including on engines without an attached DOM.
export function browserOrder(text: string[], rtl: boolean, root: ShadowRoot) {
  if (typeof document === 'undefined') return
  const line = document.createElement('div')
  try {
    line.style.cssText =
      'all:initial;display:block;width:max-content;white-space:pre;writing-mode:horizontal-tb;unicode-bidi:isolate;font:16px monospace'
    line.style.direction = rtl ? 'rtl' : 'ltr'
    const cells = text.map((value, index) => {
      const span = document.createElement('span')
      span.textContent = value
      line.appendChild(span)
      return { span, index, x: 0 }
    })
    root.appendChild(line)
    const edge = line.getBoundingClientRect()
    if (!edge.width || !edge.height) return
    for (const cell of cells) cell.x = cell.span.getBoundingClientRect().left
    return cells.sort((a, b) => a.x - b.x).map((cell) => cell.index)
  } catch {
    return
  } finally {
    line.remove()
  }
}
