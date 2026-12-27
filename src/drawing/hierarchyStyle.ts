import { attr, children, get, num, px, type NodeRef } from '../container/package.js'
import { canvasShadow, raisedPanel } from './effects.js'
import {
  accent,
  color,
  effectStyle,
  fillNode,
  matrix,
  opaqueBrush,
  paint,
  stroke,
  type Context,
  type Theme,
} from './style.js'

function labels(root: NodeRef) {
  return new Map(children(root, 'styleLbl').map((n) => [attr(n, 'name'), n]))
}

export function hierarchyStyle(
  c: Context,
  theme: Theme,
  cs: NodeRef,
  qs: NodeRef,
  org: boolean,
  half: number,
  height: number,
  clip: (pad?: number) => void,
) {
  const colors = labels(cs),
    styles = labels(qs)
  const primary = accent(theme, 0)
  const width = 2 * half
  const routes = new Map<
    string | Element,
    { path: Path2D; ref: NodeRef; ink: string; line: NodeRef }
  >()
  // Preserve a single stroke for shared buses, including translucent ink.
  function connector(label: string | undefined, line: NodeRef, depth: number) {
    if (!org) return c
    // MS-OI29500 §§2.1.1631, 2.1.1636. Resolve the palette and
    // quick style separately: either can have just one shared entry.
    const labels = [label, 'parChTrans1D' + depth, 'parChTrans1D1', 'conn0']
    const palette = labels.find((k) => k && colors.has(k))
    const style = labels.find((k) => k && styles.has(k))
    const id = line ?? JSON.stringify([palette, style])
    const existing = routes.get(id)
    if (existing) return existing.path
    const ref = get(styles.get(style), 'style', 'lnRef')
    const ink = color(get(colors.get(palette), 'linClrLst'), theme, color(ref, theme, primary))
    const path = new Path2D()
    routes.set(id, { path, ref, ink, line })
    return path
  }

  function connections(w: number, h: number) {
    c.save()
    if (org) clip()
    c.lineWidth = Math.max(0.5, Math.min(2, half / 28))
    if (!org) {
      c.strokeStyle = color(get(colors.get('conn0'), 'linClrLst'), theme, primary)
      c.stroke()
    }
    for (const { path, ref, ink, line } of routes.values()) {
      c.save()
      if (!ref && !line) {
        c.strokeStyle = ink
        c.stroke(path)
      } else if (stroke(c, theme, w, h, line, ref, { placeholder: ink })) c.stroke(path)
      c.restore()
    }
    c.restore()
  }

  function box(key: string, direct: NodeRef, x: number, y: number) {
    const palette = colors.get(key) ?? colors.get('node0')
    const label = styles.get(key) ?? styles.get('node0')
    const style = get(label, 'style')
    const ref = get(style, 'fillRef')
    const base = color(get(palette, 'fillClrLst'), theme, color(ref, theme, primary))
    if (org) {
      // A local effect list, even an empty one, replaces the theme effects.
      // The Quick Style carries its camera and surface separately.
      const effectRef = get(style, 'effectRef')
      const effects = get(direct, 'effectLst') ?? get(effectStyle(theme, effectRef), 'effectLst')
      const scene = get(direct, 'scene3d') ?? get(label, 'scene3d')
      const model = get(direct, 'sp3d') ?? get(label, 'sp3d')
      const shadow = get(scene, 'backdrop') ? undefined : get(effects, 'outerShdw')
      // Only the fill's shadow can extend outside the diagram frame.
      function place(pad?: number) {
        c.save()
        clip(pad)
        c.translate(x, y)
      }
      place(px(num(shadow, 'blurRad') + num(shadow, 'dist')))
      const fill = fillNode(direct) ?? matrix(theme, ref)
      const index = num(ref, 'idx')
      const brush = fill
        ? paint(c, theme, fill, width, height, base)
        : ref && (index === 0 || index === 1000)
          ? undefined
          : base
      if (brush) {
        if (shadow) {
          const ink = color(get(palette, 'effectClrLst'), theme, color(effectRef, theme))
          canvasShadow(c, shadow, color(shadow, theme, ink))
        }
        c.fillStyle = brush
        c.fillRect(0, 0, width, height)
        // Flat Quick Styles can include a light rig and an empty sp3d.
        if (
          scene &&
          get(model, 'bevelT') &&
          c.globalAlpha === 1 &&
          opaqueBrush(theme, fill, brush, base)
        )
          raisedPanel(scene, model, width, height, 0)?.(c)
      }
      c.restore()
      place()
      const line = get(direct, 'ln'),
        lineRef = get(style, 'lnRef')
      const ink = color(get(palette, 'linClrLst'), theme, color(lineRef, theme))
      if (stroke(c, theme, width, height, line, lineRef, { placeholder: ink }))
        c.strokeRect(0, 0, width, height)
      c.restore()
    } else {
      c.fillStyle = color(get(direct, 'solidFill'), theme, base)
      c.fillRect(x, y, width, height)
    }
    return color(
      get(palette, 'txFillClrLst'),
      theme,
      color(get(style, 'fontRef'), theme, '#ffffff'),
    )
  }
  return { connector, connections, box }
}
