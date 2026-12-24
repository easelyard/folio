import { attr, children, get, num, rel, type NodeRef, type Parts } from '../container/package.js'
import type { PaintContext } from '../render/pages.js'
import { accent, color, type Theme } from './style.js'
import { text } from './text.js'

interface Branch {
  point: Element
  children: Branch[]
  mode?: string
  style?: string
  x: number
  y: number
  left: number
  right: number
  side?: boolean
  height: number
}

function tree(data: Element) {
  const points = children(get(data, 'ptLst'), 'pt')
  const links = children(get(data, 'cxnLst'), 'cxn')
  if (points.length > 4096 || links.length > 8192) return
  const nodes = new Map<string, Branch>()
  const parents = new Set<string>()
  for (const point of points) {
    const id = attr(point, 'modelId')
    const type = attr(point, 'type') ?? 'node'
    if (!id || !['node', 'asst'].includes(type)) continue
    if (nodes.has(id) || nodes.size >= 256) return
    nodes.set(id, { point, children: [], x: 0, y: 0, left: 1, right: 1, height: 1 })
  }
  // Presentation points may hold branch layout and style information for
  // the same logical node. Only parOf contributes actual tree edges.
  const associated = new Map<string, string>()
  for (const link of links.sort((a, b) => num(a, 'srcOrd') - num(b, 'srcOrd'))) {
    const from = attr(link, 'srcId') ?? '',
      to = attr(link, 'destId') ?? ''
    const kind = attr(link, 'type') ?? 'parOf'
    if (kind === 'presOf') associated.set(to, from)
    if (kind !== 'parOf') continue
    const parent = nodes.get(from),
      child = nodes.get(to)
    if (!parent || !child) continue
    if (parents.has(to)) return
    parents.add(to)
    parent.children.push(child)
  }
  for (const point of points) {
    const properties = get(point, 'prSet')
    const id = attr(point, 'modelId') ?? ''
    const branch =
      nodes.get(id) ?? nodes.get(attr(properties, 'presAssocID') ?? associated.get(id) ?? '')
    if (!branch) continue
    branch.mode ??= attr(get(properties, 'presLayoutVars', 'hierBranch'), 'val')
    branch.style ??= attr(properties, 'presStyleLbl')
  }
  const roots = [...nodes].filter(([id]) => !parents.has(id))
  if (roots.length !== 1) return
  const root = roots[0][1]
  const seen = new Set<Branch>()
  function visit(node: Branch, depth: number): boolean {
    if (seen.has(node) || depth > 32) return false
    seen.add(node)
    return node.children.every((child) => visit(child, depth + 1))
  }
  if (visit(root, 0) && seen.size === nodes.size) return root
}

const assistant = (node: Branch) => attr(node.point, 'type') === 'asst'
const gap = 0.45

// Extents are measured from the parent spine, in box heights. A hanging
// subtree may need substantially more space on one side than the other.
function measure(node: Branch, root = false) {
  for (const child of node.children) measure(child)
  const side = node.children.filter(assistant)
  const main = node.children.filter((n) => !assistant(n))
  function place(child: Branch, x: number, y: number, side = false) {
    child.x = x
    child.y = y
    child.side = side
    node.height = Math.max(node.height, y + child.height)
    node.left = Math.max(node.left, child.left - x)
    node.right = Math.max(node.right, child.right + x)
  }
  // Assistants occupy pairs along the same spine above the reports.
  for (let i = 0; i < side.length; i += 2) {
    const y = node.height + gap
    place(side[i], -gap - side[i].right, y, true)
    const other = side[i + 1]
    if (other) place(other, gap + other.left, y, true)
  }
  if (!main.length) return
  const auto = !node.mode || node.mode === 'init'
  const leaves = !root && main.length > 1 && main.every((child) => !child.children.length)
  if ((auto && leaves) || ['l', 'r', 'hang'].includes(node.mode ?? '')) {
    for (const child of main)
      place(
        child,
        node.mode === 'l' ? -gap - child.right : gap + child.left,
        node.height + gap,
        true,
      )
    return
  }
  // Keep a lone report directly beneath its parent. For a row, center the
  // bus between the first and last child, accounting for descendant spans.
  let span = 0
  for (let i = 1; i < main.length; i++) span += main[i - 1].right + gap + main[i].left
  let x = -span / 2
  const y = node.height + gap
  for (const [i, child] of main.entries()) {
    if (i) x += main[i - 1].right + gap + child.left
    place(child, x, y)
  }
}

function styleLabels(root: NodeRef) {
  return new Map(children(root, 'styleLbl').map((n) => [attr(n, 'name'), n]))
}

export function hierarchy(
  page: PaintContext,
  pkg: Parts,
  ref: Element,
  data: Element,
  theme: Theme,
  w: number,
  h: number,
) {
  const base = pkg.paths.get(ref.ownerDocument)!
  const part = (key: string) => pkg.xml(pkg.link(base, undefined, rel(ref, key)))
  const id =
    attr(part('lo'), 'uniqueId') ?? attr(get(data, 'ptLst', 'pt', 'prSet'), 'loTypeId') ?? ''
  if (!/\/(?:orgChart|hierarchy)\d*(?:#\d+)?$/i.test(id) || !(w > 0 && h > 0)) return false
  const root = tree(data)
  if (!root) return false
  measure(root, true)
  const colors = styleLabels(part('cs')),
    styles = styleLabels(part('qs'))
  const unit = Math.min(w / (root.left + root.right + 0.25), h / (root.height + 0.25))
  const ctx = page.canvas
  const boxes: { node: Branch; x: number; y: number }[] = []
  function connect(node: Branch, x: number, y: number) {
    boxes.push({ node, x, y })
    for (const child of node.children) {
      const cx = x + child.x * unit,
        cy = y + child.y * unit
      ctx.moveTo(x, y + unit / 2)
      if (child.side) {
        ctx.lineTo(x, cy)
        ctx.lineTo(cx - Math.sign(child.x) * unit, cy)
      } else {
        const bus = cy - ((1 + gap) * unit) / 2
        ctx.lineTo(x, bus)
        ctx.lineTo(cx, bus)
        ctx.lineTo(cx, cy - unit / 2)
      }
      connect(child, cx, cy)
    }
  }
  ctx.beginPath()
  connect(root, (w + (root.left - root.right) * unit) / 2, (h - (root.height - 1) * unit) / 2)
  ctx.lineWidth = Math.max(0.5, Math.min(2, unit / 28))
  ctx.strokeStyle = color(get(colors.get('conn0'), 'linClrLst'), theme, accent(theme, 0))
  ctx.stroke()
  for (const { node, x, y } of boxes) {
    const key = node.style || (assistant(node) ? 'asst0' : 'node0')
    const palette = colors.get(key) ?? colors.get('node0')
    const style = get(styles.get(key) ?? styles.get('node0'), 'style')
    const direct = get(node.point, 'spPr')
    const quickFill = color(get(style, 'fillRef'), theme, accent(theme, 0))
    const baseFill = color(get(palette, 'fillClrLst'), theme, quickFill)
    ctx.fillStyle = color(get(direct, 'solidFill'), theme, baseFill)
    ctx.fillRect(x - unit, y - unit / 2, unit * 2, unit)
    const source = get(node.point, 't')
    if (!source) continue
    // Lay out a private copy with diagram-relative defaults. The producer's
    // authored runs and paragraph overrides still take precedence.
    const body = source.cloneNode(true) as Element
    const doc = body.ownerDocument
    const pr = get(body, 'bodyPr') ?? body.appendChild(doc.createElement('bodyPr'))
    for (const side of ['l', 'r', 't', 'b'])
      pr.setAttribute(side + 'Ins', String(Math.round(unit * 0.06 * 9525)))
    pr.setAttribute('anchor', 'ctr')
    if (!children(pr).some((n) => /autofit$/i.test(n.localName)))
      pr.appendChild(doc.createElement('normAutofit'))
    const defaults = doc.createElement('lstStyle')
    const para = defaults.appendChild(doc.createElement('defPPr'))
    para.setAttribute('algn', 'ctr')
    const run = para.appendChild(doc.createElement('defRPr'))
    run.setAttribute('sz', String(Math.max(1, Math.round(Math.min(24, unit * 0.29) * 75))))
    const ink = color(
      get(palette, 'txFillClrLst'),
      theme,
      color(get(style, 'fontRef'), theme, '#ffffff'),
    )
    run
      .appendChild(doc.createElement('solidFill'))
      .appendChild(doc.createElement('srgbClr'))
      .setAttribute('val', ink.slice(1, 7))
    ctx.save()
    ctx.translate(x - unit, y - unit / 2)
    ctx.beginPath()
    ctx.rect(0, 0, unit * 2, unit)
    ctx.clip()
    text(page, ctx, theme, [body], [defaults], undefined, unit * 2, unit)
    ctx.restore()
  }
  return true
}
