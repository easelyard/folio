import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import test from 'node:test'
import { strToU8, zipSync } from 'fflate'
import { chromium } from 'playwright-core'

test('persisted diagrams honor label kerning thresholds and cast one shadow per shape', async (t) => {
  const rel = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships'
  const ns = 'http://schemas.openxmlformats.org/presentationml/2006/main'
  const a = 'http://schemas.openxmlformats.org/drawingml/2006/main'
  const d = 'http://schemas.openxmlformats.org/drawingml/2006/diagram'
  const dsp = 'http://schemas.microsoft.com/office/drawing/2008/diagram'
  const link = (type, target) =>
    strToU8(`<Relationships>
   <Relationship Id="a" Type="${type}" Target="${target}"/></Relationships>`)
  // At 10.5 pt the pair adjustments let both words fit within 70 pt.
  const label = (x, vert, props, text = 'AVATAR AVATAR', width = 70, y = 0) => `<dsp:sp><dsp:spPr>
   <a:xfrm><a:off x="${x * 12700}" y="${y * 12700}"/><a:ext cx="${width * 12700}" cy="${Math.min(70, 100 - y) * 12700}"/></a:xfrm>
   <a:prstGeom prst="rect"/></dsp:spPr><dsp:txBody>
   <a:bodyPr vert="${vert}" wrap="square" lIns="0" tIns="0" rIns="0" bIns="0"/>
   <a:p><a:pPr><a:defRPr kern="1200"/></a:pPr>
   <a:r><a:rPr sz="1050" ${props}><a:latin typeface="Calibri"/></a:rPr><a:t>${text}</a:t></a:r>
   </a:p></dsp:txBody></dsp:sp>`
  const data = zipSync({
    'ppt/presentation.xml': strToU8(`<p:presentation xmlns:p="${ns}" xmlns:r="${rel}">
      <p:sldIdLst><p:sldId id="256" r:id="a"/></p:sldIdLst>
      <p:sldSz cx="4064000" cy="1270000"/></p:presentation>`),
    'ppt/_rels/presentation.xml.rels': link(rel + '/slide', 'slide.xml'),
    'ppt/slide.xml':
      strToU8(`<p:sld xmlns:p="${ns}" xmlns:a="${a}" xmlns:r="${rel}" xmlns:dgm="${d}">
      <p:cSld><p:spTree><p:graphicFrame><p:xfrm><a:ext cx="4064000" cy="1270000"/></p:xfrm>
      <a:graphic><a:graphicData uri="${d}"><dgm:relIds r:dm="a"/></a:graphicData></a:graphic>
      </p:graphicFrame></p:spTree></p:cSld></p:sld>`),
    'ppt/_rels/slide.xml.rels': link(rel + '/diagramData', 'data.xml'),
    'ppt/data.xml': strToU8(`<dgm:dataModel xmlns:dgm="${d}"/>`),
    'ppt/_rels/data.xml.rels': link(
      'http://schemas.microsoft.com/office/2007/relationships/diagramDrawing',
      'drawing.xml',
    ),
    'ppt/drawing.xml': strToU8(`<dsp:drawing xmlns:dsp="${dsp}" xmlns:a="${a}"><dsp:spTree>
      ${label(0, 'vert270', 'kern="1200"')}${label(80, 'vert270', 'kern="1050"')}
      ${label(160, 'horz', '')}${label(240, 'horz', 'kern="1050"')}
      ${label(0, 'horz', 'kern="1050"', 'K- K- K- K-', 41.4, 70)}
      ${label(80, 'horz', '', '88888 88888', 55.57, 70)}
      <dsp:sp><dsp:spPr><a:xfrm><a:off x="2222500" y="965200"/><a:ext cx="1016000" cy="127000"/></a:xfrm>
      <a:prstGeom prst="roundRect"/><a:solidFill><a:srgbClr val="3975AB"/></a:solidFill>
      <a:ln w="50800"><a:solidFill><a:srgbClr val="FFFFFF"/></a:solidFill></a:ln>
      <a:effectLst><a:outerShdw dist="76200" dir="5400000"><a:srgbClr val="000000"><a:alpha val="50000"/></a:srgbClr>
      </a:outerShdw></a:effectLst></dsp:spPr></dsp:sp>
      </dsp:spTree></dsp:drawing>`),
  })
  const browser = await chromium.launch(
    process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: 'chrome' },
  )
  t.after(() => browser.close())
  const page = await browser.newPage({ offline: true })
  const code = await readFile(new URL('../dist/index.js', import.meta.url), 'utf8')
  const { lines, shadow } = await page.evaluate(
    async ({ code, bytes }) => {
      const url = URL.createObjectURL(new Blob([code], { type: 'text/javascript' }))
      const api = await import(url)
      URL.revokeObjectURL(url)
      const doc = await api.openDocument(new Uint8Array(bytes))
      const canvas = document.createElement('canvas')
      canvas.width = 640
      canvas.height = 200
      const items = await doc.renderPage(0, canvas)
      doc.dispose?.()
      // The fill ends at 86 pt, the pen at 88 pt. With a 6 pt offset both
      // the overlap at 91 pt and the pen alone at 93 pt cast 50% black.
      const ctx = canvas.getContext('2d')
      const shadow = [91, 93].map((y) => ctx.getImageData(430, y * 2, 1, 1).data[0])
      return { lines: items.map((item) => item.text.trim()), shadow }
    },
    { code, bytes: [...data] },
  )
  const expected = ['AVATAR', 'AVATAR', 'AVATAR AVATAR']
  // The hyphen stops pair positioning. Ten digits and a space use
  // 55.575 pt, which exceeds 55.57 pt even though both round to 55.625 pt.
  assert.deepEqual(lines, [...expected, ...expected, 'K- K- K-', 'K-', '88888', '88888'])
  for (const value of shadow) assert.ok(Math.abs(value - 128) <= 1, String(value))
})

test('PowerPoint reflections and outlined gradients preserve text and ink', async (t) => {
  const rel = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships'
  const ns = 'http://schemas.openxmlformats.org/presentationml/2006/main'
  const a = 'http://schemas.openxmlformats.org/drawingml/2006/main'
  const blue = '<a:solidFill><a:srgbClr val="2057A8"/></a:solidFill>'
  const red = '<a:solidFill><a:srgbClr val="CE2B10"/></a:solidFill>'
  const gradient = `<a:gradFill><a:gsLst><a:gs pos="0"><a:srgbClr val="2057A8"/></a:gs>
  <a:gs pos="100000"><a:srgbClr val="CE2B10"/></a:gs></a:gsLst>
  <a:lin ang="5400000" scaled="0"/></a:gradFill>`
  const run = (label, brush, fx = '') =>
    `<a:r><a:rPr sz="3600" b="1">${brush}${fx}<a:latin typeface="Arial"/></a:rPr><a:t>${label}</a:t></a:r>`
  const slide = (enabled) => {
    const fx = enabled
      ? '<a:effectLst><a:reflection stA="60000" endPos="100000" dir="5400000" dist="50800" sy="-100000"/></a:effectLst>'
      : ''
    const shape = (top, content, defaults = '', shape = '') => `<p:sp><p:spPr>
     <a:xfrm><a:off x="381000" y="${top * 12700}"/><a:ext cx="3048000" cy="762000"/></a:xfrm>
     <a:prstGeom prst="rect"/><a:noFill/>${shape}
     </p:spPr><p:txBody><a:bodyPr tIns="0" lIns="0" wrap="none"/><a:p>
     <a:pPr><a:buNone/>${defaults}</a:pPr>${content}</a:p></p:txBody></p:sp>`
    return strToU8(`<p:sld xmlns:p="${ns}" xmlns:a="${a}"><p:cSld><p:spTree>
    ${shape(20, run('H', blue, fx) + run('H', blue, fx) + run('WWW', red))}
    ${shape(140, run('HH', blue, '<a:effectLst/>') + run('WWW', red), `<a:defRPr>${fx}</a:defRPr>`)}
    ${shape(260, run('HH', blue), '', fx)}
    ${shape(375, run('H', gradient) + run('H', '<a:ln w="6350"><a:solidFill><a:srgbClr val="999999"/></a:solidFill></a:ln>' + gradient))}
    <p:sp><p:spPr><a:xfrm><a:off x="381000" y="5715000"/><a:ext cx="2032000" cy="1270000"/></a:xfrm>
    <a:noFill/></p:spPr><p:txBody><a:bodyPr tIns="0" lIns="0" rIns="0" wrap="square"/><a:p>
    <a:pPr marL="381000" indent="-381000"><a:buClrTx/><a:buFont typeface="Arial"/><a:buChar char="I"/></a:pPr>
    ${run('HHHH HHHH', gradient)}</a:p></p:txBody></p:sp>
   </p:spTree></p:cSld></p:sld>`)
  }
  const data = zipSync({
    'ppt/presentation.xml': strToU8(`<p:presentation xmlns:p="${ns}" xmlns:r="${rel}">
  <p:sldIdLst><p:sldId id="256" r:id="a"/><p:sldId id="257" r:id="b"/></p:sldIdLst>
  <p:sldSz cx="3810000" cy="6985000"/></p:presentation>`),
    'ppt/_rels/presentation.xml.rels': strToU8(`<Relationships>
   <Relationship Id="a" Type="${rel}/slide" Target="a.xml"/>
   <Relationship Id="b" Type="${rel}/slide" Target="b.xml"/></Relationships>`),
    'ppt/a.xml': slide(false),
    'ppt/b.xml': slide(true),
  })
  const browser = await chromium.launch(
    process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: 'chrome' },
  )
  t.after(() => browser.close())
  const page = await browser.newPage({ offline: true })
  const code = await readFile(new URL('../dist/index.js', import.meta.url), 'utf8')
  const result = await page.evaluate(
    async ({ code, bytes }) => {
      const url = URL.createObjectURL(new Blob([code], { type: 'text/javascript' }))
      const api = await import(url)
      URL.revokeObjectURL(url)
      const doc = await api.openDocument(new Uint8Array(bytes))
      const canvas = document.createElement('canvas')
      canvas.width = 600
      canvas.height = 1100
      const c = canvas.getContext('2d', { willReadFrequently: true })
      const base = await doc.renderPage(0, canvas)
      const before = c.getImageData(0, 0, 600, 1100).data
      const items = await doc.renderPage(1, canvas)
      const after = c.getImageData(0, 0, 600, 1100).data
      const rows = Array.from({ length: 3 }, () => [0, 0])
      const sweep = [-255, -255]
      const peaks = [0, 0, 0]
      let spill = 0
      for (let i = 0; i < after.length; i += 4) {
        if (i >= 900 * 2400) {
          // The marker and both wrapped lines must each reach blue and red.
          const band = rows[(i / 4) % 600 < 120 ? 0 : i < 986 * 2400 ? 1 : 2]
          const contrast = after[i] - after[i + 2]
          band[0] = Math.max(band[0], -contrast)
          band[1] = Math.max(band[1], contrast)
        } else if (i >= 750 * 2400) {
          // The pen must not restart the second H's vertical gradient.
          const x = (i / 4) % 600
          const slot = x < 112 ? 0 : 1
          sweep[slot] = Math.max(sweep[slot], after[i] - after[i + 2])
        }
        const delta = Math.max(
          Math.abs(after[i] - before[i]),
          Math.abs(after[i + 2] - before[i + 2]),
        )
        if (delta < 8) continue
        const x = (i / 4) % 600,
          y = Math.floor(i / 2400)
        if (y > 105 && y < 270 && x < 173) peaks[0] = Math.max(peaks[0], after[i + 2] - after[i])
        else if (y > 345 && y < 510 && x >= 150)
          peaks[1] = Math.max(peaks[1], after[i] - after[i + 2])
        else if (y > 640 && x < 173) peaks[2] = Math.max(peaks[2], after[i + 2] - after[i])
        else spill++
      }
      doc.dispose?.()
      return { base, items, peaks, spill, sweep, rows }
    },
    { code, bytes: [...data] },
  )
  assert.deepEqual(result.items, result.base)
  assert.equal(result.items.map((r) => r.text).join(''), 'HHWWWHHWWWHHHHIHHHH HHHH')
  assert.ok(result.rows.flat().every((v) => v > 35))
  for (const row of result.rows.slice(1))
    assert.ok(row.every((value, i) => Math.abs(value - result.rows[0][i]) < 18))
  assert.ok(result.sweep.every((v) => v > 15))
  assert.ok(Math.abs(result.sweep[0] - result.sweep[1]) < 18)
  // The reflection cannot exceed the starting 60% opacity of the
  // original ink, even when adjacent runs share the scratch surface.
  assert.ok(result.peaks.every((value) => value > 20))
  assert.ok(result.peaks[0] <= Math.ceil(0.6 * (0xa8 - 0x20)) + 1)
  assert.ok(result.peaks[1] <= Math.ceil(0.6 * (0xce - 0x10)) + 1)
  assert.equal(result.spill, 0)
})
