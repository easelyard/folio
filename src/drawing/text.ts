import {
  measureBounds,
  paintAdvance,
  textGradient,
  verticalMarkOffset,
} from '../render/advances.js'
import { metricFace, textCell, type DesignCell } from '../fonts/metrics.js'
import { documentCells, fallbackCell } from '../fonts/fallback.js'
import { drawFormula } from './math.js'
import { layoutCanvas, prepareText, record, type PaintContext } from '../render/pages.js'
import { children, get, num, px, yes, type NodeRef } from '../container/package.js'
import { dashPattern, type Context, type Theme } from './style.js'
import {
  type TextFrame,
  type Run,
  type Row,
  prop,
  number,
  percentage,
  apply,
} from './typography.js'
import { isSlideShape, layoutText, singleSpacing } from './lines.js'
import { effectMask, reflect, textBevel } from './effects.js'
import { gradientStops } from './colors.js'
import { pairOffset } from './tokenMetrics.js'

// A horizontal highlight covers the union of the bare font cells.
// Each cell ends at its single-spaced descent, before baseline shifts.
function highlightBox(row: Row, theme: Theme, baseline: number, center: number) {
  let above = 0,
    below = 0,
    size = 0
  function include(em: number, cell: DesignCell) {
    const descent = em * singleSpacing * (1 - cell.ascent / cell.leading)
    above = Math.max(above, em * cell.leading - descent)
    below = Math.max(below, descent)
    size = Math.max(size, em)
  }
  if (row.endCell) include(row.height, row.endCell)
  let previous: Run['font'] | undefined
  for (const { font, box } of row.highlightRuns ?? row.runs) {
    if (box) return
    if (font === previous) continue
    previous = font
    const cell =
      textCell(metricFace(font.identity)) ??
      fallbackCell(theme.fonts, font.identity, font.face, null)
    if (!cell) return
    include(font.size, cell)
  }
  // An entirely shifted table line may have no baseline face.
  const bottom =
    row.inkCenter === undefined ? center + (singleSpacing * size) / 2 : baseline + below
  const height = above + below
  return { height, top: bottom - height }
}

// The gradient spans the entire line, including runs with another fill.
// Reuse its axes for the glyphs, marker and reflected text.
function rowGradients(c: Context, row: Row, theme: Theme, x: number, center: number) {
  const half = (row.height * singleSpacing) / 2
  let previous: Run | undefined
  function setBrush(run: Run) {
    const fill = run.rowGradient
    if (fill) {
      if (previous?.rowGradient === fill) run.brush = previous.brush
      else {
        const vertical = num(get(fill, 'lin'), 'ang') === 5400000
        run.brush = textGradient(
          c,
          vertical ? [0, center - half, 0, center + half] : [x, 0, x + row.width, 0],
          (g) => gradientStops(g, fill, theme),
        )
      }
    }
    previous = run
  }
  if (row.bullet) setBrush(row.bullet)
  for (const run of row.runs) setBrush(run)
}

function underline(c: Context, r: Run, x: number, y: number) {
  const style = r.underline
  if (!style || !(r.width > 0) || (style.kind === 'words' && /^\s+$/u.test(r.text))) return
  const heavy = style.kind === 'heavy' || style.kind.endsWith('Heavy')
  const weight = style.width ?? Math.max(0.7, r.size * 0.05) * (heavy ? 2 : 1)
  const brush = style.brush ?? r.brush ?? r.ink
  const wavy = style.kind.startsWith('wavy')
  if (!wavy && (!style.dash || style.dash === 'solid')) {
    c.fillStyle = brush
    c.fillRect(x, y, r.width, weight)
    if (style.kind === 'dbl') c.fillRect(x, y + 2 * weight, r.width, weight)
    return
  }
  const path = new Path2D()
  y += weight / 2
  path.moveTo(x, y)
  if (wavy) {
    // Span the measured run with a bounded number of smooth half waves.
    const count = Math.max(1, Math.min(512, Math.round(r.width / (r.size * 0.18))))
    const step = r.width / count
    for (let i = 0; i < count; i++) {
      const peak = y + (i % 2 ? 1 : -1) * r.size * 0.1
      path.quadraticCurveTo(x + (i + 0.5) * step, peak, x + (i + 1) * step, y)
    }
  } else path.lineTo(x + r.width, y)
  c.save()
  c.strokeStyle = brush
  // Bound the number of dashes for subpixel stroke widths on long runs.
  c.setLineDash(dashPattern(style.dash ?? '', Math.max(weight, r.width / 4096)))
  c.lineWidth = weight
  c.lineCap = 'butt'
  c.stroke(path)
  if (style.kind === 'wavyDbl' || style.kind === 'dbl') {
    c.translate(0, weight * 2)
    c.stroke(path)
  }
  c.restore()
}

// Canvas shadows are in backing pixels, independent of the glyph CTM.
// Convert once before the font precision workaround rescales the canvas.
function applyShadow(c: Context, shadow: NonNullable<Run['shadow']>, size: number) {
  const { a, b, c: skew, d } = c.getTransform()
  const sx = Math.hypot(a, b),
    sy = Math.hypot(skew, d)
  const { dx, dy, rotate } = shadow
  // Approximate Office's text-only attenuation below a one-inch em.
  // Canvas blur is approximately twice the Gaussian standard deviation.
  const scale = Math.min(1, (size / 96) ** (2 / 3))
  c.shadowColor = shadow.ink
  c.shadowOffsetX = scale * (rotate ? a * dx + skew * dy : sx * dx)
  c.shadowOffsetY = scale * (rotate ? b * dx + d * dy : sy * dy)
  c.shadowBlur = Math.min(256, Math.max(0, shadow.blur * scale * 0.6 * Math.sqrt(sx * sy)))
}

// The canvas has no vertical shaping mode. Keep the original characters
// and position their horizontal forms in the vertical cell (UAX #50).
function verticalPlacement(
  c: Context,
  r: Run,
  glyphs: string,
  columnCenter: number | undefined,
  factor: number,
) {
  const width = r.measured?.inkAdvance ?? r.width
  const origin = r.verticalOrigin
  let left = -width / 2,
    angle = -Math.PI / 2,
    center = r.size * 0.36,
    baseline = r.font.size * 0.36
  if (origin && columnCenter !== undefined) {
    center = columnCenter + origin.across
    baseline = origin.baseline
    if (/^[、。，．]$/u.test(glyphs)) {
      // Stops occupy the upper right. The regular Meiryo western
      // forms are centered on the right edge.
      const { family, bold } = r.font.identity
      const middle = !bold && family?.startsWith('Meiryo') && /^[，．]$/u.test(glyphs)
      const { inkLeft, inkRight, inkAscent, inkDescent } = measureBounds(c, glyphs, 1 / factor)
      if (
        inkLeft !== undefined &&
        inkRight !== undefined &&
        inkAscent !== undefined &&
        inkDescent !== undefined
      ) {
        left = r.width / 2 - (inkRight - inkLeft)
        const offset = inkAscent - inkDescent
        baseline = middle ? offset / 2 : offset - baseline
      }
    } else if (/^[「」『』（）［］｛｝【】〈〉《》〔〕：ー～〜…―]$/u.test(glyphs)) {
      angle = 0
      // A proportional opening mark ends the cell, a closer starts it.
      if (/^\p{Ps}$/u.test(glyphs)) left = r.width / 2 - width
      else if (/^\p{Pe}$/u.test(glyphs)) left = -r.width / 2
      if (glyphs === '：') {
        const { inkAscent, inkDescent } = measureBounds(c, glyphs, 1 / factor)
        if (inkAscent !== undefined && inkDescent !== undefined)
          baseline = (inkAscent - inkDescent) / 2
      }
    }
  }
  if (columnCenter !== undefined && r.upright) left += verticalMarkOffset(c, glyphs, r.font)
  return { left, angle, center, baseline }
}

// Inner text shadows scale with the em, even above an inch. Keep the
// original glyphs and reuse their measured advances for the alpha mask.
function paintInnerShadow(c: Context, r: Run, x: number, y: number, paint: (ctx: Context) => void) {
  const s = r.size
  const mask = effectMask(c, x - s, y - 1.5 * s, r.width + 2 * s, 2.5 * s)
  if (!mask) return
  prepareText(mask.ctx, 'alphabetic')
  paint(mask.ctx)
  const { ink, dx, dy, blur } = r.innerShadow!
  const scale = s / 150
  mask.inside(ink, dx * scale, dy * scale, blur * scale * 0.85)
}

type Bevel = ReturnType<typeof textBevel>

// PowerPoint adds a lighter synthetic stroke than the browser. Use the
// regular cut only for verified local faces, after layout has fixed the
// positions. Other effects keep their own ink and shadow handling.
function surfaceInk(r: Run, fonts: Theme['fonts'], bevel: Bevel): Run | undefined {
  const { font } = r
  const { identity } = font
  if (!bevel && !identity.bold) return
  if (
    r.brush ||
    r.reduced ||
    r.outline ||
    r.reflection ||
    r.innerShadow ||
    r.shift ||
    !/^#[0-9a-f]{6}(?:ff)?$/i.test(r.ink)
  )
    return

  const simulate =
    fonts &&
    identity.bold &&
    !identity.italic &&
    !identity.embedded &&
    !identity.alias &&
    !identity.missingName &&
    font.face.startsWith('bold ') &&
    /^[\p{Script=Latin}\p{Nd}\p{P}\p{Zs}]+$/u.test(r.displayText ?? r.text) &&
    documentCells(fonts).simulatedBold(identity.name.trim())
  if (!simulate && !bevel) return
  const width = (simulate ? font.size / 64 : 0) + (bevel?.rim ?? 0)
  return {
    ...r,
    shadow: undefined,
    font: simulate ? { ...font, face: font.face.slice(5) } : font,
    outline(pen) {
      pen.strokeStyle = r.ink
      pen.lineJoin = 'round'
      pen.setLineDash([])
      pen.lineWidth = width
      return true
    },
  }
}

function draw(
  c: Context,
  r: Run,
  x: number,
  y: number,
  columnCenter?: number,
  fonts?: Theme['fonts'],
  bevel?: Bevel,
) {
  const ink = (fonts || bevel) && surfaceInk(r, fonts, bevel)
  if (ink) {
    if (!r.shadow && !bevel) return drawRun(c, ink, x, y)
    // A single mask casts one shadow for the fill and its stroke.
    const s = r.font.size
    const layer = effectMask(c, x - s, y - 1.5 * s, r.width + 2 * s, 2.5 * s)
    if (layer) {
      prepareText(layer.ctx, 'alphabetic')
      drawRun(layer.ctx, ink, x, y)
      if (bevel) bevel.apply(layer, s)
      c.save()
      try {
        if (r.shadow) applyShadow(c, r.shadow, s)
        layer.draw()
      } finally {
        c.restore()
      }
      return
    }
  }
  drawRun(c, r, x, y, columnCenter)
  if (r.innerShadow)
    paintInnerShadow(c, r, x, y - r.shift, (ctx) =>
      drawRun(ctx, { ...r, shadow: undefined }, x, y, columnCenter),
    )
}

function drawRun(c: Context, r: Run, x: number, y: number, columnCenter?: number) {
  const decorate = r.rtlInk || r.shadow || r.font.kerning || r.outline
  if (decorate) c.save()
  if (r.rtlInk) c.direction = 'rtl'
  // Paint both ink layers in the same glyph pass and shadow mask.
  const outline = r.outline?.(c)
  if (r.shadow) applyShadow(c, r.shadow, r.size)
  if (r.font.kerning) {
    // Match the plain Latin layout pass, including gradient text.
    c.textRendering = 'optimizeSpeed'
    c.fontKerning = r.font.kerning
  }
  const glyphs = r.displayText ?? r.text
  const factor = apply(c, r)
  c.fillStyle = r.brush ?? r.ink
  y -= r.shift
  const steps = r.substituteWidths?.steps ?? r.digits ?? r.meiryoWidths
  if (r.reduced && r.text !== '\t') {
    let cursor = x
    let previous = ''
    for (const ch of glyphs) {
      const step = r.reduced.steps.get(ch)!
      if (previous) cursor += r.reduced.pairs?.get(previous + ch) ?? 0
      previous = ch
      paintAdvance(c, step.text, step.font, cursor, y, step.measured, undefined, outline)
      cursor += step.measured.advance
    }
  } else if (r.measured?.fragments) {
    for (const part of r.measured.fragments)
      paintAdvance(c, part.text, r.font, x + part.x, y, undefined, factor, outline)
  } else if (r.nominal && r.font.kerning === 'none' && glyphs.length > 1) {
    for (let i = 0; i < glyphs.length; i++) {
      const cursor = x + (r.nominal[i] - r.nominal[0]) / 6 + i * r.font.spacing
      paintAdvance(c, glyphs[i], r.font, cursor, y, undefined, factor, outline)
    }
  } else if (steps && glyphs.length > 1) {
    let cursor = x
    let previous = ''
    for (const ch of glyphs) {
      if (previous) cursor += pairOffset(r, previous, ch) * r.font.size
      previous = ch
      paintAdvance(c, ch, r.font, cursor, y, r.substituteWidths?.steps.get(ch), factor, outline)
      cursor += steps.get(ch)!.advance + (r.slideWidths ? r.font.spacing : 0)
    }
  } else if (
    r.upright ||
    (columnCenter !== undefined && r.verticalOrigin && /^[…―]$/u.test(glyphs))
  ) {
    c.save()
    const { left, angle, center, baseline } = verticalPlacement(c, r, glyphs, columnCenter, factor)
    c.translate(x + r.width / 2, y - center)
    c.rotate(angle)
    paintAdvance(c, glyphs, r.font, left, baseline, r.measured, factor, outline)
    c.restore()
  } else if (glyphs && r.text !== '\t')
    paintAdvance(c, glyphs, r.font, x, y, r.measured, factor, outline)
  if (r.underline) {
    underline(c, r, x, y + r.size * 0.1)
    c.fillStyle = r.brush ?? r.ink
  }
  if (r.strike) c.fillRect(x, y - r.size * 0.3, r.width, Math.max(0.7, r.size * 0.05))
  if (decorate) c.restore()
}

function markerX(row: Row, bullet: NonNullable<Row['bullet']>, start: number) {
  return start + (bullet.rtl ? row.width : 0) + bullet.offset
}

// Layout breaks a text run into tokens. Reflect the contiguous
// tokens together at their existing advances, without recording a
// second searchable line or casting the run's outer shadow twice.
function reflectRow(
  c: Context,
  row: Row,
  x: number,
  y: number,
  tile: HTMLCanvasElement,
  slide: boolean,
) {
  // Horizontal slide runs share a reflection at the line baseline.
  // The fade spans the single-spaced ascent, independent of leading.
  const line =
    slide && row.inkCenter !== undefined && !row.runs.some((run) => run.shift)
      ? row.inkCenter + (row.height * singleSpacing) / 2
      : 0
  for (let i = 0; i < row.runs.length; ) {
    const part = row.runs[i]
    const effect = part.reflection
    if (!effect || part.box) {
      x += part.width
      i++
      continue
    }
    const first = i,
      start = x
    let upper = Infinity,
      lower = -Infinity,
      pad = 0
    c.save()
    while (i < row.runs.length) {
      const run = row.runs[i]
      if (run.reflection !== effect || run.box) break
      const glyphs = run.displayText ?? run.text
      if (glyphs.trim()) {
        if (line) {
          upper = y - line
          lower = y
        } else {
          const bounds = measureBounds(c, glyphs, 1 / apply(c, run))
          const baseline = y - run.shift
          upper = Math.min(upper, baseline - (bounds.inkAscent ?? run.size))
          lower = Math.max(lower, baseline + (bounds.inkDescent ?? 0))
        }
        pad = Math.max(pad, run.size / 3)
      }
      x += run.width
      i++
    }
    if (lower > upper && x > start) {
      // A character marker shares the first run's reflection plane.
      // Widen only the mask and keep the text's vertical bounds.
      const marker =
        first === 0 && row.bullet?.reflection === effect && !row.bullet.symbolHeight
          ? row.bullet
          : undefined
      const bx = marker ? markerX(row, marker, start) : start
      const left = Math.min(start, bx)
      const right = marker ? Math.max(x, bx + marker.width) : x
      c.translate(left, upper)
      reflect(
        c,
        effect,
        right - left,
        lower - upper,
        pad,
        undefined,
        (ctx) => {
          prepareText(ctx, 'alphabetic')
          ctx.translate(-left, -upper)
          if (marker) drawRun(ctx, marker.shadow ? { ...marker, shadow: undefined } : marker, bx, y)
          let cursor = start
          for (let j = first; j < i; j++) {
            const run = row.runs[j]
            drawRun(
              ctx,
              run.shadow ? { ...run, shadow: undefined } : run,
              cursor,
              y,
              row.columnCenter,
            )
            cursor += run.width
          }
        },
        tile,
        line ? row.height : 0,
      )
    }
    c.restore()
  }
}

// A reflected label needs the same rows, run styles and paragraph
// visibility in two canvases. The deferred painter lives for one shape.
export type TextLayout = { paint?: (c: Context) => void; pad?: number }

export function text(
  page: PaintContext,
  c: Context,
  theme: Theme,
  bodies: NodeRef[],
  styles: NodeRef[],
  ref: NodeRef,
  w: number,
  h: number,
  title = false,
  table?: { props: Element; otherStyle: NodeRef },
  measureOnly = false,
  hidden?: (paragraph: number) => boolean,
  slide?: TextFrame['slide'],
  defer?: TextLayout,
  formCaption = false,
) {
  const body = bodies[0]
  if (!body) return 0
  const cell = table?.props
  const props = cell ? [cell, get(body, 'bodyPr')] : bodies.map((b) => get(b, 'bodyPr'))
  const vertical = prop(props, 'vert')
  const upright = vertical === 'eaVert' || vertical === 'wordArtVert'
  const inset = (side: string, def: number) =>
    px(number(props, cell ? 'mar' + side : side.toLowerCase() + 'Ins', def))
  let left = inset('L', 91440),
    top = inset('T', 45720),
    rightInset = inset('R', 91440),
    bottom = inset('B', 45720)
  const turn = vertical === 'vert' || vertical === 'vert270' || upright
  const clockwise = vertical !== 'vert270'
  if (turn) {
    const previousWidth = w
    w = h
    h = previousWidth
    // Both bodyPr insets and tcPr margins belong to physical edges
    // (§21.1.2.1.1, §21.1.3.17). A clockwise line starts at the top.
    if (vertical !== 'wordArtVert')
      [left, top, rightInset, bottom] = clockwise
        ? [top, rightInset, bottom, left]
        : [bottom, left, top, rightInset]
  }
  const width = w - left - rightInset,
    height = h - top - bottom
  const fit = get(
    props.find((n) => children(n).some((v) => /autofit$/i.test(v.localName))),
    'normAutofit',
  )
  const scale = percentage(fit, 'fontScale', 1)
  const wrap = prop(props, 'wrap') !== 'none' && width > 0

  const frame = {
    c: layoutCanvas(page),
    output: measureOnly ? undefined : c,
    theme,
    bodies,
    slide,
    styles,
    ref,
    w,
    h,
    title,
    cell,
    cellStyle: table?.otherStyle,
    vertical,
    upright,
    fit,
    wrap,
    width,
  }
  const anchorCtr = yes(prop(props, 'anchorCtr'))
  const layout = (adjustment: number) =>
    layoutText(frame, adjustment, anchorCtr, formCaption ? height : undefined)
  let result = layout(scale)
  // Default horizontal insets can split a centered worksheet label even
  // when the word fits the shape. Keep explicit margins and hard breaks.
  if (
    wrap &&
    !fit &&
    (!vertical || vertical === 'horz') &&
    result.rows.length > 1 &&
    result.y > h &&
    body.namespaceURI?.endsWith('/spreadsheetDrawing') &&
    prop(props, 'anchor') === 'ctr' &&
    !prop(props, 'lIns') &&
    !prop(props, 'rIns') &&
    prop([get(body, 'p', 'pPr')], 'algn') === 'ctr' &&
    result.rows.every(
      (row) =>
        !row.bullet && !row.trailing && row.runs.every((run) => !run.box && !/\s/.test(run.text)),
    )
  ) {
    const single = layoutText({ ...frame, wrap: false }, scale)
    const line = single.rows[0]
    if (
      single.rows.length === 1 &&
      single.y <= h &&
      left + line.left >= 0 &&
      left + line.left + line.width <= w
    )
      result = single
  }
  if (measureOnly) return turn ? 0 : result.y + top + bottom
  // ECMA-376 §21.1.2.1.3: omitted fontScale means 100%. The resolved
  // scale is final for PowerPoint shapes, even when the text overflows.
  if (fit && !isSlideShape(frame) && height > 0 && result.y > height + 0.5 && scale > 0.5) {
    let low = 0.5,
      high = scale
    let best = layout(low)
    for (let step = 0; step < 6 && best.y <= height + 0.5; step++) {
      const candidate = (low + high) / 2
      const attempt = layout(candidate)
      if (attempt.y <= height + 0.5) {
        low = candidate
        best = attempt
      } else high = candidate
    }
    if (best.y < result.y) result = best
  }
  const { rows, y } = result
  const anchor = prop(props, 'anchor')
  const offset = anchor === 'ctr' ? (height - y) / 2 : anchor === 'b' ? height - y : 0
  left += result.x
  const angle = yes(prop(props, 'upright')) ? 0 : (number(props, 'rot') * Math.PI) / 10800000
  if (defer) {
    let pad = Math.max(0, -top - offset, top + offset + y - h)
    for (const row of rows) {
      const x = left + row.left
      pad = Math.max(pad, -x, x + row.width + (row.highlightExtra ?? 0) - w)
      if (row.bullet) {
        const bx = markerX(row, row.bullet, x)
        pad = Math.max(pad, -bx, bx + row.bullet.width - w)
        if (row.bullet.picture && row.bullet.symbolHeight)
          pad = Math.max(pad, row.bullet.symbolHeight - top - offset - row.top)
      }
    }
    defer.pad = pad
    defer.paint = (ctx) =>
      render(ctx === page.canvas ? page : { ...page, canvas: ctx, items: [] }, ctx)
  } else render(page, c)
  function render(page: PaintContext, c: Context) {
    c.save()
    if (turn) {
      c.translate(clockwise ? h : 0, clockwise ? 0 : w)
      c.rotate(clockwise ? Math.PI / 2 : -Math.PI / 2)
    }
    prepareText(c, 'alphabetic')
    if (angle) {
      c.translate(w / 2, h / 2)
      c.rotate(angle)
      c.translate(-w / 2, -h / 2)
    }
    const horizontal = !turn && isSlideShape(frame)
    const fonts = horizontal ? theme.fonts : undefined
    const bevel = horizontal ? textBevel(c, props[0]) : undefined
    let tile: HTMLCanvasElement | undefined
    for (const row of rows) {
      if (hidden?.(row.paragraph ?? 0)) continue
      let x = left + row.left
      const baseline = top + offset + row.top
      const selectionTop = (size: number) =>
        row.inkCenter === undefined ? baseline - size * 0.88 : baseline - row.inkCenter - size / 2
      if (row.bullet?.rowGradient || row.runs.some((run) => run.rowGradient))
        rowGradients(c, row, theme, x, selectionTop(row.height) + row.height / 2)
      if (c === frame.output && row.runs.some((r) => r.reflection)) {
        tile ??= document.createElement('canvas')
        reflectRow(c, row, x, baseline, tile, isSlideShape(frame))
      }
      // Paint the line backgrounds first so italic overhangs stay visible.
      const runs = row.highlightRuns ?? row.runs
      if (runs.some((run) => run.highlight)) {
        let cursor = x
        const band =
          !vertical || vertical === 'horz'
            ? highlightBox(row, theme, baseline, selectionTop(row.height) + row.height / 2)
            : undefined
        for (let i = 0; i < runs.length; i++) {
          const run = runs[i]
          const start = cursor
          cursor += run.width
          if (!run.highlight || run.box || run.text === '\t') continue
          // Join adjacent tokens before rasterization to avoid hairline gaps.
          if (band)
            while (i + 1 < runs.length) {
              const next = runs[i + 1]
              if (next.highlight !== run.highlight || next.box || next.text === '\t') break
              cursor += next.width
              i++
            }
          const size = run.font.size
          c.fillStyle = run.highlight
          c.fillRect(
            start,
            band?.top ?? selectionTop(size) - run.shift,
            band ? cursor - start : run.width,
            band?.height ?? size,
          )
        }
      }
      if (row.bullet) {
        const bullet = row.bullet
        const bx = markerX(row, bullet, x)
        if (bullet.picture && bullet.symbolHeight) {
          const h = bullet.symbolHeight
          // The marker advances by its full aspect ratio. PowerPoint
          // paints its width from a whole-point height at either scale.
          const w =
            Math.round(Math.floor(h * 0.75 + 1e-8) * bullet.picture.ratio) / 0.75 || bullet.width
          c.save()
          c.translate(bx, baseline - h)
          bullet.picture.paint(c, w, h)
          c.restore()
          record(page, bullet.text, bx, baseline - h, bullet.width, h)
        } else if (bullet.symbolHeight) {
          const d = bullet.width,
            h = bullet.symbolHeight
          const cy = baseline - (row.inkCenter ?? row.height * 0.36)
          c.save()
          if (bullet.shadow) applyShadow(c, bullet.shadow, bullet.size)
          const marker = (c: Context) => {
            c.fillStyle = c.strokeStyle = bullet.brush ?? bullet.ink
            c.lineWidth = Math.max(0.6, d * 0.1)
            c.setLineDash([])
            c.beginPath()
            const open = bullet.text === '□' || bullet.text === '○'
            const inset = open ? c.lineWidth / 2 : 0
            if (bullet.text === '▶') {
              c.moveTo(bx, cy - h / 2)
              c.lineTo(bx + d, cy)
              c.lineTo(bx, cy + h / 2)
              c.closePath()
            } else if (bullet.text === '●' || bullet.text === '○')
              c.arc(bx + d / 2, cy, Math.max(0, d / 2 - inset), 0, 2 * Math.PI)
            else c.rect(bx + inset, cy - d / 2 + inset, d - 2 * inset, d - 2 * inset)
            if (open) c.stroke()
            else c.fill()
          }
          marker(c)
          c.restore()
          if (bullet.innerShadow) paintInnerShadow(c, bullet, bx, cy, marker)
          record(page, bullet.text, bx, cy - h / 2, d, h)
        } else {
          draw(c, bullet, bx, baseline)
          record(page, bullet.text, bx, selectionTop(bullet.size), bullet.width, bullet.size)
        }
      }
      let fragment = '',
        start = x
      const flush = () => {
        if (fragment) record(page, fragment, start, selectionTop(row.height), x - start, row.height)
        fragment = ''
      }
      for (const run of row.runs) {
        if (run.box) {
          flush()
          drawFormula(page, run.box, x, baseline, run.width)
          start = x + run.width
        } else {
          fragment += run.logical ?? run.text
          draw(c, run, x, baseline, row.columnCenter, fonts, bevel)
        }
        x += run.width
      }
      fragment += row.trailing ?? ''
      flush()
    }
    c.restore()
  }
}
