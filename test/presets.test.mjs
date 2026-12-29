import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import test from 'node:test'
import { build } from 'esbuild'
import { chromium } from 'playwright-core'
import { generatedDataPlugin } from '../scripts/generated.mjs'

test('partitioning preserves geometry, adjustments and stroke placement', async (t) => {
  const browser = await chromium.launch(
    process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: 'chrome' },
  )
  t.after(() => browser.close())
  const page = await browser.newPage({ offline: true })
  const { outputFiles } = await build({
    stdin: {
      contents:
        "export { geometry } from './src/drawing/presets.ts'; export { paintShape } from './src/drawing/shape.ts'",
      resolveDir: process.cwd(),
    },
    bundle: true,
    format: 'esm',
    write: false,
    plugins: [generatedDataPlugin()],
  })
  const data = await readFile('vendor/ecma-376/presetShapeDefinitions.xml', 'utf8')
  const result = await page.evaluate(
    async ({ code, data }) => {
      const { geometry, paintShape } = await import(
        URL.createObjectURL(new Blob([code], { type: 'text/javascript' }))
      )
      const parse = (xml) => new DOMParser().parseFromString(xml, 'application/xml').documentElement
      const raw = parse(data.replace(/^\uFEFF/, ''))
      const canvas = document.createElement('canvas')
      canvas.width = 220
      canvas.height = 200
      const c = canvas.getContext('2d')
      const snapshot = (shape) => {
        c.reset()
        c.translate(10, 10)
        c.setLineDash([7, 3])
        for (const item of shape.paths) {
          if (item.fill) c.fill(item.path)
          if (item.stroke) c.stroke(item.path)
        }
        return [canvas.toDataURL(), shape.rect]
      }
      const differs = []
      for (const name of ['line', 'lineInv', 'straightConnector1', 'rect', 'ellipse']) {
        const definition = Array.from(raw.children).find((item) => item.localName === name)
        const custom = parse('<spPr><custGeom>' + definition.innerHTML + '</custGeom></spPr>')
        const pr = parse('<spPr><prstGeom prst="' + name + '"/></spPr>')
        for (const [w, h] of [
          [70, 154],
          [153.25, 57.5],
        ]) {
          if (
            JSON.stringify(snapshot(geometry(pr, w, h))) !==
            JSON.stringify(snapshot(geometry(custom, w, h)))
          )
            differs.push(name)
        }
      }
      c.reset()
      const arrow = (name, adjustment) =>
        geometry(
          parse(
            '<spPr><prstGeom prst="' +
              name +
              '"><avLst><gd name="adj1" fmla="val ' +
              adjustment +
              '"/></avLst></prstGeom></spPr>',
          ),
          80,
          140,
        )
      const up = arrow('upArrow', 30000),
        down = arrow('downArrow', 30000)
      const inside = (shape, x, y) => c.isPointInPath(shape.paths[0].path, x, y)
      const reflected =
        up.rect[0] === down.rect[0] &&
        up.rect[2] === down.rect[2] &&
        Math.abs(up.rect[1] + down.rect[1] + down.rect[3] - 140) < 1e-6
      // The default arc runs from the top to the right midpoint.
      // Sample a wing outside its shaft and the former frame-corner tip.
      const shape = parse(`<sp><spPr><prstGeom prst="arc"/><noFill/>
        <ln w="38100"><solidFill><srgbClr val="000000"/></solidFill>
          <tailEnd type="triangle" w="lg" len="lg"/></ln></spPr></sp>`)
      const pr = shape.firstElementChild
      await paintShape(c, {}, {}, undefined, {
        shape,
        pr,
        chain: [shape],
        props: [pr],
        w: 160,
        h: 80,
        presentation: true,
      })
      const ink = (x, y) => c.getImageData(x, y, 1, 1).data[3] > 128
      return {
        arc: [ink(151, 30), ink(151, 76)],
        differs,
        reflected,
        tip: [inside(up, 25, 5), inside(up, 25, 138), inside(up, 37, 6)],
        stem: [inside(up, 25, 125), inside(arrow('upArrow', 70000), 25, 125)],
      }
    },
    { code: outputFiles[0].text, data },
  )
  assert.deepEqual(result, {
    arc: [true, false],
    differs: [],
    reflected: true,
    tip: [false, false, true],
    stem: [false, true],
  })
})
