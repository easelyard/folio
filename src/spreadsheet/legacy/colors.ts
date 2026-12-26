import { officeTheme } from '../grid.js'
import type { Binary } from '../../container/binary.js'
import { attr, children, get, Package } from '../../container/package.js'

function themeColors(parts: Binary[]) {
  const first = parts[0]
  if (!first || first.length < 16 || first.u16(0) !== 0x896) return
  const version = first.u32(12)
  if (parts.length === 1 && first.length === 16 && officeTheme(version))
    return '000000 FFFFFF 1F497D EEECE1 4F81BD C0504D 9BBB59 8064A2 4BACC6 F79646 0000FF 800080'.split(
      ' ',
    )
  // Theme is a nested OPC package with its own limits. Follow internal
  // relationships only and ignore unsupported or incomplete themes.
  if (parts.length > 128 || parts.slice(1).some((p) => p.length < 12 || p.u16(0) !== 0x87f)) return
  const chunks = parts.map((part, i) => part.data.subarray(i ? 12 : 16))
  const size = chunks.reduce((n, c) => n + c.length, 0)
  if (!size || size > 1024 * 1024) return
  const data = new Uint8Array(size)
  let pos = 0
  for (const bytes of chunks) {
    data.set(bytes, pos)
    pos += bytes.length
  }
  try {
    const pkg = new Package(data, { maxEntries: 64, maxUncompressedBytes: 4 * 1024 * 1024 })
    const manager = pkg.link('', 'officeDocument')
    const root = pkg.xml(pkg.link(manager, 'theme') || pkg.link('', 'theme') || manager)
    const scheme = get(root, 'themeElements', 'clrScheme')
    return [
      'dk1',
      'lt1',
      'dk2',
      'lt2',
      'accent1',
      'accent2',
      'accent3',
      'accent4',
      'accent5',
      'accent6',
      'hlink',
      'folHlink',
    ].map((key) => {
      const color = children(get(scheme, key))[0]
      return attr(color, 'lastClr') ?? attr(color, 'val')
    })
  } catch {
    return
  }
}

export function workbookColors(palette: string[], theme: Binary[]) {
  let scheme: ReturnType<typeof themeColors>
  let checked = false
  return (type: number, value: number, tint: number) => {
    if (!Number.isFinite(tint) || Math.abs(tint) > 1) return
    if (type === 3 && !checked) {
      checked = true
      scheme = themeColors(theme)
    }
    const rgb =
      type === 1
        ? palette[value]
        : type === 2
          ? [0, 8, 16]
              .map((shift) => ((value >>> shift) & 255).toString(16).padStart(2, '0'))
              .join('')
          : type === 3
            ? scheme?.[value]
            : undefined
    if (!rgb || !/^[0-9a-f]{6}$/i.test(rgb)) return
    if (!tint) return '#' + rgb
    // Tint changes HLS lightness while retaining hue and saturation.
    const channels = [0, 2, 4].map((i) => parseInt(rgb.slice(i, i + 2), 16))
    const l = (Math.max(...channels) + Math.min(...channels)) / 2
    const next = tint < 0 ? l * (1 + tint) : l + (255 - l) * tint
    const ratio = Math.min(next, 255 - next) / (Math.min(l, 255 - l) || 1)
    return (
      '#' +
      channels
        .map((c) =>
          Math.round(next + (c - l) * ratio)
            .toString(16)
            .padStart(2, '0'),
        )
        .join('')
    )
  }
}

export type WorkbookColor = ReturnType<typeof workbookColors>

// MS-XLS §2.4.354 and MS-OSHARED §2.4.3. Check only XF payloads
// in file order. Stale extensions must not recolor edited records.
function validXF(xfs: Binary[], check: Binary) {
  if (
    check.length !== 20 ||
    check.u16(0) !== 0x87c ||
    check.u16(14) !== xfs.length ||
    xfs.length < 16 ||
    xfs.length > 4050 ||
    xfs.some((xf) => xf.length !== 20)
  )
    return false
  let crc = 0
  for (const xf of xfs)
    for (const byte of xf.data) {
      crc ^= byte << 24
      for (let bit = 0; bit < 8; bit++) crc = (crc << 1) ^ (crc < 0 ? 0xaf : 0)
    }
  return crc >>> 0 === check.u32(16)
}

function foreground(p: Binary, color: WorkbookColor) {
  let at = 20,
    fill: string | undefined
  const count = p.u16(18)
  for (let i = 0; i < count; i++) {
    if (at + 4 > p.length) return
    const kind = p.u16(at),
      length = p.u16(at + 2)
    if (length < 4 || at + length > p.length || kind === 6) return
    if (kind === 4) {
      if (length !== 20 || fill) return
      fill = color(p.u16(at + 4), p.u32(at + 8), p.i16(at + 6) / 32767)
      if (!fill) return
    }
    at += length
  }
  if (at === p.length) return fill
}

export function extendedFills(
  xfs: Binary[],
  check: Binary | undefined,
  records: Binary[],
  color: WorkbookColor,
) {
  const fills = new Map<number, string>()
  if (!records.length || !check || !validXF(xfs, check)) return fills
  for (const p of records) {
    if (p.length < 20 || p.u16(0) !== 0x87d) continue
    const index = p.u16(14),
      xf = xfs[index]
    // Only a solid pattern uses the foreground alone. Do not substitute
    // the background of a pattern or a gradient for an unsupported fill.
    if (!xf || xf.u32(14) >>> 26 !== 1) continue
    // CellXF.fHasXFExt precedes the six-bit fill pattern. StyleXF has
    // a different layout and does not define this flag.
    if (!(xf.u16(4) & 4) && !(xf.u32(14) & 0x02000000)) continue
    const fill = foreground(p, color)
    if (fill) fills.set(index, fill)
  }
  return fills
}
