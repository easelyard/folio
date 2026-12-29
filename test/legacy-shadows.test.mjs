import assert from 'node:assert/strict'
import test from 'node:test'
import { build } from 'esbuild'
import { chromium } from 'playwright-core'
import { generatedDataPlugin } from '../scripts/generated.mjs'

// A single-slide PowerPoint Document stream and the matching Current User.
function streams() {
  const join = (...parts) => Buffer.concat(parts)
  const ints = (...values) => {
    const bytes = Buffer.alloc(values.length * 4)
    values.forEach((n, i) => bytes.writeUInt32LE(n >>> 0, 4 * i))
    return bytes
  }
  const record = (type, data, flags = 0) => join(ints((type << 16) | flags, data.length), data)
  const group = (type, ...children) => record(type, join(...children), 15)
  function box(id, x, fill, flags) {
    const props = {
      447: fill ? 0x100010 : 0x100000,
      511: 0x80000,
      513: 0xff,
      516: 0x8000,
      517: 0,
      518: 95250,
      540: 38100,
      575: flags,
    }
    const entries = Object.entries(props).map(([key, value]) =>
      join(ints(+key).subarray(0, 2), ints(value)),
    )
    return group(
      0xf004,
      record(0xf00a, ints(id, 0), 18),
      record(0xf00b, join(...entries), entries.length * 16 + 3),
      record(0xf010, ints(320, x, x + 960, 640)),
      record(0xf00d, join(record(3999, ints(4)), record(4000, Buffer.from('Ink', 'utf16le')))),
    )
  }
  const doc = group(
    1000,
    record(1001, ints(5760, 1152)),
    group(4080, record(1011, ints(2, 0, 0, 256))),
  )
  // Solid, text only, and a control with fShadow set but fUsefShadow clear.
  const drawing = group(
    0xf002,
    box(1, 320, true, 0x20002),
    box(2, 1600, false, 0x20002),
    box(3, 2880, true, 2),
  )
  const slide = group(1006, record(1036, drawing))
  const directory = record(6002, ints(0x200001, 0, doc.length))
  const pos = doc.length + slide.length
  const edit = record(4085, ints(0, 0, 0, pos, 1, 3, 0))
  const current = record(4086, ints(20, 0xe391c05f, pos + directory.length, 0, 0))
  return [[...join(doc, slide, directory, edit)], [...current]]
}

test('legacy slide shadows follow the painted box or its glyphs', async (t) => {
  const { outputFiles } = await build({
    stdin: {
      contents:
        "export { binarySlides } from './src/presentation/legacy/ppt.ts'; export { Binary } from './src/container/binary.ts'",
      resolveDir: process.cwd(),
    },
    bundle: true,
    write: false,
    globalName: 'ppt',
    plugins: [generatedDataPlugin()],
  })
  const browser = await chromium.launch(
    process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: 'chrome' },
  )
  t.after(() => browser.close())
  const page = await browser.newPage({ offline: true })
  await page.addScriptTag({ content: outputFiles[0].text })
  const samples = await page.evaluate(async ([file, current]) => {
    const binary = (bytes) => new window.ppt.Binary(new Uint8Array(bytes))
    const doc = window.ppt.binarySlides(
      (key) => (key === 'Current User' ? binary(current) : undefined),
      binary(file),
    )
    const c = document.createElement('canvas').getContext('2d')
    c.canvas.width = 1080
    c.canvas.height = 216
    await doc.renderPage(0, c.canvas)
    // Only the shadow is red. Boxes occupy y = 60..120.
    const red = (x, y) => {
      const [r, g] = c.getImageData(x, y, 1, 1).data
      return r - g
    }
    const glyph = (x) => {
      const bytes = c.getImageData(x, 60, 180, 60).data
      return bytes.some((n, i) => i % 4 === 0 && n > bytes[i + 1] + 10)
    }
    return {
      edge: red(90, 124),
      fade: red(90, 131),
      blank: red(330, 124),
      disabled: red(570, 124),
      glyphs: [glyph(60), glyph(300), glyph(540)],
    }
  }, streams())
  assert.ok(
    samples.edge > 110 && samples.edge < 140 && samples.fade > 0 && samples.fade < samples.edge,
    JSON.stringify(samples),
  )
  assert.equal(samples.blank, 0)
  assert.equal(samples.disabled, 0)
  assert.deepEqual(samples.glyphs, [false, true, false])
})
