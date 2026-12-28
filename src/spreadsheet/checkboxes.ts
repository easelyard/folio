import { attr, children, get, rel, yes, type NodeRef, type Package } from '../container/package.js'

type Check = 'Checked' | 'Mixed' | 'Unchecked' | 'hidden'
export type Checkboxes = WeakMap<Element, Check>

// Excel puts the worksheet registrations and the corresponding DrawingML
// anchors in different compatibility choices. Select one branch, never both.
function variants(item: Element) {
  if (item.localName !== 'AlternateContent') return [item]
  const choice = children(item, 'Choice').find((n) => {
    const required = attr(n, 'Requires')
    return required
      ?.trim()
      .split(/\s+/)
      .every((prefix) => {
        const ns = n.lookupNamespaceURI(prefix)
        return (
          ns === 'http://schemas.microsoft.com/office/drawing/2010/main' ||
          ns === 'http://schemas.microsoft.com/office/spreadsheetml/2009/9/main'
        )
      })
  })
  return children(choice ?? get(item, 'Fallback'))
}

function optionalPart(pkg: Package, path: string) {
  try {
    return pkg.xml(path)
  } catch {
    // An unreadable optional drawing part need not hide the worksheet.
    return
  }
}

// A hidden DrawingML placeholder can back a *visible* form control.
// The VML copy carries its actual visibility, including parent groups.
function visibility(parent: NodeRef, states: Map<string, boolean>, hidden = false, depth = 0) {
  if (depth > 40) throw Error('Too many nested workbook drawings')
  for (const item of children(parent)) {
    if (!['shape', 'group'].includes(item.localName)) continue
    const hide =
      hidden ||
      /(?:^|;)\s*(?:visibility\s*:\s*hidden|display\s*:\s*none)\s*(?:;|$)/i.test(
        attr(item, 'style') ?? '',
      )
    if (item.localName === 'group') visibility(item, states, hide, depth + 1)
    else if (attr(get(item, 'ClientData'), 'ObjectType')?.toLowerCase() === 'checkbox') {
      const key =
        item.getAttributeNS('urn:schemas-microsoft-com:office:office', 'spid') ?? attr(item, 'id')
      if (key) states.set(key, hide)
    }
  }
}

export function checkboxAnchors(pkg: Package, sheet: string, root: Element, drawing: NodeRef) {
  const items = children(drawing)
  if (!items.length) return { anchors: items }
  const parts = new Map<string, Check | undefined>()
  const controls = new Map<string, Check>()
  for (const list of children(root).flatMap(variants)) {
    if (list.localName !== 'controls') continue
    for (const control of children(list).flatMap(variants)) {
      if (control.localName !== 'control') continue
      const id = attr(control, 'shapeId')
      if (!id || controls.has(id)) continue
      const rid = rel(control)
      const path = rid && pkg.link(sheet, 'ctrlProp', rid)
      if (!path) continue
      // Different controls can refer to the same properties part.
      if (!parts.has(path)) {
        const part = optionalPart(pkg, path)
        const state = attr(part, 'checked')
        const check = part?.localName === 'formControlPr' && attr(part, 'objectType') === 'CheckBox'
        parts.set(
          path,
          check ? (state === 'Mixed' || state === 'Checked' ? state : 'Unchecked') : undefined,
        )
      }
      const state = parts.get(path)
      if (state) controls.set(id, state)
    }
  }
  if (!controls.size) return { anchors: items }
  const vml = new Map<string, boolean>()
  const legacy = rel(get(root, 'legacyDrawing'))
  if (legacy) visibility(optionalPart(pkg, pkg.link(sheet, 'vmlDrawing', legacy)), vml)
  const captions = new WeakSet<Element>()
  const anchors: Element[] = []
  const boxes: Checkboxes = new WeakMap()
  for (const item of items) {
    let handled = false
    for (const anchor of variants(item)) {
      const group = get(anchor, 'grpSp')
      if (yes(attr(get(group, 'nvGrpSpPr', 'cNvPr'), 'hidden'))) continue
      let matched = false
      for (const shape of Array.from(anchor.getElementsByTagNameNS('*', 'sp'))) {
        const props = get(shape, 'nvSpPr', 'cNvPr')
        const compat = children(get(props, 'extLst'), 'ext')
          .map((ext) => attr(get(ext, 'compatExt'), 'spid'))
          .find(Boolean)
        const id = compat?.match(/^_x0000_s(\d+)$/)?.[1] ?? attr(props, 'id')
        const state = id && controls.get(id)
        if (!id || !state) continue
        handled = true
        const hidden = vml.get(compat ?? '_x0000_s' + id) ?? (!compat && yes(attr(props, 'hidden')))
        boxes.set(shape, hidden ? 'hidden' : state)
        if (!hidden && state !== 'hidden') {
          matched = true
          if (get(shape, 'txBody')) captions.add(anchor)
        }
        controls.set(id, 'hidden')
      }
      // Direct groups can contain ordinary siblings of a hidden control.
      if (matched || (handled && group && item === anchor)) anchors.push(anchor)
    }
    // Leave all other wrappers intact for their own drawing readers.
    if (!handled) anchors.push(item)
  }
  return { anchors, boxes, captions }
}

// The caption wraps at the full control width. Its origin shifts
// after wrapping, so a narrow control can paint beyond its right edge.
export const checkboxInset = 10.25

export function paintCheckbox(c: CanvasRenderingContext2D, state: Check, w: number, h: number) {
  c.save()
  c.beginPath()
  c.rect(0, 0, w, h)
  c.clip()
  // The control mark is a fixed-size printer glyph centered vertically.
  c.translate(2.5, h / 2 - 3.25)
  c.scale(0.5, 0.5)
  c.fillStyle = '#000'
  c.fillRect(0, 0, 13, 13)
  c.fillStyle = state === 'Mixed' ? '#808080' : '#fff'
  c.fillRect(1.25, 1.25, 10.5, 10.5)
  if (state === 'Checked') {
    c.strokeStyle = '#000'
    c.lineWidth = 2
    c.beginPath()
    c.moveTo(3, 6)
    c.lineTo(5.5, 9)
    c.lineTo(10, 3.5)
    c.stroke()
  }
  c.restore()
}
