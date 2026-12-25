type Mask = (x: number, y: number) => boolean | number

// An 8 × 8 Bayer screen. Each finer subdivision fills opposite corners
// first, so successive density levels add dots without moving earlier ones.
function tone(count: number): Mask {
  return (x, y) => {
    let rank = 0
    for (let bit = 1; bit <= 4; bit *= 2)
      rank = 4 * rank + ((x ^ y) & bit ? 2 : 0) + (y & bit ? 1 : 0)
    return rank < count
  }
}

const up = (x: number, y: number) => (x + y) % 8
const down = (x: number, y: number) => (y - x + 8) % 8
const grid: Mask = (x, y) => x === 0 || y === 0
const diamond = (x: number, y: number) => Math.abs(x - 4) + Math.abs(y - 4)

// A one-pixel stroke at 45 degrees spans sqrt(2) pixels on each scanline.
// Split the excess coverage evenly between the two adjacent pixels.
const diagonal = (d: number) => (d === 0 ? 1 : d === 1 || d === 7 ? (Math.SQRT2 - 1) / 2 : 0)

// Jitter one pinprick or rectangular fleck within each cell.
function confetti(large: boolean): Mask {
  const height = large ? 4 : 2
  return (x, y) => {
    const i = (x >> 2) + 4 * Math.floor(y / height)
    const offset = (i * (i + 1)) / 2
    const u = x % 4,
      v = y % height
    if (!large) return u + 4 * v === offset % 8
    const a = u - (offset % 2),
      b = v - ((offset >> 1) % 3)
    return a >= 0 && a < 3 && b >= 0 && b < 2
  }
}

// DrawingML ST_PresetPatternVal. Stripe widths are measured across
// the repeat, and successive rows of dashes and bricks are staggered.
const masks: Record<string, Mask> = {
  pct5: tone(2),
  pct10: tone(4),
  pct20: tone(8),
  pct25: tone(16),
  pct30: tone(24),
  pct40: tone(30),
  pct50: tone(32),
  pct60: tone(40),
  pct70: tone(48),
  pct75: tone(56),
  pct80: tone(60),
  pct90: tone(62),

  horz: (_, y) => y === 0,
  vert: (x) => x === 0,
  ltHorz: (_, y) => y % 4 === 0,
  ltVert: (x) => x % 4 === 0,
  dkHorz: (_, y) => y % 4 < 2,
  dkVert: (x) => x % 4 < 2,
  narHorz: (_, y) => y % 2 === 0,
  narVert: (x) => x % 2 === 0,
  dashHorz: (x, y) => y % 4 === 0 && up(x, y) < 4,
  dashVert: (x, y) => x % 4 === 0 && up(x, y) < 4,
  dnDiag: (x, y) => diagonal(down(x, y)),
  upDiag: (x, y) => diagonal(up(x, y)),
  ltDnDiag: (x, y) => down(x, y) % 4 === 0,
  ltUpDiag: (x, y) => up(x, y) % 4 === 0,
  dkDnDiag: (x, y) => down(x, y) % 4 < 2,
  dkUpDiag: (x, y) => up(x, y) % 4 < 2,
  wdDnDiag: (x, y) => down(x, y) < 3,
  wdUpDiag: (x, y) => up(x, y) < 3,
  dashDnDiag: (x, y) => down(x, y) % 4 === 0 && up(x, y) < 4,
  dashUpDiag: (x, y) => up(x, y) % 4 === 0 && down(x, y) < 4,

  cross: grid,
  diagCross: (x, y) => Math.min(1, diagonal(down(x, y)) + diagonal(up(x, y))),
  smGrid: (x, y) => grid(x % 4, y % 4),
  lgGrid: grid,
  dotGrid: (x, y) => grid(x, y) && (x + y) % 2 === 0,
  smCheck: (x, y) => x % 4 < 2 !== y % 4 < 2,
  lgCheck: (x, y) => x < 4 !== y < 4,
  smConfetti: confetti(false),
  lgConfetti: confetti(true),
  horzBrick: (x, y) => y % 4 === 0 || (x + (y & 4)) % 8 === 0,
  diagBrick: (x, y) => down(x, y) === 0 || (x + y + ((y - x) & 8)) % 16 === 1,
  solidDmnd: (x, y) => diamond(x, y) < 4,
  openDmnd: (x, y) => diamond(x, y) === 4,
  dotDmnd: (x, y) => diamond(x, y) === 4 && x % 2 === 0,
  plaid: (x, y) => (x < 4 === y < 4 ? x < 4 : (x + y) % 2 === 0),
  sphere: (x, y) => {
    const r2 = (x - 3.5) ** 2 + (y - 3.5) ** 2
    return r2 < 16 && (r2 >= 9 || x + y >= 7)
  },
  weave: (x, y) => {
    const u = up(x, y),
      v = down(x, y)
    return (u % 4 === 0 && v < 6) || (v % 4 === 2 && u < 6)
  },
  divot: (x, y) => Math.abs(x - (y < 4 ? 2 : 6)) + (y % 4) === 1,
  shingle: (x, y) => {
    const d = ((x + (y < 6 ? 0 : 4)) % 8) - 4
    return y % 6 === Math.round(3 * Math.cos((d * Math.PI) / 8)) || (d === 0 && y % 6 >= 3)
  },
  wave: (x, y) => {
    const a = (Math.PI * x) / 4
    const width = Math.hypot(1, (Math.PI / 4) * Math.cos(a))
    return Math.min(1, Math.max(0, (1 + width) / 2 - Math.abs(y - 2 - Math.sin(a))))
  },
  trellis: (x, y) => up(x, y) < 4 || down(x, y) < 4,
  zigZag: (x, y) => y % 4 === Math.abs(x - 4) % 4,
}

// A series and its points may declare identical tiles in separate XML nodes.
// Reuse the brush by resolved colors (including alpha) within a single canvas.
const brushes = new WeakMap<CanvasRenderingContext2D, Map<string, CanvasPattern>>()

export function pattern(c: CanvasRenderingContext2D, kind: string, fg: string, bg: string) {
  // MS-OI29500 §2.1.1284 defaults an unspecified pattern to pct5.
  if (!Object.hasOwn(masks, kind)) kind = 'pct5'
  const mask = masks[kind]
  const key = kind + fg + bg
  let cache = brushes.get(c)
  if (!cache) {
    cache = new Map()
    brushes.set(c, cache)
  }
  const cached = cache.get(key)
  if (cached) return cached
  const tile = document.createElement('canvas')
  tile.width = kind === 'lgConfetti' || kind === 'diagBrick' ? 16 : 8
  tile.height = kind === 'shingle' ? 12 : kind === 'wave' ? 5 : tile.width
  const ctx = tile.getContext('2d')
  if (!ctx) return fg
  // Add the two shares of each pixel in premultiplied alpha.
  ctx.globalCompositeOperation = 'lighter'
  for (let y = 0; y < tile.height; y++)
    for (let x = 0; x < tile.width; x++) {
      const share = Number(mask(x, y))
      if (share < 1) {
        ctx.globalAlpha = 1 - share
        ctx.fillStyle = bg
        ctx.fillRect(x, y, 1, 1)
      }
      if (share > 0) {
        ctx.globalAlpha = share
        ctx.fillStyle = fg
        ctx.fillRect(x, y, 1, 1)
      }
    }
  const brush = c.createPattern(tile, 'repeat')
  if (!brush) return fg
  if (cache.size >= 128) cache.clear()
  cache.set(key, brush)
  return brush
}
