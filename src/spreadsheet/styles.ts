import { attr, children, get, num, yes, type NodeRef } from '../container/package.js'
import { indexed } from './grid.js'
export function styles(root: NodeRef, theme: NodeRef, aliases: ReadonlyMap<string, string>) {
  const scheme = get(theme, 'themeElements', 'clrScheme')
  const colors = [
    'lt1',
    'dk1',
    'lt2',
    'dk2',
    'accent1',
    'accent2',
    'accent3',
    'accent4',
    'accent5',
    'accent6',
    'hlink',
    'folHlink',
  ].map((name) => {
    const node = children(get(scheme, name))[0]
    return attr(node, 'lastClr') ?? attr(node, 'val')
  })
  const palette = children(get(root, 'colors', 'indexedColors'))
  function color(n: NodeRef) {
    const index = num(n, 'indexed', -1)
    const rgb =
      attr(n, 'rgb') ?? colors[num(n, 'theme', -1)] ?? attr(palette[index], 'rgb') ?? indexed[index]
    if (!rgb || !/^(?:[\da-f]{2})?[\da-f]{6}$/i.test(rgb)) return
    const tint = Math.max(-1, Math.min(1, num(n, 'tint')))
    return (
      '#' +
      rgb.slice(-6).replace(/../g, (pair) => {
        const v = parseInt(pair, 16)
        return Math.round(tint < 0 ? v * (1 + tint) : v + (255 - v) * tint)
          .toString(16)
          .padStart(2, '0')
      })
    )
  }
  const fonts = children(get(root, 'fonts'))
  const fills = children(get(root, 'fills'))
  const borders = children(get(root, 'borders'))
  const codes = new Map(
    children(get(root, 'numFmts')).map((n) => [num(n, 'numFmtId'), attr(n, 'formatCode')]),
  )
  const bases = children(get(root, 'cellStyleXfs'))
  const formats = children(get(root, 'cellXfs'), 'xf').map((xf) => {
    const base = bases[num(xf, 'xfId')]
    const index = (name: string) => num(xf, name, num(base, name))
    const font = fonts[index('fontId')]
    const fill = get(fills[index('fillId')], 'patternFill')
    const border = borders[index('borderId')]
    const align = get(xf, 'alignment') ?? get(base, 'alignment')
    const style: Partial<CSSStyleDeclaration> = {}
    const on = (key: string) =>
      get(font, key) && !['0', 'false', 'none'].includes(attr(get(font, key), 'val') ?? '')
    if (on('b')) style.fontWeight = 'bold'
    if (on('i')) style.fontStyle = 'italic'
    if (on('u') || on('strike'))
      style.textDecoration = (on('u') ? 'underline ' : '') + (on('strike') ? 'line-through' : '')
    const original = attr(get(font, 'name'), 'val')
    const name = original && (aliases.get(original.toLowerCase()) ?? original)
    if (name && /^[\p{L}\p{N} ._-]{1,100}$/u.test(name))
      style.fontFamily = '"' + name + '", "Microsoft YaHei", sans-serif'
    if (get(font, 'sz'))
      style.fontSize = Math.min(400, Math.max(1, num(get(font, 'sz'), 'val'))) + 'pt'
    const ink = color(get(font, 'color'))
    if (ink) style.color = ink
    const bg = color(get(fill, 'fgColor')) ?? color(get(fill, 'bgColor'))
    if (bg && attr(fill, 'patternType') !== 'none') style.backgroundColor = bg
    const ha = attr(align, 'horizontal'),
      va = attr(align, 'vertical')
    if (ha && ['center', 'left', 'right', 'justify'].includes(ha)) style.textAlign = ha
    if (va && ['top', 'center', 'bottom'].includes(va))
      style.verticalAlign = va === 'center' ? 'middle' : va
    if (yes(attr(align, 'wrapText'))) {
      style.whiteSpace = 'pre-wrap'
      style.overflowWrap = 'anywhere'
    }
    if (num(align, 'indent') > 0) style.paddingLeft = Math.min(100, num(align, 'indent')) + 'em'
    for (const side of ['Left', 'Right', 'Top', 'Bottom'] as const) {
      const edge = get(border, side.toLowerCase())
      const kind = attr(edge, 'style')
      if (!kind || kind === 'none') continue
      const width = /thick|double/.test(kind) ? 3 : /medium/i.test(kind) ? 2 : 1
      const rule =
        kind === 'double'
          ? 'double'
          : /dash/i.test(kind)
            ? 'dashed'
            : kind === 'dotted'
              ? 'dotted'
              : 'solid'
      style[`border${side}`] = width + 'px ' + rule + ' ' + (color(get(edge, 'color')) ?? 'black')
    }
    const id = index('numFmtId')
    return { style, id, format: codes.get(id) }
  })
  return { formats, color, dxfs: children(get(root, 'dxfs'), 'dxf') }
}
