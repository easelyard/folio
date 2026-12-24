import { formula, drawFormula, supportedMath, type Formula } from './math'
import { record, type PaintContext } from './pages'
import { attr, children, get, num, px, yes, type NodeRef } from './package'
import { color, fillNode, paint, type Context, type Theme } from './style'

type Run = {
  box?: Formula
  symbol?: boolean
  text: string
  font: string
  size: number
  width: number
  ink: string
  brush?: CanvasGradient | CanvasPattern | string
  upright?: boolean
  shift: number
  underline: boolean
  strike: boolean
  tracking: number
}
type Row = {
  runs: Run[]
  top: number
  height: number
  width: number
  left: number
  bullet?: Run
  indent: number
  trailing?: string
}
const first = (nodes: NodeRef[], key: string) => nodes.find((n) => attr(n, key) != null)
const prop = (nodes: NodeRef[], key: string) => attr(first(nodes, key), key)
const number = (nodes: NodeRef[], key: string, fallback = 0) => num(first(nodes, key), key, fallback)
const child = (nodes: NodeRef[], key: string) => nodes.map((n) => get(n, key)).find(Boolean)
const pt = (v: number) => v / 75
const east = /[\u2e80-\u9fff\uac00-\ud7ff\uf900-\ufaff\uff00-\uffef]/u
const quote = (name: string) => '"' + name.replace(/["\\\r\n]/g, '') + '"'

const yahei = /微软雅黑|Microsoft\s*YaHei/i
const cjkFace =
  /[\u2e80-\u9fff]|SimSun|SimHei|MingLiU|FangSong|KaiTi|DengXian|PingFang|Noto.*CJK|Source Han|Yu Gothic|Meiryo|MS P?(?:Gothic|Mincho)|Malgun/i

function bulletGlyph(label: string, typeface?: string) {
  if (label.length !== 1) return label
  // Symbol runs may contain the original single byte or its F000 private-use alias.
  const code = label.charCodeAt(0)
  const byte = code >= 0xf000 && code <= 0xf0ff ? code - 0xf000 : code
  const face = typeface?.trim().toLowerCase().replace(/\s/g, '')
  if (byte <= 255 && (face === 'wingdings' || face === 'wingdings2')) {
    const common: Record<number, string> = {
      0x6c: '●',
      0x6d: '○',
      0x6e: '■',
      0x6f: '□',
      0x70: '□',
      0x71: '❑',
      0x75: '◆',
      0x76: '❖',
      0xd8: '➢',
      0xe0: '➔',
      0xfc: '✓',
      0xfe: '☑',
    }
    if (face === 'wingdings2' && byte === 0x50) return '✓'
    return common[byte] ?? '•'
  }
  if (face === 'symbol' && byte === 0xb7) return '•'
  return code >= 0xf000 && code <= 0xf8ff ? '•' : label
}

function japaneseFamily(name?: string) {
  const normalized = name?.normalize('NFKC').replace(/\s/g, '') ?? ''
  const alias = /MSPゴシック|MSPGothic/i.test(normalized)
    ? 'MS PGothic'
    : /MSゴシック|MSGothic/i.test(normalized)
      ? 'MS Gothic'
      : /メイリオ/.test(normalized)
        ? 'Meiryo'
        : /游ゴシック/.test(normalized)
          ? 'Yu Gothic'
          : undefined
  const serif = /明朝|Mincho|Serif/i.test(normalized)
  const proportional = /MSP|UDP/i.test(normalized)
  const substitutes = serif
    ? '"Yu Mincho", "Hiragino Mincho ProN", "Noto Serif CJK JP", "Noto Serif JP", serif'
    : (proportional ? '"BIZ UDPGothic", ' : '') +
      '"Yu Gothic", Meiryo, "Hiragino Kaku Gothic ProN", "Noto Sans CJK JP", "Noto Sans JP", sans-serif'
  return (name ? quote(name) + ', ' : '') + (alias && name !== alias ? quote(alias) + ', ' : '') + substitutes
}

function family(styles: NodeRef[], theme: Theme, ea: boolean, major: boolean) {
  const key = ea ? 'ea' : 'latin'
  // Some producers store a CJK family in latin alone. Resolve both slots
  // at each inheritance level before falling back to the theme.
  let face: string | undefined
  for (const style of styles) {
    face = attr(get(style, key), 'typeface')
    if (face) break
    const latin = attr(get(style, 'latin'), 'typeface')
    if (ea && latin && (yahei.test(latin) || cjkFace.test(latin))) {
      face = latin
      break
    }
  }
  const group = get(
    theme.root,
    'fontScheme',
    face?.startsWith('+mj') || (!face && major) ? 'majorFont' : 'minorFont',
  )
  const language = prop(styles, 'lang')
  const japanese =
    /^ja(?:-|$)/i.test(language ?? '') || (ea && /^ja(?:-|$)/i.test(prop(styles, 'altLang') ?? ''))
  const script = japanese ? 'Jpan' : prop(styles, 'lang') === 'zh-TW' ? 'Hant' : 'Hans'
  const name =
    face && !face.startsWith('+')
      ? face
      : attr(get(group, key), 'typeface') ||
        (ea
          ? attr(
              children(group, 'font').find((f) => attr(f, 'script') === script),
              'typeface',
            )
          : undefined)
  const alias = name && theme.fonts?.get(name.toLowerCase())
  if (alias) return quote(alias) + ', ' + quote(name!) + ', sans-serif'
  if (name && /^(Consolas|Courier( New)?|Cascadia (Code|Mono)|Lucida Console|Menlo|Monaco)$/i.test(name))
    return quote(name) + ', "Liberation Mono", "DejaVu Sans Mono", "Noto Sans Mono", monospace'
  if (japanese || /Meiryo|メイリオ|ゴシック|明朝|Yu Gothic|MS P?Gothic/i.test(name ?? ''))
    return japaneseFamily(name)
  if (name && yahei.test(name))
    return (
      quote(name) +
      ', "Microsoft YaHei", "微软雅黑", "PingFang SC", "Noto Sans CJK SC", "Noto Sans SC", sans-serif'
    )
  const serif = /Times|宋|Song|SimSun|Serif|明朝/i.test(name ?? '')
  const fallback = serif
    ? '"Noto Serif CJK SC", SimSun, serif'
    : '"Microsoft YaHei", "PingFang SC", "Noto Sans CJK SC", sans-serif'
  return (
    (name ? quote(name) + ', ' : '') +
    (ea ? '' : serif ? '"Times New Roman", ' : 'Calibri, Carlito, Arial, ') +
    fallback
  )
}

function percentage(node: NodeRef, key: string, fallback: number) {
  const s = attr(node, key)
  if (s?.endsWith('%') && Number.isFinite(Number(s.slice(0, -1)))) return Number(s.slice(0, -1)) / 100
  return num(node, key, fallback * 100000) / 100000
}

function spacing(n: NodeRef, base: number, def = 0) {
  const pct = get(n, 'spcPct')
  return pct ? base * percentage(pct, 'val', 1) : pt(num(get(n, 'spcPts'), 'val', def * 75))
}

function apply(c: Context, r: Run) {
  c.font = r.font
  c.letterSpacing = r.tracking + 'px'
}

function draw(c: Context, r: Run, x: number, y: number) {
  apply(c, r)
  c.fillStyle = r.brush ?? r.ink
  y -= r.shift
  if (r.upright) {
    c.save()
    c.translate(x + r.width / 2, y - r.size * 0.36)
    c.rotate(-Math.PI / 2)
    c.fillText(r.text, -c.measureText(r.text).width / 2, r.size * 0.36)
    c.restore()
  } else if (r.text !== '\t') c.fillText(r.text, x, y)
  if (r.underline) c.fillRect(x, y + r.size * 0.1, r.width, Math.max(0.7, r.size * 0.05))
  if (r.strike) c.fillRect(x, y - r.size * 0.3, r.width, Math.max(0.7, r.size * 0.05))
}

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
  cell?: Element,
  measureOnly = false,
) {
  const body = bodies[0]
  if (!body) return 0
  const props = cell ? [cell, get(body, 'bodyPr')] : bodies.map((b) => get(b, 'bodyPr'))
  c.save()
  const vertical = prop(props, 'vert')
  const upright = vertical === 'eaVert' || vertical === 'wordArtVert'
  if (vertical === 'vert' || vertical === 'vert270' || upright) {
    const clockwise = vertical !== 'vert270'
    c.translate(clockwise ? w : 0, clockwise ? 0 : h)
    c.rotate(clockwise ? Math.PI / 2 : -Math.PI / 2)
    const previousWidth = w
    w = h
    h = previousWidth
  }
  const inset = (side: string, def: number) =>
    px(number(props, cell ? 'mar' + side : side.toLowerCase() + 'Ins', def))
  const left = inset('L', 91440),
    top = inset('T', 45720)
  const width = w - left - inset('R', 91440),
    height = h - top - inset('B', 45720)
  const fit = get(
    props.find((n) => children(n).some((v) => /autofit$/i.test(v.localName))),
    'normAutofit',
  )
  const scale = percentage(fit, 'fontScale', 1)
  const wrap = prop(props, 'wrap') !== 'none' && width > 0
  const layout = (scale: number) => {
    const rows: Row[] = []
    let y = 0,
      after = 0
    const counters = new Map<number, number>()
    c.textAlign = 'left'
    c.textBaseline = 'alphabetic'
    c.direction = 'ltr'
    for (const para of children(body, 'p')) {
      const pp = get(para, 'pPr'),
        level = num(pp, 'lvl')
      const key = 'lvl' + (level + 1) + 'pPr'
      const lists = [...bodies.map((b) => get(b, 'lstStyle')), ...styles]
      const ps = [pp, ...lists.flatMap((l) => [get(l, key), get(l, 'defPPr')])]
      const defs = ps.map((n) => get(n, 'defRPr'))
      const margin = px(number(ps, 'marL')),
        right = px(number(ps, 'marR'))
      const indent = px(number(ps, 'indent'))
      const align = prop(ps, 'algn') ?? 'l'
      // Body placeholders inherit hanging punctuation through the master body
      // style. Document defaults and otherStyle do not enable it on plain shapes.
      const hang = yes(
        styles[0]?.localName === 'bodyStyle'
          ? prop(
              ps.filter((n) => n?.parentElement?.localName !== 'defaultTextStyle'),
              'hangingPunct',
            )
          : attr(pp, 'hangingPunct'),
      )
      const splitLatin = yes(prop(ps, 'latinLnBrk'))
      const bullet = ps
        .flatMap((n) => children(n))
        .find((n) => ['buNone', 'buChar', 'buAutoNum', 'buBlip'].includes(n.localName))
      for (const k of counters.keys()) if (k > level) counters.delete(k)
      const marker = bullet && bullet.localName !== 'buNone'
      const firstLeft = margin + (marker ? 0 : indent)
      const makeRow = (x: number): Row => ({ runs: [], left: x, width: 0, height: 0, top: 0, indent })
      let row = makeRow(firstLeft)
      const lines = [row]
      let tabField: { index: number; align: string; target: number } | undefined
      const alignTab = () => {
        if (!tabField) return
        const { index, align, target } = tabField
        const length = row.runs.slice(index + 1).reduce((total, run) => total + run.width, 0)
        const offset = Math.max(0, target - row.left - row.width + length * (align === 'ctr' ? 0.5 : 0))
        row.runs[index].width = offset
        row.width += offset
        tabField = undefined
      }
      const newline = () => {
        alignTab()
        row = makeRow(margin)
        lines.push(row)
      }
      const tabs = children(child(ps, 'tabLst'), 'tab')
      const defaultTab = Math.max(1, px(number(ps, 'defTabSz', 914400)))
      const runStyle = (rp: NodeRef, ea: boolean): Run => {
        const rs = cell ? [rp, ...defs, ref] : [rp, ...defs]
        const raw = number(rs, 'sz', title ? 3200 : 1800)
        // Font sizes are hundredths of a point. Only autofit rounds to half points.
        const scaled = scale === 1 ? raw : Math.round((raw * scale) / 50) * 50
        const size = Math.min(2048, Math.max(1, pt(scaled)))
        const shift = (number(rs, 'baseline') / 100000) * size
        const fontSize = shift ? size * 0.65 : size
        const face = family(rs, theme, ea, attr(ref, 'idx') === 'major' || title)
        const font =
          (yes(prop(rs, 'i')) ? 'italic ' : '') +
          (yes(prop(rs, 'b')) ? 'bold ' : '') +
          fontSize +
          'px ' +
          face
        const ink = rs.find((n) => fillNode(n))
        const link = !!get(rp, 'hlinkClick')
        const fill = fillNode(ink)
        const foreground = get(ink, 'noFill')
          ? '#00000000'
          : link && !fillNode(rp)
            ? '#0563c1'
            : color(get(ink, 'solidFill'), theme, color(ref, theme))
        return {
          text: '',
          font,
          size,
          width: 0,
          ink: foreground,
          brush:
            fill && ['pattFill', 'gradFill'].includes(fill.localName)
              ? paint(c, theme, fill, w, h)
              : undefined,
          upright: upright && (ea || vertical === 'wordArtVert'),
          shift,
          tracking: pt(number(rs, 'spc')),
          underline: (link && !attr(rp, 'u')) || !['none', undefined].includes(prop(rs, 'u')),
          strike: !['noStrike', undefined].includes(prop(rs, 'strike')),
        }
      }
      const runs = children(para).flatMap((r) => {
        if (r.localName !== 'AlternateContent') return [r]
        const choice = get(r, 'Choice')
        return children(supportedMath(choice) ? choice : (get(r, 'Fallback') ?? choice))
      })
      for (const r of runs) {
        if (['m', 'oMath', 'oMathPara'].includes(r.localName)) {
          const style = runStyle(get(r, 'rPr'), false)
          const expression = get(r, 'oMathPara') ?? get(r, 'oMath') ?? r
          const display =
            expression.localName === 'oMathPara' ||
            !runs.some((item) => item.localName === 'r' && get(item, 't')?.textContent?.trim())
          const box = formula(c, expression, style.size, style.ink, scale, display)
          if (!box.width) continue
          const length = Math.min(box.width, Math.max(1, width - margin - right))
          if (wrap && row.runs.length && row.left + row.width + length > width - right) newline()
          row.runs.push({ ...style, box, width: length })
          row.width += length
          row.height = Math.max(row.height, style.size)
          continue
        }
        if (r.localName === 'br') {
          newline()
          continue
        }
        if (r.localName !== 'r' && r.localName !== 'fld') continue
        const rp = get(r, 'rPr'),
          latin = runStyle(rp, false),
          asian = runStyle(rp, true)
        const content = get(r, 't')?.textContent ?? ''
        const japanese = /^ja(?:-|$)/i.test(prop([rp, ...defs], 'lang') ?? '') || /[ぁ-ヿ]/u.test(content)
        const kinsoku = japanese && yes(prop(ps, 'eaLnBrk') ?? '1')
        if (content.length > 100000) throw Error('Text run too large')
        const add = (token: string, style: Run, split = true) => {
          apply(c, style)
          const measured = style.upright ? style.size + style.tracking : c.measureText(token).width
          // Canvas can quantize font sizes to 1/64 px. Restore full-em advances
          // before accumulating widths, without widening proportional glyphs.
          const em = style.size + style.tracking
          const len = style === asian && Math.abs(measured - em) < 1 / 64 ? em : measured
          if (wrap && row.left + row.width + len > width - right + 1e-9 && !/^\s+$/.test(token)) {
            if (split && token.length > 1 && (splitLatin || len > width - right - margin)) {
              for (const letter of token) add(letter, style, false)
              return
            }
            if (row.runs.length && !(hang && /^[，。！？、：；）】》」』,.!?]$/.test(token))) {
              // Move the preceding glyph with a Japanese closing mark, or
              // carry an opening bracket to the start of the following line.
              const last = row.runs.at(-1)!
              const carry =
                kinsoku &&
                row.runs.length > 1 &&
                !last.box &&
                (/^[「『【〔（〈《［｛]$/u.test(last.text) ||
                  (/^[、。，．！？：；）〕］｝〉》」』】々ーぁぃぅぇぉゃゅょっァィゥェォャュョッ]$/u.test(
                    token,
                  ) &&
                    east.test(last.text))) &&
                last.width + len <= width - right - margin + 1e-9
              if (carry) {
                row.runs.pop()
                row.width -= last.width
                if (row.height === last.size) row.height = row.runs.reduce((m, r) => Math.max(m, r.size), 0)
              }
              newline()
              if (carry) {
                row.runs.push(last)
                row.width = last.width
                row.height = last.size
              }
            }
          }
          row.runs.push({ ...style, text: token, width: len })
          row.width += len
          row.height = Math.max(row.height, style.size)
        }
        for (const token of content.match(
          /\n|[^\s\u2e80-\u9fff\uac00-\ud7ff\uf900-\ufaff\uff00-\uffef]+|./gu,
        ) ?? []) {
          if (token === '\n') newline()
          else if (token === '\t') {
            alignTab()
            const current = row.left + row.width
            const tab = tabs.find((n) => px(num(n, 'pos')) > current + 0.01)
            const stop = tab ? px(num(tab, 'pos')) : (Math.floor(current / defaultTab) + 1) * defaultTab
            const align = attr(tab, 'algn') ?? 'l'
            if (align !== 'l') tabField = { index: row.runs.length, align, target: stop }
            const length = tabField ? 0 : stop - current
            row.runs.push({ ...latin, text: token, width: length })
            row.width += length
          } else if (vertical === 'wordArtVert') {
            for (const glyph of token) add(glyph, asian)
          } else if (east.test(token)) add(token, asian)
          else {
            // Break after separators, keeping decimal and thousands marks in numbers.
            for (const part of token.split(/(?<=[-\/;!?])|(?<=[.,:])(?=\p{L})/u)) add(part, latin)
          }
        }
      }
      alignTab()
      const base = lines[0].runs[0] ?? runStyle(get(para, 'endParaRPr'), false)
      if (marker && lines.some((line) => line.runs.some((run) => /\S/.test(run.text)))) {
        const auto = bullet.localName === 'buAutoNum'
        const order = (counters.get(level) ?? num(bullet, 'startAt', 1) - 1) + 1
        if (auto) counters.set(level, order)
        const format = attr(bullet, 'type') ?? 'arabicPeriod'
        const digit = format.startsWith('alpha')
          ? String.fromCharCode((format.startsWith('alphaUc') ? 65 : 97) + ((order - 1) % 26))
          : String(order)
        const label = auto
          ? (format.endsWith('ParenBoth') ? '(' : '') +
            digit +
            (format.includes('Paren') ? ')' : format.endsWith('Plain') ? '' : '.')
          : (attr(bullet, 'char') ?? '•')
        const bulletFont = ps
          .flatMap((n) => children(n))
          .find((n) => ['buFont', 'buFontTx'].includes(n.localName))
        const typeface = attr(bulletFont, 'typeface')
        const glyph = auto ? label : bulletGlyph(label, typeface)
        const size = pt(
          num(child(ps, 'buSzPts'), 'val', 75 * base.size * percentage(child(ps, 'buSzPct'), 'val', 1)),
        )
        const b = {
          ...base,
          symbol: glyph !== label && /^[■●□○]$/.test(glyph),
          brush: undefined,
          size,
          text: glyph,
          font:
            glyph !== label || !typeface
              ? base.font.replace(/[\d.]+px/, size + 'px')
              : size + 'px ' + quote(typeface) + ', sans-serif',
          ink: color(child(ps, 'buClr'), theme, base.ink),
        }
        apply(c, b)
        // Wingdings' geometric bullets occupy about 9/16 em. Unicode
        // fallback glyphs can occupy a whole CJK cell, so draw their ink box.
        b.width = b.symbol ? (size * 9) / 16 : c.measureText(glyph).width
        lines[0].bullet = b
      } else if (!marker) counters.delete(level)
      if (rows.length) y += after + spacing(child(ps, 'spcBef'), base.size * 1.2)
      for (const line of lines) {
        const size = line.height || base.size
        const height = size * 1.2
        let advance = spacing(child(ps, 'lnSpc'), height, height) * (1 - percentage(fit, 'lnSpcReduction', 0))
        let below = size * 0.24
        let above = advance - below
        for (const r of line.runs)
          if (r.box) {
            const factor = r.width / r.box.width
            above = Math.max(above, r.box.above * factor)
            below = Math.max(below, r.box.below * factor)
          }
        advance = above + below
        line.top = y + above
        y += advance
        // Exclude trailing whitespace from alignment, retain it in search text.
        let end = line.runs.length
        while (end && /^\s+$/.test(line.runs[end - 1].text)) end--
        if (end < line.runs.length) {
          const tail = line.runs.splice(end)
          line.trailing = tail.map((r) => r.text).join('')
          line.width -= tail.reduce((sum, r) => sum + r.width, 0)
        }
        const extra = width - right - line.left - line.width
        if (align === 'ctr') line.left += extra / 2
        if (align === 'r') line.left += extra
        if (extra > 0 && (align === 'dist' || (align === 'just' && line !== lines.at(-1)))) {
          const spaces = line.runs.filter((r) => /^\s+$/.test(r.text))
          const gaps = spaces.length && align !== 'dist' ? spaces : line.runs.slice(0, -1)
          for (const r of gaps) r.width += extra / gaps.length
          if (gaps.length) line.width += extra
        }
        rows.push(line)
      }
      after = spacing(child(ps, 'spcAft'), base.size * 1.2)
    }
    return { rows, y }
  }

  let result = layout(scale)
  if (measureOnly) {
    c.restore()
    return upright || vertical === 'vert' || vertical === 'vert270' ? 0 : result.y + top + inset('B', 45720)
  }
  // Normal autofit permits shrinking text when substitute fonts wrap earlier.
  // Keep fixed-size boxes and shape-to-text autofit at their declared size.
  if (fit && height > 0 && result.y > height + 0.5 && scale > 0.5) {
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
  const angle = (number(props, 'rot') * Math.PI) / 10800000
  if (angle) {
    c.translate(w / 2, h / 2)
    c.rotate(angle)
    c.translate(-w / 2, -h / 2)
  }
  for (const row of rows) {
    let x = left + row.left
    const baseline = top + offset + row.top
    if (row.bullet) {
      const bullet = row.bullet
      const bx = x + (row.indent < 0 ? row.indent : -bullet.width - bullet.size * 0.25)
      if (bullet.symbol) {
        const d = bullet.width
        const cy = baseline - row.height * 0.36
        c.save()
        c.fillStyle = c.strokeStyle = bullet.ink
        c.lineWidth = Math.max(0.6, d * 0.1)
        c.setLineDash([])
        c.beginPath()
        const open = bullet.text === '□' || bullet.text === '○'
        const inset = open ? c.lineWidth / 2 : 0
        if (bullet.text === '●' || bullet.text === '○')
          c.arc(bx + d / 2, cy, Math.max(0, d / 2 - inset), 0, 2 * Math.PI)
        else c.rect(bx + inset, cy - d / 2 + inset, d - 2 * inset, d - 2 * inset)
        if (open) c.stroke()
        else c.fill()
        c.restore()
        record(page, bullet.text, bx, cy - d / 2, d, d)
      } else {
        draw(c, bullet, bx, baseline)
        record(page, bullet.text, bx, baseline - bullet.size * 0.88, bullet.width, bullet.size)
      }
    }
    let fragment = '',
      start = x
    const flush = () => {
      if (fragment) record(page, fragment, start, baseline - row.height * 0.88, x - start, row.height)
      fragment = ''
    }
    for (const run of row.runs) {
      if (run.box) {
        flush()
        drawFormula(page, run.box, x, baseline, run.width)
        start = x + run.width
      } else {
        fragment += run.text
        draw(c, run, x, baseline)
      }
      x += run.width
    }
    fragment += row.trailing ?? ''
    flush()
  }
  c.restore()
}
