import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import test from 'node:test'
import { strToU8, zipSync } from 'fflate'
import { chromium } from 'playwright-core'

const noGrid = '{2D5ABB26-0587-4C30-8999-92F81FD0307C}'
const medium = '{5C22544A-7EE6-4342-B048-85BDC9FD1C3A}'
const light = '{69012ECD-51FC-41F1-AA8D-1B2483CD663E}'
const custom = '{6A8DD3AE-71CF-4AB4-BEF6-2157CA6234C2}'
const solid = (rgb) => `<a:solidFill><a:srgbClr val="${rgb}"/></a:solidFill>`
function deck(id, stored, merge = false, pen = '', rows = '') {
  const r = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships'
  const p = 'http://schemas.openxmlformats.org/presentationml/2006/main'
  const a = 'http://schemas.openxmlformats.org/drawingml/2006/main'
  const rel = (type, target) =>
    `<Relationship Id="${type}" Type="${r}/${type}" Target="${target}"/>`
  const links = (...values) => strToU8(`<Relationships>${values.join('')}</Relationships>`)
  const cell = (name, fill = '', span = '', props = '') => `<a:tc ${span}>
 <a:txBody><a:bodyPr/><a:p><a:r><a:rPr sz="1200" ${name === 'C' ? 'b="0" i="1"' : ''}>${name === 'C' ? solid('00EE11') : ''}</a:rPr>
 <a:t>${name}</a:t></a:r></a:p></a:txBody><a:tcPr ${props}>${fill}</a:tcPr></a:tc>`
  const row = (...items) => `<a:tr h="508000">${items.join('')}</a:tr>`
  const style = stored
    ? `<a:tblStyle styleId="${id || medium}" styleName="Harbor">
 <a:wholeTbl><a:tcTxStyle b="on"><a:srgbClr val="330022"/></a:tcTxStyle>
 <a:tcStyle><a:tcBdr><a:left><a:ln w="25400">${solid('D13366')}</a:ln></a:left></a:tcBdr>
 <a:fill>${solid('FFEE77')}</a:fill></a:tcStyle></a:wholeTbl>
 <a:firstRow><a:tcTxStyle i="on"/><a:tcStyle><a:fillRef idx="1"><a:schemeClr val="accent2"/></a:fillRef></a:tcStyle></a:firstRow>
 </a:tblStyle>`
    : ''
  const placeholder = '<a:solidFill><a:schemeClr val="phClr"/></a:solidFill>'
  const line = `<a:lnB w="25400">${solid('D13366')}</a:lnB>`
  const side =
    merge === 'across' && id
      ? `<a:lnR w="76200">${solid('D13366')}</a:lnR>`
      : `<a:lnR w="25400">${solid('3366DD')}</a:lnR>`
  const adjacent = merge ? `<a:lnL w="6350">${solid('3366DD')}<a:prstDash val="dash"/></a:lnL>` : ''
  const paired = side.replaceAll('lnR', 'lnL')
  const top = line.replaceAll('lnB', 'lnT')
  return [
    ...zipSync({
      'ppt/presentation.xml': strToU8(`<p:presentation xmlns:p="${p}" xmlns:r="${r}">
 <p:sldIdLst><p:sldId id="256" r:id="slide"/></p:sldIdLst>
 <p:sldSz cx="3810000" cy="2286000"/></p:presentation>`),
      'ppt/_rels/presentation.xml.rels': links(
        rel('slide', 's.xml'),
        stored ? rel('tableStyles', 'styles.xml') : '',
      ),
      ...(stored
        ? {
            'ppt/styles.xml': strToU8(
              `<a:tblStyleLst xmlns:a="${a}" def="${medium}">${style}</a:tblStyleLst>`,
            ),
          }
        : {}),
      'ppt/_rels/s.xml.rels': links(rel('slideLayout', 'layout.xml')),
      'ppt/_rels/layout.xml.rels': links(rel('slideMaster', 'master.xml')),
      'ppt/_rels/master.xml.rels': links(rel('theme', 'theme.xml')),
      'ppt/layout.xml': strToU8('<layout/>'),
      'ppt/master.xml': strToU8('<master/>'),
      'ppt/theme.xml': strToU8(`<a:theme xmlns:a="${a}"><a:themeElements>
 <a:clrScheme><a:accent1><a:srgbClr val="4F81BD"/></a:accent1><a:accent2><a:srgbClr val="C0504D"/></a:accent2></a:clrScheme>
 <a:fmtScheme><a:fillStyleLst>${placeholder.repeat(3)}</a:fillStyleLst>
 ${pen ? `<a:lnStyleLst><a:ln w="25400">${pen}</a:ln></a:lnStyleLst>` : ''}
 </a:fmtScheme>
 </a:themeElements></a:theme>`),
      'ppt/s.xml': strToU8(`<p:sld xmlns:p="${p}" xmlns:a="${a}"><p:cSld><p:spTree><p:graphicFrame>
 <p:xfrm><a:off x="381000" y="381000"/><a:ext cx="3048000" cy="1524000"/></p:xfrm>
 <a:graphic><a:graphicData><a:tbl><a:tblPr firstRow="1" bandRow="1">
 ${id ? `<a:tableStyleId>${id}</a:tableStyleId>` : ''}
 </a:tblPr><a:tblGrid>${'<a:gridCol w="1016000"/>'.repeat(3)}</a:tblGrid>
 ${
   rows ||
   `
 ${
   merge === 'across'
     ? id
       ? row(cell('A'), cell('B'), cell('C'))
       : row(cell('A'), cell('B', top, 'gridSpan="2"'), cell('', top + side, 'hMerge="1"'))
     : row(
         cell('A', adjacent.replaceAll('lnL', 'lnR')),
         cell('B', adjacent + line + solid('F3AD26')),
         cell('C', '<a:lnB><a:noFill/></a:lnB>'),
       )
 }
 ${
   merge === 'across'
     ? row(cell('D', side + line, 'gridSpan="2"'), cell('', '', 'hMerge="1"'), cell('F', paired)) +
       row(
         cell('G', top, '', 'vert="vert"'),
         cell('H', top, '', 'vert="vert270" marB="127000"'),
         cell('I'),
       )
     : merge
       ? row(
           cell('D', paired + side + line, 'gridSpan="2" rowSpan="2"'),
           cell('', '', 'hMerge="1" rowSpan="2"'),
           cell('F', paired),
         ) +
         row(
           cell('', id === noGrid ? '' : paired, 'vMerge="1" gridSpan="2"'),
           cell('', `<a:lnB w="25400">${solid('3366DD')}</a:lnB>`, 'hMerge="1" vMerge="1"'),
           cell('I', paired),
         )
       : row(cell('D'), cell('E'), cell('F')) + row(cell('G'), cell('H'), cell('I'))
 }`
 }
 </a:tbl></a:graphicData></a:graphic></p:graphicFrame></p:spTree></p:cSld></p:sld>`),
    }),
  ]
}

async function tablePage(t) {
  const browser = await chromium.launch(
    process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: 'chrome' },
  )
  t.after(() => browser.close())
  const page = await browser.newPage({ offline: true })
  const code = await readFile(new URL('../dist/index.js', import.meta.url), 'utf8')
  await page.evaluate(async (code) => {
    const url = URL.createObjectURL(new Blob([code], { type: 'text/javascript' }))
    globalThis.api = await import(url)
    URL.revokeObjectURL(url)
  }, code)
  return page
}

test('PowerPoint table regions resolve paint, emphasis and shared borders separately', async (t) => {
  const page = await tablePage(t)
  const render = (bytes) =>
    page.evaluate(async (bytes) => {
      const doc = await globalThis.api.openDocument(new Uint8Array(bytes))
      const canvas = document.createElement('canvas')
      canvas.width = 600
      canvas.height = 360
      const c = canvas.getContext('2d', { willReadFrequently: true })
      const runs = {}
      const print = c.fillText.bind(c)
      c.fillText = (s, ...args) => {
        runs[s] = [c.fillStyle, c.font.includes('bold'), c.font.includes('italic')]
        print(s, ...args)
      }
      const items = await doc.renderPage(0, canvas)
      const text = items.map((item) => item.text).join('')
      const starts = items
        .filter(({ text }) => text === 'G' || text === 'H')
        .map(({ text, y, height }) => Number(((text === 'G' ? y : y + height) * 0.75).toFixed(1)))
      const rgb = (x, y) => [...c.getImageData(x, y, 1, 1).data].slice(0, 3)
      doc.dispose?.()
      return {
        runs,
        text,
        starts,
        colors: [rgb(165, 108), rgb(325, 108), rgb(165, 188), rgb(165, 268)],
        grid: [rgb(59, 96), rgb(220, 180), rgb(220, 260)],
        edge: [rgb(165, 137), rgb(325, 141), rgb(485, 139)],
        adjacent: Array.from({ length: 48 }, (_, i) => rgb(219, 72 + i)),
        perimeter: [rgb(380, 180), rgb(380, 260), rgb(165, 300), rgb(325, 300)],
        bottom: [rgb(165, 220), rgb(325, 220)],
        left: [rgb(60, 180), rgb(60, 260)],
        corner: [rgb(325, 60), rgb(485, 60), rgb(540, 96)],
        joins: [rgb(380, 141), rgb(220, 221), rgb(384, 221)],
        dashes: [rgb(59, 75), rgb(59, 224), rgb(59, 232), rgb(224, 299), rgb(232, 299)],
      }
    }, bytes)
  const white = [255, 255, 255],
    black = [0, 0, 0]
  for (const stored of [true, false]) {
    const plain = await render(deck('', stored, true))
    assert.deepEqual(plain.grid, [black, white, white])
    assert.equal(plain.text, 'ABCDFI')
    const blue = [51, 102, 221]
    assert.ok(plain.adjacent.some(([r, , b]) => b - r > 50))
    assert.ok(plain.adjacent.some(([r]) => r === 255))
    const red = [209, 51, 102]
    assert.deepEqual(plain.perimeter, [blue, blue, red, black])
    assert.deepEqual(plain.left, [blue, blue])
    const styled = await render(deck(medium, stored, true))
    assert.deepEqual(styled.left, [blue, blue])
    assert.deepEqual(styled.perimeter, [blue, blue, red, red])
    const open = await render(deck(noGrid, stored, true))
    assert.deepEqual(open.left, [blue, blue])
    assert.deepEqual(open.perimeter, [blue, blue, red, blue])
    assert.deepEqual(open.grid, [white, white, white])
    assert.deepEqual(open.colors[0], white)
    assert.deepEqual(open.runs.A, ['#000000', false, false])
    const across = await render(deck('', stored, 'across'))
    assert.deepEqual(across.perimeter[0], blue)
    assert.deepEqual(across.bottom, [red, red])
    assert.deepEqual(across.corner, [red, red, blue])
    // The last row spans 110–150 pt. G starts 3.6 pt from its top, H 10 pt from its bottom.
    assert.deepEqual(across.starts, [113.6, 140])
    assert.deepEqual(plain.edge, [white, [209, 51, 102], white])
    const header = await render(deck(medium, stored))
    assert.deepEqual(header.colors, [
      [79, 129, 189],
      [243, 173, 38],
      [208, 216, 232],
      [233, 237, 244],
    ])
    assert.deepEqual(header.edge, [white, [209, 51, 102], [79, 129, 189]])
    // Cached table styles cannot override stock emphasis. Run formatting can.
    assert.deepEqual(header.runs.B, ['#ffffff', true, false])
    assert.deepEqual(header.runs.C, ['#00ee11', false, true])
    assert.deepEqual(header.runs.D, ['#000000', false, false])
    const pen = '<a:solidFill><a:schemeClr val="phClr"/></a:solidFill>'
    const sparse = await render(deck(light, stored, false, pen))
    assert.deepEqual(sparse.colors, [[79, 129, 189], [243, 173, 38], white, white])
    // Only the outer border and row dividers take the theme pen.
    const accent = [79, 129, 189]
    assert.deepEqual(sparse.grid, [accent, white, white])
    assert.deepEqual(sparse.bottom, [accent, accent])
    assert.deepEqual(sparse.edge[1], red)
    const hidden = await render(deck(light, stored, true, '<a:noFill/>'))
    assert.deepEqual(hidden.grid, [white, white, white])
    assert.deepEqual(hidden.perimeter, [blue, blue, red, red])
  }
  // The header runs through, the narrow divider stops below the
  // merged cell, and the bottom border reaches the outer corner.
  const joined = await render(deck(medium, false, 'across'))
  assert.deepEqual(joined.joins, [white, [209, 51, 102], [209, 51, 102]])
  // Only a style ID is present. Preserve the direct header fill
  // over each stock palette and the translucent table bands.
  const amber = [243, 173, 38]
  const gray = (n) => [n, n, n]
  const accent = [79, 129, 189]
  const palettes = [
    ['{9D7B26C5-4107-4FEC-AEDC-1716B250A1EF}', [white, amber, gray(204), white]],
    ['{72833802-FEF1-4C79-8D5D-14CF1EAF98D9}', [[192, 80, 77], amber, white, white]],
    ['{073A0DAA-6AF3-43AB-8588-CEC1D06C72B9}', [black, amber, gray(203), gray(231)]],
    ['{6E25E649-3F16-4E02-A733-19D2CDBF48F0}', [accent, amber, gray(231), white]],
    ['{125E5076-3810-47DD-B79F-674D7AD40C01}', [black, amber, [61, 102, 150], accent]],
    ['{D113A9D2-9D6B-4929-AA2D-F23B5EE8CBE7}', [accent, amber, [114, 154, 202], accent]],
  ]
  for (const [id, colors] of palettes) {
    const result = await render(deck(id, false))
    assert.deepEqual(result.colors, colors, id)
    assert.equal(result.runs.A[1], true, id)
  }
  // A 4 px pen starts half a width before the grid. Neither a
  // row nor a column boundary restarts its 16-on, 12-off pattern.
  const dash = '<a:solidFill><a:schemeClr val="phClr"/></a:solidFill><a:prstDash val="dash"/>'
  const dashed = await render(deck(light, false, false, dash))
  assert.deepEqual(dashed.dashes, [white, white, accent, white, accent])
  assert.deepEqual(dashed.edge[1], [209, 51, 102])
  const regional = await render(deck(custom, true))
  assert.deepEqual(regional.colors, [
    [192, 80, 77],
    [243, 173, 38],
    [255, 238, 119],
    [255, 238, 119],
  ])
  assert.deepEqual(regional.runs.A, ['#330022', true, true])
  assert.deepEqual(regional.grid[0], [209, 51, 102])
})

test('PowerPoint table columns keep Japanese text upright and turn prolonged sound marks', async (t) => {
  const page = await tablePage(t)
  const text = '東あー、。西'
  const cell = (name, vert) => `<a:tc><a:txBody><a:bodyPr/><a:p>
   <a:pPr algn="ctr" fontAlgn="t"/><a:r><a:rPr sz="1200" lang="ja-JP"><a:ea typeface="${name}"/></a:rPr>
   <a:t>${text}</a:t></a:r></a:p></a:txBody><a:tcPr vert="${vert}" anchor="ctr"/></a:tc>`
  const row = `<a:tr h="1524000">${cell('Noto Sans JP', 'eaVert')}${cell('Yu Gothic', 'eaVert')}${cell('Yu Gothic', 'vert')}</a:tr>`
  const bytes = deck('', false, false, '', row)
  const { ink, selected } = await page.evaluate(async (bytes) => {
    const doc = await globalThis.api.openDocument(new Uint8Array(bytes), { bundledFonts: false })
    try {
      const canvas = document.createElement('canvas')
      canvas.width = 600
      canvas.height = 360
      const c = canvas.getContext('2d')
      const ink = [[], [], []]
      const print = c.fillText.bind(c)
      c.fillText = (s, x, y, ...tail) => {
        const t = c.getTransform()
        const p = t.transformPoint(new DOMPoint(x, y))
        const column = Math.floor((p.x / 2 - 30) / 80)
        ink[column].push({
          s,
          x: p.x / 2,
          angle: Math.round((Math.atan2(t.b, t.a) * 180) / Math.PI),
        })
        print(s, x, y, ...tail)
      }
      const items = await doc.renderPage(0, canvas)
      return { ink, selected: items.map((r) => r.text).join('') }
    } finally {
      doc.dispose?.()
    }
  }, bytes)
  assert.equal(selected, text.repeat(3))
  for (const [i, col] of ink.slice(0, 2).entries()) {
    const [han, kana, mark, comma, stop] = col
    assert.deepEqual(
      col.map((r) => r.angle),
      [0, 0, 90, 0, 0, 0],
    )
    assert.equal(col.map((r) => r.s).join(''), text)
    assert.ok(Math.abs(han.x - kana.x) < 0.1)
    assert.ok(mark.x > han.x && comma.x > han.x + 4 && stop.x > han.x + 4)
    // Top alignment moves the upright em relative to the column axis.
    assert.ok(Math.abs(han.x - [61.84, 143.94][i]) < 0.1)
  }
  assert.ok(ink[2].every((r) => r.angle === 90))
})
