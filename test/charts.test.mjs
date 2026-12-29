import assert from 'node:assert/strict'
import test from 'node:test'
import { build } from 'esbuild'
import { strToU8, zipSync } from 'fflate'
import { chromium } from 'playwright-core'
import { generatedDataPlugin } from '../scripts/generated.mjs'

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

test('3D columns, chart labels and legends respect order, spacing and fills', async (t) => {
  const browser = await chromium.launch(
    process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: 'chrome' },
  )
  t.after(() => browser.close())
  const page = await browser.newPage({ offline: true })
  const { outputFiles } = await build({
    entryPoints: ['src/charts/chart.ts'],
    plugins: [generatedDataPlugin()],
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

    // Turning off italic on the run still inherits the paragraph's theme
    // face and both East Asian margins above the automatic plot.
    const titled = new DOMParser().parseFromString(
      `<chartSpace xmlns="http://schemas.openxmlformats.org/drawingml/2006/chart"><chart>
      <title><tx><rich><p><pPr><defRPr b="1" i="1"><latin typeface="+mn-lt"/></defRPr></pPr>
      <r><rPr sz="1400" i="0" b="0" lang="ja-JP"/>
      <t>春の調査</t></r></p></rich></tx></title>
      <plotArea><barChart><barDir val="bar"/>${series('Meadow', 'ff0000', 3)}
      <axId val="1"/><axId val="2"/></barChart>
      <catAx><axId val="1"/><delete val="1"/></catAx>
      <valAx><axId val="2"/><delete val="1"/></valAx>
      <spPr><solidFill><srgbClr val="114488"/></solidFill></spPr></plotArea>
      </chart></chartSpace>`,
      'application/xml',
    ).documentElement
    const theme = new DOMParser().parseFromString(
      '<themeElements><fontScheme><minorFont><latin typeface="Noto Sans JP"/></minorFont></fontScheme></themeElements>',
      'application/xml',
    ).documentElement
    canvas.clearRect(0, 0, 600, 300)
    await drawChart(page, {}, titled, { root: theme }, 600, 300, {}, undefined, 'presentation')
    const edge = canvas.getImageData(20, 0, 1, 300).data
    // Point indices survive sparse caches and deletion. Rich runs mix
    // localized field markers with literal punctuation and spaces.
    const labels = new DOMParser().parseFromString(
      `<chartSpace xmlns="http://schemas.openxmlformats.org/drawingml/2006/chart" xmlns:x="http://schemas.microsoft.com/office/drawing/2012/chart"><chart>
    <plotArea><barChart><barDir val="bar"/><ser>
    <dLbls><dLbl><idx val="0"/><delete val="1"/></dLbl>
    <dLbl><idx val="1"/><tx><rich><p>
      <fld type="CELLRANGE"><t>[CELLRANGE]</t></fld><r><t>,  </t></r><fld type="VALUE"><t>[値]</t></fld>
    </p></rich></tx></dLbl><numFmt formatCode="0.00"/><dLblPos val="ctr"/>
    <showVal val="1"/><extLst><ext><x:showDataLabelsRange val="0"/></ext></extLst></dLbls>
    <val><numLit><pt idx="0"><v>12</v></pt><pt idx="1"><v>7</v></pt></numLit></val>
    <extLst><ext/><ext><x:datalabelsRange><x:dlblRangeCache>
    <pt idx="1"><v>35%</v></pt></x:dlblRangeCache></x:datalabelsRange></ext></extLst>
    </ser><axId val="1"/><axId val="2"/></barChart>
    <catAx><axId val="1"/><delete val="1"/></catAx><valAx><axId val="2"/><delete val="1"/></valAx>
    </plotArea></chart></chartSpace>`,
      'application/xml',
    ).documentElement
    page.items = []
    await drawChart(page, {}, labels, {}, 600, 300, {}, undefined, 'presentation')
    const fields = page.items.map((i) => i.text)
    const sheet = new DOMParser().parseFromString(
      `<chartSpace xmlns="http://schemas.openxmlformats.org/drawingml/2006/chart">
      <chart><plotArea><barChart><barDir val="bar"/><ser>
      <cat><strLit><pt idx="0"><v>East&#10;Bay</v></pt><pt idx="1"><v>日本海沿岸地区南部臨海工業地帯</v></pt></strLit></cat>
      <val><numLit><pt idx="0"><v>4</v></pt><pt idx="1"><v>7</v></pt></numLit></val></ser>
      <axId val="1"/><axId val="2"/></barChart>
      <catAx><axId val="1"/><txPr><p><pPr><defRPr sz="1200"><latin typeface="Noto Sans JP"/></defRPr></pPr></p></txPr></catAx>
      <valAx><axId val="2"/><delete val="1"/></valAx>
      </plotArea></chart></chartSpace>`,
      'application/xml',
    ).documentElement
    page.items = []
    await drawChart(page, {}, sheet, {}, 242, 300, {}, undefined, 'worksheet')
    const side = page.items.map((i) => i.text)
    page.items = []
    await drawChart(page, {}, sheet, {}, 242, 190, {}, undefined, 'worksheet')
    const clipped = page.items.map((i) => i.text)
    // A color runs across a soft break. An explicit break and the next
    // paragraph each start a new row with the inherited foreground.
    // A manually raised plot does not squeeze the title into fewer rows.
    const heading = new DOMParser().parseFromString(
      sheet.outerHTML.replace(
        '<chart><plotArea>',
        `<chart><title><tx><rich>
      <p><r><t>東</t></r><r><t>【</t></r><r><rPr><solidFill><srgbClr val="cc3300"/></solidFill></rPr>
      <t>岸】地方公園</t></r><br/><r><t>海岸</t></r></p><p><r><t>北部</t></r></p>
      </rich></tx><txPr><p><pPr><defRPr sz="1600" b="0">
      <solidFill><srgbClr val="117744"/></solidFill><latin typeface="Noto Sans JP"/><ea typeface="Yu Gothic"/>
      </defRPr></pPr></p></txPr></title><plotArea><layout><manualLayout>
      <layoutTarget val="inner"/><yMode val="edge"/><x val=".2"/><y val=".1"/>
      <w val=".7"/><h val=".8"/></manualLayout></layout>`,
      ),
      'application/xml',
    ).documentElement
    const runs = []
    const paint = canvas.fillText.bind(canvas)
    canvas.fillText = (text, x, y, ...rest) => {
      runs.push([text, canvas.fillStyle, canvas.getTransform().transformPoint({ x, y }).y])
      paint(text, x, y, ...rest)
    }
    page.items = []
    await drawChart(page, {}, heading, { fonts: new Map() }, 187, 400, {}, undefined, 'worksheet')
    canvas.fillText = paint
    const styled = runs.slice(0, 6)
    // With a reversed category scale, high value ticks are below
    // the plot. A maximum crossing puts the bar baseline on the right.
    const crossed = new DOMParser().parseFromString(
      `<chartSpace xmlns="http://schemas.openxmlformats.org/drawingml/2006/chart">
      <chart><plotArea><barChart><barDir val="bar"/>
      ${series('Short', 'ff0000', 3.95, '<dLbls><dLblPos val="inEnd"/><showVal val="1"/></dLbls>')}
      <axId val="1"/><axId val="2"/></barChart>
      <catAx><axId val="1"/><scaling><orientation val="maxMin"/></scaling><crosses val="max"/></catAx>
      <valAx><axId val="2"/><scaling><min val="0"/><max val="4"/></scaling><axPos val="t"/><tickLblPos val="high"/><crosses val="autoZero"/></valAx>
      </plotArea></chart></chartSpace>`,
      'application/xml',
    ).documentElement
    page.items = []
    await drawChart(page, {}, crossed, {}, 600, 300, {}, undefined, 'worksheet')
    const at = (text) => page.items.find((i) => i.text === text)
    const crossing = [
      at('0').y,
      at('June').x,
      at('3.95').x + at('3.95').width - at('4').x - at('4').width / 2,
    ]
    // The numeric labels would fall below the chart. Once the
    // outer rectangle moves, the long category gets a smaller budget.
    const long = '公園と観光施設'.repeat(6)
    const inner = new DOMParser().parseFromString(
      `<chartSpace xmlns="http://schemas.openxmlformats.org/drawingml/2006/chart">
      <chart><plotArea><layout><manualLayout><layoutTarget val="inner"/><xMode val="edge"/><yMode val="edge"/>
      <x val=".7"/><y val=".135"/><w val=".275"/><h val=".84"/></manualLayout></layout>
      <barChart><barDir val="bar"/><ser>
      <cat><strLit><pt idx="0"><v>${long}</v></pt><pt idx="1"><v>北</v></pt></strLit></cat>
      <val><numLit><pt idx="0"><v>170</v></pt><pt idx="1"><v>75</v></pt></numLit></val></ser>
      <axId val="1"/><axId val="2"/></barChart>
      <catAx><axId val="1"/><scaling><orientation val="maxMin"/></scaling><majorTickMark val="none"/>
      <txPr><p><pPr><defRPr sz="1100"><latin typeface="Noto Sans JP"/></defRPr></pPr></p></txPr></catAx>
      <valAx><axId val="2"/><majorTickMark val="none"/><tickLblPos val="high"/>
      <txPr><p><pPr><defRPr sz="1200"><latin typeface="Noto Sans JP"/></defRPr></pPr></p></txPr></valAx>
      </plotArea></chart></chartSpace>`,
      'application/xml',
    ).documentElement
    page.items = []
    await drawChart(page, {}, inner, {}, 840, 480, {}, undefined, 'worksheet')
    const corner = [at('0').x + at('0').width / 2, at('0').y, !!at('180'), !!at(long.slice(0, 21))]
    // With ticks above the plot the frame fits in place. A wide
    // margin still gives the left labels only half the chart.
    const upper = inner.cloneNode(true)
    upper.querySelector('valAx tickLblPos').setAttribute('val', 'nextTo')
    upper.querySelector('manualLayout w').setAttribute('val', '.24')
    page.items = []
    await drawChart(page, {}, upper, {}, 840, 480, {}, undefined, 'worksheet')
    const above = at('0').y < 60 && !!at(long.slice(0, 27))
    // A smaller final tick leaves one more full-width glyph
    // in each row of an automatically positioned side caption.
    upper.querySelector('layout').remove()
    const automatic = []
    for (const [size, length] of [
      [1200, 26],
      [900, 27],
    ]) {
      upper.querySelector('valAx defRPr').setAttribute('sz', String(size))
      page.items = []
      await drawChart(page, {}, upper, {}, 836, 480, {}, undefined, 'worksheet')
      automatic.push(!!at(long.slice(0, length)))
    }
    // Factor offsets are relative to a centered inner rectangle.
    inner.querySelector('xMode').setAttribute('val', 'factor')
    inner.querySelector('x').setAttribute('val', '.2')
    inner.querySelector('y').setAttribute('val', '.04')
    page.items = []
    await drawChart(page, {}, inner, {}, 840, 480, {}, undefined, 'worksheet')
    const relative = at('0').x + at('0').width / 2
    const plotTop = edge.findIndex((value, i) => i % 4 === 2 && value === 136)
    return [
      await render(0),
      await render(25),
      await render(25, true),
      negative,
      [b.x - a.x - a.width, c.x - b.x - b.width],
      {
        key: name.x - (green[0] + green.at(-1) + 1) / 2,
        themed,
        plotTop,
        fields,
        side,
        clipped,
        styled,
        crossing,
        corner,
        above,
        automatic,
        relative,
        inset: (600 - last.x - last.width) * 0.75,
      },
    ]
  }, outputFiles[0].text)
  assert.ok(gaps[0] > 0 && Math.abs(gaps[1] - gaps[0]) < 0.5)
  assert.ok(legend.key > 9 && legend.key < 11)
  assert.ok(legend.themed)
  assert.deepEqual(legend.fields, ['35%,  7.00'])
  assert.deepEqual(legend.side, ['East', 'Bay', '日本海沿岸地', '区南部臨海工', '業地帯'])
  assert.deepEqual(legend.clipped, ['East', 'Bay', '日本海沿岸地', '区南部臨海…'])
  const runs = legend.styled
  assert.deepEqual(
    runs.map(([text, fill]) => [text, fill]),
    [
      ['東', '#117744'],
      ['【', '#117744'],
      ['岸】地方', '#cc3300'],
      ['公園', '#cc3300'],
      ['海岸', '#117744'],
      ['北部', '#117744'],
    ],
  )
  const [a, b, c, d, e, f] = runs.map((r) => r[2])
  assert.ok(
    Math.abs(a - b) < 0.001 && Math.abs(b - c) < 0.001 && c < d && d < e && e < f,
    [a, b, c, d, e, f].join(', '),
  )
  const [tickY, categoryX, labelEnd] = legend.crossing
  assert.ok(
    tickY > 250 && categoryX > 500 && Math.abs(labelEnd + 8) < 0.1,
    legend.crossing.join(', '),
  )
  const [start, bottom, refit, wrapped] = legend.corner
  assert.ok(
    Math.abs(start - 500) < 0.5 && bottom < 470 && refit && wrapped,
    legend.corner.join(', '),
  )
  assert.ok(legend.above)
  assert.deepEqual(legend.automatic, [true, true])
  assert.ok(Math.abs(legend.relative - 840 * (0.2 + (1 - 0.275) / 2)) < 0.1)
  assert.ok(Math.abs(Math.floor(legend.plotTop / 4) * 0.75 - 46.35) < 0.75)
  assert.ok(Math.abs(legend.inset - 10) < 0.1)
  assert.ok(Math.abs(flat.x) < 1)
  assert.ok(rotated.x > 20)
  assert.ok(rotated.sides > 500)
  assert.deepEqual(negative, [[255, 255, 255, 255], [0, 255, 0, 255], true])
  assert.ok(reversed.x < -20)
  assert.ok(!reversed.labels.includes('Near') && !reversed.labels.includes('Far'))
  assert.ok(['June', 'Near', 'Far', 'Month', 'Count'].every((s) => rotated.labels.includes(s)))
})

test('worksheet doughnuts anchor manual labels on the ring before shifting their frames', async (t) => {
  const browser = await chromium.launch(
    process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: 'chrome' },
  )
  t.after(() => browser.close())
  const page = await browser.newPage({ offline: true })
  const { outputFiles } = await build({
    entryPoints: ['src/charts/chart.ts'],
    plugins: [generatedDataPlugin()],
    bundle: true,
    format: 'esm',
    write: false,
  })
  const result = await page.evaluate(async (code) => {
    const { drawChart } = await import(
      URL.createObjectURL(new Blob([code], { type: 'text/javascript' }))
    )
    async function render(offset, show = true, title = '') {
      const labels = [1, -1]
        .map(
          (sign, i) => `<dLbl><idx val="${i}"/>
        <layout><manualLayout><x val="${sign * offset}"/><y val="${(sign * offset) / 2}"/></manualLayout></layout>
        <extLst><ext uri="{CE6537A1-D6FC-4f65-9D91-7224C49458BB}"><x:layout>
        <manualLayout><w val=".09"/><h val=".09"/></manualLayout>
        </x:layout></ext></extLst></dLbl>`,
        )
        .join('')
      const chart = new DOMParser().parseFromString(
        `<chartSpace xmlns="http://schemas.openxmlformats.org/drawingml/2006/chart" xmlns:x="http://schemas.microsoft.com/office/drawing/2012/chart">
        <chart>${title}<plotArea><doughnutChart><ser>
        <cat><strLit><pt idx="0"><v>中部地方</v></pt><pt idx="1"><v>東北地方</v></pt></strLit></cat>
        <val><numLit><pt idx="0"><v>1</v></pt><pt idx="1"><v>1</v></pt></numLit></val></ser>
        <dLbls>${labels}<showCatName val="1"/><showPercent val="1"/><showLeaderLines val="${Number(show)}"/>
        <leaderLines><spPr><ln w="25400"><solidFill><srgbClr val="ff00ff"/></solidFill></ln></spPr></leaderLines>
        </dLbls><holeSize val="50"/></doughnutChart></plotArea></chart></chartSpace>`,
        'application/xml',
      ).documentElement
      const el = document.createElement('canvas')
      el.width = 600
      el.height = 300
      const canvas = el.getContext('2d'),
        items = []
      await drawChart(
        { canvas, items, inverse: new DOMMatrix() },
        {},
        chart,
        {},
        600,
        300,
        {},
        undefined,
        'worksheet',
      )
      const pixels = canvas.getImageData(0, 0, 600, 300).data
      const leader = pixels.some(
        (v, i) => i % 4 === 0 && v === 255 && pixels[i + 1] === 0 && pixels[i + 2] === 255,
      )
      return { leader, items: items.map((i) => [i.text, i.x + i.width / 2, i.y + i.height / 2]) }
    }
    const title = `<title><tx><rich><p><r><rPr sz="1600" b="0"><latin typeface="Noto Sans JP"/></rPr><t>季節</t></r></p></rich></tx>
      <layout><manualLayout><xMode val="edge"/><yMode val="edge"/><x val=".3"/><y val=".05"/></manualLayout></layout><overlay val="1"/></title>`
    return [
      await render(0),
      await render(0.2),
      await render(0.2, false),
      await render(0, true, title),
    ]
  }, outputFiles[0].text)
  const [original, moved, hidden, titled] = result
  assert.deepEqual(
    result.map((r) => r.leader),
    [false, true, false, false],
  )
  const [[name, x, y], ...points] = titled.items
  assert.equal(name, '季節')
  assert.ok(Math.abs(x - 180 - 19 / 0.75) < 0.1 && Math.abs(y - 15 - 16.56 / 0.75) < 0.1)
  assert.deepEqual(points, original.items)
  assert.deepEqual(moved.items, hidden.items)
  assert.deepEqual(
    moved.items.map((i) => i[0]),
    ['中部…', '東北…'],
  )
  for (const [i, sign] of [1, -1].entries()) {
    assert.ok(Math.abs(moved.items[i][1] - original.items[i][1] - sign * 120) < 0.01)
    assert.ok(Math.abs(moved.items[i][2] - original.items[i][2] - sign * 30) < 0.01)
  }
})

test('Office hosts paint worksheet labels, live ChartEx plots and packaged previews', async (t) => {
  const browser = await chromium.launch(
    process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: 'chrome' },
  )
  t.after(() => browser.close())
  const page = await browser.newPage({ offline: true })
  const { outputFiles } = await build({
    entryPoints: ['src/index.ts'],
    plugins: [generatedDataPlugin()],
    bundle: true,
    format: 'esm',
    write: false,
  })
  const rel = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships'
  const cx = 'http://schemas.microsoft.com/office/drawing/2014/chartex'
  const ns = `xmlns:r="${rel}" xmlns:plot="${cx}" xmlns:mc="http://schemas.openxmlformats.org/markup-compatibility/2006" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"`
  const extent = 'cx="3048000" cy="1905000"'
  const graphic = `<a:graphic><a:graphicData uri="${cx}"><plot:chart r:id="c"/></a:graphicData></a:graphic>`
  const frame = (tag) =>
    `<${tag}:graphicFrame><${tag}:xfrm><a:ext ${extent}/></${tag}:xfrm>${graphic}</${tag}:graphicFrame>`
  const pic = (tag) =>
    `<${tag}:pic><${tag}:blipFill><a:blip r:embed="img"/></${tag}:blipFill><${tag}:spPr><a:xfrm><a:ext ${extent}/></a:xfrm></${tag}:spPr></${tag}:pic>`
  const alternate = (choice, fallback) =>
    `<mc:AlternateContent><mc:Choice Requires="plot">${choice}</mc:Choice><mc:Fallback>${fallback}</mc:Fallback></mc:AlternateContent>`
  const links = (id, kind, target) =>
    strToU8(
      `<Relationships><Relationship Id="${id}" Type="${rel}/${kind}" Target="${target}"/></Relationships>`,
    )
  const objects = strToU8(`<Relationships>
  <Relationship Id="c" Type="http://schemas.microsoft.com/office/2014/relationships/chartEx" Target="/plot.xml"/>
  <Relationship Id="img" Type="${rel}/image" Target="/green.png"/></Relationships>`)
  const deck = {
    'ppt/presentation.xml': strToU8(
      `<p:presentation xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main" xmlns:r="${rel}"><p:sldIdLst><p:sldId r:id="s"/></p:sldIdLst><p:sldSz ${extent}/></p:presentation>`,
    ),
    'ppt/_rels/presentation.xml.rels': links('s', 'slide', 's.xml'),
    'ppt/s.xml': strToU8(
      `<p:sld xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main" ${ns}><p:cSld><p:spTree>${alternate(frame('p'), pic('p'))}</p:spTree></p:cSld></p:sld>`,
    ),
    'ppt/_rels/s.xml.rels': objects,
  }
  const anchor = (body) =>
    `<xdr:oneCellAnchor><xdr:from><xdr:col>1</xdr:col><xdr:row>2</xdr:row></xdr:from><xdr:ext ${extent}/>${body}<xdr:clientData/></xdr:oneCellAnchor>`
  const book = {
    'xl/workbook.xml': strToU8(
      `<workbook xmlns:r="${rel}"><sheets><sheet name="Bay" r:id="s"/></sheets><definedNames>
      <definedName name="_xlchart.v1.5" hidden="1">Bay!$A$1:$A$2</definedName>
      </definedNames></workbook>`,
    ),
    'xl/_rels/workbook.xml.rels': links('s', 'worksheet', 'sheet.xml'),
    'xl/sheet.xml': strToU8(
      `<worksheet xmlns:r="${rel}"><sheetData><row r="1"><c r="A1"><v>8</v></c></row><row r="2"><c r="A2"><v>4</v></c></row></sheetData><drawing r:id="d"/></worksheet>`,
    ),
    'xl/_rels/sheet.xml.rels': links('d', 'drawing', 'd.xml'),
    'xl/d.xml': strToU8(
      `<xdr:wsDr xmlns:xdr="http://schemas.openxmlformats.org/drawingml/2006/spreadsheetDrawing" ${ns}>${alternate(anchor(frame('xdr')), anchor(pic('xdr')))}</xdr:wsDr>`,
    ),
    'xl/_rels/d.xml.rels': objects,
  }
  const word = {
    'word/document.xml':
      strToU8(`<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing" xmlns:v="urn:schemas-microsoft-com:vml" ${ns}>
   <w:body><w:p><w:r>${alternate(`<w:drawing><wp:inline><wp:extent ${extent}/>${graphic}</wp:inline></w:drawing>`, '<w:pict><v:shape><v:imagedata r:id="img"/></v:shape></w:pict>')}</w:r></w:p></w:body></w:document>`),
    'word/_rels/document.xml.rels': objects,
  }
  const image = Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR42mNQmpkEAAH+AR52+7NiAAAAAElFTkSuQmCC',
    'base64',
  )
  const level = (a) =>
    `<plot:lvl ptCount="${a.length}">${a.map((v, i) => (v == null ? '' : `<plot:pt idx="${i}">${v}</plot:pt>`)).join('')}</plot:lvl>`
  const sample = (files, kind, data, preview = image) => {
    const flow = kind === 'waterfall'
    const tree = kind === 'treemap'
    const funnel = kind === 'funnel'
    const names = flow
      ? ['Start', 'Cost', 'Total']
      : tree
        ? ['East', 'West', 'North', 'South', 'Hill', 'Bay', 'Lake', 'Park']
        : ['East', 'West']
    const labels =
      '<plot:dataLabels><plot:visibility value="1"/><plot:dataLabelHidden idx="1"/></plot:dataLabels>'
    const tag = flow ? 'fmtOvr' : 'dataPt'
    const fills = ['1B5490', 'D43808', '72B52B']
      .map(
        (val, i) =>
          `<plot:${tag} idx="${i}"><plot:spPr><a:solidFill><a:srgbClr val="${val}"/></a:solidFill></plot:spPr></plot:${tag}>`,
      )
      .join('')
    return [
      ...zipSync({
        ...files,
        'plot.xml':
          strToU8(`<plot:chartSpace ${ns} fallbackImg="backup" featureList="mp"><plot:chartData><plot:data id="4">
    <plot:strDim type="cat">${level(names)}</plot:strDim>
    <plot:numDim type="${tree ? 'size' : 'val'}">${data}</plot:numDim></plot:data></plot:chartData>
    <plot:chart><plot:title><plot:tx><plot:txData><plot:v>Harbor</plot:v></plot:txData></plot:tx>${flow ? '<plot:txPr><a:p><a:pPr><a:defRPr/></a:pPr><a:r><a:rPr sz="1350"/></a:r></a:p></plot:txPr>' : ''}<plot:offset left="0.125" top="0"/></plot:title>
     <plot:plotArea><plot:plotAreaRegion><plot:series layoutId="sunburst" hidden="1"/>
     <plot:series layoutId="${kind}">${funnel ? '<plot:tx><plot:txData><plot:v>Trials</plot:v></plot:txData></plot:tx>' : ''}${flow ? '' : fills}${tree ? '<plot:dataLabels/>' : labels}<plot:dataId val="4"/>
       ${flow ? '<plot:layoutPr><plot:subtotals><plot:idx val="2"/></plot:subtotals></plot:layoutPr>' : ''}
     </plot:series></plot:plotAreaRegion>
     ${flow ? '<plot:axis id="1"><plot:valScaling min="0" max="8" majorUnit="2"/><plot:units unit="hundreds"/><plot:tickLabels/></plot:axis>' : ''}
    </plot:plotArea>${funnel ? '<plot:legend pos="b"/>' : ''}</plot:chart>
    ${flow ? '<plot:fmtOvrs>' + fills + '</plot:fmtOvrs>' : ''}</plot:chartSpace>`),
        'green.png': preview,
        ...(files === word
          ? {}
          : {
              '_rels/plot.xml.rels': strToU8(`<Relationships>
 <Relationship Id="backup" Type="${rel}/image" Target="saved.png"/>
 <Relationship Id="style" Type="http://schemas.microsoft.com/office/2011/relationships/chartStyle" Target="style.xml"/>
 </Relationships>`),
              'style.xml': strToU8(
                '<cs:chartStyle xmlns:cs="http://schemas.microsoft.com/office/drawing/2012/chartStyle"><cs:title><cs:defRPr sz="1800"/></cs:title><cs:legend><cs:defRPr sz="1200"/></cs:legend></cs:chartStyle>',
              ),
              'saved.png': image,
            }),
      }),
    ]
  }
  const chart = 'http://schemas.openxmlformats.org/drawingml/2006/chart'
  // An uncached worksheet range supplies the first part of each label.
  // Only the second point moves outside the bar.
  const bars = zipSync({
    ...book,
    'xl/_rels/d.xml.rels': links('c', 'chart', '/plot.xml'),
    'xl/d.xml':
      strToU8(`<xdr:wsDr xmlns:xdr="http://schemas.openxmlformats.org/drawingml/2006/spreadsheetDrawing" ${ns} xmlns:c="${chart}">
      ${anchor(frame('xdr').replace('plot:chart', 'c:chart').replace(cx, chart))}
    </xdr:wsDr>`),
    'plot.xml':
      strToU8(`<chartSpace xmlns="${chart}" xmlns:x="http://schemas.microsoft.com/office/drawing/2012/chart">
      <chart><title><tx><rich><p><r><t>Harbor</t></r></p></rich></tx></title>
      <plotArea><barChart><barDir val="bar"/><varyColors val="0"/><ser>
      <spPr><solidFill><srgbClr val="1B5490"/></solidFill></spPr>
      <dLbls><dLbl><idx val="1"/><dLblPos val="outEnd"/></dLbl><dLblPos val="inEnd"/>
      <showVal val="1"/><extLst><ext><x:showDataLabelsRange val="1"/></ext></extLst></dLbls>
      <val><numLit><pt idx="0"><v>5</v></pt><pt idx="1"><v>5</v></pt></numLit></val>
      <extLst><ext><x:datalabelsRange><x:f>_xlchart.v1.5</x:f></x:datalabelsRange></ext></extLst>
      </ser><axId val="1"/><axId val="2"/></barChart>
      <catAx><axId val="1"/><delete val="1"/></catAx>
      <valAx><axId val="2"/><scaling><max val="10"/><min val="0"/></scaling><delete val="1"/></valAx>
      </plotArea></chart></chartSpace>`),
  })
  const values = level([6, -2, 4])
  const cases = [
    [...bars],
    sample(deck, 'waterfall', values),
    sample(book, 'funnel', '<plot:f>_xlchart.v1.5</plot:f>'),
    sample(word, 'treemap', level([25, 19, 12, 10, 8, 7, 6, 5])),
    sample(word, 'sunburst', level([1, 2])),
    sample(deck, 'waterfall', level([6, null, 4]), image.subarray(0, 20)),
  ]
  const [sheet, flow, funnel, tree, ...saved] = await page.evaluate(
    async ({ module, cases }) => {
      const url = URL.createObjectURL(new Blob([module], { type: 'text/javascript' }))
      const { openDocument } = await import(url)
      URL.revokeObjectURL(url)
      const result = []
      for (const bytes of cases) {
        const doc = await openDocument(new Uint8Array(bytes), { bundledFonts: false })
        const canvas = document.createElement('canvas')
        const picture = doc.kind === 'xlsx' ? doc.sheets[0].pictures[0] : undefined
        const { width, height } = picture ?? doc.pageSize(0)
        canvas.width = width
        canvas.height = height
        if (picture) await picture.render(canvas)
        const items = picture ? picture.textItems : await doc.renderPage(0, canvas)
        const pixels = canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height).data
        const colors = [0x1b5490, 0xd43808, 0x72b52b, 0x229962]
        const boxes = colors.map(() => ({ top: height, left: width, bottom: 0, right: 0, area: 0 }))
        for (let i = 0; i < pixels.length; i += 4) {
          const k = colors.indexOf((pixels[i] << 16) | (pixels[i + 1] << 8) | pixels[i + 2])
          if (k < 0) continue
          const x = (i / 4) % canvas.width,
            y = Math.floor(i / 4 / canvas.width)
          const box = boxes[k]
          box.left = Math.min(box.left, x)
          box.right = Math.max(box.right, x)
          box.top = Math.min(box.top, y)
          box.bottom = Math.max(box.bottom, y)
          box.area++
        }
        result.push({
          boxes,
          labels: items.map(({ x, width }) => [x, x + width]),
          text: items.map((i) => i.text),
          heading: items.find((i) => i.text === 'Harbor')?.height,
          legend: items.find((i) => i.text === 'Trials'),
        })
        doc.dispose?.()
      }
      return result
    },
    { module: outputFiles[0].text, cases },
  )
  assert.deepEqual(sheet.text, ['Harbor', '8, 5', '4, 5'])
  assert.equal(sheet.heading, 24)
  const [{ left, right }] = sheet.boxes
  assert.ok(Math.abs(left * 0.75 - 11) < 1)
  assert.ok(sheet.labels[1][1] < right && sheet.labels[2][0] > right)
  for (const { text, boxes } of [flow, funnel, tree]) {
    assert.ok(text.includes('Harbor'))
    assert.equal(boxes[3].area, 0)
    assert.ok(boxes[0].area > 500 && boxes[1].area > 500)
  }
  assert.ok(flow.text.includes('6') && !flow.text.includes('-2'))
  assert.ok(flow.text.includes('0.08'))
  assert.equal(flow.heading, 18)
  assert.equal(funnel.heading, 24)
  const [start, cost, total] = flow.boxes
  assert.ok(Math.abs(start.top - cost.top) <= 1 && Math.abs(start.bottom - total.bottom) <= 1)
  assert.ok(Math.abs(total.top - cost.bottom) <= 2)
  const [wide, narrow] = funnel.boxes
  assert.equal(funnel.legend.height, 16)
  const gap = funnel.legend.y - narrow.bottom
  assert.ok(gap > 0 && gap < 1.5 * funnel.legend.height)
  assert.ok(funnel.text.includes('8') && wide.top < narrow.top)
  assert.ok(Math.abs(wide.left + wide.right - narrow.left - narrow.right) <= 2)
  assert.ok(Math.abs(wide.right - wide.left - 2 * (narrow.right - narrow.left)) < 4)
  assert.ok(tree.text.includes('East') && tree.text.includes('West'))
  // The two largest leaves take a full column each. The next pair share one.
  const [east, west, north] = tree.boxes
  assert.ok(Math.abs(east.area / west.area - 25 / 19) < 0.1)
  assert.ok(Math.abs(east.bottom - west.bottom) <= 1 && north.bottom < west.bottom)
  for (const { boxes, text } of saved) {
    assert.deepEqual(text, [])
    assert.ok(boxes[3].area > 50000)
  }
})
