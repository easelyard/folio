import { attr, get, num, px, yes } from '../container/package.js'
import { plainPicture, pictureTurn } from '../drawing/shape.js'
import { floatingLayers } from './legacy/pictures.js'
import type { Item } from './model.js'
import { descendant, wordShape } from './runs.js'
import { number, twips, value } from './styles.js'

// Resolve the object and its paragraph-local placement. Page and margin
// origins are applied by pagination once the destination page is known.
export function inlineDrawing(
  n: Element,
  width: number,
  x: number,
  lineTop: number,
  body = false,
  column = false,
  pictureRoom = width,
) {
  const anchor = get(n, 'anchor')
  const container = anchor ?? get(n, 'inline')
  const extent = get(container, 'extent')
  const pic = get(container, 'graphic', 'graphicData', 'pic')
  const bitmap = get(pic, 'blipFill')
  const fill =
    (anchor && floatingLayers.has(anchor) ? anchor : undefined) ??
    wordShape(n) ??
    descendant(n, 'chart') ??
    descendant(n, 'relIds') ??
    (bitmap && pic) ??
    descendant(n, 'blipFill') ??
    descendant(n, 'imagedata')

  if (!fill) return
  const style = descendant(n, 'shape')?.getAttribute('style') ?? ''
  const dimension = (key: string) => {
    const entry = style
      .split(';')
      .map((x) => x.trim())
      .find((x) => x.startsWith(key + ':'))
      ?.split(':')[1]
    if (!entry) return 0
    return (parseFloat(entry) || 0) * (entry.endsWith('pt') ? 4 / 3 : entry.endsWith('in') ? 96 : 1)
  }
  // An inline picture is sized in whole twips before its effects
  // contribute to the line advance. Keep sub-twip dimensions positive.
  const size = (emu: number) =>
    fill === pic && !anchor && emu >= 635 ? Math.floor(emu / 635) / 15 : px(emu)
  const grouped = fill.localName === 'wgp'
  const frame = grouped ? get(fill, 'grpSpPr', 'xfrm', 'ext') : undefined
  const w =
      size(num(extent, 'cx') || num(frame, 'cx')) ||
      dimension('width') ||
      twips(value(n, 'dxaOrig')),
    h =
      size(num(extent, 'cy') || num(frame, 'cy')) ||
      dimension('height') ||
      twips(value(n, 'dyaOrig'))
  // Even a degenerate group owns its child stories. Never flatten
  // the first text box into the anchor paragraph.
  if (!(w > 0 && h > 0) && !grouped && !(anchor && floatingLayers.has(anchor))) return
  // Word gives an inline picture a quarter-turned line box when its
  // rotation is closer to vertical. Its effects participate in alignment.
  // An anchored picture rotates about the original floating frame.
  let picture
  let cx = w,
    cy = h
  if (fill === pic && !anchor) {
    const turn = pictureTurn(num(get(pic, 'spPr', 'xfrm'), 'rot'))
    const effect = get(container, 'effectExtent')
    const left = px(num(effect, 'l')),
      top = px(num(effect, 't'))
    const right = px(num(effect, 'r')),
      bottom = px(num(effect, 'b'))
    cx = (turn ? h : w) + left + right
    cy = (turn ? w : h) + top + bottom
    if (!(cx > 0 && cy > 0 && Number.isFinite(cx + cy))) return
    picture = { x: (left - right) / 2, y: (top - bottom) / 2, width: w, height: h, advance: cx }
  }
  // Upright inline pictures advance by their physical height.
  const upright = column && !anchor
  // A body picture can spill into the outer margin. Keep the existing
  // fit for constrained frames and pictures too wide for the sheet.
  const scale =
    anchor || (picture && !upright && cx <= pictureRoom)
      ? 1
      : Math.min(1, width / (upright ? cy : cx))
  const image: Item = {
    kind: 'image',
    fill: fill === pic && bitmap && plainPicture(pic) ? bitmap : fill,
    x,
    y: 0,
    width: (upright ? cy : cx) * scale,
    height: (upright ? cx : cy) * scale,
    picture,
    behind: false,
  }

  if (!anchor) return { image, placement: 'inline' } as const
  const horizontal = get(anchor, 'positionH'),
    vertical = get(anchor, 'positionV')
  if (body && !get(anchor, 'wrapNone')) {
    image.wrap =
      get(anchor, 'wrapSquare') ??
      get(anchor, 'wrapTopAndBottom') ??
      get(anchor, 'wrapTight') ??
      get(anchor, 'wrapThrough')
  }
  const position = get(horizontal, 'align')?.textContent
  image.x =
    position === 'center'
      ? (width - w) / 2
      : position === 'right'
        ? width - w
        : px(number(get(horizontal, 'posOffset')?.textContent ?? ''))
  if (
    horizontal?.getAttribute('relativeFrom') === 'character' &&
    (image.wrap || grouped || floatingLayers.has(image.fill))
  )
    image.x += x
  image.y = px(number(get(vertical, 'posOffset')?.textContent ?? ''))
  image.behind = yes(attr(anchor, 'behindDoc'))
  const textBox = grouped
    ? fill
    : fill.localName === 'wsp'
      ? get(fill, 'txbx', 'txbxContent')
      : undefined
  // Anchored text is laid out inside its own frame. Leave the anchor
  // paragraph's mark and any visible runs in normal pagination.
  if (column || image.wrap || textBox || get(anchor, 'wrapNone') || image.behind) {
    if (vertical?.getAttribute('relativeFrom') === 'line') image.y += lineTop
    return { image, textBox, placement: 'float' } as const
  }
  image.width = Math.min(width, w)
  image.height = (h * image.width) / w
  image.x = Math.max(0, Math.min(width - image.width, image.x))
  return { image, placement: 'block' } as const
}
