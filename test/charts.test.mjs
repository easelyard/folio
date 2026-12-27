import assert from 'node:assert/strict'
import test from 'node:test'
import { build } from 'esbuild'
import { chromium } from 'playwright-core'
import { presetConstants } from '../scripts/presets.mjs'

test('shared value axes respect all series, label space and explicit units', async (t) => {
  const browser = await chromium.launch(
    process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: 'chrome' },
  )
  t.after(() => browser.close())
  const page = await browser.newPage({ offline: true })
  const { outputFiles } = await build({
    entryPoints: ['src/charts/scales.ts'],
    bundle: true,
    format: 'esm',
    write: false,
  })
  const result = await page.evaluate(async (code) => {
    const { valueAxes } = await import(
      URL.createObjectURL(new Blob([code], { type: 'text/javascript' }))
    )
    const ctx = { size: 16, textSize: () => 16, measure: (s) => s.length * 8, autoPlot: true }
    const ticks = (height, settings = '') => {
      const xml = '<valAx>' + settings + '</valAx>'
      const axis = new DOMParser().parseFromString(xml, 'application/xml').documentElement
      const groups = ['area', 'bar'].map((type, i) => ({
        type,
        axis,
        series: [{ points: [{ high: i ? 7.2 : -2 }] }],
      }))
      return valueAxes(ctx, groups, false, 400, height).axes.get(axis).ticks
    }
    const fixed = '<scaling><min val="-5"/><max val="10"/></scaling><majorUnit val="5"/>'
    return { tall: ticks(400), short: ticks(100), fixed: ticks(400, fixed) }
  }, outputFiles[0].text)
  for (const ticks of [result.tall, result.short]) {
    assert.ok(ticks[0] <= -2 && ticks.at(-1) >= 7.2)
    assert.ok(ticks.includes(0))
  }
  assert.ok(result.tall.length > result.short.length)
  assert.deepEqual(result.fixed, [-5, 0, 5, 10])
})

test('3D columns and slide legends respect labels, order, spacing and fills', async (t) => {
  const browser = await chromium.launch(
    process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: 'chrome' },
  )
  t.after(() => browser.close())
  const page = await browser.newPage({ offline: true })
  const { outputFiles } = await build({
    entryPoints: ['src/charts/chart.ts'],
    define: await presetConstants(),
    bundle: true,
    format: 'esm',
    write: false,
  })
  const [flat, rotated, reversed, negative, gaps, legend] = await page.evaluate(async (code) => {
    const { drawChart } = await import(
      URL.createObjectURL(new Blob([code], { type: 'text/javascript' }))
    )
    const series = (name, color, value, options = '') => `<ser><tx><v>${name}</v></tx>
      <spPr><solidFill><srgbClr val="${color}"/></solidFill></spPr>${options}
      <cat><strLit><pt idx="0"><v>June</v></pt></strLit></cat>
      <val><numLit><pt idx="0"><v>${value}</v></pt></numLit></val></ser>`
    async function render(angle, reverse = false) {
      const xml = `<chartSpace><chart><view3D><rotX val="${angle}"/><rotY val="${angle}"/>
          <rAngAx val="1"/></view3D><plotArea><bar3DChart>
          <barDir val="col"/><grouping val="standard"/>
          ${series('Near', 'ff0000', 2)}${series('Far', '00ff00', 4)}
          <axId val="1"/><axId val="2"/><axId val="3"/></bar3DChart>
          <catAx><axId val="1"/><title><tx><v>Month</v></tx></title></catAx>
          <valAx><axId val="2"/><scaling><min val="0"/><max val="4"/></scaling><title><tx><v>Count</v></tx></title></valAx>
          <serAx><axId val="3"/><scaling><orientation val="${reverse ? 'maxMin' : 'minMax'}"/></scaling>
          <delete val="${Number(reverse)}"/></serAx></plotArea></chart></chartSpace>`
      const chart = new DOMParser().parseFromString(xml, 'application/xml').documentElement
      const el = document.createElement('canvas')
      el.width = 480
      el.height = 320
      const canvas = el.getContext('2d')
      const items = []
      await drawChart({ canvas, items, inverse: new DOMMatrix() }, {}, chart, {}, 480, 320, {})
      const pixels = canvas.getImageData(0, 0, 480, 320).data
      const red = [],
        green = []
      let sides = 0
      for (let i = 0; i < pixels.length; i += 4) {
        const [r, g, b] = pixels.subarray(i, i + 3)
        const x = (i / 4) % 480
        if (!b && !g && r === 255) red.push(x)
        if (!b && !r && g === 255) green.push(x)
        if (!b && !g && r > 100 && r < 240) sides++
      }
      const center = (xs) => xs.reduce((a, b) => a + b, 0) / xs.length
      return { x: center(green) - center(red), sides, labels: items.map((i) => i.text) }
    }
    // Two negative segments on an otherwise empty plot. The second
    // series opts out of inversion and keeps its authored color.
    const xml = `<chartSpace><chart><plotArea><bar3DChart>
      <barDir val="col"/><grouping val="stacked"/>
      ${series('A', 'ff0000', -2)}
      ${series('B', '00ff00', -2, '<invertIfNegative val="0"/>')}
      <axId val="1"/><axId val="2"/></bar3DChart>
      <catAx><axId val="1"/><delete val="1"/></catAx>
      <valAx><axId val="2"/><scaling><min val="-4"/><max val="0"/></scaling><delete val="1"/></valAx>
      </plotArea></chart><spPr><noFill/></spPr></chartSpace>`
    const chart = new DOMParser().parseFromString(xml, 'application/xml').documentElement
    const canvas = document.createElement('canvas').getContext('2d')
    await drawChart({ canvas, items: [], inverse: new DOMMatrix() }, {}, chart, {}, 300, 150, {})
    const color = (y) => Array.from(canvas.getImageData(150, y, 1, 1).data)
    const row = canvas.getImageData(0, 45, 300, 1).data
    const outlined = row.some(
      (v, i) => i % 4 === 3 && v > 64 && row[i - 3] + row[i - 2] + row[i - 1] === 0,
    )
    const negative = [color(45), color(105), outlined]
    // Different label widths still leave equal gaps across a single row.
    const space = new DOMParser().parseFromString(
      `<chartSpace xmlns="http://schemas.openxmlformats.org/drawingml/2006/chart">
        <chart><plotArea><bar3DChart><barDir val="col"/><grouping val="standard"/>
          ${series('A', 'ff0000', 1)}${series('North', '00ff00', 2)}${series('Southeast', '0000ff', 3)}
        </bar3DChart></plotArea><legend><legendPos val="b"/></legend></chart></chartSpace>`,
      'application/xml',
    ).documentElement
    canvas.canvas.width = 600
    canvas.canvas.height = 300
    const page = { canvas, items: [], inverse: new DOMMatrix() }
    await drawChart(page, {}, space, {}, 600, 300, {}, undefined, 'presentation')
    const [a, b, c] = page.items.filter((item) => ['A', 'North', 'Southeast'].includes(item.text))
    // Check the green area key relative to its label, and that
    // unstyled legend text picks up the slide's purple foreground.
    const area = new DOMParser().parseFromString(
      space.outerHTML.replaceAll('bar3DChart', 'areaChart').replace('<barDir val="col"/>', ''),
      'application/xml',
    ).documentElement
    const root = new DOMParser().parseFromString(
      '<themeElements><clrScheme><dk1><srgbClr val="552299"/></dk1></clrScheme></themeElements>',
      'application/xml',
    ).documentElement
    canvas.clearRect(0, 0, 600, 300)
    page.items = []
    await drawChart(page, {}, area, { root }, 600, 300, {}, undefined, 'presentation')
    const name = page.items.find((i) => i.text === 'North')
    const pixels = canvas.getImageData(0, Math.floor(name.y + name.height / 2), 600, 1).data
    const green = []
    for (let i = 0; i < pixels.length; i += 4)
      if (pixels[i + 1] > 180 && pixels[i] < 90 && pixels[i + 2] < 90) green.push(i / 4)
    const text = canvas.getImageData(name.x, name.y, name.width, name.height).data
    const themed = text.some(
      (v, i) => i % 4 === 1 && text[i + 1] > text[i - 1] && text[i - 1] > v + 20,
    )
    // The longest entry of a right legend ends ten points inside the chart.
    area.querySelector('legendPos').setAttribute('val', 'r')
    page.items = []
    await drawChart(page, {}, area, { root }, 600, 300, {}, undefined, 'presentation')
    const last = page.items.find((i) => i.text === 'Southeast')
    return [
      await render(0),
      await render(25),
      await render(25, true),
      negative,
      [b.x - a.x - a.width, c.x - b.x - b.width],
      {
        key: name.x - (green[0] + green.at(-1) + 1) / 2,
        themed,
        inset: (600 - last.x - last.width) * 0.75,
      },
    ]
  }, outputFiles[0].text)
  assert.ok(gaps[0] > 0 && Math.abs(gaps[1] - gaps[0]) < 0.5)
  assert.ok(legend.key > 9 && legend.key < 11)
  assert.ok(legend.themed)
  assert.ok(Math.abs(legend.inset - 10) < 0.1)
  assert.ok(Math.abs(flat.x) < 1)
  assert.ok(rotated.x > 20)
  assert.ok(rotated.sides > 500)
  assert.deepEqual(negative, [[255, 255, 255, 255], [0, 255, 0, 255], true])
  assert.ok(reversed.x < -20)
  assert.ok(!reversed.labels.includes('Near') && !reversed.labels.includes('Far'))
  assert.ok(['June', 'Near', 'Far', 'Month', 'Count'].every((s) => rotated.labels.includes(s)))
})
