import type { Formula } from './math.js'
import { record } from '../render/pages.js'

// Assemble extensible symbols from em-sized ends and variable stems.
// Keep strokes inside the reported box, including the brace's midpoint.
export function delimiter(symbol: string, body: Formula, em: number, ink: string): Formula {
  const { above, below } = body
  const height = above + below
  const weight = Math.min(em * (symbol === '√' ? 0.068 : 0.055), height / 12)
  const width = em * (symbol === '√' ? 0.8 : '{}'.includes(symbol) ? 0.68 : 0.46)
  return {
    width,
    above,
    below,
    draw(page, x, baseline) {
      const c = page.canvas
      const top = baseline - above
      const reverse = '}])⟩〉'.includes(symbol)
      const h = height - weight,
        w = width - weight
      const hook = Math.min(em * 0.55, h / 4)
      const mid = h / 2
      c.save()
      c.translate(x + (reverse ? width : 0), top)
      if (reverse) c.scale(-1, 1)
      c.translate(weight / 2, weight / 2)
      c.lineWidth = weight
      c.strokeStyle = ink
      c.lineCap = 'round'
      c.lineJoin = 'round'
      c.setLineDash([])
      c.beginPath()
      if (symbol === '√') {
        c.moveTo(0, h - em * 0.4)
        c.lineTo(w * 0.18, h - em * 0.48)
        c.lineTo(w * 0.42, h)
        c.lineTo(w * 0.85, 0)
        c.lineTo(w, 0)
      } else if (symbol === '|' || symbol === '‖') {
        for (const offset of symbol === '|' ? [0.5] : [0.3, 0.7]) {
          c.moveTo(w * offset, 0)
          c.lineTo(w * offset, h)
        }
      } else {
        c.moveTo(w, 0)
        if ('{}'.includes(symbol)) {
          const stem = w / 2
          c.quadraticCurveTo(stem, 0, stem, hook)
          c.lineTo(stem, mid - hook)
          c.quadraticCurveTo(stem, mid, 0, mid)
          c.quadraticCurveTo(stem, mid, stem, mid + hook)
          c.lineTo(stem, h - hook)
          c.quadraticCurveTo(stem, h, w, h)
        } else if ('⟨⟩〈〉'.includes(symbol)) {
          c.lineTo(0, mid)
          c.lineTo(w, h)
        } else if ('[]'.includes(symbol)) {
          c.lineTo(0, 0)
          c.lineTo(0, h)
          c.lineTo(w, h)
        } else {
          const bend = Math.min(h / 2, em * 1.3)
          c.quadraticCurveTo(0, bend * 0.35, 0, bend)
          c.lineTo(0, h - bend)
          c.quadraticCurveTo(0, h - bend * 0.35, w, h)
        }
      }
      c.stroke()
      c.restore()
      record(page, symbol, x, top, width, height)
    },
  }
}

// Group characters span the base. Extend only the shaft, keeping the
// arrowheads proportional to the math em.
export function groupArrow(symbol: string, span: number, em: number, ink: string): Formula {
  const width = Math.max(span, em)
  const weight = em * 0.055,
    head = em * 0.28
  const above = em * 0.24,
    below = above
  return {
    width,
    above,
    below,
    draw(page, x, y) {
      const c = page.canvas
      c.save()
      c.strokeStyle = ink
      c.lineWidth = weight
      c.lineCap = 'round'
      c.lineJoin = 'round'
      c.setLineDash([])
      const left = x + weight / 2,
        right = x + width - weight / 2
      c.beginPath()
      c.moveTo(left, y)
      c.lineTo(right, y)
      for (const dir of [-1, 1]) {
        if ((dir === 1 && symbol === '←') || (dir === -1 && symbol === '→')) continue
        const tip = dir === 1 ? right : left
        c.moveTo(tip - dir * head, y - em * 0.18)
        c.lineTo(tip, y)
        c.lineTo(tip - dir * head, y + em * 0.18)
      }
      c.stroke()
      c.restore()
      record(page, symbol, x, y - above, width, above + below)
    },
  }
}
