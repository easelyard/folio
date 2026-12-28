import {
  attr,
  children,
  get,
  num,
  rel,
  yes,
  type NodeRef,
  type Parts,
} from '../container/package.js'
import { percentage } from './typography.js'

// Approximate latitude, longitude and roll of the standard picture views
// in degrees. Mirrored views reverse both longitude and roll.
const pictureAngles: Record<string, [number, number, number]> = {
  perspectiveFront: [0, 0, 0],
  perspectiveLeft: [0, 20, 0],
  perspectiveRight: [0, -20, 0],
  perspectiveAbove: [-20, 0, 0],
  perspectiveBelow: [20, 0, 0],
  perspectiveAboveLeftFacing: [30, 30, -32.2],
  perspectiveAboveRightFacing: [30, -30, 32.2],
  perspectiveContrastingLeftFacing: [5, 44.6, -9.8],
  perspectiveContrastingRightFacing: [5, -44.6, 9.8],
  perspectiveHeroicLeftFacing: [-10, 14.75, 5.3],
  perspectiveHeroicRightFacing: [-10, -14.75, -5.3],
  perspectiveHeroicExtremeLeftFacing: [5, 35, -7],
  perspectiveHeroicExtremeRightFacing: [5, -35, 7],
  perspectiveRelaxed: [-50, 0, 0],
  perspectiveRelaxedModerately: [-35, 0, 0],
}

// Explicit spherical angles override the preset, including zeroes.
// The observed OffAxis2Left basis has no roll.
export function cameraView(camera: NodeRef, diagramDiagonal?: number) {
  const preset = attr(camera, 'prst')
  const rot = get(camera, 'rot')
  const iso = preset === 'isometricOffAxis2Left'
  if (!camera || !preset || (!iso && !preset.startsWith('perspective'))) return
  const angles = !rot && diagramDiagonal === undefined ? pictureAngles[preset] : undefined
  if (!iso && !rot && !angles) return
  const zoom = percentage(camera, 'zoom', 1)
  const lat = rot ? num(rot, 'lat', NaN) / 60000 : 18
  const lon = rot ? num(rot, 'lon', NaN) / 60000 : 26
  const rev = rot ? num(rot, 'rev', NaN) / 60000 : 0
  const explicit = attr(camera, 'fov') !== undefined
  const fov = iso || !explicit ? 0 : num(camera, 'fov', NaN) / 60000
  if (
    !(zoom > 0 && zoom <= 8 && fov >= 0 && fov < 180) ||
    ![lat, lon, rev].every((angle) => angle >= 0 && angle < 360)
  )
    return
  // Slide pictures use a fixed 900 pt (1200 CSS px) field of view
  // reference across slide and frame sizes. Diagrams use their diagonal.
  const factor =
    iso || explicit
      ? (2 * Math.tan((fov * Math.PI) / 360)) / (diagramDiagonal ?? 1200)
      : 1 / (preset.includes('Extreme') ? 720 : 1440)
  // Preset rotations act on the picture axes. An explicit sphere
  // rotation acts in camera coordinates, reversing the product order.
  const axes = angles
    ? new DOMMatrix()
        .rotateAxisAngle(0, 1, 0, -angles[1])
        .rotateAxisAngle(1, 0, 0, -angles[0])
        .rotate(-angles[2])
    : new DOMMatrix().rotate(-rev).rotateAxisAngle(1, 0, 0, -lat).rotateAxisAngle(0, 1, 0, -lon)
  return { axes, zoom, factor }
}

// Only the quick style's direct scene projects the complete diagram.
// A manual drawing, a local camera or a disabled coherent view retains
// the persisted node transforms.
export function diagramCamera(
  pkg: Parts,
  base: string,
  ref: Element,
  data: NodeRef,
  nodes: Element[],
  w: number,
  h: number,
) {
  const id = rel(ref, 'qs')
  if (
    !id ||
    !data ||
    !(w > 0 && h > 0) ||
    !nodes.some((n) => get(n, 'spPr', 'sp3d')) ||
    nodes.some((n) => get(n, 'spPr', 'scene3d')) ||
    get(data, 'whole', 'scene3d')
  )
    return
  const style = pkg.xml(pkg.link(base, 'diagramQuickStyle', id))
  if (style?.localName !== 'styleDef') return
  for (const pt of children(get(data, 'ptLst'), 'pt')) {
    const props = get(pt, 'prSet')
    const name = attr(props, 'qsTypeId')
    if (yes(attr(props, 'coherent3DOff')) || (name && name !== attr(style, 'uniqueId'))) return
  }
  const camera = get(style, 'scene3d', 'camera')
  const view = cameraView(camera, Math.hypot(w, h))
  if (!view) return
  const { axes, zoom, factor } = view
  function point(x: number, y: number, z: number) {
    const p = axes.transformPoint({ x: x - w / 2, y: y - h / 2, z })
    const scale = zoom / Math.max(0.25, 1 - p.z * factor)
    return { x: w / 2 + p.x * scale, y: h / 2 + p.y * scale }
  }
  // Fit one affine plane to each node's four projected corners. Use
  // that same plane for the shape, text and selection rectangles.
  return (
    c: CanvasRenderingContext2D,
    x: number,
    y: number,
    width: number,
    height: number,
    z: number,
    depth: number,
  ) => {
    const u = width || 1,
      v = height || 1
    const host = c.getTransform()
    const p = point(x, y, z),
      q = point(x + u, y, z),
      r = point(x, y + v, z),
      s = point(x + u, y + v, z)
    const a = (q.x + s.x - p.x - r.x) / (2 * u),
      b = (q.y + s.y - p.y - r.y) / (2 * u)
    const d = (r.x + s.x - p.x - q.x) / (2 * v),
      e = (r.y + s.y - p.y - q.y) / (2 * v)
    if (!(Math.abs(a * e - b * d) > 1e-8)) return
    c.transform(a, b, d, e, (p.x + q.x + r.x + s.x) / 4, (p.y + q.y + r.y + s.y) / 4)
    c.translate(-x - u / 2, -y - v / 2)
    if (!(depth > 0)) return
    const front = point(x + u / 2, y + v / 2, z),
      back = point(x + u / 2, y + v / 2, z - depth)
    // Convert the depth vector to path coordinates after all node
    // rotations and flips. A vector has no translation component.
    return () =>
      c
        .getTransform()
        .inverse()
        .multiply(host)
        .transformPoint({
          x: back.x - front.x,
          y: back.y - front.y,
          w: 0,
        })
  }
}
