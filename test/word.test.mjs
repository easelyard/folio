import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import test from 'node:test'
import { strToU8, zipSync } from 'fflate'
import { chromium } from 'playwright-core'

test('Word keeps anchored brackets, fitted runs and equation groups together', async (t) => {
  const browser = await chromium.launch(
    process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: 'chrome' },
  )
  t.after(() => browser.close())
  const page = await browser.newPage({ offline: true })
  const rows = ['p+q=1', 'r+s=2', 'x=3,&y=5', 'z+1=0']
    .map((row) => '<m:e><m:r><m:t>' + row.replace('&', '&amp;') + '</m:t></m:r></m:e>')
    .join('')
  const doc = zipSync({
    'word/document.xml': strToU8(`<w:document
      xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"
      xmlns:m="http://schemas.openxmlformats.org/officeDocument/2006/math"
      xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing"
      xmlns:wps="http://schemas.microsoft.com/office/word/2010/wordprocessingShape"
      xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"
      xmlns:mc="http://schemas.openxmlformats.org/markup-compatibility/2006">
      <w:body>
        <w:p><w:r><mc:AlternateContent><mc:Choice Requires="wps"><w:drawing>
          <wp:anchor><wp:positionH relativeFrom="page"><wp:posOffset>190500</wp:posOffset></wp:positionH>
          <wp:positionV relativeFrom="page"><wp:posOffset>190500</wp:posOffset></wp:positionV>
          <wp:extent cx="1905000" cy="381000"/><wp:wrapNone/>
          <a:graphic><a:graphicData><wps:wsp><wps:spPr>
            <a:prstGeom prst="bracketPair"/><a:noFill/>
            <a:ln w="19050"><a:solidFill><a:srgbClr val="000000"/></a:solidFill></a:ln>
          </wps:spPr></wps:wsp></a:graphicData></a:graphic>
          </wp:anchor></w:drawing></mc:Choice><mc:Fallback/></mc:AlternateContent></w:r></w:p>
        <w:p><w:pPr><w:pBdr>
          <w:top w:val="thinThickSmallGap" w:sz="48" w:color="FF0000"/>
          <w:bottom w:val="single" w:sz="24" w:color="FF0000"/>
        </w:pBdr><w:jc w:val="right"/></w:pPr>
          <w:r><w:rPr><w:fitText w:id="8" w:val="2400"/></w:rPr><w:t>湾岸</w:t></w:r>
          <w:r><w:rPr><w:fitText w:id="8" w:val="2400"/></w:rPr><w:t>観測</w:t></w:r>
        </w:p>
        <w:p><m:oMathPara><m:oMath><m:d>
          <m:dPr><m:begChr m:val="{"/><m:endChr m:val=""/></m:dPr>
          <m:e><m:eqArr>${rows}</m:eqArr></m:e>
        </m:d></m:oMath></m:oMathPara></w:p>
      </w:body></w:document>`),
  })
  const result = await page.evaluate(
    async ({ code, bytes }) => {
      const api = await import(URL.createObjectURL(new Blob([code], { type: 'text/javascript' })))
      const file = await api.openDocument(new Uint8Array(bytes))
      const canvas = document.createElement('canvas')
      const { width, height } = file.pageSize(0)
      canvas.width = width
      canvas.height = height
      const items = await file.renderPage(0, canvas)
      const context = canvas.getContext('2d')
      const bracket = (x) =>
        context.getImageData(x, 18, 14, 44).data.some((v, i) => i % 4 === 0 && v < 180)
      const fit = items.filter((r) => /[湾岸観測]/.test(r.text))
      const end = fit.at(-1)
      // Read successive red bands across the two borders, independent of the font metrics.
      const column = context.getImageData(canvas.width / 2, 0, 1, canvas.height).data
      const bands = []
      let painting = false
      for (let i = 0; i < column.length; i += 4) {
        const red = column[i] - column[i + 1] > 127
        if (red && !painting) bands.push(0)
        if (red) bands[bands.length - 1]++
        painting = red
      }
      file.dispose?.()
      return {
        bands,
        span: Math.round(end.x + end.width - fit[0].x),
        left: bracket(18),
        right: bracket(209),
        text: items.map((i) => i.text).join(''),
        brace: items.find((i) => i.text === '{')?.height,
      }
    },
    { code: await readFile(new URL('../dist/index.js', import.meta.url), 'utf8'), bytes: [...doc] },
  )
  assert.equal(result.span, 160)
  assert.equal(result.bands.length, 3)
  assert.ok(result.bands[0] > result.bands[1])
  assert.ok(result.left && result.right)
  assert.ok(result.brace > 48)
  assert.match(result.text, /湾岸観測/)
  assert.doesNotMatch(result.text, /&/)
})

test('Word splits a table row on the section line grid when enabled', async (t) => {
  const browser = await chromium.launch(
    process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: 'chrome' },
  )
  t.after(() => browser.close())
  const page = await browser.newPage({ offline: true })
  const ns = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main'
  const lines = [...'ABCDEFGHI'].map((s) => '<w:t>' + s + '</w:t>').join('<w:br/>')
  // The first paragraph leaves 90 pt. Two half-point rules leave room for four 18 pt lines.
  const doc = zipSync({
    'word/_rels/document.xml.rels':
      strToU8(`<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
      <Relationship Id="s" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/settings" Target="settings.xml"/>
    </Relationships>`),
    'word/settings.xml': strToU8(`<w:settings xmlns:w="${ns}">
      <w:compat><w:adjustLineHeightInTable/></w:compat></w:settings>`),
    'word/document.xml': strToU8(`<w:document xmlns:w="${ns}"><w:body>
      <w:p><w:pPr><w:spacing w:line="1800" w:lineRule="exact" w:after="0"/></w:pPr></w:p>
      <w:tbl><w:tblPr><w:tblBorders><w:top w:val="single" w:sz="4"/><w:bottom w:val="single" w:sz="4"/></w:tblBorders></w:tblPr>
        <w:tr><w:tc><w:p><w:pPr><w:spacing w:line="240" w:lineRule="auto" w:after="0"/></w:pPr>
          <w:r><w:rPr><w:sz w:val="21"/></w:rPr>${lines}</w:r>
        </w:p></w:tc></w:tr></w:tbl>
      <w:sectPr><w:pgSz w:w="12240" w:h="5040"/><w:pgMar w:top="720" w:bottom="720"/>
        <w:docGrid w:type="lines" w:linePitch="360"/></w:sectPr>
    </w:body></w:document>`),
  })
  const pages = await page.evaluate(
    async ({ code, bytes }) => {
      const api = await import(URL.createObjectURL(new Blob([code], { type: 'text/javascript' })))
      const file = await api.openDocument(new Uint8Array(bytes))
      const canvas = document.createElement('canvas')
      const text = []
      for (let i = 0; i < file.pageCount; i++) {
        const items = await file.renderPage(i, canvas)
        text.push(items.map((item) => item.text).join(''))
      }
      file.dispose?.()
      return text
    },
    { code: await readFile(new URL('../dist/index.js', import.meta.url), 'utf8'), bytes: [...doc] },
  )
  assert.deepEqual(pages, ['ABCD', 'EFGHI'])
})

test('Word keeps both opening marks selectable after classic kerning and justification', async (t) => {
  const browser = await chromium.launch(
    process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: 'chrome' },
  )
  t.after(() => browser.close())
  const page = await browser.newPage({ offline: true })
  const ns = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main'
  const text = '桜と梅（「樹木」）、第３号。'
  // At seven ems the paired opening marks also lose their leading white space.
  const doc = zipSync({
    'word/_rels/document.xml.rels':
      strToU8(`<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
      <Relationship Id="s" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/settings" Target="settings.xml"/>
    </Relationships>`),
    'word/settings.xml': strToU8(`<w:settings xmlns:w="${ns}">
      <w:characterSpacingControl w:val="compressPunctuation"/>
      <w:compat><w:compatSetting w:name="compatibilityMode" w:uri="http://schemas.microsoft.com/office/word" w:val="12"/></w:compat>
    </w:settings>`),
    'word/document.xml': strToU8(`<w:document xmlns:w="${ns}"><w:body>
      <w:p><w:pPr><w:jc w:val="both"/></w:pPr><w:r><w:rPr>
        <w:rFonts w:eastAsia="Yu Mincho"/><w:lang w:eastAsia="ja-JP"/><w:sz w:val="24"/><w:kern w:val="2"/>
      </w:rPr><w:t>${text}</w:t></w:r></w:p>
      <w:sectPr><w:pgSz w:w="3120" w:h="15840"/><w:pgMar w:left="720" w:right="720"/></w:sectPr>
    </w:body></w:document>`),
  })
  const result = await page.evaluate(
    async ({ code, bytes }) => {
      const api = await import(URL.createObjectURL(new Blob([code], { type: 'text/javascript' })))
      const file = await api.openDocument(new Uint8Array(bytes), { bundledFonts: false })
      const canvas = document.createElement('canvas')
      const context = canvas.getContext('2d')
      const fill = context.fillText.bind(context)
      let painted = ''
      context.fillText = (s, ...args) => {
        painted += s
        fill(s, ...args)
      }
      const items = await file.renderPage(0, canvas)
      file.dispose?.()
      return {
        painted,
        selected: items.map((item) => item.text).join(''),
        first: items
          .filter((item) => item.y === items[0].y)
          .map((item) => item.text)
          .join(''),
      }
    },
    { code: await readFile(new URL('../dist/index.js', import.meta.url), 'utf8'), bytes: [...doc] },
  )
  assert.equal(result.painted, text)
  assert.equal(result.selected, text)
  assert.equal(result.first, '桜と梅（「樹木」）、')
})
