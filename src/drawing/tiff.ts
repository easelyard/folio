// TIFF 6.0, first IFD only. Accept unsigned, chunky, uncompressed RGB
// strips. Validate all ranges before allocating the decoded pixel buffer.
export function tiff(data: Uint8Array, maxPixels: number) {
  if (data.length < 8 || data[0] !== data[1] || (data[0] !== 73 && data[0] !== 77)) return
  const little = data[0] === 73
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength)
  const short = (at: number) => view.getUint16(at, little)
  const long = (at: number) => view.getUint32(at, little)
  const offset = long(4)
  if (short(2) !== 42 || offset < 8 || offset + 2 > data.length) return
  const count = short(offset)
  if (count > 1024 || offset + 6 + 12 * count > data.length) return
  const tags = new Map<number, number>()
  for (let i = 0; i < count; i++) {
    const at = offset + 2 + 12 * i
    const tag = short(at)
    if (tags.has(tag)) return
    tags.set(tag, at)
  }
  // SHORT/LONG values up to four bytes reside in the entry itself.
  function field(tag: number, n: number) {
    const at = tags.get(tag)
    if (at === undefined || long(at + 4) !== n) return
    const type = short(at + 2)
    if (type !== 3 && type !== 4) return
    const size = type === 3 ? 2 : 4
    const start = size * n <= 4 ? at + 8 : long(at + 8)
    if (start + size * n > data.length) return
    return (index: number) => (size === 2 ? short(start + 2 * index) : long(start + 4 * index))
  }
  const scalar = (tag: number, fallback = 0) =>
    tags.has(tag) ? (field(tag, 1)?.(0) ?? NaN) : fallback
  const w = scalar(256),
    h = scalar(257),
    channels = scalar(277)
  const rows = scalar(278, h)
  if (
    !w ||
    !h ||
    !(rows > 0) ||
    w * h > maxPixels ||
    w > 65535 ||
    h > 65535 ||
    (channels !== 3 && channels !== 4) ||
    w * h * channels > data.length ||
    scalar(259, 1) !== 1 ||
    scalar(262) !== 2 ||
    scalar(284, 1) !== 1 ||
    scalar(274, 1) !== 1 ||
    scalar(266, 1) !== 1 ||
    scalar(317, 1) !== 1 ||
    tags.has(324)
  )
    return
  const bits = field(258, channels)
  const format = field(339, channels)
  for (let i = 0; i < channels; i++)
    if (bits?.(i) !== 8 || (tags.has(339) && format?.(i) !== 1)) return
  const extra = scalar(338)
  if (channels === 4 ? extra !== 1 && extra !== 2 : extra !== 0) return
  const strips = Math.ceil(h / rows)
  const starts = field(273, strips),
    lengths = field(279, strips)
  if (!starts || !lengths) return
  const stride = w * channels
  for (let i = 0; i < strips; i++) {
    if (
      lengths(i) !== Math.min(rows, h - i * rows) * stride ||
      starts(i) + lengths(i) > data.length
    )
      return
  }
  const image = new ImageData(w, h)
  let out = 0
  for (let i = 0; i < strips; i++) {
    const end = starts(i) + lengths(i)
    for (let at = starts(i); at < end; at += channels) {
      const alpha = channels === 4 ? data[at + 3] : 255
      const scale = extra === 1 ? (alpha ? 255 / alpha : 0) : 1
      image.data[out++] = data[at] * scale
      image.data[out++] = data[at + 1] * scale
      image.data[out++] = data[at + 2] * scale
      image.data[out++] = alpha
    }
  }
  return createImageBitmap(image)
}
