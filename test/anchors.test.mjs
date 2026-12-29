import assert from 'node:assert/strict'
import test from 'node:test'
import { build } from 'esbuild'
import { chromium } from 'playwright-core'
import { zipSync, strToU8 } from 'fflate'
import { generatedDataPlugin } from '../scripts/generated.mjs'
import { legacyWorkbook } from './workbook.mjs'

const r = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships'
const main = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main'
const a = 'http://schemas.openxmlformats.org/drawingml/2006/main'
const xdr = 'http://schemas.openxmlformats.org/drawingml/2006/spreadsheetDrawing'
const c = 'http://schemas.openxmlformats.org/drawingml/2006/chart'

const rels = (...entries) =>
  '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
  entries
    .map(([id, type, path]) => `<Relationship Id="${id}" Type="${r}/${type}" Target="${path}"/>`)
    .join('') +
  '</Relationships>'

function workbook(png, overlong = false) {
  const marker = (name, col, row, x, y) =>
    `<xdr:${name}><xdr:col>${col}</xdr:col><xdr:colOff>${x * 9525}</xdr:colOff>
       <xdr:row>${row}</xdr:row><xdr:rowOff>${y * 9525}</xdr:rowOff></xdr:${name}>`
  const picture = (id) => `<xdr:pic><xdr:nvPicPr><xdr:cNvPr id="${id}" name="Tile ${id}">
    <a:hlinkClick r:id="jump"/></xdr:cNvPr><xdr:cNvPicPr/></xdr:nvPicPr>
    <xdr:blipFill><a:blip r:embed="tile"/></xdr:blipFill><xdr:spPr/></xdr:pic>`
  const chart =
    '<xdr:graphicFrame><a:graphic><a:graphicData><c:chart r:id="plot"/></a:graphicData></a:graphic></xdr:graphicFrame>'
  const anchor = (part, mode) =>
    `<xdr:twoCellAnchor${mode ? ' editAs="' + mode + '"' : ''}>
      ${marker('from', 2, 3, overlong ? 160 : 6, overlong ? 120 : 5)}${marker('to', 7, 12, overlong ? 240 : 3, overlong ? 200 : 4)}${part}<xdr:clientData/></xdr:twoCellAnchor>`
  const shape = (
    preset,
    w,
    h,
    tag = 'sp',
    turn = 0,
  ) => `<xdr:oneCellAnchor>${marker('from', 1, 1, 4, 5)}
    <xdr:ext cx="${w * 9525}" cy="${h * 9525}"/><xdr:${tag}><xdr:spPr>
    <a:xfrm rot="${turn * 60000}"/>
    <a:prstGeom prst="${preset}"/><a:ln w="12700"><a:solidFill><a:srgbClr val="000000"/></a:solidFill></a:ln>
    </xdr:spPr></xdr:${tag}><xdr:clientData/></xdr:oneCellAnchor>`
  // The first shape follows both corners. The others have 160×80 px anchors.
  const turned = (part) => `<xdr:oneCellAnchor>${marker('from', 1, 1, 4, 5)}
    <xdr:ext cx="1524000" cy="762000"/>${part}<xdr:clientData/></xdr:oneCellAnchor>`
  const rect = (transform, body = '') => `<xdr:sp><xdr:spPr>${transform}
    <a:prstGeom prst="rect"/><a:solidFill><a:srgbClr val="123456"/></a:solidFill>
    </xdr:spPr>${body}</xdr:sp>`
  const label = (props = '') => `<xdr:txBody><a:bodyPr anchor="t" ${props}/><a:p>
    <a:pPr algn="l"/><a:r><a:rPr sz="1200"><a:latin typeface="Arial"/></a:rPr>
    <a:t>Sky</a:t></a:r></a:p></xdr:txBody>`
  const rotations = overlong
    ? [
        turned(`<xdr:grpSp><xdr:grpSpPr><a:xfrm flipH="1"><a:chOff x="0" y="0"/>
      <a:chExt cx="2" cy="1"/></a:xfrm></xdr:grpSpPr>
      <xdr:cxnSp><xdr:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="2" cy="0"/></a:xfrm>
      <a:prstGeom prst="line"/><a:ln w="19050"><a:headEnd type="diamond" len="lg"/>
      <a:tailEnd type="arrow"/></a:ln></xdr:spPr></xdr:cxnSp></xdr:grpSp>`),
        turned(rect('<a:xfrm flipH="1"/>', label())),
        turned(rect('<a:xfrm flipV="1"/>', label())),
        turned(rect('<a:xfrm flipH="1" rot="5400000"/>', label('upright="1"'))),
        turned(`<xdr:grpSp><xdr:grpSpPr><a:xfrm flipH="1"><a:chOff x="0" y="0"/>
      <a:chExt cx="4" cy="2"/></a:xfrm></xdr:grpSpPr>
      ${rect('<a:xfrm><a:off x="0" y="0"/><a:ext cx="2" cy="2"/></a:xfrm>', label())}</xdr:grpSp>`),
        anchor(`<xdr:sp><xdr:spPr><a:xfrm rot="16200000" flipH="1"/>
      <a:prstGeom prst="bentConnector2"/><a:ln><a:solidFill>
      <a:srgbClr val="000000"/></a:solidFill><a:tailEnd type="arrow"/></a:ln></xdr:spPr>
      <xdr:style><a:lnRef idx="2"/></xdr:style></xdr:sp>`),
        turned(
          rect(
            '<a:xfrm rot="5400000"/>',
            `<xdr:txBody><a:bodyPr anchor="ctr"/><a:p><a:r>
      <a:rPr sz="1200"><a:latin typeface="Arial"/></a:rPr><a:t>North East South</a:t></a:r></a:p></xdr:txBody>`,
          ),
        ),
        turned(`<xdr:grpSp><xdr:grpSpPr><a:xfrm rot="5400000"><a:chOff x="0" y="0"/>
      <a:chExt cx="2" cy="4"/></a:xfrm></xdr:grpSpPr>
      ${rect('<a:xfrm rot="5400000"><a:off x="-1" y="1"/><a:ext cx="4" cy="2"/></a:xfrm>')}</xdr:grpSp>`),
        turned(rect('<a:xfrm rot="1800000"/>')),
      ].join('')
    : ''
  const parts = {
    'xl/workbook.xml': `<workbook xmlns="${main}" xmlns:r="${r}"><sheets><sheet name="Garden" sheetId="1" r:id="s"/></sheets></workbook>`,
    'xl/_rels/workbook.xml.rels': rels(
      ['s', 'worksheet', 'worksheets/sheet1.xml'],
      ['st', 'styles', 'styles.xml'],
      ['th', 'theme', 'theme/theme1.xml'],
    ),
    'xl/theme/theme1.xml': `<a:theme xmlns:a="${a}"><a:themeElements><a:fmtScheme>
      <a:lnStyleLst><a:ln w="6350"/><a:ln w="12700"/></a:lnStyleLst>
      </a:fmtScheme></a:themeElements></a:theme>`,
    'xl/styles.xml': `<styleSheet xmlns="${main}"><fonts><font><name val="Calibri"/><sz val="11"/></font></fonts>
      <cellXfs><xf/><xf><alignment wrapText="1"/></xf></cellXfs></styleSheet>`,
    'xl/worksheets/sheet1.xml': `<worksheet xmlns="${main}" xmlns:r="${r}">
      <sheetFormatPr defaultRowHeight="15" customHeight="1"/>
      <sheetData>
      <row r="17" ht="30"><c r="A17" s="1" t="str"><v>fit</v></c></row>
      <row r="18" ht="30"><c r="A18" s="1" t="str"><v>fit</v></c><c r="B18" s="1" t="str"><v>☃</v></c></row>
      <row r="19" ht="30"><c r="A19" s="1" t="str"><v>fit</v></c><c r="B19" s="1" t="str"><v>☃☃</v></c></row>
      <row r="20" ht="30"><c r="A20" s="1" t="str"><v>fit</v></c><c r="B20" s="1" t="str"><f>""</f><v/></c></row>
      <row r="21" ht="30"><c r="A21" s="1" t="str"><v>    &#x3000;</v></c></row>
      <row r="22" ht="30"><c r="A22" s="1" t="str"><v>fit</v></c><c r="B22" s="1" t="str"><f>""</f></c></row>
      <row r="25"><c r="K25"><v>1</v></c></row></sheetData><drawing r:id="d"/></worksheet>`,
    'xl/worksheets/_rels/sheet1.xml.rels': rels(['d', 'drawing', '../drawings/drawing1.xml']),
    'xl/drawings/drawing1.xml': `<xdr:wsDr xmlns:xdr="${xdr}" xmlns:a="${a}" xmlns:r="${r}" xmlns:c="${c}">
      ${anchor(picture(1))}${anchor(picture(2), 'twoCell')}${anchor(picture(3), 'oneCell')}
      ${anchor(picture(4), 'absolute')}${anchor(chart)}
      ${shape('line', 48, 0)}${shape('lineInv', 0, 48)}${shape('rect', 48, 0)}${shape('line', 0, 0)}
      ${shape('bentConnector2', 48, 0, 'sp', 270)}${shape('straightConnector1', 0, 48, 'cxnSp', 90)}${rotations}</xdr:wsDr>`,
    'xl/drawings/_rels/drawing1.xml.rels': rels(
      ['tile', 'image', '../media/tile.png'],
      ['plot', 'chart', '../charts/chart1.xml'],
      ['jump', 'hyperlink', '#Garden!K25'],
    ),
    'xl/charts/chart1.xml': `<c:chartSpace xmlns:c="${c}"><c:chart><c:title><c:tx><c:v>Orchard</c:v></c:tx></c:title>
    <c:plotArea><c:barChart><c:barDir val="col"/><c:ser>
    <c:cat><c:strLit><c:pt idx="0"><c:v>Apples</c:v></c:pt></c:strLit></c:cat>
    <c:val><c:numLit><c:pt idx="0"><c:v>6</c:v></c:pt></c:numLit></c:val></c:ser>
    <c:axId val="1"/><c:axId val="2"/></c:barChart><c:catAx><c:axId val="1"/></c:catAx>
    <c:valAx><c:axId val="2"/></c:valAx></c:plotArea></c:chart></c:chartSpace>`,
  }
  const raw = Object.fromEntries(Object.entries(parts).map(([path, data]) => [path, strToU8(data)]))
  raw['xl/media/tile.png'] = Buffer.from(png, 'base64')
  return zipSync(raw)
}

function legacy() {
  // Insert MSODRAWING before the worksheet EOF in the minimal BIFF stream.
  const file = legacyWorkbook()
  const binary = (...words) => {
    const buf = Buffer.alloc(words.length * 2)
    words.forEach((v, i) => buf.writeUInt16LE(v, 2 * i))
    return buf
  }
  const art = (type, data, version = 15) =>
    Buffer.concat([binary(version, type, data.length, 0), data])
  const shapes = [0, 2, 3].map((mode) =>
    art(
      0xf004,
      Buffer.concat([
        art(0xf00a, binary(33, 0, 0, 0), 18),
        art(0xf010, binary(mode, 2, 512, 3, 64, 7, 256, 12, 192), 0),
      ]),
    ),
  )
  const data = art(0xf002, art(0xf003, Buffer.concat(shapes)))
  Buffer.concat([binary(0xec, data.length), data, binary(0xa, 0)]).copy(file, 1536 + 77)
  return file
}

async function drawingPage(t) {
  const browser = await chromium.launch(
    process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: 'chrome' },
  )
  t.after(() => browser.close())
  const page = await browser.newPage({ offline: true })
  const { outputFiles } = await build({
    stdin: {
      contents:
        "export {openDocument} from './src/index.ts';export {sheetReader} from './src/viewer/sheets/grid.ts';export {sheetLayout} from './src/viewer/sheets/layout.ts'",
      resolveDir: process.cwd(),
    },
    bundle: true,
    format: 'esm',
    write: false,
    plugins: [generatedDataPlugin()],
  })
  return { page, outputFiles }
}

test('resizing rows and columns respects drawing anchors and reflows chart labels', async (t) => {
  const { page, outputFiles } = await drawingPage(t)
  const png = await page.evaluate(() => {
    const tile = document.createElement('canvas')
    tile.width = tile.height = 1
    tile.getContext('2d').fillRect(0, 0, 1, 1)
    return tile.toDataURL().split(',')[1]
  })
  const result = await page.evaluate(
    async ({ module, xlsx, xls, overlong }) => {
      const url = URL.createObjectURL(new Blob([module], { type: 'text/javascript' }))
      const { openDocument, sheetReader, sheetLayout } = await import(url)
      URL.revokeObjectURL(url)
      const open = (bytes) => openDocument(new Uint8Array(bytes), { bundledFonts: false })
      const doc = await open(xlsx)
      const sheet = doc.sheets[0]
      document.body.innerHTML =
        '<div id="cell-bar"><div id="cell-value"></div><button id="jump"></button><button id="restore"></button><span id="address"></span><span id="date-note"></span></div><main style="overflow:auto;width:610px;height:320px"></main><nav></nav>'
      const stage = document.querySelector('main')
      const reader = sheetReader(doc, stage, document.querySelector('nav'), () => {})
      const boxes = () =>
        Array.from(stage.querySelectorAll('canvas'), ({ style }) =>
          [style.left, style.top, style.width, style.height].map((x) => parseFloat(x)),
        )
      const resize = (axis, index, key) =>
        stage
          .querySelector('.divider-handle.' + axis + '[data-index="' + index + '"]')
          .dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true }))
      const before = boxes()
      // Resize one preceding cell and one inside each drawing.
      for (const i of [0, 4]) {
        resize('column', i, 'ArrowRight')
        resize('row', i, 'ArrowDown')
      }
      const after = boxes()
      const [hit] = await reader.search(/Orchard/, new AbortController().signal)
      reader.focus(hit)
      const focus = stage.querySelector('canvas.hit')?.style.width
      stage.querySelector('canvas[role="link"]').click()
      const address = document.querySelector('#address').textContent
      reader.go(0)
      document.querySelector('#restore').click()
      const restored = boxes()
      reader.destroy()

      // A second view must recenter the title independently without stretching it.
      const layout = sheetLayout()
      const item = sheet.pictures[4]
      const title = async (pic) => {
        const canvas = document.createElement('canvas')
        canvas.width = pic.width
        canvas.height = pic.height
        await pic.render(canvas)
        const { x, width, height } = pic.textItems.find((i) => i.text === 'Orchard')
        return [x, width, height]
      }
      const initial = await title(item)
      layout.resize(sheet, 'column', 4, sheet.columnWidth(4) + 48)
      const { pictures = sheet.pictures } = layout.sizes(sheet)
      const projected = await title(pictures[4])
      const original = item.textItems.find((i) => i.text === 'Orchard').x

      const legacy = (await open(xls)).sheets[0]
      const positions = () => {
        const { cols, rows, pictures = legacy.pictures } = layout.sizes(legacy)
        return pictures.map((p) => [cols[p.col] + p.x, rows[p.row] + p.y, p.width, p.height])
      }
      // Sample ink near both ends. A padded canvas must not tilt the line.
      const strokes = []
      for (const p of sheet.pictures.slice(5)) {
        const canvas = document.createElement('canvas')
        canvas.width = 4 * p.width
        canvas.height = 4 * p.height
        await p.render(canvas)
        const c = canvas.getContext('2d')
        const ink = (x, y) => c.getImageData(x * 4, y * 4, 1, 1).data[3]
        strokes.push([p.x, p.y, p.width, p.height, ink(1, 1), ink(p.width - 1, p.height - 1)])
      }
      // Resolve both corners against the current grid before editAs.
      const clipped = await open(overlong)
      const grid = clipped.sheets[0]
      const edges = grid.pictures.slice(0, 4).map((p) => [p.x, p.y, p.width, p.height])
      const w = grid.columnWidth(2),
        h = grid.rowHeight(3)
      const [bend, label, group, diagonal] = grid.pictures.slice(-4)
      const sample = async (p, points) => {
        const canvas = document.createElement('canvas')
        canvas.width = Math.round(p.width * 4)
        canvas.height = Math.round(p.height * 4)
        await p.render(canvas)
        const c = canvas.getContext('2d')
        const ink = (x, y) => c.getImageData(x, y, 1, 1).data[3]
        if (points)
          return points.map(([x, y]) =>
            ink(((x - p.x) * canvas.width) / p.width, ((y - p.y) * canvas.height) / p.height),
          )
        return [ink(0, canvas.height / 2), ink(canvas.width / 2, canvas.height - 1)]
      }
      const arrow = (p, growth) => {
        const end = 6 * w + growth,
          base = 10 * h
        return sample(p, [
          [w - 0.375, 5 * h],
          [w + 0.375, 5 * h],
          [3 * w, base - 0.375],
          [3 * w, base + 0.375],
          [end - 8, base - 4],
          [end - 8, base + 4],
        ])
      }
      const grouped = await sample(grid.pictures.at(-9), [
        [13, 1],
        [13, 9],
        [169, 5],
      ])
      const corner = await arrow(bend, 0)
      layout.resize(grid, 'column', 4, grid.columnWidth(4) + 48)
      const resized = layout.sizes(grid).pictures.at(-4)
      const wider = await arrow(resized, 48)
      await sample(label)
      const labels = []
      for (const picture of grid.pictures.slice(-8, -4)) {
        const canvas = document.createElement('canvas')
        canvas.width = picture.width * 3
        canvas.height = picture.height * 2
        const c = canvas.getContext('2d')
        const fill = c.fillText.bind(c)
        let axis
        c.fillText = (...args) => {
          const { a, b, c: skew, d } = c.getTransform()
          axis = [Math.sign(a), Math.sign(a * d - b * skew)]
          fill(...args)
        }
        await picture.render(canvas)
        const { x, y } = picture.textItems[0]
        labels.push([axis, x > 80, y > 40])
      }
      const turns = {
        labels,
        grouped,
        corner,
        wider,
        growth: resized.width - bend.width,
        group: await sample(group),
        lines: label.textItems.map((run) => run.text.trim()),
        diagonal: [diagonal.x, diagonal.y, diagonal.width, diagonal.height],
      }
      clipped.dispose()
      const prior = positions()
      // BIFF offsets in the first and last cell are fractions of their size.
      for (const [col, row, size] of [
        [0, 0, 8],
        [2, 3, 16],
        [7, 12, 32],
      ]) {
        layout.resize(legacy, 'column', col, legacy.columnWidth(col) + size)
        layout.resize(legacy, 'row', row, legacy.rowHeight(row) + size)
      }
      return {
        single: Array.from({ length: 6 }, (_, i) => sheet.rowHeight(i + 16)),
        strokes,
        edges,
        w,
        h,
        before,
        after,
        restored,
        address,
        focus,
        initial,
        projected,
        turns,
        original,
        prior,
        legacy: positions(),
      }
    },
    {
      module: outputFiles[0].text,
      xlsx: [...workbook(png)],
      overlong: [...workbook(png, true)],
      xls: [...legacy()],
    },
  )
  const delta = (a, b) => a.map((box, i) => box.map((value, j) => b[i][j] - value))
  const both = [8, 8, 8, 8],
    fixed = [0, 0, 0, 0]
  // A drawing only guards an old single-line height when some wrapped
  // labels can break and rely on browser advances.
  // Empty caches and spaces have a known pitch. Uncached formulas do not.
  assert.deepEqual(result.single, [19, 19, 40, 19, 19, 40])
  assert.deepEqual(result.strokes, [
    [4, 4, 48, 2, 255, 255],
    [3, 5, 2, 48, 255, 255],
    [4, 4, 48, 2, 255, 255],
    [3, 5, 2, 48, 255, 255],
  ])
  assert.deepEqual(
    result.edges,
    Array.from({ length: 4 }, () => [result.w, result.h, 5 * result.w, 9 * result.h]),
  )
  const { corner, wider, growth, group, lines, diagonal } = result.turns
  // Check the two sides of each shaft and both open wings in sheet
  // coordinates before and after widening the two-cell anchor.
  for (const samples of [corner, wider, result.turns.grouped])
    assert.ok(
      samples.every((a) => a > 128),
      String(samples),
    )
  assert.deepEqual(group, [255, 255])
  assert.equal(growth, 48)
  assert.deepEqual(lines, ['North', 'East', 'South'])
  // Keep the flipped group's child on the right. Glyphs stay readable,
  // with a half turn for the vertical flip and no turn for upright.
  assert.deepEqual(result.turns.labels, [
    [[1, 1], false, false],
    [[-1, 1], true, true],
    [[1, 1], false, false],
    [[1, 1], true, false],
  ])
  const [x, y, width, height] = diagonal
  assert.ok(Math.abs(width - (80 * Math.sqrt(3) + 40)) < 1e-6)
  assert.ok(Math.abs(height - (40 * Math.sqrt(3) + 80)) < 1e-6)
  assert.ok(Math.abs(x + width / 2 - 84) < 1e-6 && Math.abs(y + height / 2 - 45) < 1e-6)
  const moved = [8, 8, 0, 0]
  const changes = [both, both, moved, fixed, both, moved, moved, moved, moved]
  assert.deepEqual(delta(result.before, result.after), changes)
  assert.equal(result.focus, result.after[4][2] + 'px')
  assert.equal(result.address, 'K25')
  assert.deepEqual(result.restored, result.before)
  assert.deepEqual(result.projected.slice(1), result.initial.slice(1))
  assert.ok(Math.abs(result.projected[0] - result.initial[0] - 24) < 0.01)
  assert.equal(result.original, result.initial[0])
  assert.deepEqual(delta(result.prior, result.legacy), [[16, 12, 16, 36], [8, 8, 0, 0], fixed])
})

test('worksheet checkboxes use one read-only drawing per visible anchor', async (t) => {
  const { page, outputFiles } = await drawingPage(t)
  const x14 = 'http://schemas.microsoft.com/office/spreadsheetml/2009/9/main'
  const choice = (ns, part) =>
    `<mc:AlternateContent xmlns:mc="http://schemas.openxmlformats.org/markup-compatibility/2006"><mc:Choice Requires="${ns}">${part}</mc:Choice><mc:Fallback>${part}</mc:Fallback></mc:AlternateContent>`
  const control = (id, state) =>
    choice('x14', `<control shapeId="${id}" r:id="${state}"><controlPr defaultSize="1"/></control>`)
  const shape = (
    id,
    label,
    y = 0,
  ) => `<xdr:sp macro="Ignore"><xdr:nvSpPr><xdr:cNvPr id="${id}" hidden="1">
  <a:extLst><a:ext><a14:compatExt spid="_x0000_s${id}"/></a:ext></a:extLst></xdr:cNvPr></xdr:nvSpPr>
  <xdr:spPr><a:xfrm><a:off x="0" y="${y}"/><a:ext cx="140" cy="30"/></a:xfrm><a:prstGeom prst="rect"/><a:noFill/></xdr:spPr>
  <xdr:txBody><a:bodyPr lIns="36576" rIns="0" tIns="50292" bIns="50292" anchor="ctr" upright="1"/><a:p>
  <a:r><a:rPr sz="800"><a:latin typeface="Segoe UI"/></a:rPr><a:t>${label}</a:t></a:r></a:p></xdr:txBody></xdr:sp>`
  const single = choice(
    'a14',
    `<xdr:twoCellAnchor><xdr:from/><xdr:to><xdr:col>2</xdr:col><xdr:row>2</xdr:row></xdr:to>${shape(1, 'First')}</xdr:twoCellAnchor>`,
  )
  // The caption wraps at the anchor width before shifting right past the mark.
  const narrow = choice(
    'a14',
    `<xdr:oneCellAnchor><xdr:from><xdr:row>7</xdr:row></xdr:from>
  <xdr:ext cx="152400" cy="257175"/>${shape(6, 'Selection')}</xdr:oneCellAnchor>`,
  )
  const group = choice(
    'a14',
    `<xdr:oneCellAnchor><xdr:from><xdr:row>3</xdr:row></xdr:from>
  <xdr:ext cx="1333500" cy="571500"/><xdr:grpSp><xdr:grpSpPr><a:xfrm>
  <a:chOff x="0" y="0"/><a:chExt cx="140" cy="60"/></a:xfrm></xdr:grpSpPr>
  ${shape(2, '')}${shape(3, 'Third</a:t></a:r><a:br/><a:r><a:rPr sz="800"/><a:t>Clipped', 30)}${shape(4, 'Hidden')}${shape(5, 'Unrelated')}</xdr:grpSp></xdr:oneCellAnchor>`,
  )
  const workbook = {
    'xl/workbook.xml': `<workbook xmlns:r="${r}"><sheets><sheet name="Tasks" r:id="s"/></sheets></workbook>`,
    'xl/_rels/workbook.xml.rels': rels(['s', 'worksheet', 'worksheets/tasks.xml']),
    'xl/worksheets/tasks.xml': `<worksheet xmlns:r="${r}" xmlns:x14="${x14}"><sheetData/>
   <drawing r:id="d"/><legacyDrawing r:id="v"/>
   ${choice('x14', '<controls>' + control(1, 'off') + control(2, 'on') + control(3, 'mix') + control(4, 'off') + control(5, 'other') + control(6, 'off') + '</controls>')}</worksheet>`,
    'xl/worksheets/_rels/tasks.xml.rels': rels(
      ['d', 'drawing', '../drawing.xml'],
      ['v', 'vmlDrawing', '../drawing.vml'],
      ['off', 'ctrlProp', '../off.xml'],
      ['on', 'ctrlProp', '../on.xml'],
      ['mix', 'ctrlProp', '../mix.xml'],
      ['other', 'control', '../on.xml'],
    ),
    'xl/on.xml': `<formControlPr xmlns="${x14}" objectType="CheckBox" checked="Checked" fmlaLink="A1"/>`,
    'xl/off.xml': `<formControlPr xmlns="${x14}" objectType="CheckBox" noThreeD="1"/>`,
    'xl/mix.xml': `<formControlPr xmlns="${x14}" objectType="CheckBox" checked="Mixed"/>`,
    'xl/drawing.vml': `<xml xmlns:o="urn:schemas-microsoft-com:office:office"><shape id="Old" o:spid="_x0000_s4" style="position:absolute;visibility:hidden"><ClientData ObjectType="Checkbox"/></shape></xml>`,
    'xl/drawing.xml': `<xdr:wsDr xmlns:xdr="${xdr}" xmlns:a="${a}" xmlns:a14="http://schemas.microsoft.com/office/drawing/2010/main">${single}${single}${group}${narrow}</xdr:wsDr>`,
  }
  const bytes = zipSync(
    Object.fromEntries(Object.entries(workbook).map(([path, xml]) => [path, strToU8(xml)])),
  )
  const controls = await page.evaluate(
    async ({ module, bytes }) => {
      const url = URL.createObjectURL(new Blob([module], { type: 'text/javascript' }))
      const { openDocument, sheetLayout } = await import(url)
      URL.revokeObjectURL(url)
      const doc = await openDocument(new Uint8Array(bytes), { bundledFonts: false })
      const sheet = doc.sheets[0]
      const layout = sheetLayout()
      layout.resize(sheet, 'column', 0, sheet.columnWidth(0) + 36)
      const views = layout.sizes(sheet).pictures
      const output = []
      for (const [i, pic] of views.entries()) {
        const canvas = document.createElement('canvas')
        canvas.width = pic.width * 4
        canvas.height = pic.height * 4
        await pic.render(canvas)
        const c = canvas.getContext('2d')
        const mark = (center) => {
          const y = center * 4
          const inside = c.getImageData(17, y - 5, 12, 10).data.filter((_, i) => i % 4 === 0)
          return [c.getImageData(11, y, 1, 1).data[3], Math.min(...inside), Math.max(...inside)]
        }
        output.push([
          pic.width - sheet.pictures[i].width,
          pic.textItems.map((t) => t.text),
          i === 1 ? [mark(15), mark(45)] : [mark(pic.height / 2)],
        ])
      }
      doc.dispose()
      return output
    },
    { module: outputFiles[0].text, bytes: [...bytes] },
  )
  assert.deepEqual(controls, [
    [36, ['First'], [[255, 255, 255]]],
    [
      0,
      ['Third'],
      [
        [255, 0, 255],
        [255, 128, 128],
      ],
    ],
    [0, ['Se'], [[255, 255, 255]]],
  ])
})
