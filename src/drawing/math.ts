import { delimiter, groupArrow } from './delimiter.js'
import { attr, children, get, yes, type NodeRef } from '../container/package.js'
import { record, type PaintContext } from '../render/pages.js'

// Office Math (ECMA-376 §22.1). All offsets are relative to the math baseline.
// Rows align baselines, while stacks explicitly position their child baselines.
export interface Formula {
  width: number
  above: number
  below: number
  draw(page: PaintContext, x: number, baseline: number): void
}

const empty: Formula = { width: 0, above: 0, below: 0, draw() {} }
const prop = (node: NodeRef, key: string) => {
  const n = get(node, key)
  return (
    attr(n, 'm:val') ??
    attr(n, 'val') ??
    Array.from(n?.attributes ?? []).find((a) => a.localName === 'val')?.value
  )
}

type Piece = [Formula, number, number]
function combine(width: number, parts: Piece[]): Formula {
  let above = 0,
    below = 0
  for (const [box, , dy] of parts) {
    above = Math.max(above, box.above - dy)
    below = Math.max(below, box.below + dy)
  }
  return {
    width,
    above,
    below,
    draw(page, x, y) {
      for (const [box, dx, dy] of parts) box.draw(page, x + dx, y + dy)
    },
  }
}

function row(boxes: Formula[], gap = 0) {
  let x = 0
  const parts: Piece[] = []
  for (const box of boxes) {
    if (!box.width) continue
    if (parts.length) x += gap
    parts.push([box, x, 0])
    x += box.width
  }
  return combine(x, parts)
}

// Math runs may have adjacent m:rPr and host-specific a:rPr or w:rPr.
// DrawingML uses hundredths of a point, Word uses half-points.
function runSize(properties: Element) {
  const drawing = Number(attr(properties, 'sz')) / 75
  const word = (Number(prop(properties, 'sz')) * 2) / 3
  const size = drawing || word
  return size > 0 && size <= 600 ? size : undefined
}

function on(node: NodeRef, key: string) {
  return !!get(node, key) && yes(prop(node, key) ?? '1')
}

// ECMA-376 §22.1.2.34: odd ampersands mark alignment points,
// even ones mark spacers. Nested objects own their own alignment.
function arrayCells(e: Element, parse: (node: Element, text?: string) => Formula) {
  const cells: Formula[] = []
  let parts: Formula[] = []
  for (const item of children(e)) {
    if (item.localName.endsWith('Pr')) continue
    if (item.localName !== 'r' || children(item, 'rPr').some((p) => on(p, 'nor'))) {
      parts.push(parse(item))
      continue
    }
    const text = children(item, 't')
      .map((t) => t.textContent)
      .join('')
    let chunk = ''
    for (let i = 0; i < text.length; i++) {
      if (text[i] === '\\' && text[i + 1] === '&') {
        chunk += '&'
        i++
        continue
      }
      if (text[i] !== '&') {
        chunk += text[i]
        continue
      }
      parts.push(parse(item, chunk))
      cells.push(row(parts))
      parts = []
      chunk = ''
    }
    parts.push(parse(item, chunk))
  }
  cells.push(row(parts))
  return cells
}

function stackRows(
  matrix: Formula[][],
  isMatrix: boolean,
  props: NodeRef,
  n: number,
  axis: number,
) {
  const aligned = !isMatrix && matrix.some((cells) => cells.length > 1)
  const gap = isMatrix ? n * 0.7 : 0
  const rule = Number(prop(props, 'rSpRule') ?? 0)
  const spacing = Number(prop(props, 'rSp') ?? 0)
  const authored = Number.isFinite(spacing) && spacing > 0 ? spacing : 0
  const step =
    rule === 3 && authored
      ? (authored * 4) / 3
      : 1.2 * n * (rule === 1 ? 1.5 : rule === 2 ? 2 : rule === 4 && authored ? authored / 2 : 1)
  const widths: number[] = []
  let height = 0
  let previous = 0
  const lines = matrix.map((cells, index) => {
    let above = 0,
      below = 0
    for (const [i, cell] of cells.entries()) {
      widths[i] = Math.max(widths[i] ?? 0, cell.width)
      above = Math.max(above, cell.above)
      below = Math.max(below, cell.below)
    }
    const baseline = index === 0 ? above : Math.max(previous + step, height + above + n * 0.15)
    previous = baseline
    height = baseline + below
    return { cells, baseline }
  })
  const parts: Piece[] = []
  const justify = prop(props, 'baseJc')
  const origin =
    justify === 'top'
      ? (lines[0]?.baseline ?? 0)
      : justify === 'bottom'
        ? previous
        : height / 2 - axis
  for (const { cells, baseline } of lines) {
    let x = 0
    for (const [i, cell] of cells.entries()) {
      parts.push([
        cell,
        x + (widths[i] - cell.width) * (aligned ? (i % 2 ? 0 : 1) : 0.5),
        baseline - origin,
      ])
      x += widths[i] + gap
    }
  }
  return combine(widths.reduce((s, v) => s + v, 0) + Math.max(0, widths.length - 1) * gap, parts)
}

export function formula(
  c: CanvasRenderingContext2D,
  node: Element,
  size: number,
  ink: string,
  fontScale = 1,
  display = node.localName === 'oMathPara',
  mathProperties?: NodeRef,
): Formula {
  for (const props of node.getElementsByTagNameNS('*', 'rPr')) {
    const authored = runSize(props)
    if (authored) {
      size = authored * fontScale
      break
    }
  }
  let budget = 12000
  c.save()
  c.letterSpacing = '0px'
  c.textBaseline = 'alphabetic'
  function glyph(text: string, n: number, italic = false, bold = false, color = ink): Formula {
    if (!text) return empty
    const face =
      (italic ? 'italic ' : '') +
      (bold ? 'bold ' : '') +
      n +
      'px "Cambria Math", "STIX Two Math", "DejaVu Serif", serif'
    c.font = face
    const bounds = c.measureText(text)
    const width = bounds.width
    const above = Math.max(0.82 * n, bounds.actualBoundingBoxAscent || 0),
      below = Math.max(0.23 * n, bounds.actualBoundingBoxDescent || 0)
    return {
      width,
      above,
      below,
      draw(page, x, y) {
        const ctx = page.canvas
        ctx.font = face
        ctx.fillStyle = color
        ctx.fillText(text, x, y)
        record(page, text, x, y - above, width, above + below)
      },
    }
  }
  function bar(width: number, n: number): Formula {
    const weight = Math.max(0.65, n * 0.055)
    return {
      width,
      above: weight / 2,
      below: weight / 2,
      draw(page, x, y) {
        page.canvas.fillStyle = ink
        page.canvas.fillRect(x, y - weight / 2, width, weight)
      },
    }
  }
  function parse(e: NodeRef, n: number, depth: number, fragment?: string): Formula {
    if (!e) return empty
    if (--budget < 0 || depth > 48) throw Error('Office Math too complex')
    const tag = e.localName
    const props = get(e, tag + 'Pr')
    const small = Math.max(size * 0.45, n * 0.72)
    const child = (key: string, scale = n) => parse(get(e, key), scale, depth + 1)
    const items = (key: string) => children(e, key).map((item) => parse(item, n, depth + 1))
    const axis = -n * 0.25
    function limits(body: Formula, upper: Formula, lower: Formula) {
      const width = Math.max(body.width, upper.width, lower.width)
      const parts: Piece[] = [[body, (width - body.width) / 2, 0]]
      if (upper.width)
        parts.push([upper, (width - upper.width) / 2, -body.above - upper.below - n * 0.08])
      if (lower.width)
        parts.push([lower, (width - lower.width) / 2, body.below + lower.above + n * 0.08])
      return combine(width, parts)
    }
    function scripts(base: Formula, above: Formula, below: Formula, before = false) {
      const extra = Math.max(above.width, below.width)
      const x = before ? 0 : base.width
      const parts: Piece[] = [[base, before ? extra : 0, 0]]
      const rise = Math.max(0.47 * n, base.above * 0.72)
      const drop = Math.max(0.27 * n, base.below * 0.9)
      const clearance =
        above.width && below.width
          ? Math.max(0, above.below + below.above + 0.12 * n - rise - drop) / 2
          : 0
      if (above.width) parts.push([above, x, -rise - clearance])
      if (below.width) parts.push([below, x, drop + clearance])
      return combine(base.width + extra, parts)
    }
    function stretch(text: string, body: Formula) {
      if (!text) return empty
      if (body.above + body.below > 1.05 * n && '{}[]()√'.includes(text) && text.length === 1)
        return delimiter(text, body, n, ink)
      return glyph(text, n)
    }
    switch (tag) {
      case 't':
        return glyph(e.textContent ?? '', n)
      case 'r': {
        const text =
          fragment ??
          children(e, 't')
            .map((t) => t.textContent)
            .join('')
        const properties = children(e, 'rPr')
        const style = properties.map((p) => prop(p, 'sty')).find(Boolean)
        const host = properties.find(
          (p) =>
            runSize(p) ||
            attr(p, 'b') ||
            attr(p, 'i') ||
            get(p, 'color') ||
            get(p, 'solidFill') ||
            get(p, 'b') ||
            get(p, 'i'),
        )
        const explicit = host && runSize(host)
        const run = explicit ? explicit * fontScale * (n / size) : n
        const enabled = (name: string, fallback: boolean) => {
          const direct = attr(host, name)
          if (direct != null) return yes(direct)
          return get(host, name) ? yes(prop(host, name) ?? '1') : fallback
        }
        const normal =
          properties.some((p) => on(p, 'nor')) || e.parentElement?.localName === 'fName'
        const rgb = attr(get(host, 'solidFill', 'srgbClr'), 'val') ?? prop(host, 'color')
        const color = rgb && /^[a-f0-9]{6}$/i.test(rgb) ? '#' + rgb : ink
        const bold = enabled('b', style === 'b' || style === 'bi')
        if (normal || !text || text.length > 4096)
          return glyph(text, run, enabled('i', style === 'i' || style === 'bi'), bold, color)
        // Math variables use italic; operators and numerals stay upright.
        // Add math glue only when the author hasn't supplied whitespace.
        const tokens =
          text.match(/[a-zA-Zα-ωΑ-Ω]+|[+−=±×÷≤≥≠≈∓-]|[^a-zA-Zα-ωΑ-Ω+−=±×÷≤≥≠≈∓-]+/gu) ?? []
        let previous = e.previousElementSibling
        while (previous?.localName.endsWith('Pr')) previous = previous.previousElementSibling
        return row(
          tokens.map((token, i) => {
            const variable =
              /^[a-zA-Zα-ωΑ-Ω]+$/u.test(token) &&
              !/^(sin|cos|tan|lim|log|ln|exp|max|min|det)$/.test(token)
            const italic = style === 'i' || style === 'bi' || (!style && variable)
            const box = glyph(token, run, enabled('i', italic), bold, color)
            if (!/^[+−=±×÷≤≥≠≈∓-]$/.test(token)) return box
            const before = tokens[i - 1] ?? previous?.textContent
            const after = tokens[i + 1] ?? e.nextElementSibling?.textContent
            if (!before || !after || /[(=+−±×÷-]$/.test(before)) return box
            const gap = run * (/[=≤≥≠≈]/.test(token) ? 0.27 : 0.21)
            const left = /\s$/.test(before) ? 0 : gap
            return combine(left + box.width + (/^\s/.test(after) ? 0 : gap), [[box, left, 0]])
          }),
        )
      }
      case 'f': {
        const type = prop(props, 'type')
        const fractionSize =
          display && n === size && !e.parentElement?.closest('*|num,*|den') ? n : n * 0.85
        const a = child('num', fractionSize),
          b = child('den', fractionSize)
        if (type === 'lin' || type === 'skw') return row([a, glyph('⁄', n), b], 0.08 * n)
        const width = Math.max(a.width, b.width) + 0.32 * n
        const parts: Piece[] = [
          [a, (width - a.width) / 2, axis - n * 0.13 - a.below],
          [b, (width - b.width) / 2, axis + n * 0.13 + b.above],
        ]
        if (type !== 'noBar') parts.push([bar(width, n), 0, axis])
        return combine(width, parts)
      }
      case 'sSup':
      case 'sSub':
      case 'sSubSup':
      case 'sPre':
        return scripts(child('e'), child('sup', small), child('sub', small), tag === 'sPre')
      case 'rad': {
        const body = child('e')
        const deg = on(props, 'degHide') ? empty : child('deg', small * 0.8)
        const clearance = n * 0.095
        const root = delimiter(
          '√',
          {
            ...body,
            above: body.above + clearance,
            below: body.below + n * 0.035,
          },
          n,
          ink,
        )
        const start = Math.max(0, deg.width - root.width * 0.45)
        const x = start + root.width
        return combine(x + body.width + 0.08 * n, [
          [deg, 0, -body.above * 0.55],
          [root, start, 0],
          [body, x, 0],
          [bar(body.width + 0.15 * n, n), x - 0.08 * n, -body.above - clearance],
        ])
      }
      case 'nary': {
        const ch = prop(props, 'chr') ?? '∫'
        const operator = glyph(ch, n * (display ? 1.6 : 1.4))
        const sign = combine(operator.width, [
          [operator, 0, axis + (operator.above - operator.below) / 2],
        ])
        const top = on(props, 'supHide') ? empty : child('sup', small)
        const bottom = on(props, 'subHide') ? empty : child('sub', small)
        const integral = /[∫-∳]/u.test(ch)
        const fallback =
          prop(mathProperties, integral ? 'intLim' : 'naryLim') ??
          (!display || integral ? 'subSup' : 'undOvr')
        const location = get(props, 'limLoc') ? (prop(props, 'limLoc') ?? 'undOvr') : fallback
        const symbol =
          location === 'subSup' ? scripts(sign, top, bottom) : limits(sign, top, bottom)
        return row([symbol, child('e')], n * 0.14)
      }
      case 'limLow':
        return limits(child('e'), empty, child('lim', small))
      case 'limUpp':
        return limits(child('e'), child('lim', small), empty)
      case 'func':
        return row([child('fName'), child('e')], n * 0.12)
      case 'd': {
        const boxes = items('e')
        const body = row(
          boxes.flatMap((b, i) => (i ? [glyph(prop(props, 'sepChr') ?? '|', n), b] : [b])),
          n * 0.06,
        )
        const bounds = yes(prop(props, 'grow') ?? '1') ? body : empty
        return row(
          [
            stretch(prop(props, 'begChr') ?? '(', bounds),
            body,
            stretch(prop(props, 'endChr') ?? ')', bounds),
          ],
          0.06 * n,
        )
      }
      case 'bar':
      case 'acc':
      case 'groupChr': {
        const body = child('e')
        const ch = prop(props, 'chr') ?? (tag === 'groupChr' ? '⏟' : '̂')
        const mark =
          tag === 'groupChr' && /^[←→↔]$/.test(ch)
            ? groupArrow(ch, body.width, n, ink)
            : tag === 'bar' || ch === '̅'
              ? bar(body.width, n)
              : glyph(
                  ({ '̂': 'ˆ', '̃': '˜', '̇': '˙', '̈': '¨', '⃗': '→' } as Record<string, string>)[
                    ch
                  ] ?? ch,
                  n * 0.7,
                )
        const bottom = tag !== 'acc' && prop(props, 'pos') !== 'top'
        const alignBottom = !!get(props, 'vertJc') && (prop(props, 'vertJc') ?? 'bot') === 'bot'
        if (tag === 'groupChr' && bottom === alignBottom) {
          return bottom ? limits(mark, body, empty) : limits(mark, empty, body)
        }
        return bottom ? limits(body, empty, mark) : limits(body, mark, empty)
      }
      case 'm':
      case 'eqArr': {
        if ((budget -= e.childElementCount) < 0) throw Error('Office Math too complex')
        const matrix =
          tag === 'm'
            ? children(e, 'mr').map((r) => children(r, 'e').map((v) => parse(v, n, depth + 1)))
            : children(e, 'e').map((arg) => arrayCells(arg, (v, t) => parse(v, n, depth + 2, t)))
        return stackRows(matrix, tag === 'm', props, n, axis)
      }
      default:
        return row(
          children(e)
            .filter((a) => !a.localName.endsWith('Pr'))
            .map((v) => parse(v, n, depth + 1)),
        )
    }
  }
  try {
    return parse(node, size, 0)
  } finally {
    c.restore()
  }
}

export function drawFormula(
  page: PaintContext,
  box: Formula,
  x: number,
  baseline: number,
  width: number,
) {
  const c = page.canvas
  c.save()
  c.letterSpacing = '0px'
  c.textAlign = 'left'
  c.textBaseline = 'alphabetic'
  c.translate(x, baseline)
  if (box.width > width) c.scale(width / box.width, width / box.width)
  box.draw(page, 0, 0)
  c.restore()
}

// Prefer an authored fallback when the expression requires an unsupported
// structure. Unknown formatting alone should not replace searchable math.
export function supportedMath(choice: NodeRef) {
  if (!choice) return false
  const expressions = choice.getElementsByTagNameNS('*', 'oMath')
  if (!expressions.length) return false
  for (const expr of expressions) {
    for (const tag of ['phant', 'borderBox', 'box'])
      if (expr.getElementsByTagNameNS('*', tag).length) return false
  }
  return true
}
