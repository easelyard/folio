import { attr, children, get, num, rel, type NodeRef, type Parts } from '../container/package.js'
import type { PaintContext } from '../render/pages.js'
import type { Theme } from './style.js'
import { hierarchyStyle } from './hierarchyStyle.js'
import { text } from './text.js'

interface Branch {
  point: Element
  children: Branch[]
  mode?: string
  style?: string
  transition?: string
  line?: Element
  x: number
  y: number
  left: number
  right: number
  spine?: number
  height: number
}

function tree(data: Element) {
  const points = children(get(data, 'ptLst'), 'pt')
  const links = children(get(data, 'cxnLst'), 'cxn')
  if (points.length > 4096 || links.length > 8192) return
  const nodes = new Map<string, Branch>()
  const parents = new Set<string>()
  const transitions = new Map<string, Branch>()
  const byConnection = new Map<string, string>()
  for (const point of points) {
    const id = attr(point, 'modelId')
    const type = attr(point, 'type') ?? 'node'
    if (type === 'parTrans' && id) {
      const connection = attr(point, 'cxnId')
      if (connection) byConnection.set(connection, id)
    }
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
    const transition = attr(link, 'parTransId') ?? byConnection.get(attr(link, 'modelId') ?? '')
    if (transition) transitions.set(transition, child)
  }
  for (const point of points) {
    const properties = get(point, 'prSet')
    const id = attr(point, 'modelId') ?? ''
    const source = attr(properties, 'presAssocID') ?? associated.get(id) ?? ''
    const edge = transitions.get(id) ?? transitions.get(source)
    if (edge) {
      edge.transition ??= attr(properties, 'presStyleLbl')
      edge.line ??= get(point, 'spPr', 'ln')
    }
    const branch = nodes.get(id) ?? nodes.get(source)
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
const hierarchyDefaults = { height: 1, gap: 0.45 }

// Org-chart constraints are expressed as fractions of the box width.
// Use half-width units throughout. Conflicting conditional constraints
// retain the standard defaults instead of interpreting layout programs.
function orgGeometry(layout: NodeRef) {
  const factors = new Map<string, number>()
  for (const n of layout?.getElementsByTagNameNS('*', 'constr') ?? []) {
    const key = attr(n, 'type')
    if (!key || (attr(n, 'op') ?? 'equ') !== 'equ') continue
    // A branch-local override is not a diagram-wide alignment.
    if (key === 'alignOff' && n.closest('choose')) continue
    const offset = key === 'alignOff' && n.hasAttribute('val')
    if (
      !offset &&
      (attr(n, 'refType') !== 'w' || !['h', 'sp', 'sibSp', 'secSibSp', 'alignOff'].includes(key))
    )
      continue
    const value = num(n, offset ? 'val' : 'fact', NaN)
    if (!(value > 0 && value <= 1)) continue
    factors.set(key, factors.has(key) && factors.get(key) !== value ? NaN : value)
  }
  return {
    height: 2 * (factors.get('h') || 0.5),
    gap: 2 * (factors.get('sp') || 0.21),
    sibling: 2 * (factors.get('sibSp') || 0.21),
    secondary: 2 * (factors.get('secSibSp') || 0.21),
    offset: 2 * (factors.get('alignOff') || 0.25),
  }
}

type Org = ReturnType<typeof orgGeometry>

// Pack each branch against earlier siblings, including their vertical
// spines. A deeper level never widens the gap beside a shorter branch.
function offsets(nodes: Branch[], org: Org) {
  const occupied: { x: number; half: number; top: number; bottom: number }[] = []
  return nodes.map((node) => {
    const start = occupied.length
    let shift = 0
    function reserve(x: number, half: number, top: number, bottom: number) {
      for (let i = 0; i < start; i++) {
        const other = occupied[i]
        if (other.top < bottom && top < other.bottom)
          shift = Math.max(shift, other.x + other.half + half - x)
      }
      occupied.push({ x, half, top, bottom })
    }
    function visit(branch: Branch, x: number, y: number) {
      reserve(x, 1 + org.sibling / 2, y, y + org.height)
      for (const child of branch.children) {
        if (child.spine !== undefined)
          reserve(x + child.spine, 0, y + org.height, y + child.y + org.height / 2)
        visit(child, x + child.x, y + child.y)
      }
    }
    visit(node, 0, 0)
    for (let i = start; i < occupied.length; i++) occupied[i].x += shift
    return shift
  })
}

// Extents are measured from the parent spine. A hanging subtree may
// need substantially more space on one side than the other.
function measure(node: Branch, org?: Org, root = false) {
  const { gap, height } = org ?? hierarchyDefaults
  node.height = height
  for (const child of node.children) measure(child, org)
  const side = node.children.filter(assistant)
  const main = node.children.filter((n) => !assistant(n))
  function place(child: Branch, x: number, y: number, spine?: number) {
    child.x = x
    child.y = y
    child.spine = spine
    node.height = Math.max(node.height, y + child.height)
    node.left = Math.max(node.left, child.left - x)
    node.right = Math.max(node.right, child.right + x)
  }
  // Assistants and both-sided hanging reports straddle the center spine.
  function pairs(nodes: Branch[]) {
    const half = org ? org.sibling / 2 : gap
    for (let i = 0; i < nodes.length; i += 2) {
      const y = node.height + (i && org ? org.secondary : gap)
      place(nodes[i], -half - nodes[i].right, y, 0)
      const other = nodes[i + 1]
      if (other) place(other, half + other.left, y, 0)
    }
  }
  pairs(side)
  if (!main.length) return
  if (org && node.mode === 'hang') return pairs(main)
  const auto = !node.mode || node.mode === 'init'
  const leaves =
    !root &&
    (org !== undefined || main.length > 1) &&
    (org ? node.children : main).every((child) => !child.children.length)
  if ((auto && leaves) || ['l', 'r', 'hang'].includes(node.mode ?? '')) {
    const left = node.mode === 'l'
    const x = org ? (assistant(node) || side.length ? 2 * 0.65 : org.offset) - 1 : gap
    // The vertical segment must clear the nearest child edge.
    const spine = org ? Math.max(-1, Math.min(0, x - org.sibling / 2)) : 0
    for (const [i, child] of main.entries()) {
      place(
        child,
        left ? -x - child.right : x + child.left,
        node.height + (i && org ? org.sibling : gap),
        left ? -spine : spine,
      )
    }
    return
  }
  // Center the bus between the first and last report.
  const y = node.height + gap
  if (org) {
    const positions = offsets(main, org)
    const center = positions.at(-1)! / 2
    main.forEach((child, i) => place(child, positions[i] - center, y))
    return
  }
  let span = 0
  for (let i = 1; i < main.length; i++) span += main[i - 1].right + gap + main[i].left
  let x = -span / 2
  for (const [i, child] of main.entries()) {
    if (i) x += main[i - 1].right + gap + child.left
    place(child, x, y)
  }
}

export function hierarchy(
  page: PaintContext,
  pkg: Parts,
  ref: Element,
  data: Element,
  theme: Theme,
  w: number,
  h: number,
  clip: (pad?: number) => void,
) {
  const base = pkg.paths.get(ref.ownerDocument)!
  const part = (key: string) => pkg.xml(pkg.link(base, undefined, rel(ref, key)))
  const layout = part('lo')
  const id = attr(layout, 'uniqueId') ?? attr(get(data, 'ptLst', 'pt', 'prSet'), 'loTypeId') ?? ''
  const kind = /\/(orgChart|hierarchy)\d*(?:#\d+)?$/i.exec(id)?.[1].toLowerCase()
  if (!kind || !(w > 0 && h > 0)) return false
  const root = tree(data)
  if (!root) return false
  const org = kind === 'orgchart' ? orgGeometry(layout) : undefined
  if (!org) clip()
  measure(root, org, true)
  const pad = org ? 0 : 0.25
  const unit = Math.min(w / (root.left + root.right + pad), h / (root.height + pad))
  const { height: boxHeight, gap } = org ?? hierarchyDefaults
  const height = boxHeight * unit
  const ctx = page.canvas
  const paint = hierarchyStyle(ctx, theme, part('cs'), part('qs'), !!org, unit, height, clip)
  const boxes: { node: Branch; x: number; y: number }[] = []
  function connect(node: Branch, x: number, y: number, depth = 1) {
    boxes.push({ node, x, y })
    for (const child of node.children) {
      const cx = x + child.x * unit,
        cy = y + child.y * unit
      const path = paint.connector(child.transition, child.line, depth)
      path.moveTo(x, y + height / 2)
      if (child.spine !== undefined) {
        const spine = x + child.spine * unit
        if (child.spine) path.lineTo(spine, y + height / 2)
        path.lineTo(spine, cy)
        path.lineTo(cx - Math.sign(child.x) * unit, cy)
      } else {
        const bus = cy - ((boxHeight + gap) * unit) / 2
        path.lineTo(x, bus)
        path.lineTo(cx, bus)
        path.lineTo(cx, cy - height / 2)
      }
      connect(child, cx, cy, depth + 1)
    }
  }
  ctx.beginPath()
  connect(
    root,
    (w + (root.left - root.right) * unit) / 2,
    (h - (root.height - boxHeight) * unit) / 2,
  )
  paint.connections(w, h)
  for (const { node, x, y } of boxes) {
    const key = node.style || (assistant(node) ? 'asst0' : 'node0')
    const ink = paint.box(key, get(node.point, 'spPr'), x - unit, y - height / 2)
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
    run
      .appendChild(doc.createElement('solidFill'))
      .appendChild(doc.createElement('srgbClr'))
      .setAttribute('val', ink.slice(1, 7))
    ctx.save()
    ctx.translate(x - unit, y - height / 2)
    ctx.beginPath()
    ctx.rect(0, 0, unit * 2, height)
    ctx.clip()
    text(page, ctx, theme, [body], [defaults], undefined, unit * 2, height)
    ctx.restore()
  }
  return true
}
