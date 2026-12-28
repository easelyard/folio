import assert from 'node:assert/strict'
import test from 'node:test'
import { legacyWorkbook } from './workbook.mjs'
import { strToU8, zipSync } from 'fflate'
import { chromium } from 'playwright-core'
import { readFile } from 'node:fs/promises'

// Minimal in-memory OPC parts. The presentation intentionally reverses file order.
const rel = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships'
const slide = (fill) =>
  strToU8(`<p:sld xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"
  xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="${rel}">
  <p:cSld><p:spTree>
    <p:sp><p:spPr>
      <a:xfrm><a:off x="0" y="0"/><a:ext cx="952500" cy="952500"/></a:xfrm>
      <a:prstGeom prst="roundRect"><a:avLst><a:gd name="adj" fmla="val 6000"/></a:avLst></a:prstGeom>
      <a:solidFill><a:srgbClr val="${fill}"/></a:solidFill>
    </p:spPr>
    <p:txBody><a:bodyPr/><a:p>
      <a:pPr><a:defRPr sz="1400"><a:solidFill><a:srgbClr val="000000"/></a:solidFill></a:defRPr></a:pPr>
      <a:r><a:rPr u="sng"><a:uFill><a:solidFill><a:srgbClr val="00FF00"/></a:solidFill></a:uFill></a:rPr>
      <a:t>Ink</a:t></a:r>
    </a:p></p:txBody></p:sp>
    <p:pic><p:blipFill><a:blip r:embed="remote"/></p:blipFill>
      <p:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="952500" cy="952500"/></a:xfrm></p:spPr>
    </p:pic>
  </p:spTree></p:cSld></p:sld>`)

const parts = {
  'ppt/presentation.xml':
    strToU8(`<p:presentation xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main" xmlns:r="${rel}">
    <p:sldIdLst><p:sldId id="256" r:id="b"/><p:sldId id="257" r:id="a"/></p:sldIdLst>
    <p:sldSz cx="952500" cy="952500"/></p:presentation>`),
  'ppt/_rels/presentation.xml.rels': strToU8(`<Relationships>
    <Relationship Id="a" Type="${rel}/slide" Target="slides/slide1.xml"/>
    <Relationship Id="b" Type="${rel}/slide" Target="/ppt/slides/slide2.xml"/>
  </Relationships>`),
  'ppt/slides/slide1.xml': slide('0000FF'),
  'ppt/slides/slide2.xml': slide('FF0000'),
  'ppt/slides/_rels/slide2.xml.rels': strToU8(`<Relationships>
    <Relationship Id="remote" Type="${rel}/image" TargetMode="External" Target="https://example.invalid/image.png"/>
  </Relationships>`),
}

test('offline reader preserves document order, page breaks and stored cell values', async (t) => {
  const browser = await chromium.launch(
    process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: 'chrome' },
  )
  t.after(() => browser.close())
  const page = await browser.newPage({ offline: true })
  const requests = []
  const diagnostics = []
  page.on('console', (message) => {
    if (['warning', 'error'].includes(message.type())) diagnostics.push(message.text())
  })
  page.on('request', (request) => {
    if (!request.url().startsWith('blob:')) requests.push(request.url())
  })
  const module = await readFile(new URL('../dist/index.js', import.meta.url), 'utf8')
  const word = zipSync({
    'word/document.xml':
      strToU8(`<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
      <w:body><w:p><w:r><w:rPr><w:rFonts w:ascii="Absent Harbor Face"/></w:rPr>
        <w:t>海湾</w:t><w:br w:type="page"/><w:t>Harbor</w:t></w:r></w:p></w:body>
    </w:document>`),
  })
  const workbook = (date1904) =>
    zipSync({
      'xl/workbook.xml': strToU8(
        `<workbook xmlns:r="${rel}"><workbookPr date1904="${date1904}"/>
       <sheets><sheet name="Bay" r:id="s"/></sheets></workbook>`,
      ),
      'xl/_rels/workbook.xml.rels': strToU8(
        `<Relationships><Relationship Id="s" Type="${rel}/worksheet" Target="worksheets/a.xml"/>
       <Relationship Id="styles" Type="${rel}/styles" Target="styles.xml"/></Relationships>`,
      ),
      'xl/styles.xml': strToU8(`<styleSheet>
      <numFmts><numFmt numFmtId="170" formatCode="[&gt;=1000]0.0,&quot;k&quot;;0"/>
      <numFmt numFmtId="171" formatCode="ddd yyyy-mm-dd"/><numFmt numFmtId="172" formatCode="[m]"/>
      <numFmt numFmtId="173" formatCode="[&lt;0][m];[m]"/><numFmt numFmtId="174" formatCode="[&lt;0]&quot;-&quot;0.0;0.0"/>
      <numFmt numFmtId="175" formatCode="[&lt;0]&quot;-&quot;# ?/?;# ?/?"/>
      <numFmt numFmtId="176" formatCode="_($* #,##0.00_);_($* (#,##0.00);_($* &quot;-&quot;??_);_(@_)"/>
      <numFmt numFmtId="177" formatCode="0*‐"/><numFmt numFmtId="178" formatCode="*-0"/>
      <numFmt numFmtId="179" formatCode="0&quot;*-&quot;"/>
      <numFmt numFmtId="180" formatCode="&quot;nil&quot;???"/><numFmt numFmtId="181" formatCode="0*💎"/>
      <numFmt numFmtId="182" formatCode="??0.0?"/><numFmt numFmtId="183" formatCode="#.??"/>
      <numFmt numFmtId="184" formatCode="0.##"/></numFmts>
      <cellXfs><xf numFmtId="0"/><xf numFmtId="170"/><xf numFmtId="14"><alignment shrinkToFit="1"/></xf>
      <xf numFmtId="171"/><xf numFmtId="46"/><xf numFmtId="47"/><xf numFmtId="172"/><xf numFmtId="173"/><xf numFmtId="174"/>
      <xf numFmtId="12"/><xf numFmtId="175"/><xf numFmtId="176"/>
      <xf numFmtId="177"/><xf numFmtId="178"/><xf numFmtId="179"/><xf numFmtId="44"/><xf numFmtId="180"/><xf numFmtId="181"/>
      <xf><alignment horizontal="center" vertical="center" textRotation="255" wrapText="1"/></xf>
      <xf><alignment textRotation="90"/></xf><xf><alignment textRotation="180"/></xf>
      <xf><alignment horizontal="center" vertical="center" textRotation="30" wrapText="1"/></xf>
      <xf numFmtId="182"/><xf numFmtId="183"/><xf numFmtId="184"/></cellXfs>
      <dxfs><dxf><numFmt numFmtId="178"/></dxf><dxf><numFmt numFmtId="1"/></dxf></dxfs>
    </styleSheet>`),
      'xl/worksheets/a.xml':
        strToU8(`<worksheet><cols><col min="4" max="4" width="5"/></cols><sheetData><row r="1"><c r="A1"><f>2+3</f><v>5</v></c>
      <c r="C1" t="inlineStr"><is><t>分類</t><rPh sb="0" eb="2"><t>ブンルイ</t></rPh></is></c>
      <c r="D1"><v>12345678</v></c>
      <c r="E1" s="1"><v>12500</v></c><c r="F1" s="1"><v>42</v></c>
      <c r="G1" s="2"><v>-1</v></c></row>
      <row r="2"><c r="A2" t="str"><v>Station observations and notes</v></c>
      <c r="B2" s="1"/><c r="C2" t="str"><v>Next</v></c><c r="D2" s="2"><v>45678</v></c></row>
      <row r="3"><c r="A3" t="str"><v>Station observations and notes</v></c>
      <c r="B3" t="str"><f>""</f><v/></c></row>
      <row r="4"><c r="A4" s="3"><v>1</v></c><c r="B4" s="3"><v>59.999999</v></c>
      <c r="C4" s="4"><v>-1.125</v></c><c r="D4" s="4"><v>1.999999</v></c>
      <c r="E4" s="5"><v>0.00465</v></c><c r="F4" s="6"><v>-1.125</v></c>
      <c r="G4" s="7"><v>-1.125</v></c></row>
      <row r="5"><c r="A5" s="8"><v>-1.5</v></c><c r="B5" s="1"><v>-2</v></c>
      <c r="C5" s="1"><v>-0.01</v></c><c r="D5" s="8"><v>-0.01</v></c>
      <c r="E5" s="9"><v>-0.056</v></c><c r="F5" s="10"><v>-1.5</v></c></row>
      <row r="6"><c r="A6" s="11"><v>12.3</v></c><c r="B6" s="11"><v>-12.3</v></c>
      <c r="C6" s="11"><v>0</v></c><c r="D6" s="11"><v>123456</v></c>
      <c r="E6" s="12"><v>12</v></c><c r="F6" s="13"><v>12</v></c><c r="G6" s="14"><v>12</v></c></row>
      <row r="7"><c r="A7" s="15"><v>12.3</v></c><c r="B7" s="16"><v>0</v></c><c r="C7" s="17"><v>12</v></c><c r="E7" s="12"><v>12</v></c>
      <c r="F7" s="13"><v>12</v></c><c r="G7" s="16"><v>1.2</v></c>
      <c r="H7" s="22"><v>1.2</v></c><c r="I7" s="23"><v>-0.004</v></c><c r="J7" s="24"><v>0</v></c></row>
      <row r="8" ht="75" customHeight="1"><c r="A8" s="18" t="str"><v>春夏秋冬</v></c>
      <c r="C8" s="19" t="str"><v>ABC</v></c><c r="D8" s="20" t="str"><v>ABC</v></c>
      <c r="E8" s="21" t="str"><v>Test Case Up</v></c></row>
      <row r="9"><c r="A9" s="18" t="str"><v>春夏秋冬</v></c></row>
      <row r="10"><c r="A10" s="19" t="str"><v>ABCDEFGH</v></c></row>
      <row r="11" ht="84"><c r="A11" s="18" t="str"><v>AB&#10;CDE</v></c></row>
      <row r="12"><c r="A12" s="21" t="str"><v>Spring Golden Autumn</v></c></row></sheetData>
      <conditionalFormatting sqref="E7"><cfRule type="cellIs" dxfId="0" priority="1" operator="greaterThan"><formula>0</formula></cfRule></conditionalFormatting>
      <conditionalFormatting sqref="F7"><cfRule type="cellIs" dxfId="1" priority="2" operator="greaterThan"><formula>0</formula></cfRule></conditionalFormatting>
      <mergeCells><mergeCell ref="A1:B1"/><mergeCell ref="A8:B8"/></mergeCells>
      <hyperlinks><hyperlink ref="C2" location="'Bay'!$D$1"/>
        <hyperlink ref="D1" location="[other.xlsx]Bay!A1"/></hyperlinks></worksheet>`),
    })
  const book = workbook(0)
  const result = await page.evaluate(
    async ({ module, bytes, word, book, mac, legacy }) => {
      const url = URL.createObjectURL(new Blob([module], { type: 'text/javascript' }))
      const { openPresentation, openDocument } = await import(url)
      URL.revokeObjectURL(url)
      const deck = await openPresentation(new Uint8Array(bytes))
      const canvas = document.createElement('canvas')
      canvas.width = canvas.height = 100
      const context = canvas.getContext('2d', { willReadFrequently: true })
      const pixel = (pos) => [...context.getImageData(pos, pos, 1, 1).data]
      await deck.renderSlide(0, canvas)
      const first = [pixel(0), pixel(4), pixel(50)]
      // A text layer alone cannot establish visibility. Check the ink and
      // underline independently of the exact font and rasterizer.
      const ink = context.getImageData(7, 0, 70, 42).data
      const black = ink.some((r, i) => i % 4 === 0 && r < 64 && ink[i + 1] < 64)
      const green = ink.some((g, i) => i % 4 === 1 && g > 64 && ink[i + 1] < 32)
      await deck.renderSlide(1, canvas)
      const warnings = []
      const options = {
        onWarning(warning) {
          warnings.push([warning.code, warning.family, warning.reason])
          throw Error('Listener failed')
        },
      }
      const doc = await openDocument(new Uint8Array(word), options)
      const text = await doc.renderPage(1, document.createElement('canvas'), { compact: true })
      await doc.renderPage(1, document.createElement('canvas'))
      const reopened = await openDocument(new Uint8Array(word), options)
      await reopened.renderPage(1, document.createElement('canvas'))
      reopened.dispose?.()
      // A host can replace a font between renders without changing the set size.
      const prior = new FontFace('Placeholder', 'local("Arial")')
      const remote = new FontFace('Harbor Alias', 'url("https://example.invalid/host.woff2")')
      document.fonts.add(prior)
      const guarded = await openDocument(new Uint8Array(word), {
        fontAliases: { 'Absent Harbor Face': 'Harbor Alias' },
      })
      const before = guarded.renderPage(1, document.createElement('canvas'))
      document.fonts.delete(prior)
      document.fonts.add(remote)
      await Promise.all([before, guarded.renderPage(1, document.createElement('canvas'))])
      guarded.dispose?.()
      const pending = remote.status
      document.fonts.delete(remote)
      const sheet = (await openDocument(new Uint8Array(book))).sheets[0]
      const dates = (tab) =>
        Array.from({ length: 7 }, (_, i) => {
          const cell = tab.cell(3, i)
          return cell.numberKind === 'invalid-date' ? 'invalid-date' : cell.text
        })
      const other = (await openDocument(new Uint8Array(mac))).sheets[0]
      const cell = sheet.cell(0, 0)
      const xls = await openDocument(new Uint8Array(legacy))
      const rejected = await Promise.allSettled([
        deck.renderSlide(2, canvas),
        openPresentation(new Blob(['bad'])),
      ])
      return {
        first,
        pending,
        black,
        green,
        wordPages: doc.pageCount,
        warnings,
        text: text.map((item) => item.text).join(''),
        cell: [cell.text, cell.colSpan, sheet.cell(0, 2).text],
        heights: [8, 9, 10, 11].map((row) => sheet.rowHeight(row)),
        dates: [dates(sheet), dates(other)],
        optional: [1, 6, 7, 8, 9].map((i) => sheet.cell(6, i).text),
        signs: Array.from({ length: 6 }, (_, i) => sheet.cell(4, i).text),
        formatted: [sheet.cell(0, 4).text, sheet.cell(0, 5).text, sheet.cell(0, 6).numberKind],
        legacy: [xls.kind, xls.sheets[0].name, xls.sheets[0].cell(1, 2).text],
        second: pixel(50),
        size: [deck.width, deck.height, deck.slideCount],
        errors: rejected.map((r) => r.status),
      }
    },
    {
      module,
      bytes: Array.from(zipSync(parts)),
      word: [...word],
      book: [...book],
      mac: [...workbook(1)],
      legacy: [...legacyWorkbook()],
    },
  )
  assert.equal(result.wordPages, 2)
  assert.equal(result.pending, 'unloaded')
  const expected = ['font-metrics-fallback', 'Absent Harbor Face', 'font-unavailable']
  assert.deepEqual(result.warnings, [expected, expected])
  assert.deepEqual(diagnostics, [])
  assert.ok(result.black && result.green)
  assert.equal(result.text, 'Harbor')
  assert.deepEqual(result.cell, ['5', 2, '分類'])
  // Calibri 11. Stack each letter at the 19 px pitch, reflow the stale
  // two-column stack, and keep the wrapped diagonal at the row floor.
  assert.deepEqual(result.heights, [77, 70, 58, 19])
  assert.deepEqual(result.formatted, ['12.5k', '42', 'invalid-date'])
  assert.deepEqual(result.optional, ['nil   ', 'nil  1', '  1.2 ', '.  ', '0.'])
  assert.deepEqual(result.signs, ['-1.5', '-2', '0', '-0.0', '-0    ', '-1 1/2'])
  assert.deepEqual(result.dates, [
    ['Sun 1900-01-01', 'Wed 1900-02-29', 'invalid-date', '48:00:00', '06:41.8', '-1620', '1620'],
    ['Sat 1904-01-02', 'Tue 1904-03-01', '-27:00:00', '48:00:00', '06:41.8', '-1620', '1620'],
  ])
  assert.deepEqual(result.legacy, ['xls', 'Bay', '12.75'])
  assert.deepEqual(result.size, [100, 100, 2])
  assert.deepEqual(result.first, [
    [255, 255, 255, 255],
    [255, 0, 0, 255],
    [255, 0, 0, 255],
  ])
  assert.deepEqual(result.second, [0, 0, 255, 255])
  assert.deepEqual(result.errors, ['rejected', 'rejected'])
  await t.test('fitting a column does not replace the selected value', async () => {
    await page.setContent(await readFile(new URL('../dist/folio.html', import.meta.url), 'utf8'))
    await page.setInputFiles('#picker', {
      name: 'book.xlsx',
      mimeType: 'application/octet-stream',
      buffer: Buffer.from(book),
    })
    const at = (row, col) => page.locator(`.cell[data-row="${row}"][data-col="${col}"]`)
    // Measure one draw of the grid. A resize can replace the visible cells.
    await at(7, 0).click()
    assert.equal(await page.locator('#cell-value').textContent(), '春夏秋冬')
    const [stack, up, down] = await page.evaluate(() =>
      [0, 2, 3].map((col) => {
        const cell = document.querySelector(`.cell[data-row="7"][data-col="${col}"]`)
        const box = cell.getBoundingClientRect()
        const node = document.createTreeWalker(cell, NodeFilter.SHOW_TEXT).nextNode()
        const range = document.createRange()
        return Array.from(node.textContent, (_, i) => {
          range.setStart(node, i)
          range.setEnd(node, i + 1)
          const rect = range.getBoundingClientRect()
          return [rect.x + rect.width / 2 - box.x - box.width / 2, rect.y + rect.height / 2]
        })
      }),
    )
    assert.equal(stack.length, 4)
    assert.ok(stack.every(([x, y], i) => Math.abs(x) < 1 && (!i || y > stack[i - 1][1])))
    assert.ok(up[0][1] > up[2][1] && down[0][1] < down[2][1])

    // A centerline through the cell leaves no clearance for the first
    // and last letters of this angled label.
    const fits = await page.evaluate(() => {
      const cell = document.querySelector('.cell[data-row="7"][data-col="4"]')
      const box = cell.getBoundingClientRect()
      const range = document.createRange()
      range.selectNodeContents(cell.firstElementChild)
      const text = range.getBoundingClientRect()
      return text.width > 0 && text.left >= box.left && text.right <= box.right
    })
    assert.ok(fits)

    // Rows without a stored height must fit on first open, including
    // workbooks with no ordinary wrapped labels in the measurement queue.
    for (const row of [8, 9]) {
      const handle = page.locator(`.row[data-index="${row}"]`)
      const original = Number(await handle.getAttribute('aria-valuenow'))
      assert.ok(original > 35)
      await handle.press('ArrowUp')
      assert.equal(Number(await handle.getAttribute('aria-valuenow')), original - 8)
      await handle.press('Enter')
      assert.equal(Number(await handle.getAttribute('aria-valuenow')), original)
    }

    const value = at(0, 3)
    await at(5, 0).click()
    assert.equal((await page.locator('#cell-value').textContent()).trim(), '$12.30')
    const positive = await at(5, 0).textContent()
    assert.match(positive.trim(), /^\$ +12\.30$/)
    assert.equal(await at(6, 0).textContent(), positive)
    assert.equal((await at(6, 1).textContent()).trim(), 'nil')
    assert.match(await at(6, 2).textContent(), /^12💎+$/u)
    assert.match((await at(5, 1).textContent()).trim(), /^\$ *\(12\.30\)$/)
    await at(5, 2).click()
    assert.match((await at(5, 2).textContent()).trim(), /^\$ +-$/)
    assert.equal((await page.locator('#cell-value').textContent()).trim(), '$-')
    await at(5, 0).click()
    assert.match(await at(5, 3).textContent(), /^#+$/)
    assert.match(await at(5, 4).textContent(), /^12‐+$/)
    assert.match(await at(5, 5).textContent(), /^-+12$/)
    assert.equal(await at(5, 6).textContent(), '12*-')
    assert.equal(await at(6, 4).textContent(), await at(5, 5).textContent())
    assert.equal(await at(6, 5).textContent(), '12')
    await page.locator('.column[data-index="0"]').dblclick()
    assert.ok((await at(5, 0).textContent()).length > positive.length)
    assert.equal((await page.locator('#cell-value').textContent()).trim(), '$12.30')
    await page.click('#restore')
    await at(1, 2).click()
    assert.equal(await page.locator('#cell-value').innerText(), 'Next')
    await page.locator('#jump').click()
    assert.equal(await page.locator('#address').innerText(), 'D1')
    assert.ok(await page.locator('#jump').isHidden())
    assert.match(await value.innerText(), /^#+$/)
    assert.equal(await page.locator('#cell-value').innerText(), '12345678')
    // Text can cross a blank cell without taking over its hit area.
    const label = await at(1, 0).locator('span').boundingBox()
    const blank = await at(1, 1).boundingBox()
    assert.ok(label.x + label.width > blank.x && label.x + label.width <= blank.x + blank.width)
    assert.equal(await at(2, 0).locator('span').count(), 0)
    await at(1, 1).click()
    assert.equal(await page.locator('#address').innerText(), 'B2')
    // The date fits the narrow column without changing the value copied.
    const date = at(1, 3)
    await date.click()
    assert.equal(await date.innerText(), '1/21/2025')
    assert.match(await at(0, 6).innerText(), /^#+$/)
    const copied = await date.evaluate((cell) => {
      const clipboardData = new DataTransfer()
      cell.dispatchEvent(
        new ClipboardEvent('copy', { bubbles: true, cancelable: true, clipboardData }),
      )
      return clipboardData.getData('text/plain')
    })
    assert.equal(copied, '1/21/2025')
    const dateWidth = () =>
      date.evaluate((cell) => {
        const range = document.createRange()
        range.selectNodeContents(cell)
        const text = range.getBoundingClientRect(),
          box = cell.getBoundingClientRect()
        return text.left >= box.left && text.right <= box.right ? text.width : 0
      })
    const narrow = await dateWidth()
    assert.ok(narrow > 0)
    await value.click()
    await page.locator('.column[data-index="3"]').dblclick()
    assert.equal(await value.innerText(), '12345678')
    assert.ok((await dateWidth()) > narrow)
    await page.click('#restore')
    assert.match(await value.innerText(), /^#+$/)
    assert.equal(await page.locator('#cell-value').innerText(), '12345678')
  })
  assert.deepEqual(requests, [])
})

test('worksheet zero suppression and text formats preserve stored values', async (t) => {
  const browser = await chromium.launch(
    process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: 'chrome' },
  )
  t.after(() => browser.close())
  const page = await browser.newPage({ offline: true })
  const html = await readFile(new URL('../dist/folio.html', import.meta.url), 'utf8')
  const at = (row, col) => page.locator('.cell[data-row="' + row + '"][data-col="' + col + '"]')
  const open = async (name, buffer) => {
    await page.setContent(html)
    await page.setInputFiles('#picker', {
      name,
      mimeType: 'application/octet-stream',
      buffer: Buffer.from(buffer),
    })
  }
  const bookParts = {
    'xl/workbook.xml': strToU8(
      `<workbook xmlns:r="${rel}"><sheets><sheet name="Zeros" r:id="s"/></sheets></workbook>`,
    ),
    'xl/_rels/workbook.xml.rels': strToU8(`<Relationships>
      <Relationship Id="s" Type="${rel}/worksheet" Target="worksheets/a.xml"/>
      <Relationship Id="styles" Type="${rel}/styles" Target="styles.xml"/></Relationships>`),
    'xl/styles.xml': strToU8(`<styleSheet><numFmts>
      <numFmt numFmtId="164" formatCode="0;0;0  &quot;kg&quot;"/>
      <numFmt numFmtId="165" formatCode="&quot;USD&quot; 0.00"/>
      <numFmt numFmtId="166" formatCode=" &quot;flat&quot; "/>
      <numFmt numFmtId="167" formatCode="?/8"/>
      <numFmt numFmtId="168" formatCode="&quot;#&quot;@&quot;;&quot;@"/>
      <numFmt numFmtId="169" formatCode=";;;"/>
      <numFmt numFmtId="170" formatCode="0;0;0;\\@@*."/>
      <numFmt numFmtId="171" formatCode="0;0;0;&quot;none&quot;"/>
      <numFmt numFmtId="173" formatCode="0&quot; t;s&quot;;(0)"/>
      <numFmt numFmtId="172" formatCode="0&quot; t;s&quot;;(0);0&quot; t;s&quot;"/>
      <numFmt numFmtId="174" formatCode="0\\;0;(0);0\\;0"/>
      <numFmt numFmtId="175" formatCode="0\\;0;(0)"/>
      <numFmt numFmtId="176" formatCode="0&quot; t;s&quot;;(0);0&quot; t;s&quot;;@"/>
      <numFmt numFmtId="177" formatCode="0&quot; t;s&quot;;(0);&quot;zero&quot;"/>
      <numFmt numFmtId="178" formatCode="[&gt;5]0;[&lt;0]0"/>
      <numFmt numFmtId="179" formatCode="[&gt;5]0;[&lt;0]0;"/></numFmts>
      <cellXfs><xf/><xf numFmtId="2"/><xf numFmtId="164"/><xf numFmtId="165"/><xf numFmtId="166"/><xf numFmtId="167"/>
        <xf numFmtId="168"/><xf numFmtId="169"/><xf numFmtId="170"/><xf numFmtId="171"/>
        <xf numFmtId="172"/><xf numFmtId="173"/><xf numFmtId="175"/><xf numFmtId="174"/>
        <xf numFmtId="176"/><xf numFmtId="177"/><xf numFmtId="178"/><xf numFmtId="179"/></cellXfs>
      <dxfs><dxf><numFmt numFmtId="164" formatCode="0;0;0  &quot;kg&quot;"/></dxf><dxf><numFmt numFmtId="0" formatCode="General"/></dxf></dxfs></styleSheet>`),
    'xl/worksheets/a.xml':
      strToU8(`<worksheet><sheetViews><sheetView workbookViewId="0" showZeros="0"/></sheetViews>
      <cols><col min="1" max="1" width="1" style="1"/></cols><sheetData><row r="1">
      <c r="A1"><f>3-3</f><v>0</v></c><c r="B1" t="b"><v>0</v></c>
      <c r="C1" t="str"><v>0</v></c><c r="D1" s="1"><v>0.001</v></c>
      <c r="E1" s="2"><v>0</v></c><c r="F1"><v>-0</v></c></row>
      <row r="2"><c r="A2"><v>0</v></c><c r="C2" s="2"><v>0</v></c>
      <c r="D2" s="3"><v>3.5</v></c><c r="E2" s="4"><v>-2</v></c></row>
      <row r="3"><c r="A3" s="5"><v>4096</v></c><c r="B3" s="5"><v>4096</v></c></row>
      <row r="4">
        <c r="B4" s="6" t="inlineStr"><is><r><rPr><b/></rPr><t>A</t></r><r><t>b</t></r></is></c>
        <c r="C4" s="7" t="str"><v>hidden</v></c>
        <c r="D4" s="8" t="str"><f>"x"</f><v>x</v></c>
        <c r="E4" s="9" t="str"><f>""</f><v/></c>
        <c r="F4" s="7" t="str"><v>restored</v></c>
      </row><row r="5">
        <c r="B5" s="10"><v>0</v></c><c r="C5" s="12"><v>0</v></c>
        <c r="D5" s="14"><v>0</v></c><c r="E5" s="15"><v>0</v></c>
      </row><row r="6">
        <c r="B6" s="11"><v>0</v></c><c r="C6" s="13"><v>0</v></c>
      </row><row r="7">
        <c r="B7" s="16"><v>0</v></c><c r="C7" s="16"><v>1.25</v></c>
        <c r="D7" s="17"><v>0</v></c><c r="E7" s="16"><v>-1</v></c>
      </row></sheetData>
      <mergeCells><mergeCell ref="A2:B2"/></mergeCells>
      <conditionalFormatting sqref="F4"><cfRule type="cellIs" operator="equal" priority="3" dxfId="1"><formula>"restored"</formula></cfRule></conditionalFormatting>
      <conditionalFormatting sqref="C2"><cfRule type="cellIs" operator="equal" priority="2" dxfId="1"><formula>0</formula></cfRule></conditionalFormatting>
      <conditionalFormatting sqref="F1"><cfRule type="cellIs" operator="equal" priority="1" dxfId="0"><formula>0</formula></cfRule></conditionalFormatting></worksheet>`),
  }
  await open('zero.xlsx', zipSync(bookParts))
  await at(0, 0).click()
  assert.equal(await page.locator('#cell-value').textContent(), '0.00')
  const copy = () =>
    page.evaluate(() => {
      const clipboardData = new DataTransfer()
      document.activeElement.dispatchEvent(
        new ClipboardEvent('copy', { clipboardData, bubbles: true, cancelable: true }),
      )
      return clipboardData.getData('text/plain')
    })
  assert.equal(await copy(), '0.00')
  assert.deepEqual(await Promise.all([0, 1, 2, 3, 4, 5].map((i) => at(0, i).textContent())), [
    '',
    'FALSE',
    '0',
    '0.00',
    '0  kg',
    '0  kg',
  ])
  assert.equal(await at(1, 0).textContent(), '')
  assert.equal(await at(1, 2).textContent(), '')
  assert.equal(await at(1, 3).textContent(), 'USD 3.50')
  assert.equal(await at(1, 4).textContent(), '- flat ')
  // The first column cannot hold even one overflow marker.
  await at(2, 0).click()
  assert.equal(await at(2, 0).textContent(), '')
  assert.equal(await page.locator('#cell-value').textContent(), '4096')
  assert.match(await at(2, 1).textContent(), /^#+$/)
  await at(3, 1).click()
  assert.equal(await at(3, 1).textContent(), '#Ab;Ab')
  assert.deepEqual(
    await at(3, 1)
      .locator('span')
      .evaluateAll((runs) =>
        runs.filter((s) => s.style.fontWeight === 'bold').map((s) => s.textContent),
      ),
    ['A', 'A'],
  )
  assert.equal(await copy(), 'Ab')
  assert.equal(await page.locator('#cell-value').textContent(), 'Ab')
  assert.equal(await at(3, 2).textContent(), '')
  assert.match(await at(3, 3).textContent(), /^@x\.+$/)
  assert.equal(await at(3, 4).textContent(), 'none')
  assert.equal(await at(3, 5).textContent(), 'restored')
  // Declaration order wins even when the IDs, styles and cells come first
  // for the other form. Quoted and escaped semicolons remain literal.
  for (const row of [4, 5]) {
    assert.equal(await at(row, 1).textContent(), '')
    assert.equal(await at(row, 2).textContent(), '0;0')
  }
  assert.equal(await at(4, 3).textContent(), '0 t;s')
  assert.equal(await at(4, 4).textContent(), 'zero')
  await at(4, 1).click()
  assert.equal(await copy(), '0 t;s')
  // Missing and explicitly empty fallback sections have distinct labels.
  for (const [i, raw] of ['0', '1.25'].entries()) {
    const cell = at(6, i + 1)
    assert.match(await cell.textContent(), /^#+$/)
    await cell.click()
    assert.equal(await page.locator('#cell-value').textContent(), raw)
    assert.equal(await copy(), raw)
  }
  assert.equal(await at(6, 3).textContent(), '')
  assert.equal(await at(6, 4).textContent(), '1')

  // Thin and medium rules share the wrap margin. A long mixed
  // word keeps the preceding space as its first break opportunity.
  const mixed = '東京 2025年度（第3回）資料A'
  await open(
    'rules.xlsx',
    zipSync({
      ...bookParts,
      'xl/styles.xml': strToU8(`<styleSheet>
    <fonts><font><name val="MS PGothic"/><sz val="10"/><charset val="128"/></font></fonts>
    <borders><border/><border><left style="thin"/><right style="thin"/></border>
    <border><left style="medium"/><right style="medium"/></border></borders>
    <cellXfs>${[0, 1, 2].map((i) => `<xf borderId="${i}"><alignment wrapText="1"/></xf>`).join('')}</cellXfs>
    </styleSheet>`),
      'xl/worksheets/a.xml':
        strToU8(`<worksheet><cols><col min="1" max="1" width="9.7109375"/></cols>
    <sheetData>${[0, 1, 2].map((i) => `<row><c s="${i}" t="str"><v>${mixed}</v></c></row>`).join('')}
    <row><c s="1" t="inlineStr"><is>
     <r><rPr><color rgb="FFAA1100"/></rPr><t>春&#10;</t></r>
     <r><rPr><rFont val="MS PGothic"/><sz val="10"/></rPr><t>${mixed}&#10;</t></r>
    </is></c></row></sheetData>
    </worksheet>`),
    }),
  )
  for (let i = 0; i < 3; i++) {
    assert.equal(await at(i, 0).evaluate((el) => el.style.height), '64px')
    assert.equal(await at(i, 0).textContent(), mixed)
  }

  // Rich runs retain their own ink on the same wrap grid.
  const richCell = at(3, 0)
  assert.equal(await richCell.evaluate((el) => el.style.height), '96px')
  assert.equal(
    await richCell.evaluate((el) => el.querySelector('span span').style.color),
    'rgb(170, 17, 0)',
  )
  await richCell.click()
  assert.equal(await copy(), '春\n' + mixed + '\n')

  // The text section controls the label. AutoFit still wraps the unfilled text.
  await open(
    'wrap.xlsx',
    zipSync({
      ...bookParts,
      'xl/styles.xml': strToU8(`<styleSheet>
     <numFmts><numFmt numFmtId="164" formatCode="@*."/><numFmt numFmtId="165" formatCode="*.@"/>
     <numFmt numFmtId="166" formatCode="&quot;原件：&quot;@"/></numFmts>
     <fonts><font><sz val="11"/><name val="Calibri"/></font>
      <font><sz val="10"/><name val="Arial"/></font><font><sz val="12"/><name val="Arial"/><b/></font>
      <font><sz val="11"/><name val="Meiryo"/></font></fonts>
     <cellXfs><xf/>${[
       [164, 0],
       [165, 0],
       [166, 0],
       [164, 1],
       [164, 2],
       [164, 3],
     ]
       .map(([id, font]) => `<xf fontId="${font}" numFmtId="${id}"><alignment wrapText="1"/></xf>`)
       .join('')}<xf><alignment wrapText="1"/></xf></cellXfs>
     </styleSheet>`),
      'xl/worksheets/a.xml':
        strToU8(`<worksheet><cols><col min="1" max="1" width="10.6"/><col min="2" max="2" width="9.125"/></cols><sheetData>
      ${[1, 2, 3].map((s) => `<row r="${s}"><c r="A${s}" s="${s}" t="str"><v>tender report</v></c></row>`).join('')}
      <row r="4"><c r="A4" s="4" t="str"><v>off</v></c><c r="B4" s="5" t="str"><v>ABC DEF GHI</v></c></row>
      <row r="5"><c r="B5" s="6" t="str"><v>off</v></c></row>
      <row r="6"><c r="A6" s="7" t="str"><v>A&#10;</v></c></row>
      <row r="7"><c r="A7" s="7" t="inlineStr"><is><r><rPr><b/></rPr><t>A</t></r><r><t>&#10;&#10;</t></r></is></c></row>
      <row r="8"><c r="A8" s="7" t="str"><v>&#10;</v></c></row>
     </sheetData></worksheet>`),
    }),
  )
  await at(0, 0).click()
  assert.equal(await copy(), 'tender report')
  for (const [i, value] of ['##########', 'tender report', '原件：tender report'].entries()) {
    assert.equal(await at(i, 0).textContent(), value)
    assert.equal(await at(i, 0).evaluate((el) => parseFloat(el.style.height)), 38)
  }

  // Hinted advances and margins come from each cell's own face.
  assert.equal(await at(3, 0).textContent(), 'off...............')
  assert.equal(await at(3, 1).textContent(), '#######')
  assert.equal(await at(4, 1).textContent(), 'off........')
  // Trailing line breaks reserve blank lines without adding copied text.
  for (const [i, value] of ['A\n', 'A\n\n', '\n'].entries()) {
    const cell = at(5 + i, 0)
    assert.equal(
      await cell.evaluate((el) => parseFloat(el.style.height)),
      19 * value.split('\n').length,
    )
    assert.equal(await cell.textContent(), value)
    await cell.click()
    assert.equal(await copy(), value)
  }

  // Number precision follows the worksheet grid even when the
  // browser draws a border inside the cell. Copy keeps the full value.
  const decimal = '12.3456789123456'
  await open(
    'precision.xlsx',
    zipSync({
      ...bookParts,
      'xl/styles.xml': strToU8(`<styleSheet><fonts>
    <font><name val="Calibri"/><sz val="11"/></font>
    <font><name val="Meiryo"/><sz val="10"/><charset val="128"/></font>
    <font><name val="Meiryo UI"/><sz val="10"/><charset val="128"/></font></fonts>
    <borders><border/><border><left style="thin"/><right style="thin"/></border>
    <border><left style="thick"/><right style="thick"/></border></borders>
    <cellXfs><xf/><xf fontId="1" borderId="1"><alignment horizontal="left"/></xf>
    <xf fontId="2" borderId="2"><alignment horizontal="center"/></xf>
    <xf fontId="1" borderId="2" numFmtId="2"/></cellXfs></styleSheet>`),
      'xl/worksheets/a.xml': strToU8(`<worksheet><cols>
    <col min="1" max="1" width="9.733333"/><col min="2" max="2" width="10"/>
    <col min="3" max="3" width="9.333333"/></cols><sheetData>
    <row r="1"><c r="A1" s="1"><v>${decimal}</v></c><c r="B1" s="1"><v>${decimal}</v></c>
    <c r="C1" s="3"><v>12345.78</v></c></row>
    <row r="2"><c r="A2" s="2"><v>${decimal}</v></c><c r="B2" s="2"><v>${decimal}</v></c>
    <c r="C2" s="1"><v>-${decimal}</v></c></row></sheetData></worksheet>`),
    }),
  )
  for (const row of [0, 1]) {
    assert.equal(await at(row, 0).textContent(), '12.3457')
    assert.equal(await at(row, 1).textContent(), '12.34568')
  }
  assert.equal(await at(0, 2).textContent(), '12345.78')
  assert.equal(await at(1, 2).textContent(), '-12.346')
  await at(0, 1).click()
  assert.equal(await copy(), decimal)

  // The theme uses Calibri for ASCII dates. An explicit Yu Gothic
  // date needs a wider column and still fits at the grid boundary.
  const tabLabel = '夏'.repeat(6) + 'かえ' + '\t'.repeat(40) + '冬'.repeat(7)
  const referenceMarks = '夏' + '※'.repeat(14) + '冬'
  await open(
    'dates.xlsx',
    zipSync({
      ...bookParts,
      'xl/workbook.xml':
        strToU8(`<workbook xmlns:r="${rel}"><workbookPr defaultThemeVersion="124226"/>
      <sheets><sheet name="Dates" r:id="s"/></sheets></workbook>`),
      'xl/styles.xml': strToU8(`<styleSheet><fonts>
    <font><name val="Calibri"/><sz val="11"/></font>
    <font><name val="游ゴシック"/><sz val="11"/><charset val="128"/></font>
    <font><name val="游ゴシック"/><sz val="11"/><charset val="128"/><scheme val="minor"/></font>
    <font><name val="Calibri"/><sz val="11"/><scheme val="major"/></font>
    <font><name val="Arial"/><sz val="11"/><scheme val="minor"/></font></fonts>
    <borders><border/><border><left style="thin"/><right style="thin"/></border></borders>
    <cellXfs><xf/><xf fontId="1" numFmtId="14" borderId="1"/><xf fontId="2" numFmtId="14" borderId="1"/>
      <xf fontId="2"><alignment wrapText="1"/></xf>
      <xf fontId="1"><alignment wrapText="1"/></xf>
      <xf fontId="3"><alignment vertical="center" wrapText="1"/></xf>
      <xf fontId="4"><alignment vertical="center" wrapText="1"/></xf></cellXfs>
    </styleSheet>`),
      'xl/worksheets/a.xml':
        strToU8(`<worksheet><cols><col min="1" max="1" width="10.9375"/><col min="2" max="2" width="11"/>
      <col min="3" max="3" width="25.625"/><col min="4" max="4" width="30"/></cols>
    <sheetData><row r="1"><c r="A1" s="1"><v>45625</v></c><c r="B1" s="1"><v>45625</v></c></row>
    <row r="2"><c r="A2" s="2"><v>45625</v></c><c r="B2" s="2" t="str"><v>月</v></c></row>
      <row r="4" ht="37.5"><c r="C4" s="3" t="str"><v>1234夏の空（青色3種類別）</v></c></row>
      <row r="5"><c r="D5" s="4" t="str"><v>${referenceMarks}</v></c></row>
      <row r="6"><c r="C6" s="5" t="str"><v>1234夏の空（青色3種類別）</v></c></row>
      <row r="7"><c r="C7" s="6" t="str"><v>${'0'.repeat(24)}</v></c></row>
      <row r="8"><c r="D8" s="4" t="str"><v>${'夏'.repeat(28)}&#x3000;&#10;冬</v></c></row>
      <row r="9"><c r="C9" s="3" t="str"><v>② ${'夏'.repeat(15)}</v></c></row>
      <row r="10"><c r="C10" s="3" t="str"><v>夏${'①'.repeat(8)}冬</v></c></row>
      <row r="11"><c r="D11" s="4" t="str"><v>${tabLabel}</v></c></row>
      <row r="12"><c r="D12" s="4" t="str"><v>${tabLabel.replaceAll('\t', '')}</v></c></row>
      <row r="13"><c r="D13" s="4" t="str"><v>夏${'⇒'.repeat(13)}冬</v></c></row>
      <row r="14"><c r="D14" s="4" t="str"><v>夏${'ﾃﾞｰﾀ'.repeat(6)}ﾀ冬</v></c></row>
      <row r="15"><c r="C15" s="3" t="str"><v>夏${'■○●'.repeat(5)}○○○冬</v></c></row></sheetData>
    <mergeCells><mergeCell ref="A2:A3"/></mergeCells></worksheet>`),
    }),
  )
  assert.equal(await at(0, 0).textContent(), '#########')
  assert.equal(await at(0, 1).textContent(), '11/29/2024')
  assert.equal(await at(1, 0).textContent(), '11/29/2024')
  assert.match(await at(1, 1).evaluate((el) => el.style.fontFamily), /游ゴシック/)

  // Latin digits use the theme even alongside kana and ideographs.
  assert.equal(await at(3, 2).evaluate((el) => el.style.height), '19px')
  assert.match(await at(3, 2).evaluate((el) => el.style.fontFamily), /^Calibri.*游ゴシック/)

  // Explicit Yu Gothic wraps these marks on the full-width grid.
  assert.equal(await at(4, 3).evaluate((el) => el.style.height), '47px')
  assert.equal(await at(4, 3).textContent(), referenceMarks)

  // A Western cached name also yields to the applicable theme.
  assert.equal(await at(5, 2).evaluate((el) => el.style.height), '36px')
  assert.equal(await at(6, 2).evaluate((el) => el.style.height), '19px')

  // An ideographic space before a hard break still occupies a cell.
  // The ordinary space after a circled numeral can break first.
  assert.equal(await at(7, 3).evaluate((el) => el.style.height), '94px')
  assert.equal(await at(8, 2).evaluate((el) => el.style.height), '57px')

  // Calibri supplies the circled digits even without ASCII text.
  assert.equal(await at(9, 2).evaluate((el) => el.style.height), '38px')

  // A tab activates kana kerning without adding width in Yu Gothic.
  // The arrow still takes a full cell and the half-width kana fit.
  assert.equal(await at(10, 3).evaluate((el) => el.style.height), '23.5px')
  assert.equal(await at(11, 3).evaluate((el) => el.style.height), '47px')
  assert.equal(await at(12, 3).evaluate((el) => el.style.height), '47px')
  assert.equal(await at(13, 3).evaluate((el) => el.style.height), '23.5px')
  await at(10, 3).click()
  assert.equal(await copy(), tabLabel)

  // The theme uses narrower geometric marks than a Japanese cell.
  assert.equal(await at(14, 2).evaluate((el) => el.style.height), '19px')

  // Two levels use six spaces of Arial 16 Normal even on a Calibri 11 cell.
  await open(
    'indent.xlsx',
    zipSync({
      ...bookParts,
      'xl/styles.xml': strToU8(`<styleSheet>
    <fonts><font><name val="Arial"/><sz val="16"/></font><font><name val="Calibri"/><sz val="11"/></font></fonts>
    <cellStyleXfs><xf fontId="0"/></cellStyleXfs>
    <cellXfs><xf/><xf fontId="1" numFmtId="4"><alignment indent="2"/></xf>
     <xf fontId="1"><alignment horizontal="right" indent="2" wrapText="1"/></xf>
     <xf fontId="1"><alignment horizontal="left" indent="2" readingOrder="2" shrinkToFit="1"/></xf>
     <xf fontId="1"><alignment indent="2"/></xf>
    </cellXfs></styleSheet>`),
      'xl/worksheets/a.xml': strToU8(`<worksheet>
    <cols><col min="1" max="3" width="7.875"/></cols><sheetData>
    <row r="1"><c r="A1" s="1" t="str"><v>שלום</v></c>
    <c r="B1" s="1"><v>13405.37</v></c>
    <c r="C1" s="3" t="str"><v>ABC DEF GHI</v></c></row>
    <row r="2"><c r="A2" s="2" t="str"><v>ABC DEF GHI</v></c>
    <c r="B2" s="4"><v>13405.37</v></c></row>
    </sheetData></worksheet>`),
    }),
  )
  // General keeps its precision before fitting the indented label.
  assert.equal(await at(1, 1).textContent(), '############')
  assert.equal(await at(0, 0).evaluate((el) => el.style.paddingRight), '38px')
  assert.equal(await at(0, 1).textContent(), '############')
  assert.equal(await at(0, 2).evaluate((el) => el.style.paddingLeft), '38px')
  assert.match(await at(0, 2).evaluate((el) => el.firstElementChild.style.transform), /^scale\(0\./)
  assert.equal(await at(1, 0).evaluate((el) => el.style.height), '39px')

  // Large sheets can store entire blocks of styled blanks. A merge
  // or local jump must only affect its own cell in the block.
  const denseRow = '<row>' + '<c s="1"/>'.repeat(1000) + '</row>'
  await open(
    'styled.xlsx',
    zipSync({
      ...bookParts,
      'xl/styles.xml': strToU8(
        '<styleSheet><cellXfs><xf/><xf><alignment horizontal="center"/></xf></cellXfs></styleSheet>',
      ),
      'xl/worksheets/a.xml': strToU8(`<worksheet><sheetData>${denseRow.repeat(600)}
    <row><c><v>31</v></c></row></sheetData>
    <mergeCells><mergeCell ref="A1:B1"/></mergeCells>
    <hyperlinks><hyperlink ref="C1" location="A601"/></hyperlinks></worksheet>`),
    }),
  )
  await at(0, 3).click()
  assert.ok(await page.locator('#jump').isHidden())
  assert.equal(await at(0, 3).evaluate((el) => el.style.textAlign), 'center')
  await at(0, 2).click()
  await page.locator('#jump').click()
  assert.equal(await at(600, 0).textContent(), '31')

  // Large runs of single characters and empty caches cannot wrap.
  // Leave room to measure labels that can change the row height.
  const marks = '<c s="1" t="str"><v>☃</v></c><c s="1" t="str"><v/></c>'
  await open(
    'marks.xlsx',
    zipSync({
      ...bookParts,
      'xl/styles.xml': strToU8(
        '<styleSheet><fonts><font><name val="Calibri"/><sz val="11"/></font></fonts><cellXfs><xf/><xf><alignment wrapText="1"/></xf></cellXfs></styleSheet>',
      ),
      'xl/worksheets/a.xml': strToU8(`<worksheet><sheetData>
    <row ht="37.5">${marks.repeat(8192)}</row>
    <row ht="37.5"><c s="1" t="str"><v>A&#10;B</v></c></row>
    </sheetData></worksheet>`),
    }),
  )
  assert.equal(await at(0, 0).evaluate((el) => el.style.height), '19px')
  assert.equal(await at(1, 0).evaluate((el) => el.style.height), '38px')

  // Recompute automatic heights beside a vertical merge. Respect
  // the fixed height and include a formatted blank in the row baseline.
  await open(
    'heights.xlsx',
    zipSync({
      ...bookParts,
      'xl/styles.xml': strToU8(`<styleSheet>
    <fonts><font><name val="Calibri"/><sz val="11"/></font>
      <font><name val="Calibri"/><sz val="16"/></font>
      <font><name val="MS PGothic"/><sz val="12"/></font></fonts>
    <cellXfs><xf/><xf fontId="1"/><xf fontId="1"><alignment wrapText="1"/></xf>
      <xf fontId="2"><alignment vertical="center"/></xf>
      <xf fontId="2"><alignment vertical="top" wrapText="1"/></xf>
      <xf fontId="2"><alignment wrapText="1"/></xf>
    </cellXfs></styleSheet>`),
      'xl/worksheets/a.xml':
        strToU8(`<worksheet><cols><col min="3" max="3" style="3"/></cols><sheetData>
    <row r="1" ht="27"><c r="A1" t="str"><v>Group</v></c><c r="B1" s="1"><v>12</v></c></row>
    <row r="2" ht="9"><c r="B2" s="1"/></row>
    <row r="3" ht="27" thickBot="1"><c r="A3" s="1"/><c r="B3"><v>12</v></c></row>
    <row r="4" ht="27" customHeight="1"><c r="B4" s="1"><v>12</v></c></row>
    <row r="5" ht="27"><c r="A5" s="2" t="str"><v>A&#10;B</v></c><c r="B5"/></row>
    <row r="6"><c r="A6" s="1" t="str"><v>A</v></c><c r="B6"/></row>
    <row r="7"><c r="A7" s="2" t="str"><v>A</v></c><c r="B7" s="1"/></row>
    <row r="8"><c r="A8" s="2"/><c r="B8"/></row>
    <row r="9" ht="27"><c r="A9" s="2" t="str"><v/></c><c r="B9"/></row>
    <row r="10"><c r="A10" s="3"/><c r="B10"><v>1</v></c></row>
    <row r="11"><c r="A11" s="5"/><c r="B11"><v>1</v></c></row>
    <row r="12" ht="36"><c r="A12" s="4" t="str"><v>A&#10;B&#10;C</v></c></row>
    <row r="13" ht="36"><c r="A13" s="5" t="str"><v>A&#10;B&#10;C</v></c></row>
    </sheetData><mergeCells><mergeCell ref="A1:A3"/><mergeCell ref="A5:B5"/>
      <mergeCell ref="A6:B6"/><mergeCell ref="A7:B7"/>
      <mergeCell ref="A8:B8"/><mergeCell ref="A9:B9"/></mergeCells></worksheet>`),
    }),
  )
  // In a horizontal merge the unwrapped anchor and formatted blanks
  // set the baseline. A wrapped value (even an empty string) is clipped.
  for (const [i, height] of [19, 28, 28, 28, 19].entries())
    assert.equal(await at(i + 4, 0).evaluate((el) => parseFloat(el.style.height)), height)
  for (const [row, height] of [28, 28, 19.5, 36].entries())
    assert.equal(await at(row, 1).evaluate((el) => parseFloat(el.style.height)), height)

  // Both faces use 19 px lines. Only bottom-aligned labels need the
  // extra 1.5 px of descent from the adjacent Calibri cells.
  for (const [i, height] of [19, 20.5, 57, 58.5].entries())
    assert.equal(await at(i + 9, 0).evaluate((el) => parseFloat(el.style.height)), height)

  // Project the unkerned label and the two margins separately.
  // A quarter turn uses the horizontal grid allowance.
  await open(
    'diagonal.xlsx',
    zipSync({
      ...bookParts,
      'xl/styles.xml': strToU8(`<styleSheet>
      <fonts><font><name val="Arial"/><sz val="10"/></font>
        <font><name val="Yu Gothic UI"/><sz val="12"/></font>
        <font><name val="游ゴシック"/><sz val="12"/></font>
        <font><name val="Times New Roman"/><sz val="14"/></font></fonts>
      <cellXfs><xf/><xf fontId="1"><alignment textRotation="45"/></xf>
        <xf fontId="1"><alignment textRotation="30"/></xf>
        <xf fontId="1"><alignment textRotation="60"/></xf>
        <xf fontId="1"><alignment textRotation="90"/></xf>
        <xf fontId="2"><alignment textRotation="135"/></xf>
        <xf><alignment textRotation="90"/></xf>
        <xf fontId="3"><alignment textRotation="45"/></xf></cellXfs>
    </styleSheet>`),
      'xl/worksheets/a.xml': strToU8(`<worksheet><sheetData>
      <row r="1"><c r="A1" s="1" t="str"><v>a</v></c></row>
      <row r="2"><c r="A2" s="2" t="str"><v>0</v></c></row>
      <row r="3"><c r="A3" s="3" t="str"><v>aaaa</v></c></row>
      <row r="4"><c r="A4" s="4" t="str"><v>夏の山</v></c></row>
      <row r="5"><c r="A5" s="5" t="str"><v>ABCDEF</v></c></row>
      <row r="6"><c r="A6" s="6" t="str"><v>000000000000</v></c></row>
      <row r="7"><c r="A7" s="6" t="str"><v>TestABC</v></c></row>
      <row r="8"><c r="A8" s="7" t="str"><v>TestABC</v></c></row>
    </sheetData></worksheet>`),
    }),
  )
  for (const [row, height] of [28, 29.5, 44.5, 51.5, 68.5, 96, 60, 70].entries())
    assert.equal(await at(row, 0).evaluate((el) => parseFloat(el.style.height)), height)

  // Window2 follows the Number record in the BIFF8 stream.
  const legacy = legacyWorkbook()
  legacy.writeDoubleLE(0, 1536 + 69)
  await open('default.xls', legacy)
  assert.equal(await at(1, 2).textContent(), '0')
  legacy.write('3e0212000600', 1536 + 77, 'hex')
  legacy.write('0a000000', 1536 + 99, 'hex')
  await open('zero.xls', legacy)
  await at(1, 2).click()
  assert.equal(await at(1, 2).textContent(), '')
  assert.equal(await page.locator('#cell-value').textContent(), '0')

  // Without ROW, a number or a formatted blank can set the baseline.
  const stream = legacy.subarray(1536)
  stream.fill(0, 35)
  let offset = 35
  function record(id, size) {
    stream.writeUInt16LE(id, offset)
    stream.writeUInt16LE(size, offset + 2)
    offset += size + 4
    return stream.subarray(offset - size, offset)
  }
  for (const [name, size] of [
    ['Calibri', 11],
    ['Calibri', 16],
    ['Meiryo', 11],
  ]) {
    const font = record(0x31, 16 + name.length)
    font.writeUInt16LE(size * 20)
    font.writeUInt16LE(400, 6)
    font[14] = name.length
    font.write(name, 16)
  }
  for (let i = 0; i < 3; i++) record(0xe0, 20).writeUInt16LE(i)
  record(0xa, 0)
  stream.writeUInt32LE(offset, 24)
  record(0x809, 16).write('00061000', 'hex')
  record(0x27e, 10).write('00000000010032000000', 'hex') // RK 12 in A1
  record(0x201, 6).write('010000000100', 'hex') // Blank A2
  record(0x201, 6).write('010001000200', 'hex') // Blank B2, larger descent
  record(0x201, 6).write('020000000100', 'hex') // Blank A3
  record(0x208, 16).write('020000000100f000', 'hex') // Late ROW at 12 pt
  record(0xa, 0)
  await open('baseline.xls', legacy)
  for (const [row, height] of [28, 29.5, 16].entries())
    assert.equal(await at(row, 0).evaluate((el) => parseFloat(el.style.height)), height)
})

test('worksheet direction keeps cell reading order and physical alignment independent', async (t) => {
  const browser = await chromium.launch(
    process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: 'chrome' },
  )
  t.after(() => browser.close())
  const page = await browser.newPage({ offline: true, viewport: { width: 800, height: 640 } })
  const html = await readFile(new URL('../dist/folio.html', import.meta.url), 'utf8')
  const at = (col, row = 0) => page.locator('.cell[data-row="' + row + '"][data-col="' + col + '"]')
  const box = (index) =>
    at(index).evaluate((node) => {
      const { x, width } = node.getBoundingClientRect()
      return { x, width }
    })
  const open = async (name, buffer) => {
    await page.setContent(html)
    await page.setInputFiles('#picker', {
      name,
      mimeType: 'application/octet-stream',
      buffer: Buffer.from(buffer),
    })
    await at(0).waitFor()
    assert.ok((await box(0)).x > (await box(1)).x)
  }
  const style = (el) =>
    el.evaluate((node) => {
      const css = getComputedStyle(node)
      return [css.direction, css.textAlign]
    })
  await open(
    'reading.xlsx',
    zipSync({
      'xl/workbook.xml': strToU8(
        `<workbook xmlns:r="${rel}"><sheets><sheet name="Notes" r:id="s"/></sheets></workbook>`,
      ),
      'xl/_rels/workbook.xml.rels': strToU8(`<Relationships>
      <Relationship Id="s" Type="${rel}/worksheet" Target="a.xml"/>
      <Relationship Id="styles" Type="${rel}/styles" Target="styles.xml"/></Relationships>`),
      'xl/styles.xml': strToU8(
        '<styleSheet><cellXfs><xf/><xf><alignment readingOrder="1"/></xf><xf><alignment readingOrder="2"/></xf></cellXfs></styleSheet>',
      ),
      'xl/a.xml':
        strToU8(`<worksheet><sheetViews><sheetView rightToLeft="1"><pane state="frozen" xSplit="1" ySplit="1"/></sheetView></sheetViews>
      <sheetData><row r="1">
      <c r="A1" t="str" s="2"><v>A אב</v></c>
      <c r="B1" t="str" s="1"><v>אב A</v></c>
      <c r="C1" t="str"><v>אב A</v></c>
      <c r="D1" t="str"><v>١٢٣ مثال</v></c>
      <c r="Z1"><v>42</v></c></row><row r="80"><c r="Z80"><v>80</v></c></row></sheetData></worksheet>`),
    }),
  )
  assert.deepEqual(await style(at(0)), ['rtl', 'left'])
  assert.deepEqual(await style(at(1)), ['ltr', 'right'])
  assert.deepEqual(await style(at(2)), ['rtl', 'right'])
  assert.deepEqual(await style(at(3)), ['ltr', 'right'])
  assert.equal(await at(3).textContent(), '١٢٣ مثال')
  await at(0).click()
  await page.keyboard.press('ArrowLeft')
  assert.equal(await page.locator('#address').textContent(), 'B1')
  assert.equal(await page.locator('#cell-value').textContent(), 'אב A')
  const start = await box(0)
  await page.locator('.column[data-index="0"]').press('ArrowLeft')
  const wider = await box(0)
  assert.ok(wider.width > start.width && wider.x < start.x)
  // Check both axes synchronously, before a scroll listener can repaint.
  const stage = page.locator('#stage')
  const pinned = await stage.evaluate((stage) => {
    const cell = stage.querySelector('.cell[data-col="0"][data-row="0"]')
    const header = stage.querySelector('.corner')
    const positions = () =>
      [cell, header].map((el) => {
        const { x, y } = el.getBoundingClientRect()
        return [x, y]
      })
    const before = positions()
    stage.scrollTo(-300, 240)
    return { before, after: positions(), x: stage.scrollLeft, y: stage.scrollTop }
  })
  assert.equal(pinned.x, -300)
  assert.equal(pinned.y, 240)
  assert.deepEqual(pinned.after, pinned.before)
  // B1 can remain buffered just outside the viewport, but not at the far end.
  await stage.evaluate((stage) => stage.scrollTo(-stage.scrollWidth, stage.scrollHeight))
  await at(25, 79).waitFor()
  await page.waitForFunction(() => document.querySelector('.cell[data-col="1"]') === null)
  assert.equal((await box(0)).x, wider.x)

  const fit = page.locator('#fit')
  const overflow = () =>
    stage.evaluate((s) => [s.scrollWidth - s.clientWidth, s.scrollHeight - s.clientHeight])
  await fit.click()
  const [across, below] = await overflow()
  assert.equal(across, 0)
  assert.ok(below > 0)
  await fit.click()
  assert.deepEqual(await overflow(), [0, 0])
  await fit.click()
  assert.equal(await fit.textContent(), '100%')

  // Insert an RTL XF before the global EOF, adjust BoundSheet8, then
  // append Window2 after the Number record of the BIFF8 workbook.
  const legacy = legacyWorkbook()
  const book = legacy.subarray(1536)
  book.copyWithin(59, 35, 81)
  book.writeUInt32LE(63, 24)
  book.fill(0, 35, 59)
  book.write('e0001400', 35, 'hex')
  book[47] = 0x80
  book.write('3e0212005600', 101, 'hex')
  book.write('0a000000', 123, 'hex')
  await open('reading.xls', legacy)
  assert.deepEqual(await style(at(2, 1)), ['rtl', 'right'])
  assert.equal(await at(2, 1).textContent(), '12.75')
})

test('Center Across Selection keeps its neighbors independently selectable', async (t) => {
  const browser = await chromium.launch(
    process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: 'chrome' },
  )
  t.after(() => browser.close())
  const page = await browser.newPage({ offline: true })
  const html = await readFile(new URL('../dist/folio.html', import.meta.url), 'utf8')
  const at = (col, row = 1) => page.locator('.cell[data-row="' + row + '"][data-col="' + col + '"]')
  const check = async (name, bytes, key) => {
    await page.setContent(html)
    await page.setInputFiles('#picker', {
      name,
      mimeType: 'application/octet-stream',
      buffer: Buffer.from(bytes),
    })
    await at(2).waitFor()
    // Three visible columns put the label at the center of D2.
    const deviation = () =>
      page.evaluate(() => {
        const source = document.querySelector('.cell[data-col="2"][data-row="1"]')
        const neighbor = document.querySelector('.cell[data-col="3"][data-row="1"]')
        const range = document.createRange()
        range.selectNodeContents(document.createTreeWalker(source, NodeFilter.SHOW_TEXT).nextNode())
        const ink = range.getBoundingClientRect(),
          box = neighbor.getBoundingClientRect()
        return Math.abs(ink.left + ink.width / 2 - box.left - box.width / 2)
      })
    assert.ok((await deviation()) < 2)
    await page.locator('.column[data-index="3"]').press(key)
    assert.ok((await deviation()) < 2)
    await at(2).click()
    assert.equal(await page.locator('#cell-value').textContent(), await at(2).textContent())
    await page.keyboard.press(key)
    assert.equal(await page.locator('#address').textContent(), 'D2')
    assert.equal(await page.locator('#cell-value').textContent(), '')
    await at(3).click()
    assert.equal(await page.locator('#address').textContent(), 'D2')
  }
  await check(
    'span.xlsx',
    zipSync({
      'xl/workbook.xml': strToU8(
        `<workbook xmlns:r="${rel}"><sheets><sheet name="Span" r:id="s"/></sheets></workbook>`,
      ),
      'xl/_rels/workbook.xml.rels': strToU8(`<Relationships>
      <Relationship Id="s" Type="${rel}/worksheet" Target="a.xml"/>
      <Relationship Id="styles" Type="${rel}/styles" Target="styles.xml"/></Relationships>`),
      'xl/styles.xml': strToU8(
        '<styleSheet><cellXfs><xf/><xf><alignment horizontal="centerContinuous"/></xf></cellXfs></styleSheet>',
      ),
      'xl/a.xml':
        strToU8(`<worksheet><sheetViews><sheetView rightToLeft="1"><pane state="frozen" xSplit="3"/></sheetView></sheetViews>
      <cols><col min="5" max="5" hidden="1"/></cols><sheetData><row r="2">
      <c r="C2" t="str" s="1"><v>Plan</v></c><c r="D2" s="1"/>
      <c r="E2"><v>1</v></c><c r="F2" s="1"/>
      <c r="G2" t="str" s="1"><f>""</f><v/></c><c r="H2" s="1"/>
      </row></sheetData></worksheet>`),
    }),
    'ArrowLeft',
  )
  const legacy = legacyWorkbook()
  const book = legacy.subarray(1536)
  book.copyWithin(59, 35, 81)
  book.writeUInt32LE(63, 24)
  book.fill(0, 35, 59)
  book.write('e0001400', 35, 'hex') // XF, horizontal alignment 6
  book[45] = 0x26
  book.write('01020600010003000000010206000100040000000a000000', 101, 'hex') // Blank D2, E2, EOF
  await check('span.xls', legacy, 'ArrowRight')
})

test('isometric solids light the fill and pen without covering the background', async (t) => {
  const browser = await chromium.launch(
    process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: 'chrome' },
  )
  t.after(() => browser.close())
  const page = await browser.newPage({ offline: true })
  const module = await readFile(new URL('../dist/index.js', import.meta.url), 'utf8')
  const shape = (column, kind, view, dir, material = '') => `<p:sp><p:spPr>
    <a:xfrm><a:off x="${(20 + 120 * column) * 9525}" y="266700"/><a:ext cx="762000" cy="609600"/></a:xfrm>
    <a:prstGeom prst="${kind}"/><a:solidFill><a:srgbClr val="004080"/></a:solidFill>
    <a:ln w="76200"><a:solidFill><a:srgbClr val="804000"/></a:solidFill></a:ln>
    <a:scene3d><a:camera prst="isometric${view}"/><a:lightRig rig="threePt" dir="${dir}"/></a:scene3d>
    ${material ? `<a:sp3d prstMaterial="${material}"/>` : ''}
   </p:spPr></p:sp>`
  const bytes = zipSync({
    'ppt/presentation.xml':
      strToU8(`<p:presentation xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main" xmlns:r="${rel}">
    <p:sldIdLst><p:sldId id="256" r:id="a"/></p:sldIdLst>
    <p:sldSz cx="4572000" cy="1143000"/></p:presentation>`),
    'ppt/_rels/presentation.xml.rels': strToU8(`<Relationships>
    <Relationship Id="a" Type="${rel}/slide" Target="s.xml"/></Relationships>`),
    'ppt/s.xml':
      strToU8(`<p:sld xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"
    xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"><p:cSld><p:spTree>
    ${shape(0, 'rect', 'RightUp', 't')}${shape(1, 'star32', 'LeftUp', 't', 'warmMatte')}
    ${shape(2, 'roundRect', 'TopUp', 'bl')}${shape(3, 'cloudCallout', 'BottomUp', 't', 'matte')}
    </p:spTree></p:cSld></p:sld>`),
  })
  const samples = await page.evaluate(
    async ({ module, bytes }) => {
      const url = URL.createObjectURL(new Blob([module], { type: 'text/javascript' }))
      const { openPresentation } = await import(url)
      URL.revokeObjectURL(url)
      const deck = await openPresentation(new Uint8Array(bytes))
      const c = document.createElement('canvas').getContext('2d')
      c.canvas.width = 480
      c.canvas.height = 120
      await deck.renderSlide(0, c.canvas)
      const rgb = (x, y) => [...c.getImageData(x, y, 1, 1).data].slice(0, 3)
      // Projecting the left edge midpoint of the first shape gives (32,76).
      return [...[60, 180, 300, 420].map((x) => rgb(x, 60)), rgb(32, 76), rgb(36, 28)]
    },
    { module, bytes: [...bytes] },
  )
  const expected = [
    [16, 82, 149],
    [53, 119, 186],
    [28, 94, 161],
    [0, 66, 133],
    [149, 82, 16],
    [255, 255, 255],
  ]
  for (const [i, rgb] of samples.entries())
    assert.ok(
      rgb.every((v, j) => Math.abs(v - expected[i][j]) <= 3),
      JSON.stringify(samples),
    )
})

// Small in-memory EMF records in a 100 by 100 logical viewport.
function emfRecord(type, size, fields = {}) {
  const b = Buffer.alloc(size)
  b.writeUInt32LE(type)
  b.writeUInt32LE(size, 4)
  for (const [offset, value] of Object.entries(fields)) b.writeUInt32LE(value >>> 0, Number(offset))
  return b
}

function emfPicture(...records) {
  const header = emfRecord(1, 88, {
    16: 99,
    20: 99,
    32: 2540,
    36: 2540,
    40: 0x464d4520,
    44: 65536,
    52: records.length + 2,
    56: 8,
    72: 1000,
    76: 1000,
    80: 254,
    84: 254,
  })
  const bytes = Buffer.concat([header, ...records, emfRecord(14, 20, { 16: 20 })])
  bytes.writeUInt32LE(bytes.length, 48)
  return metafilePicture(bytes, 'grid.emf')
}

function metafilePicture(bytes, name) {
  return zipSync({
    ...parts,
    'ppt/slides/slide2.xml':
      strToU8(`<p:sld xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"
 xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="${rel}">
 <p:cSld><p:spTree><p:pic>
 <p:blipFill><a:blip r:embed="image"/></p:blipFill>
 <p:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="952500" cy="952500"/></a:xfrm>
 <a:prstGeom prst="rect"/></p:spPr></p:pic></p:spTree></p:cSld></p:sld>`),
    'ppt/slides/_rels/slide2.xml.rels': strToU8(
      `<Relationships><Relationship Id="image" Type="${rel}/image" Target="${name}"/></Relationships>`,
    ),
    ['ppt/slides/' + name]: bytes,
  })
}

test('DrawingML paints EMF text, selected brushes and paired transparency masks', async (t) => {
  const browser = await chromium.launch(
    process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: 'chrome' },
  )
  t.after(() => browser.close())
  const page = await browser.newPage({ offline: true })
  const module = await readFile(new URL('../dist/index.js', import.meta.url), 'utf8')
  const state = (type, value) => emfRecord(type, 12, { 8: value })
  const font = emfRecord(82, 332, { 8: 1, 12: -18, 28: 400 })
  font.write('Example', 40, 'utf16le')
  const label = emfRecord(84, 88, { 24: 1, 36: 6, 40: 6, 44: 2, 48: 76, 72: 80, 80: 48, 84: 12 })
  label.writeFloatLE(1, 28)
  label.writeFloatLE(1, 32)
  label.write('HH', 76, 'utf16le')
  const fill = [
    emfRecord(39, 24, { 8: 2, 16: 0xccccff }),
    state(37, 2),
    emfRecord(76, 100, { 32: 100, 36: 100, 40: 0xf00021 }),
  ]
  const text = emfPicture(
    ...fill,
    font,
    state(37, 1),
    state(18, 1),
    state(24, 0xff),
    state(22, 0),
    emfRecord(33, 8),
    state(24, 0),
    state(18, 2),
    state(25, 0xffffff),
    state(34, -1),
    label,
  )
  // Four pixels in a DWORD-aligned scanline. The lower row is stored first.
  const dib = (bits, rop, data) => {
    const b = emfRecord(81, 136, {
      32: 0,
      36: 0,
      40: 4,
      44: 2,
      48: 80,
      52: 48,
      56: 128,
      60: 8,
      68: rop,
      72: 100,
      76: 100,
      80: 40,
      84: 4,
      88: 2,
      92: (bits << 16) | 1,
      100: 8,
      112: bits === 1 ? 0 : 2,
      120: bits === 1 ? 0 : 0x0088cc,
      124: 0xffffff,
    })
    b.set(data, 128)
    return b
  }
  const mask = dib(1, 0xee0086, [0x30, 0, 0, 0, 0xc0])
  const ink = [1, 1, 0, 0, 0, 0, 1, 1]
  const masked = emfPicture(
    ...fill,
    mask,
    dib(8, 0x8800c6, ink),
    emfRecord(76, 100, { 32: 100, 36: 100, 40: 0xaa0029 }),
  )
  const copy = emfPicture(dib(8, 0xcc0020, ink))
  const overlap = Buffer.from(label)
  overlap.writeUInt32LE(76, 72)
  const invalid = emfPicture(
    ...fill,
    font,
    state(37, 1),
    state(24, 0xff),
    overlap,
    mask,
    dib(8, 0x8800c6, [8]),
  )
  // The equivalent WMF uses word-sized fields and signed 16-bit advances.
  const wmf = (kind, ...args) => [args.length + 3, 0, kind, ...args]
  const records = [
    ...wmf(0x20c, 100, 100),
    ...wmf(0x2fb, -18, 0, 0, 0, 400, 0, 0, 0, 0),
    ...wmf(0x12d, 0),
    ...wmf(0x102, 1),
    ...wmf(0x209, 255, 0),
    ...wmf(0xa32, 6, 6, 2, 0, 0x4848, 48, 12),
    ...wmf(0),
  ]
  const words = [1, 9, 0x300, 9 + records.length, 0, 1, 12, 0, 0, ...records]
  const legacy = Buffer.alloc(words.length * 2)
  words.forEach((word, i) => legacy.writeUInt16LE(word & 0xffff, i * 2))
  const wmfDoc = metafilePicture(legacy, 'grid.wmf')
  const result = await page.evaluate(
    async ({ module, files }) => {
      const url = URL.createObjectURL(new Blob([module], { type: 'text/javascript' }))
      const { openPresentation } = await import(url)
      URL.revokeObjectURL(url)
      const rows = []
      for (const file of files) {
        const deck = await openPresentation(new Uint8Array(file))
        const c = document.createElement('canvas').getContext('2d', { willReadFrequently: true })
        c.canvas.width = c.canvas.height = 100
        await deck.renderSlide(0, c.canvas)
        const pixel = (x, y) => [...c.getImageData(x, y, 1, 1).data].slice(0, 3)
        const red = (x) =>
          c
            .getImageData(x, 5, 20, 30)
            .data.some(
              (value, i, a) => i % 4 === 0 && value > 200 && a[i + 1] < 80 && a[i + 2] < 80,
            )
        rows.push([
          pixel(12, 25),
          pixel(88, 25),
          pixel(12, 75),
          pixel(88, 75),
          red(4),
          red(30),
          red(52),
        ])
        deck.dispose?.()
      }
      return rows
    },
    { module, files: [text, masked, copy, invalid, wmfDoc].map((b) => [...b]) },
  )
  const pink = [255, 204, 204],
    blue = [0, 136, 204],
    white = [255, 255, 255]
  assert.deepEqual(result[0].slice(1), [pink, pink, pink, true, false, true])
  assert.deepEqual(result[1].slice(0, 4), [blue, pink, pink, blue])
  assert.deepEqual(result[2].slice(0, 4), [blue, white, white, blue])
  assert.deepEqual(result[3], [pink, pink, pink, pink, false, false, false])
  assert.deepEqual(result[4].slice(4), [true, false, true])
})

test('DrawingML preserves packaged previews for missing SVG artwork', async (t) => {
  const browser = await chromium.launch(
    process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: 'chrome' },
  )
  t.after(() => browser.close())
  const page = await browser.newPage({ offline: true })
  const module = await readFile(new URL('../dist/index.js', import.meta.url), 'utf8')
  // A one-pixel green PNG. The embedded image stays outside the safe SVG subset.
  const green =
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR42mNQmpkEAAH+AR52+7NiAAAAAElFTkSuQmCC'
  const vector = (body) =>
    strToU8(`<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="100" height="100">
    <defs><image id="badge" width="100" height="100" xlink:href="data:image/png;base64,${green}"/></defs>
    <rect width="100" height="100" fill="blue"/>${body}</svg>`)
  const picture = (i, id, preview = 'preview') => `<p:pic>
    <p:blipFill><a:blip r:embed="${preview}"><a:extLst><a:ext>
    <asvg:svgBlip r:embed="${id}"/></a:ext></a:extLst></a:blip></p:blipFill>
    <p:spPr><a:xfrm><a:off x="${i * 190500}" y="0"/><a:ext cx="190500" cy="952500"/></a:xfrm>
    <a:prstGeom prst="rect"/></p:spPr></p:pic>`
  const links = ['preview', 'broken', 'used', 'unused', 'large', 'text'].map(
    (id, i) =>
      `<Relationship Id="${id}" Type="${rel}/image" Target="${id}.${i < 2 ? 'png' : 'svg'}"/>`,
  )
  const bytes = zipSync({
    ...parts,
    'ppt/slides/_rels/slide2.xml.rels': strToU8(`<Relationships>${links.join('')}</Relationships>`),
    'ppt/slides/slide2.xml':
      strToU8(`<p:sld xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"
      xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="${rel}" xmlns:asvg="http://schemas.microsoft.com/office/drawing/2016/SVG">
      <p:cSld><p:spTree>${picture(0, 'used')}${picture(1, 'used', 'broken')}${picture(2, 'unused')}
      ${picture(3, 'large')}${picture(4, 'text', 'absent')}</p:spTree></p:cSld></p:sld>`),
    'ppt/slides/preview.png': Buffer.from(green, 'base64'),
    'ppt/slides/broken.png': Buffer.from(green, 'base64').subarray(0, 24),
    'ppt/slides/used.svg': vector('<use xlink:href="#badge"/>'),
    // Neither invisible graphics nor empty labels require a preview.
    'ppt/slides/unused.svg': vector(`<style>.off{display:none}</style>
      <g display="none"><use href="#badge"/><rect width="100" height="100" fill="red"/></g>
      <image class="off" width="100" height="100" href="data:image/png;base64,${green}"/>
      <g opacity="0"><use href="#badge"/></g><text writing-mode="tb-rl"/>`),
    'ppt/slides/large.svg': strToU8(
      '<svg xmlns="http://www.w3.org/2000/svg" width="8000" height="100"><rect x="5000" width="3000" height="100" fill="red"/></svg>',
    ),
    'ppt/slides/text.svg': vector(
      '<text x="50" y="20" font-size="18" writing-mode="tb-rl" fill="white">HHHHH</text>',
    ),
  })
  const actual = await page.evaluate(
    async ({ module, bytes }) => {
      const url = URL.createObjectURL(new Blob([module], { type: 'text/javascript' }))
      const { openPresentation } = await import(url)
      URL.revokeObjectURL(url)
      const deck = await openPresentation(new Uint8Array(bytes))
      const c = document.createElement('canvas').getContext('2d', { willReadFrequently: true })
      c.canvas.width = c.canvas.height = 100
      await deck.renderSlide(0, c.canvas)
      const samples = [10, 30, 50, 76, 82].map((x) =>
        [...c.getImageData(x, 50, 1, 1).data].slice(0, 3),
      )
      const vertical = c.getImageData(84, 42, 12, 52).data.some((v, i) => i % 4 === 0 && v > 60)
      return { samples, vertical }
    },
    { module, bytes: [...bytes] },
  )
  assert.deepEqual(actual.samples, [
    [34, 153, 98],
    [0, 0, 255],
    [0, 0, 255],
    [255, 0, 0],
    [0, 0, 255],
  ])
  assert.equal(actual.vertical, true)
})

test('a slide camera projects the cropped picture and frame as one plane', async (t) => {
  const browser = await chromium.launch(
    process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: 'chrome' },
  )
  t.after(() => browser.close())
  const page = await browser.newPage({ offline: true })
  const module = await readFile(new URL('../dist/index.js', import.meta.url), 'utf8')
  const picture = (camera, effect = '') => [
    ...zipSync({
      'ppt/presentation.xml':
        strToU8(`<p:presentation xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main" xmlns:r="${rel}">
    <p:sldIdLst><p:sldId id="256" r:id="a"/></p:sldIdLst>
    <p:sldSz cx="2476500" cy="2095500"/></p:presentation>`),
      'ppt/_rels/presentation.xml.rels': strToU8(`<Relationships>
    <Relationship Id="a" Type="${rel}/slide" Target="s.xml"/></Relationships>`),
      'ppt/_rels/s.xml.rels': strToU8(`<Relationships>
    <Relationship Id="photo" Type="${rel}/image" Target="ink.svg"/></Relationships>`),
      'ppt/ink.svg': strToU8(`<svg xmlns="http://www.w3.org/2000/svg" width="200" height="120">
    <rect width="40" height="120" fill="red"/>
    <path d="M40 0H200V120H40Z M108 48V72H132V48Z" fill="blue" fill-rule="evenodd"/></svg>`),
      'ppt/s.xml':
        strToU8(`<p:sld xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"
    xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="${rel}">
    <p:cSld><p:spTree><p:pic>
    <p:blipFill><a:blip r:embed="photo"><a:alphaModFix amt="50000"/></a:blip>
    <a:srcRect l="20000"/><a:stretch><a:fillRect/></a:stretch></p:blipFill>
    <p:spPr><a:xfrm><a:off x="381000" y="476250"/><a:ext cx="1524000" cy="1143000"/></a:xfrm>
    <a:prstGeom prst="rect"/><a:ln w="57150"><a:solidFill><a:srgbClr val="00FF00"/></a:solidFill></a:ln>
    ${effect}<a:scene3d>${camera}
    <a:lightRig rig="threePt" dir="t"/></a:scene3d></p:spPr></p:pic></p:spTree></p:cSld></p:sld>`),
    }),
  ]
  const { samples, views, shadow } = await page.evaluate(
    async ({ module, bytes, presets, cast }) => {
      const url = URL.createObjectURL(new Blob([module], { type: 'text/javascript' }))
      const { openPresentation } = await import(url)
      URL.revokeObjectURL(url)
      const deck = await openPresentation(new Uint8Array(bytes))
      const c = document.createElement('canvas').getContext('2d')
      c.canvas.width = 260
      c.canvas.height = 220
      await deck.renderSlide(0, c.canvas)
      const rgb = (x, y) => [...c.getImageData(x, y, 1, 1).data].slice(0, 3)
      // At 30° yaw the far and near edges are x=53.3 and x=192.1.
      // Their top edges lie at y=52.2 and y=47.6, before the 6 px frame.
      const samples = [
        rgb(65, 42),
        rgb(120, 110),
        rgb(195, 110),
        ...Array.from({ length: 125 }, (_, i) => rgb(59 + i, 75)),
        rgb(178, 54),
      ]
      const views = []
      for (const data of presets) {
        const slide = await openPresentation(new Uint8Array(data))
        await slide.renderSlide(0, c.canvas)
        views.push([rgb(70, 166), rgb(170, 173), rgb(30, 110)].map(([r]) => r < 200))
      }
      const edge = await openPresentation(new Uint8Array(cast))
      await edge.renderSlide(0, c.canvas)
      // The shadow extends farther down the near edge. Its pen
      // remains opaque while the image casts a half-opacity mask.
      const shadow = [rgb(78, 211), rgb(178, 211), rgb(178, 180), rgb(158, 188)]
      return { samples, views, shadow }
    },
    {
      module,
      bytes: picture(
        '<a:camera prst="perspectiveLeft" fov="3600000"><a:rot lat="0" lon="1800000" rev="0"/></a:camera>',
      ),
      cast: picture(
        '<a:camera prst="perspectiveFront" fov="5700000"><a:rot lat="0" lon="3000000" rev="0"/></a:camera>',
        '<a:effectLst><a:outerShdw dir="5400000" dist="285750"><a:srgbClr val="000000"/></a:outerShdw></a:effectLst>',
      ),
      presets: [
        picture('<a:camera prst="orthographicFront" zoom="125000"/>'),
        picture('<a:camera prst="isometricOffAxis2Left"/>'),
        picture('<a:camera prst="isometricOffAxis1Right"/>'),
        picture('<a:camera prst="perspectiveHeroicExtremeLeftFacing"/>'),
        picture('<a:camera prst="perspectiveHeroicExtremeRightFacing"/>'),
        picture(
          '<a:camera prst="perspectiveLeft" zoom="125000"><a:rot lat="0" lon="0" rev="0"/></a:camera>',
        ),
      ],
    },
  )
  // Orthographic zoom stays centered. Opposite isometric and perspective
  // views tilt the lower edge in opposite directions. Explicit zero
  // rotation leaves only the zoom about the picture center.
  assert.deepEqual(views, [
    [true, true, true],
    [false, true, false],
    [true, false, false],
    [false, true, false],
    [true, false, false],
    [true, true, true],
  ])
  assert.deepEqual(shadow.slice(0, 3), [
    [255, 255, 255],
    [0, 0, 0],
    [0, 255, 0],
  ])
  assert.ok(shadow[3].every((channel) => Math.abs(channel - 127) <= 1))
  assert.deepEqual(samples.slice(0, 3), [
    [255, 255, 255],
    [255, 255, 255],
    [0, 255, 0],
  ])
  assert.ok(samples.slice(3).every(([r, g, b]) => r === g && Math.abs(r - 127) <= 1 && b === 255))
})

test('bidirectional slide text keeps logical selections, shaped ink and highlights', async (t) => {
  const browser = await chromium.launch(
    process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: 'chrome' },
  )
  t.after(() => browser.close())
  const page = await browser.newPage({ offline: true })
  const module = await readFile(new URL('../dist/index.js', import.meta.url), 'utf8')
  const bytes = zipSync({
    'ppt/presentation.xml':
      strToU8(`<p:presentation xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main" xmlns:r="${rel}">
    <p:sldIdLst><p:sldId id="256" r:id="a"/></p:sldIdLst>
    <p:sldSz cx="4572000" cy="2667000"/></p:presentation>`),
    'ppt/_rels/presentation.xml.rels': strToU8(`<Relationships>
    <Relationship Id="a" Type="${rel}/slide" Target="s.xml"/></Relationships>`),
    'ppt/s.xml':
      strToU8(`<p:sld xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"
    xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"><p:cSld><p:spTree>
    <p:sp><p:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="4572000" cy="2667000"/></a:xfrm></p:spPr>
    <p:txBody><a:bodyPr wrap="none"/>
    <a:p><a:pPr><a:defRPr lang="he-IL"/></a:pPr><a:r><a:t>שלום 12</a:t></a:r>
    <a:r><a:t>.34% </a:t></a:r><a:r><a:rPr><a:highlight><a:srgbClr val="00FF00"/></a:highlight></a:rPr>
    <a:t>עולם</a:t></a:r></a:p>
    <a:p><a:pPr rtl="1"><a:defRPr lang="he-IL"/></a:pPr><a:r><a:t>שלום ID-42 עולם</a:t></a:r></a:p>
    <a:p><a:pPr><a:defRPr lang="ar-SA"/></a:pPr><a:r><a:t>م</a:t></a:r>
    <a:r><a:rPr><a:solidFill><a:srgbClr val="FF0000"/></a:solidFill></a:rPr>
    <a:t>رحبا بكم</a:t></a:r></a:p>
    <a:p><a:pPr rtl="1"/><a:r><a:rPr lang="en-US"/><a:t>שלום ID-42 עולם</a:t></a:r></a:p>
    <a:p><a:r><a:rPr lang="he-IL"/><a:t>[UV] Red</a:t></a:r></a:p>
    <a:p><a:pPr rtl="1"/><a:r><a:rPr lang="he-IL"/><a:t>[UV] Red</a:t></a:r></a:p>
    <a:p><a:r><a:rPr lang="he-IL"/><a:t>אב (42) Tap</a:t></a:r></a:p>
    <a:p><a:r><a:rPr lang="he-IL"/><a:t>אב (B-2) - Tap</a:t></a:r></a:p>
    </p:txBody></p:sp></p:spTree></p:cSld></p:sld>`),
  })
  const { items, ink, highlight } = await page.evaluate(
    async ({ module, bytes }) => {
      const url = URL.createObjectURL(new Blob([module], { type: 'text/javascript' }))
      const { openDocument } = await import(url)
      URL.revokeObjectURL(url)
      const deck = await openDocument(new Uint8Array(bytes))
      const c = document.createElement('canvas').getContext('2d')
      c.canvas.width = 480
      c.canvas.height = 280
      const ink = []
      let highlight
      const at = (x, y) => c.getTransform().transformPoint(new DOMPoint(x, y))
      c.fillText = (text, x, y) => {
        const pt = at(x, y)
        if (text.trim()) ink.push({ text, x: pt.x, y: pt.y, dir: c.direction })
      }
      c.fillRect = (x, y) => {
        if (c.fillStyle === '#00ff00') highlight = at(x, y).x
      }
      const items = await deck.renderPage(0, c.canvas)
      deck.dispose()
      return { items: items.map((i) => i.text), ink, highlight }
    },
    { module, bytes: [...bytes] },
  )
  assert.deepEqual(items, [
    'שלום 12.34% עולם',
    'שלום ID-42 עולם',
    'مرحبا بكم',
    'שלום ID-42 עולם',
    '[UV] Red',
    '[UV] Red',
    'אב (42) Tap',
    'אב (B-2) - Tap',
  ])
  ink.sort((a, b) => a.y - b.y || a.x - b.x)
  const rows = new Map()
  for (const { text, y } of ink) rows.set(y, (rows.get(y) ?? '') + text)
  assert.deepEqual(
    [...rows.values()],
    [
      'עולם12.34%שלום',
      'עולם42ID-שלום',
      'بكم\u200dرحبام\u200d',
      'עולםID-42שלום',
      'deR]VU[',
      'deR]VU[',
      ')42(אבTap',
      'paT-)2-B(אב',
    ],
  )
  assert.equal(ink.find((i) => i.text === 'م\u200d').dir, 'rtl')
  assert.deepEqual(
    ink.filter((i) => i.text === ']').map((i) => i.dir),
    ['ltr', 'rtl'],
  )
  assert.equal(ink[0].x, highlight)
})
