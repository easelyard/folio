import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import test from 'node:test'
import { strToU8, zipSync } from 'fflate'
import { chromium } from 'playwright-core'

const ns = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main'
const rel = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships'
const selected = (line) => line.map((item) => item.text).join('')
const textLines = (items) => [...Map.groupBy(items, (item) => item.y).values()]

function relationships(...names) {
  return strToU8(`<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
    ${names.map((name) => `<Relationship Id="${name}" Type="${rel}/${name}" Target="${name}.xml"/>`).join('')}
  </Relationships>`)
}

const compressed = {
  'word/_rels/document.xml.rels': relationships('settings'),
  'word/settings.xml': strToU8(`<w:settings xmlns:w="${ns}">
    <w:characterSpacingControl w:val="compressPunctuation"/>
    <w:compat><w:balanceSingleByteDoubleByteWidth/><w:useFELayout/></w:compat>
  </w:settings>`),
}

async function openPage(t) {
  const browser = await chromium.launch(
    process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: 'chrome' },
  )
  t.after(() => browser.close())
  return browser.newPage({ offline: true })
}

async function renderPages(file) {
  const canvas = document.createElement('canvas')
  const pages = []
  for (let i = 0; i < file.pageCount; i++) pages.push(await file.renderPage(i, canvas))
  return pages
}

async function render(page, doc, inspect = renderPages, options) {
  const code = await readFile(new URL('../dist/index.js', import.meta.url), 'utf8')
  const file = await page.evaluateHandle(
    async ({ code, bytes, options }) => {
      const url = URL.createObjectURL(new Blob([code], { type: 'text/javascript' }))
      try {
        const api = await import(url)
        return await api.openDocument(new Uint8Array(bytes), options)
      } finally {
        URL.revokeObjectURL(url)
      }
    },
    { code, bytes: [...doc], options },
  )
  try {
    return await file.evaluate(inspect)
  } finally {
    await file.evaluate((file) => file.dispose?.())
    await file.dispose()
  }
}

test('Word anchors VML picture watermarks independently of repeated header text', async (t) => {
  const page = await openPage(t)
  const png = await page.evaluate(() => {
    const canvas = document.createElement('canvas')
    canvas.width = canvas.height = 1
    const c = canvas.getContext('2d')
    c.fillStyle = '#2080d8'
    c.fillRect(0, 0, 1, 1)
    return canvas.toDataURL().split(',')[1]
  })
  const picture = `<w:pict>
    <v:shapetype id="frame" o:spt="75" coordsize="21600,21600" path="m@0@0l@1@0@1@1@0@1xe">
      <v:formulas><v:f eqn="val 0"/><v:f eqn="val 21600"/></v:formulas>
    </v:shapetype>
    <v:shape type="#frame" style="position:absolute;width:4in;height:3in;z-index:-10;
      mso-position-horizontal:center;mso-position-horizontal-relative:margin;
      mso-position-vertical:center;mso-position-vertical-relative:page">
      <v:imagedata r:id="photo" gain="32768f" blacklevel=".25"/>
    </v:shape>
  </w:pict>`
  const file = (image) =>
    zipSync({
      'word/document.xml': strToU8(`<w:document xmlns:w="${ns}" xmlns:r="${rel}"><w:body>
      <w:p><w:r><w:t>Body</w:t><w:br w:type="page"/><w:t>Next</w:t></w:r></w:p>
      <w:sectPr><w:headerReference w:type="default" r:id="header"/>
        <w:pgSz w:w="12240" w:h="15840"/>
        <w:pgMar w:top="1440" w:bottom="1440" w:left="1440" w:right="2160" w:header="540"/>
      </w:sectPr></w:body></w:document>`),
      'word/_rels/document.xml.rels': relationships('header'),
      'word/header.xml': strToU8(`<w:hdr xmlns:w="${ns}" xmlns:r="${rel}"
      xmlns:v="urn:schemas-microsoft-com:vml" xmlns:o="urn:schemas-microsoft-com:office:office">
      <w:p><w:r>${image}<w:t>Tag</w:t></w:r></w:p></w:hdr>`),
      'word/_rels/header.xml.rels': strToU8(`<Relationships>
      <Relationship Id="photo" Type="${rel}/image" Target="media/mark.png"/>
    </Relationships>`),
      'word/media/mark.png': Buffer.from(png, 'base64'),
    })
  const control = await render(page, file(''))
  const observed = await render(page, file(picture), async (doc) => {
    const result = []
    const canvas = document.createElement('canvas')
    const c = canvas.getContext('2d', { willReadFrequently: true })
    for (let i = 0; i < doc.pageCount; i++) {
      const size = doc.pageSize(i)
      canvas.width = size.width
      canvas.height = size.height
      const items = await doc.renderPage(i, canvas)
      const pixel = (x, y) => [...c.getImageData(x, y, 1, 1).data]
      result.push({
        items,
        pixels: [pixel(191, 384), pixel(192, 384), pixel(575, 671), pixel(576, 671)],
      })
    }
    return result
  })
  const white = [255, 255, 255, 255],
    mark = [175, 223, 255, 255]
  assert.equal(observed.length, 2)
  assert.deepEqual(
    observed.map((p) => p.items),
    control,
  )
  for (const { pixels } of observed) assert.deepEqual(pixels, [white, mark, mark, white])
})

test('Word fits body page fields with the same spacing and alignment as literal values', async (t) => {
  const page = await openPage(t)
  const text = (value) => `<w:r><w:t xml:space="preserve">${value}</w:t></w:r>`
  const paragraph = (content, align = 'left') => `<w:p><w:pPr><w:jc w:val="${align}"/>
    <w:spacing w:before="0" w:after="0" w:lineRule="exact" w:line="360"/></w:pPr>${content}</w:p>`
  const file = (start, cached, literal) => {
    const field = (name, actual, complex = false) => {
      if (literal) return text(actual)
      return complex
        ? `<w:r><w:fldChar w:fldCharType="begin"/><w:instrText>${name}</w:instrText>
        <w:fldChar w:fldCharType="separate"/></w:r>${text(cached)}<w:r><w:fldChar w:fldCharType="end"/></w:r>`
        : `<w:fldSimple w:instr="${name}">${text(cached)}</w:fldSimple>`
    }
    const sentence = (value) => text('Page ') + value + text(' follows.')
    const row = paragraph(sentence(field('PAGE', start, true)), 'center')
    const tail = '<w:r><w:br w:type="page"/></w:r>' + text('Next')
    return zipSync({
      'word/document.xml': strToU8(`<w:document xmlns:w="${ns}"><w:body>
       ${paragraph(sentence(field('PAGE', start)))}
       ${paragraph(sentence(field('NUMPAGES', 10, true)), 'right')}
       ${paragraph(sentence(field('SECTIONPAGES', 10)), 'center')}
       <w:tbl><w:tblPr><w:tblLayout w:type="fixed"/></w:tblPr><w:tblGrid><w:gridCol w:w="3900"/></w:tblGrid>
         <w:tr><w:tc>${row}</w:tc></w:tr></w:tbl>
       ${paragraph(text('More') + tail.repeat(9))}
       <w:sectPr><w:pgNumType w:start="${start}"/></w:sectPr>
       </w:body></w:document>`),
    })
  }
  for (const [start, cached] of [
    [10, 1],
    [9, 10],
  ]) {
    const actual = await render(page, file(start, cached, false))
    const literal = await render(page, file(start, cached, true))
    assert.equal(actual.length, 10)
    assert.deepEqual(actual, literal)
  }
})

test('Word replaces a complete page field result and preserves locked and nested caches', async (t) => {
  const page = await openPage(t)
  const run = (content) => `<w:r>${content}</w:r>`
  const text = (value) => run(`<w:t>${value}</w:t>`)
  const begin = (code, lock = '') =>
    run(`<w:fldChar w:fldCharType="begin" ${lock}/><w:instrText>${code}</w:instrText>`)
  const separate = run('<w:fldChar w:fldCharType="separate"/>')
  const end = run('<w:fldChar w:fldCharType="end"/><w:t>!</w:t>')
  const field = (code, result, lock) => begin(code, lock) + separate + result + end
  const split = text('') + text('1') + text('2')
  const doc = zipSync({
    'word/document.xml': strToU8(`<w:document xmlns:w="${ns}"><w:body>
    <w:p>${field('PAGE', split)}${field('PAGE', '')}${text('After')}</w:p>
    <w:p>${field('PAGE', split, 'w:fldLock="1"')}<w:fldSimple w:instr="PAGE" w:fldLock="true">${split}</w:fldSimple></w:p>
    <w:p>${field('AUTHOR', split)}${field('IF', field('PAGE', split))}</w:p>
    <w:p>${field('IF', '<w:fldSimple w:instr="PAGE">' + split + '</w:fldSimple>')}</w:p>
    <w:p>${begin('IF') + field('PAGE', split) + separate + text('Yes') + end}</w:p>
    <w:p>${begin('PAGE') + separate + split}${text('After')}</w:p>
    <w:sectPr><w:pgNumType w:start="103"/></w:sectPr></w:body></w:document>`),
  })
  const [items] = await render(page, doc)
  assert.deepEqual(textLines(items).map(selected), [
    '103!103!After',
    '12!12',
    '12!12!!',
    '12!',
    'Yes!',
    '12After',
  ])
})

test('Word measures section and explicit page formats in the body and repeated stories', async (t) => {
  const page = await openPage(t)
  const text = (value) => `<w:r><w:t>${value}</w:t></w:r>`
  const line = (body) =>
    `<w:p><w:pPr><w:jc w:val="center"/></w:pPr>${text('[')}${body}${text(']')}</w:p>`
  const file = (format, actual, literal) => {
    const field = (code, value) =>
      literal ? text(value) : `<w:fldSimple w:instr="${code}">${text('1')}</w:fldSimple>`
    const complex = literal
      ? text('viii')
      : `<w:r><w:fldChar w:fldCharType="begin"/>
      <w:instrText>PAGE \\* ro</w:instrText></w:r><w:r><w:instrText>man \\* MERGEFORMAT</w:instrText>
      <w:fldChar w:fldCharType="separate"/></w:r>${text('1')}${text('2')}<w:r><w:fldChar w:fldCharType="end"/></w:r>`
    const body =
      line(field('PAGE', actual)) +
      line(complex) +
      line(field('PAGE \\* Arabic', 8)) +
      line(field('PAGE \\* alphabetic', 'h')) +
      line(field('PAGE \\* CardText', '1'))
    const row = line(field('PAGE', actual))
    return zipSync({
      'word/_rels/document.xml.rels': relationships('header', 'footer'),
      'word/header.xml': strToU8(`<w:hdr xmlns:w="${ns}">${line(field('PAGE', actual))}</w:hdr>`),
      'word/footer.xml': strToU8(
        `<w:ftr xmlns:w="${ns}">${line(field('NUMPAGES \\* ROMAN', 'I')) + line(field('SECTIONPAGES \\* ALPHABETIC', 'A')) + line(field('NUMPAGES', 1))}</w:ftr>`,
      ),
      'word/document.xml': strToU8(`<w:document xmlns:w="${ns}" xmlns:r="${rel}"><w:body>${body}
      <w:tbl><w:tblPr><w:tblLayout w:type="fixed"/></w:tblPr><w:tblGrid><w:gridCol w:w="3900"/></w:tblGrid>
        <w:tr><w:tc>${row}</w:tc></w:tr></w:tbl>
      <w:sectPr><w:headerReference w:type="default" r:id="header"/><w:footerReference w:type="default" r:id="footer"/>
       <w:pgNumType w:start="8" w:fmt="${format}"/></w:sectPr>
      </w:body></w:document>`),
    })
  }
  for (const [fmt, value] of [
    ['upperRoman', 'VIII'],
    ['decimalZero', '08'],
    ['custom', '1'],
  ]) {
    const actual = await render(page, file(fmt, value, false))
    const literal = await render(page, file(fmt, value, true))
    assert.deepEqual(actual, literal)
  }
})

test('Word keeps page fields with adjacent letters and punctuation', async (t) => {
  const page = await openPage(t)
  const run = (value) => `<w:r><w:t xml:space="preserve">${value}</w:t></w:r>`
  const file = (literal) => {
    const pair = (left, value, right, align = 'left') => {
      const code = value === 'A' ? 'PAGE \\* ALPHABETIC' : 'PAGE'
      const field = literal
        ? run(value)
        : `<w:fldSimple w:instr="${code}">${run('0')}</w:fldSimple>`
      return `<w:p><w:pPr><w:jc w:val="${align}"/></w:pPr>${run(left)}${field}${run(right)}</w:p>`
    }
    return zipSync({
      'word/_rels/document.xml.rels': relationships('header', 'footer', 'settings'),
      'word/settings.xml':
        strToU8(`<w:settings xmlns:w="${ns}"><w:compat><w:compatSetting w:name="compatibilityMode"
        w:uri="http://schemas.microsoft.com/office/word" w:val="15"/></w:compat></w:settings>`),
      'word/header.xml': strToU8(`<w:hdr xmlns:w="${ns}">${pair('/', 'A', ']', 'center')}</w:hdr>`),
      'word/footer.xml': strToU8(`<w:ftr xmlns:w="${ns}">${pair('-', '1', '-', 'right')}</w:ftr>`),
      'word/document.xml': strToU8(`<w:document xmlns:w="${ns}" xmlns:r="${rel}"><w:body>
        ${pair('V', 'A', 'V') + pair('Test V', 'A', 'V.') + pair('Test (', '1', ') end', 'right') + pair('-', '1', '-')}
        <w:sectPr><w:headerReference w:type="default" r:id="header"/><w:footerReference w:type="default" r:id="footer"/>
         <w:pgSz w:w="1740" w:h="12000"/><w:pgMar w:left="480" w:right="480" w:top="900" w:bottom="900" w:header="200" w:footer="200"/></w:sectPr>
        </w:body></w:document>`),
    })
  }
  assert.deepEqual(await render(page, file(false)), await render(page, file(true)))
})

test('Word kerns right tab text across runs and page fields', async (t) => {
  const page = await openPage(t)
  const run = (text) => `<w:r><w:rPr><w:rFonts w:ascii="Calibri" w:hAnsi="Calibri"/>
    <w:sz w:val="36"/><w:kern w:val="2"/></w:rPr><w:t>${text}</w:t></w:r>`
  const row = (content) => `<w:p><w:pPr><w:tabs><w:tab w:val="right" w:pos="7200"/>
    </w:tabs></w:pPr><w:r><w:tab/></w:r>${content}</w:p>`
  const field = `<w:fldSimple w:instr="PAGE \\* ALPHABETIC">${run('A')}</w:fldSimple>`
  const file = zipSync({
    'word/_rels/document.xml.rels': relationships('settings'),
    'word/settings.xml':
      strToU8(`<w:settings xmlns:w="${ns}"><w:compat><w:compatSetting w:name="compatibilityMode"
        w:uri="http://schemas.microsoft.com/office/word" w:val="15"/></w:compat></w:settings>`),
    'word/document.xml': strToU8(`<w:document xmlns:w="${ns}"><w:body>
      ${row(run('V') + field + run('V')) + row(run('V') + run('A') + run('V')) + row(run('VAV'))}
      ${row(run('“') + field) + row(run('“A'))}
      <w:sectPr/></w:body></w:document>`),
  })
  const [items] = await render(page, file)
  const starts = textLines(items.filter((i) => i.text.trim())).map((line) => line[0].x)
  assert.equal(starts.length, 5)
  assert.ok(Math.abs(starts[0] - starts[2]) < 0.05)
  assert.ok(Math.abs(starts[1] - starts[2]) < 0.05)
  assert.ok(Math.abs(starts[3] - starts[4]) < 0.05)
})

test('Word aligns trailing tabs and carries a wrapped page reference with its leader', async (t) => {
  const page = await openPage(t)
  const title = (align, tail) => `<w:p><w:pPr><w:tabs><w:tab w:val="center" w:pos="1200"/>
    <w:tab w:val="right" w:pos="2400"/></w:tabs><w:jc w:val="${align}"/></w:pPr>
    <w:r><w:t>Title</w:t>${tail}<w:t xml:space="preserve">  </w:t></w:r></w:p>`
  const row = (stop, contents) => `<w:p><w:pPr><w:tabs>
    <w:tab w:val="right" w:pos="${stop}" w:leader="dot"/></w:tabs></w:pPr>${contents}</w:p>`
  // Leave four points before the margin, less than the width of the page number.
  const heading = `<w:r><w:rPr><w:fitText w:id="1" w:val="3670"/></w:rPr>
    <w:t>Chapter</w:t></w:r><w:r><w:tab/></w:r>`
  const number = '<w:r><w:t>23</w:t></w:r>'
  const toc = `<w:fldSimple w:instr="TOC">${heading}<w:fldSimple w:instr="PAGEREF Ref">
    ${number}</w:fldSimple></w:fldSimple>`
  const file = zipSync({
    'word/document.xml': strToU8(`<w:document xmlns:w="${ns}"><w:body>
      ${title('center', '<w:tab/><w:tab/>') + title('right', '<w:tab/>')}
      ${row(3750, toc) + row(3240, heading + number)}
      <w:p><w:pPr><w:tabs><w:tab w:val="left" w:pos="3000"/><w:tab w:val="right" w:pos="3750"/>
        </w:tabs><w:ind w:right="870"/></w:pPr><w:fldSimple w:instr="TOC" w:fldLock="true">
        <w:r><w:t>Entry</w:t><w:tab/></w:r><w:fldSimple w:instr="PAGEREF Ref">${number}</w:fldSimple></w:fldSimple></w:p>
      <w:sectPr><w:pgSz w:w="5190" w:h="14400"/>
        <w:pgMar w:left="720" w:right="720" w:top="720" w:bottom="720"/></w:sectPr>
      </w:body></w:document>`),
  })
  const { items, ink } = await render(page, file, async (doc) => {
    const canvas = document.createElement('canvas')
    const ink = []
    canvas.getContext('2d').fillText = (s) => ink.push(s)
    const items = await doc.renderPage(0, canvas)
    return { items, ink: ink.join('') }
  })
  const lines = textLines(items)
  assert.deepEqual(lines.map(selected).slice(2), [
    'Chapter',
    '\t23',
    'Chapter',
    '\t23',
    'Entry\t23',
  ])
  assert.match(ink, /Chapter\.{10,}23Chapter\.{10,}23/)
  // The text area runs from 48 to 298 CSS pixels.
  assert.equal(Math.round(lines[0][0].x), 93)
  assert.equal(Math.round(lines[1][0].x), 218)
  // The locked entry uses the earlier left stop inside the right indent.
  assert.equal(Math.round(lines[6].at(-1).x), 248)
  for (const [index, target] of [
    [3, 298],
    [5, 264],
  ]) {
    const last = lines[index].at(-1)
    assert.equal(Math.round(last.x + last.width), target)
  }
})

test('Word aligns typed tabs before trailing spaces and decimal suffixes', async (t) => {
  const page = await openPage(t)
  const p = (align, text, tail = '', pos = 2400) => `<w:p><w:pPr><w:tabs>
    <w:tab w:val="${align}" w:pos="${pos}" w:leader="dot"/></w:tabs></w:pPr>
    <w:r><w:t>Title</w:t><w:tab/><w:t>${text}</w:t></w:r>
    <w:r><w:rPr><w:sz w:val="22"/></w:rPr><w:t xml:space="preserve">${tail}</w:t></w:r></w:p>`
  for (const mode of [14, 15]) {
    const doc = zipSync({
      'word/_rels/document.xml.rels': relationships('settings'),
      'word/settings.xml': strToU8(`<w:settings xmlns:w="${ns}"><w:compat>
      <w:compatSetting w:name="compatibilityMode" w:uri="http://schemas.microsoft.com/office/word" w:val="${mode}"/>
    </w:compat></w:settings>`),
      'word/document.xml': strToU8(`<w:document xmlns:w="${ns}"><w:body>
      ${['right', 'center', 'decimal'].map((a) => p(a, '12') + p(a, '12', '   ') + p(a, '12', '　')).join('')}
      ${p('decimal', '12%') + p('decimal', '12', ' miles') + p('decimal', '12.3')}
      ${p('right', '12', '', 4300) + p('right', '12', ' ', 4300)}
      <w:sectPr><w:pgSz w:w="5440" w:h="14400"/><w:pgMar w:left="720" w:right="720"/></w:sectPr>
    </w:body></w:document>`),
    })
    const [items] = await render(page, doc)
    const fields = items.filter((it) => it.text.startsWith('12'))
    assert.equal(fields.length, 14)
    for (const i of [0, 3, 6]) {
      assert.ok(Math.abs(fields[i].x - fields[i + 1].x) < 0.05)
      assert.ok(Math.abs(fields[i].x - fields[i + 2].x) < 0.05)
    }
    for (const item of fields.slice(9, 12)) assert.ok(Math.abs(item.x - fields[6].x) < 0.05)
    // A 215 pt stop lies beyond the 200 pt text area.
    for (const item of fields.slice(12))
      assert.ok(Math.abs((item.x + item.width) * 0.75 - (mode === 14 ? 251 : 236)) < 0.05)
  }
})

test('Word fits leader cells between printed paragraph and right tab edges', async (t) => {
  const page = await openPage(t)
  const title = (n) => '1.2.3　' + '春'.repeat(n)
  const row = (indent, text, bold, stop = 9628, size = 21) => `<w:p><w:pPr><w:tabs>
    <w:tab w:val="right" w:leader="dot" w:pos="${stop}"/></w:tabs><w:ind ${indent}/></w:pPr>
    <w:r><w:rPr><w:rFonts w:ascii="MS Gothic" w:eastAsia="MS Gothic"/>
    <w:sz w:val="${size}"/>${bold ? '<w:b/>' : ''}</w:rPr><w:t>${text}</w:t></w:r>
    <w:r><w:tab/><w:t>34</w:t></w:r></w:p>`
  const file = zipSync({
    ...compressed,
    'word/_rels/document.xml.rels': relationships('settings', 'styles'),
    'word/styles.xml':
      strToU8(`<w:styles xmlns:w="${ns}"><w:style w:type="paragraph" w:default="1" w:styleId="Normal">
      <w:rPr><w:rFonts w:ascii="Yu Mincho" w:eastAsia="Yu Mincho"/><w:sz w:val="21"/>
      <w:lang w:eastAsia="ja-JP"/></w:rPr></w:style></w:styles>`),
    'word/document.xml': strToU8(`<w:document xmlns:w="${ns}"><w:body>
      ${row('w:left="422" w:hanging="4" w:leftChars="199" w:hangingChars="2"', title(14), true)}
      ${row('w:left="423" w:hanging="4"', title(14), true)}
      ${row('w:left="419" w:hanging="4"', title(30), false)}
      ${row('w:left="423" w:hanging="4"', title(14), true, 9174)}
      ${row('w:left="407"', 'ABCDEFG　' + '春'.repeat(19), true, 9426, 23)}
      <w:sectPr><w:pgSz w:w="11906" w:h="15840"/>
      <w:pgMar w:left="1134" w:right="1134" w:top="720" w:bottom="720"/></w:sectPr>
    </w:body></w:document>`),
  })
  const counts = await render(page, file, async (doc) => {
    const canvas = document.createElement('canvas')
    const ink = []
    canvas.getContext('2d').fillText = (s) => ink.push(s)
    await doc.renderPage(0, canvas)
    return ink
      .join('')
      .match(/\.{2,}/g)
      ?.map((run) => run.length)
  })
  // Check adjacent indent positions, long regular and bold runs,
  // and a stop where the page number excludes one last cell.
  assert.deepEqual(counts, [91, 90, 32, 82, 57])
})

test('Word resolves shared header and footer fields at each section margin', async (t) => {
  const page = await openPage(t)
  const paragraph = (items, section = '') => `<w:p><w:pPr>
     <w:spacing w:before="0" w:after="0" w:line="360" w:lineRule="exact"/>${section}</w:pPr>${items}</w:p>`
  const field = (name) => `<w:fldSimple w:instr="${name}"><w:r><w:t>1</w:t></w:r></w:fldSimple>`
  const text = (value) => `<w:r><w:t>${value}</w:t></w:r>`
  const section = (first, left, edge) => `<w:sectPr>
   ${first ? '<w:headerReference w:type="default" r:id="header"/><w:footerReference w:type="default" r:id="footer"/><w:pgNumType w:start="9"/>' : ''}
    <w:pgSz w:w="7200" w:h="7200"/>
    <w:pgMar w:left="${left}" w:right="${2520 - left}" w:top="180" w:bottom="180" w:header="${edge}" w:footer="${edge}"/>
   </w:sectPr>`
  const doc = zipSync({
    'word/_rels/document.xml.rels': relationships('header', 'footer'),
    'word/header.xml': strToU8(
      `<w:hdr xmlns:w="${ns}">${paragraph(text('H') + field('PAGE'))}</w:hdr>`,
    ),
    'word/footer.xml': strToU8(
      `<w:ftr xmlns:w="${ns}">${paragraph(field('SECTIONPAGES') + text('/') + field('NUMPAGES'))}</w:ftr>`,
    ),
    'word/document.xml': strToU8(`<w:document xmlns:w="${ns}" xmlns:r="${rel}"><w:body>
       ${paragraph(text('Body'), section(true, 1080, 240))}
       ${paragraph(text('Body') + '<w:r><w:br w:type="page"/></w:r>' + text('Body'))}
       ${section(false, 1440, 420)}
       </w:body></w:document>`),
  })
  const observed = await render(page, doc)
  assert.deepEqual(observed.map(selected), ['H9Body1/3', 'H10Body2/3', 'H11Body2/3'])
  const [first, second] = observed
  // Same text width, different physical margins. The inherited header
  // moves down, the footer moves up and the body clears the header.
  assert.ok(second[1].width > first[1].width)
  for (const index of [0, 2, 3]) assert.equal(second[index].x - first[index].x, 24)
  assert.equal(Math.round(second[0].y - first[0].y), 12)
  assert.equal(Math.round(second[3].y - first[3].y), -12)
  for (const items of observed) assert.equal(Math.round(items[2].y - items[0].y), 24)
})

test('Word counts blank section sides in NUMPAGES only', async (t) => {
  const page = await openPage(t)
  const field = (name) => `<w:fldSimple w:instr="${name}"><w:r><w:t>1</w:t></w:r></w:fldSimple>`
  const text = (s) => `<w:r><w:t>${s}</w:t></w:r>`
  const section = (type = '', start = '') => `<w:sectPr>
    ${type && `<w:type w:val="${type}"/>`}${start && `<w:pgNumType w:start="${start}"/>`}
    </w:sectPr>`
  const paragraph = (label, props) => `<w:p><w:pPr>${props}</w:pPr>${text(label)}</w:p>`
  const breaks = `
      ${paragraph('B', section('', 1))}${paragraph('C', section('oddPage'))}${paragraph('D', section('evenPage'))}
      <w:p>${text('E')}</w:p>${section('evenPage', 5)}`
  const file = (setting, body) =>
    zipSync({
      'word/_rels/document.xml.rels': relationships('settings', 'header'),
      'word/settings.xml': strToU8(`<w:settings xmlns:w="${ns}">${setting}</w:settings>`),
      'word/header.xml': strToU8(`<w:hdr xmlns:w="${ns}"><w:p>
      ${field('PAGE')}${text('/')}${field('SECTIONPAGES')}${text('/')}${field('NUMPAGES')}
    </w:p></w:hdr>`),
      'word/document.xml': strToU8(`<w:document xmlns:w="${ns}" xmlns:r="${rel}"><w:body>
      ${paragraph('A', '<w:sectPr><w:headerReference w:type="default" r:id="header"/></w:sectPr>')}
      ${body}
    </w:body></w:document>`),
    })
  const read = async (setting, body = breaks) =>
    (await render(page, file(setting, body))).map(selected).join('|')
  assert.equal(await read('<w:mirrorMargins w:val="0"/>'), '1/1/6A|1/1/6B||3/1/6C|4/1/6D|6/1/6E')
  assert.equal(await read('<w:mirrorMargins/>'), '1/1/8A||1/1/8B||3/1/8C|4/1/8D||6/1/8E')
  assert.equal(await read('<w:evenAndOddHeaders/>'), '1/1/8A||1/1/8B||3/1/8C|D||E')
  const shared = `<w:p>${text('B')}<w:r><w:br w:type="page"/></w:r>${text('C')}</w:p>
    ${section('continuous', 2)}`
  assert.equal(await read('', shared), '1/1/2AB|3/2/2C')
  assert.equal(await read('<w:mirrorMargins/>', shared), '1/1/2AB|2/2/2C')
})

test('Word places footnotes below text, restarts on physical pages and emits section endnotes', async (t) => {
  const page = await openPage(t)
  const part = (kind, ids) =>
    strToU8(
      `<w:${kind}s xmlns:w="${ns}">${ids
        .map(
          (i) => `
    <w:${kind} w:id="${i}"><w:p><w:r><w:${kind}Ref/><w:t>N${i}</w:t></w:r></w:p></w:${kind}>`,
        )
        .join('')}</w:${kind}s>`,
    )
  const doc = zipSync({
    'word/_rels/document.xml.rels': relationships('settings', 'footnotes', 'endnotes'),
    'word/settings.xml': strToU8(
      `<w:settings xmlns:w="${ns}"><w:endnotePr><w:pos w:val="sectEnd"/></w:endnotePr></w:settings>`,
    ),
    'word/footnotes.xml': part('footnote', [1, 2, 3]),
    'word/endnotes.xml': part('endnote', [4]),
    'word/document.xml': strToU8(`<w:document xmlns:w="${ns}"><w:body>
      <w:p><w:pPr><w:sectPr>
        <w:footnotePr><w:pos w:val="beneathText"/><w:numFmt w:val="upperLetter"/><w:numRestart w:val="eachPage"/></w:footnotePr>
        <w:endnotePr><w:numFmt w:val="upperRoman"/><w:numStart w:val="4"/></w:endnotePr>
      </w:sectPr></w:pPr><w:r><w:t>One</w:t><w:footnoteReference w:id="1"/><w:t>Two</w:t><w:footnoteReference w:id="2"/>
        <w:br w:type="page"/><w:t>Three</w:t><w:footnoteReference w:id="3"/><w:t>Four</w:t><w:endnoteReference w:id="4"/>
      </w:r></w:p>
      <w:p><w:r><w:t>Last</w:t></w:r></w:p><w:sectPr/>
    </w:body></w:document>`),
  })
  const pages = await render(page, doc)
  assert.deepEqual(pages.map(selected), ['OneATwoBAN1BN2', 'ThreeAFourIVIVN4AN3', 'Last'])
  assert.equal(pages[0][0].y, pages[0][1].y)
  for (const items of pages.slice(0, 2)) {
    const gap = items.at(-1).y - items[0].y
    assert.ok(gap > 0 && gap < 180)
  }
})

test('Word uses the leading run size and horizontal scale for character indents', async (t) => {
  const page = await openPage(t)
  const hanging = (a, b, override = '') => `<w:p><w:pPr>
 <w:pStyle w:val="Narrow"/><w:ind w:left="480" w:hanging="480" w:hangingChars="200"/>
 </w:pPr><w:r>${override}<w:lastRenderedPageBreak/><w:t>${a}</w:t></w:r>
 <w:r><w:rPr><w:w w:val="100"/></w:rPr><w:br/><w:t>${b}</w:t></w:r></w:p>`
  const doc = zipSync({
    'word/_rels/document.xml.rels': relationships('styles'),
    'word/styles.xml': strToU8(`<w:styles xmlns:w="${ns}">
 <w:style w:type="paragraph" w:styleId="Narrow"><w:name w:val="Narrow"/>
 <w:rPr><w:w w:val="75"/><w:sz w:val="24"/></w:rPr></w:style></w:styles>`),
    'word/document.xml': strToU8(`<w:document xmlns:w="${ns}"><w:body>
 <w:p><w:r><w:t>A</w:t></w:r></w:p>
 <w:p><w:pPr><w:ind w:firstLineChars="200" w:firstLine="240"/></w:pPr>
 <w:r><w:rPr><w:sz w:val="18"/></w:rPr><w:br w:type="page"/></w:r>
 <w:r><w:rPr><w:sz w:val="24"/></w:rPr><w:t>B</w:t></w:r></w:p>
 ${hanging('C', 'D')}${hanging('E', 'F', '<w:rPr><w:w w:val="100"/></w:rPr>')}
 <w:sectPr><w:pgMar w:left="720" w:top="720" w:right="720" w:bottom="720"/></w:sectPr>
 </w:body></w:document>`),
  })
  const pages = await render(page, doc)
  assert.deepEqual(pages.map(selected), ['A', 'BCDEF'])
  // Two 9 pt cells and two 12 pt cells at 75% width both span 24 px.
  assert.deepEqual(
    pages[1].map((item) => Math.round(item.x)),
    [72, 48, 72, 48, 80],
  )
})

test('Word balances leading spaces after automatic note marks', async (t) => {
  const page = await openPage(t)
  const note = (label, raised = true) => {
    const face =
      '<w:rFonts w:ascii="Calibri" w:hAnsi="Calibri" w:eastAsia="Calibri"/><w:sz w:val="21"/><w:lang w:eastAsia="zh-CN"/>'
    const mark = raised ? '<w:vertAlign w:val="superscript"/>' : ''
    return `<w:p><w:r><w:rPr>${face}${mark}</w:rPr>${label}</w:r>
      <w:r><w:rPr>${face}</w:rPr><w:t xml:space="preserve"> </w:t></w:r>
      <w:r><w:rPr>${face}</w:rPr><w:t>Title</w:t></w:r></w:p>`
  }
  for (const east of [false, true]) {
    const doc = zipSync({
      'word/_rels/document.xml.rels': relationships('settings', 'endnotes'),
      'word/settings.xml': strToU8(`<w:settings xmlns:w="${ns}"><w:compat>
        <w:balanceSingleByteDoubleByteWidth/>${east ? '<w:useFELayout/>' : ''}
      </w:compat></w:settings>`),
      'word/document.xml': strToU8(`<w:document xmlns:w="${ns}"><w:body>
        ${note('<w:t>i</w:t>')}<w:p><w:r><w:endnoteReference w:id="1"/><w:endnoteReference w:id="2"/></w:r></w:p>
        <w:sectPr/></w:body></w:document>`),
      'word/endnotes.xml': strToU8(`<w:endnotes xmlns:w="${ns}">
        <w:endnote w:id="1">${note('<w:endnoteRef/>')}</w:endnote>
        <w:endnote w:id="2">${note('<w:endnoteRef/>', false)}</w:endnote></w:endnotes>`),
    })
    const [items] = await render(page, doc)
    const spaces = items.filter((item) => item.text === ' ').map((item) => item.width)
    assert.equal(spaces.length, 3)
    const [ordinary, raised, baseline] = spaces
    assert.ok(ordinary < 6)
    if (east) {
      // Half the 14 px em after a superscript, the Latin average otherwise.
      assert.equal(raised, 7)
      assert.ok(Math.abs(baseline - 7.3) < 0.05)
    } else assert.deepEqual([raised, baseline], [ordinary, ordinary])
  }
})

// Five lines fit with a 12 pt gap before X. The bare section mark
// absorbs 2 pt of the 6 pt space above X and adds no line of its own.
test('Word balances newspaper columns before a continuous section and honors explicit breaks', async (t) => {
  const page = await openPage(t)
  const section = (contents = '') => `<w:sectPr>
    <w:pgSz w:w="12240" w:h="3480"/>
    <w:pgMar w:top="720" w:bottom="720" w:left="720" w:right="720"/>${contents}</w:sectPr>`
  const p = (s, props = '', spacing = 'w:after="0"') => `<w:p><w:pPr>
    <w:spacing w:line="360" w:lineRule="exact" ${spacing}/>${props}
    </w:pPr><w:r><w:t>${s}</w:t></w:r></w:p>`
  const doc = zipSync({
    'word/document.xml': strToU8(`<w:document xmlns:w="${ns}">
    <w:body>
      ${p('A')}${p('B')}${p('C')}${p('D')}${p('E', section('<w:cols w:num="2" w:space="480"/>'))}
      ${p('F', '', 'w:after="160"')}
      <w:p><w:pPr><w:spacing w:after="40"/>${section('<w:type w:val="continuous"/>')}</w:pPr></w:p>
      ${p('</w:t><w:lastRenderedPageBreak/><w:t>X', '', 'w:before="120" w:after="0"')}
      ${p('Y</w:t><w:br w:type="page"/><w:br/><w:t>Z</w:t><w:br w:type="page"/><w:t>')}
      <w:p><w:pPr><w:spacing w:line="540" w:lineRule="exact"/>${section('<w:type w:val="continuous"/>')}</w:pPr></w:p>
      ${p('G</w:t><w:br w:type="column"/><w:t>H</w:t><w:br w:type="page"/><w:t>I')}
      <w:p><w:pPr>${section('<w:cols w:num="2" w:equalWidth="0"><w:col w:w="3120" w:space="600"/><w:col w:w="7080"/></w:cols>')}</w:pPr></w:p>
      ${p('J').repeat(4)}${p('J', section())}
      ${p('K').repeat(14)}${p('K', section('<w:type w:val="continuous"/><w:cols w:num="3" w:space="540"/>'))}
      ${p('L', section('<w:type w:val="continuous"/>'))}
      <w:p><w:pPr><w:spacing w:after="0" w:line="240" w:lineRule="auto"/><w:widowControl w:val="0"/></w:pPr><w:r><w:rPr>
        <w:rFonts w:eastAsia="PMingLiU"/><w:sz w:val="20"/>
      </w:rPr><w:t>${'漢'.repeat(20)}</w:t></w:r></w:p>
      ${section('<w:cols w:num="2" w:equalWidth="0"><w:col w:w="720" w:space="9780"/><w:col w:w="300"/></w:cols><w:docGrid w:type="lines" w:linePitch="345"/>')}
    </w:body></w:document>`),
  })
  const rendered = await render(page, doc)
  const lastTop = rendered.at(-1)[0].y
  const pages = rendered.map((items) =>
    items.map(({ text, x, y }) => [text, Math.round(x), Math.round(y - items[0].y)]),
  )
  // PMingLiU's baseline sits 0.30 em below the grid center.
  assert.ok(Math.abs(lastTop - 52.04) < 0.15)
  assert.deepEqual(pages, [
    [
      ['A', 48, 0],
      ['B', 48, 24],
      ['C', 48, 48],
      ['D', 424, 0],
      ['E', 424, 24],
      ['F', 48, 72],
      ['X', 48, 112],
    ],
    // Z takes the 27 pt line spacing of the section mark after its page break.
    [
      ['Y', 48, 0],
      ['Z', 48, 34],
    ],
    [
      ['G', 48, 0],
      ['H', 296, 0],
    ],
    [['I', 48, 0]],
    // The five rows leave less than one line on the shared page.
    // All three columns must start on the following page.
    Array.from({ length: 5 }, (_, i) => ['J', 48, i * 24]),
    [48, 300, 552].flatMap((x) => Array.from({ length: 5 }, (_, i) => ['K', x, i * 24])),
    [['L', 48, 0]],
    // The sixth line's unused leading extends past the margin.
    // Its text still uses the wide column before the switch.
    [
      ...Array.from({ length: 6 }, (_, i) => ['漢漢漢', 48, i * 23]),
      ['漢', 748, 0],
      ['漢', 748, 23],
    ],
  ])
})

test('Word wraps both sides of an anchored shape across paragraphs', async (t) => {
  const page = await openPage(t)
  const text = '春夏秋冬青山白雲'
  const p = (s, anchor = '') => `<w:p><w:pPr>
   <w:spacing w:before="0" w:after="0" w:line="360" w:lineRule="exact"/></w:pPr>
   <w:r>${anchor}</w:r><w:r><w:rPr><w:rFonts w:eastAsia="SimSun"/><w:sz w:val="24"/></w:rPr><w:t>${s}</w:t></w:r></w:p>`
  const shape = `<w:drawing><wp:anchor distL="38100" distR="38100">
    <wp:positionH relativeFrom="column"><wp:align>center</wp:align></wp:positionH>
    <wp:positionV relativeFrom="paragraph"><wp:posOffset>0</wp:posOffset></wp:positionV>
    <wp:extent cx="457200" cy="457200"/><wp:wrapSquare wrapText="bothSides"/>
    <a:graphic><a:graphicData><wps:wsp><wps:spPr><a:prstGeom prst="rect"/></wps:spPr>
    </wps:wsp></a:graphicData></a:graphic></wp:anchor></w:drawing>`
  const doc = zipSync({
    'word/document.xml': strToU8(`<w:document xmlns:w="${ns}"
      xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing"
      xmlns:wps="http://schemas.microsoft.com/office/word/2010/wordprocessingShape"
      xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main">
      <w:body>${p(text, shape)}${p(text + text)}
      <w:sectPr><w:pgSz w:w="4320" w:h="4320"/>
      <w:pgMar w:left="720" w:right="720" w:top="720" w:bottom="720"/></w:sectPr>
      </w:body></w:document>`),
  })
  const [items] = await render(page, doc)
  assert.equal(selected(items), text.repeat(3))
  assert.deepEqual(
    textLines(items).map((line) => line.map((item) => Math.round(item.x))),
    [[48, 172], [48, 172], [48]],
  )
})

test('Word repeats the same letter in list, note and page numbers after Z', async (t) => {
  const page = await openPage(t)
  const item = `<w:p><w:pPr><w:numPr><w:numId w:val="1"/></w:numPr></w:pPr><w:r><w:t>L</w:t></w:r></w:p>`
  const doc = zipSync({
    'word/_rels/document.xml.rels': relationships('numbering', 'footnotes'),
    'word/numbering.xml': strToU8(`<w:numbering xmlns:w="${ns}">
      <w:abstractNum w:abstractNumId="0"><w:lvl w:ilvl="0"><w:start w:val="26"/><w:numFmt w:val="upperLetter"/>
       <w:suff w:val="nothing"/><w:lvlText w:val="%1."/></w:lvl></w:abstractNum>
      <w:num w:numId="1"><w:abstractNumId w:val="0"/></w:num></w:numbering>`),
    'word/footnotes.xml': strToU8(`<w:footnotes xmlns:w="${ns}">
      <w:footnote w:id="1"><w:p><w:r><w:footnoteRef/><w:t>N</w:t></w:r></w:p></w:footnote></w:footnotes>`),
    'word/document.xml': strToU8(`<w:document xmlns:w="${ns}"><w:body>${item.repeat(3)}
      <w:p><w:fldSimple w:instr="PAGE \\* ALPHABETIC"><w:r><w:t>1</w:t></w:r></w:fldSimple>
       <w:r><w:footnoteReference w:id="1"/></w:r></w:p>
      <w:sectPr><w:footnotePr><w:numFmt w:val="lowerLetter"/><w:numStart w:val="54"/></w:footnotePr>
       <w:pgNumType w:start="52"/></w:sectPr></w:body></w:document>`),
  })
  const [items] = await render(page, doc)
  assert.equal(selected(items), 'Z.LAA.LBB.LZZbbbbbbN')
})

test('Word resolves list number width from the level, paragraph mark and style', async (t) => {
  const page = await openPage(t)
  const width = (scale) => (scale ? `<w:rPr><w:w w:val="${scale}"/></w:rPr>` : '')
  const p = (id, mark, run) => `<w:p><w:pPr><w:pStyle w:val="Heading"/>
    <w:numPr><w:numId w:val="${id}"/></w:numPr>${width(mark)}</w:pPr>
    <w:r>${width(run)}<w:t>青山</w:t></w:r></w:p>`
  const list = (id, scale) => `<w:abstractNum w:abstractNumId="${id}">
    <w:lvl w:ilvl="0"><w:start w:val="1"/><w:numFmt w:val="decimal"/><w:lvlText w:val="%1."/>
    <w:pPr><w:ind w:left="720" w:hanging="720"/></w:pPr>${width(scale)}</w:lvl></w:abstractNum>`
  const doc = zipSync({
    'word/_rels/document.xml.rels': relationships('styles', 'numbering'),
    'word/styles.xml': strToU8(`<w:styles xmlns:w="${ns}">
      <w:style w:type="paragraph" w:styleId="Heading"><w:rPr><w:rFonts w:ascii="MS Mincho" w:eastAsia="MS Mincho"/>
        <w:w w:val="95"/><w:sz w:val="24"/><w:lang w:eastAsia="ja-JP"/></w:rPr></w:style>
    </w:styles>`),
    'word/numbering.xml': strToU8(`<w:numbering xmlns:w="${ns}">${list(0)}${list(1, 80)}
      ${[1, 2, 3, 4, 5].map((id) => `<w:num w:numId="${id}"><w:abstractNumId w:val="${id === 4 ? 1 : 0}"/></w:num>`).join('')}
    </w:numbering>`),
    'word/document.xml': strToU8(`<w:document xmlns:w="${ns}"><w:body>
      ${p(1, 100, 100)}${p(2)}${p(3, undefined, 100)}${p(4, 100, 75)}${p(5, 100)}
    </w:body></w:document>`),
  })
  const [items] = await render(page, doc)
  const labels = items.filter((item) => item.text === '1.').map((item) => item.width)
  assert.equal(labels.length, 5)
  const [full, inherited, body, level, mark] = labels
  assert.equal(mark, full)
  assert.equal(body, inherited)
  assert.ok(Math.abs(inherited / full - 0.95) < 0.01)
  assert.ok(Math.abs(level / full - 0.8) < 0.01)
})

test('Word combines the marker ascent with the body descent in Japanese lists', async (t) => {
  const page = await openPage(t)
  const p = (rule, line, snap = 1) =>
    `<w:p><w:pPr>
    <w:numPr><w:numId w:val="1"/></w:numPr><w:snapToGrid w:val="${snap}"/>
    <w:spacing w:line="${line}" w:lineRule="${rule}" w:after="0"/></w:pPr>
    <w:r><w:rPr><w:rFonts w:eastAsia="MS PMincho"/><w:sz w:val="24"/></w:rPr>
    <w:t>東</w:t></w:r></w:p>`.repeat(2)
  const doc = zipSync({
    'word/_rels/document.xml.rels': relationships('numbering'),
    'word/numbering.xml': strToU8(`<w:numbering xmlns:w="${ns}">
    <w:abstractNum w:abstractNumId="0"><w:lvl w:ilvl="0">
    <w:numFmt w:val="bullet"/><w:lvlText w:val="・"/>
    <w:rPr><w:rFonts w:eastAsia="Yu Gothic Light"/><w:sz w:val="24"/></w:rPr>
    </w:lvl></w:abstractNum><w:num w:numId="1"><w:abstractNumId w:val="0"/></w:num>
   </w:numbering>`),
    'word/document.xml': strToU8(`<w:document xmlns:w="${ns}"><w:body>
    ${p('atLeast', 0)}${p('atLeast', 320)}${p('atLeast', 400)}
    ${p('auto', 240, 0)}${p('exact', 360, 0)}
    <w:sectPr><w:docGrid w:type="lines" w:linePitch="360"/></w:sectPr>
   </w:body></w:document>`),
  })
  const [items] = await render(page, doc, renderPages, { bundledFonts: false })
  assert.equal(selected(items), '・東'.repeat(10))
  const text = items.filter((x) => x.text === '東')
  const pitch = [0, 2, 4, 6, 8].map((i) => Math.round((text[i + 1].y - text[i].y) * 75) / 100)
  assert.deepEqual(pitch, [17.65, 18, 20, 17.65, 18])
})

test('Word lets spare grid space below list text cross the body margin', async (t) => {
  const page = await openPage(t)
  const p = (s, rule) => `<w:p><w:pPr>
    <w:numPr><w:numId w:val="1"/></w:numPr>
    <w:spacing w:lineRule="${rule}" w:line="${rule === 'auto' ? 240 : 320}" w:after="0"/></w:pPr>
    <w:r><w:rPr><w:rFonts w:eastAsia="MS PMincho"/><w:sz w:val="24"/></w:rPr>
    <w:t>${s}</w:t></w:r></w:p>`
  const file = (height, rule) =>
    zipSync({
      'word/_rels/document.xml.rels': relationships('numbering'),
      'word/numbering.xml': strToU8(`<w:numbering xmlns:w="${ns}">
      <w:abstractNum w:abstractNumId="0"><w:lvl w:ilvl="0"><w:numFmt w:val="bullet"/>
      <w:lvlText w:val="・"/><w:rPr><w:rFonts w:eastAsia="Yu Gothic Light"/>
      <w:sz w:val="32"/></w:rPr></w:lvl></w:abstractNum>
      <w:num w:numId="1"><w:abstractNumId w:val="0"/></w:num></w:numbering>`),
      'word/document.xml':
        strToU8(`<w:document xmlns:w="${ns}"><w:body>${p('東', rule)}${p('西', rule)}
      <w:sectPr><w:pgSz w:w="8640" w:h="${1440 + height * 20}"/>
      <w:pgMar w:top="720" w:bottom="720" w:left="720" w:right="720"/>
      <w:docGrid w:type="lines" w:linePitch="360"/></w:sectPr>
    </w:body></w:document>`),
    })
  // Two 36 pt bands. The second body cell ends a little over 65 pt down.
  for (const rule of ['auto', 'atLeast']) {
    const short = await render(page, file(63, rule))
    const fit = await render(page, file(66, rule))
    assert.deepEqual(short.map(selected), ['・東', '・西'])
    assert.deepEqual(fit.map(selected), ['・東・西'])
    assert.equal(fit[0][3].y - fit[0][1].y, 48)
  }
})

test('Word resolves Japanese list fonts from the level, paragraph mark and style', async (t) => {
  const page = await openPage(t)
  const fixed = '<w:rFonts w:eastAsia="MS Gothic"/>'
  const proportional = '<w:rFonts w:eastAsia="MS PMincho"/>'
  const level = (id, face) => `<w:abstractNum w:abstractNumId="${id}"><w:lvl w:ilvl="0">
   <w:start w:val="1"/><w:numFmt w:val="aiueoFullWidth"/><w:lvlText w:val="（%1）"/>
   <w:rPr>${face}</w:rPr></w:lvl></w:abstractNum>`
  const p = (id, face) => `<w:p><w:pPr><w:numPr><w:numId w:val="${id}"/></w:numPr>
   <w:rPr>${face}</w:rPr></w:pPr>
   <w:r><w:rPr>${proportional}</w:rPr><w:t>青山</w:t></w:r></w:p>`
  const doc = zipSync({
    'word/_rels/document.xml.rels': relationships('styles', 'numbering'),
    'word/styles.xml':
      strToU8(`<w:styles xmlns:w="${ns}"><w:style w:type="paragraph" w:default="1" w:styleId="Normal">
    <w:rPr>${fixed}<w:sz w:val="24"/><w:lang w:eastAsia="ja-JP"/></w:rPr></w:style></w:styles>`),
    'word/numbering.xml': strToU8(`<w:numbering xmlns:w="${ns}">
     ${level(0, '<w:rFonts w:hint="eastAsia"/>')}${level(1, fixed)}
     ${[1, 2, 3].map((id) => `<w:num w:numId="${id}"><w:abstractNumId w:val="${id === 3 ? 1 : 0}"/></w:num>`).join('')}
    </w:numbering>`),
    'word/document.xml': strToU8(`<w:document xmlns:w="${ns}"><w:body>
     ${p(1, '')}${p(2, proportional)}${p(3, proportional)}</w:body></w:document>`),
  })
  const [items] = await render(page, doc)
  const widths = items
    .filter((item) => item.text === '（ア）')
    .map((item) => Math.round(item.width * 0.75 * 256))
  // MS PMincho uses half-cell brackets and 228 design units for the kana.
  assert.deepEqual(widths, [36 * 256, 12 * (128 + 228 + 128), 36 * 256])
})

test('Word links list glyphs without replacing a caller-supplied font', async (t) => {
  const page = await openPage(t)
  const labels = ['・', '•', '◦', '◉']
  const level = (glyph, i) => `<w:abstractNum w:abstractNumId="${i}"><w:lvl w:ilvl="0">
    <w:numFmt w:val="bullet"/><w:lvlText w:val="${glyph}"/>
    <w:rPr><w:rFonts w:eastAsia="Calibri" w:hint="eastAsia"/><w:sz w:val="24"/></w:rPr>
    </w:lvl></w:abstractNum>`
  const p = (_, i) => `<w:p><w:pPr><w:numPr><w:numId w:val="${i + 1}"/></w:numPr>
    <w:spacing w:lineRule="atLeast" w:line="0" w:after="0"/></w:pPr>
    <w:r><w:rPr><w:rFonts w:eastAsia="MS PMincho"/><w:sz w:val="24"/></w:rPr>
    <w:t>東</w:t></w:r></w:p>`
  const doc = zipSync({
    'word/_rels/document.xml.rels': relationships('numbering'),
    'word/numbering.xml': strToU8(`<w:numbering xmlns:w="${ns}">${labels.map(level).join('')}
    ${labels.map((_, i) => `<w:num w:numId="${i + 1}"><w:abstractNumId w:val="${i}"/></w:num>`).join('')}
    </w:numbering>`),
    'word/document.xml': strToU8(`<w:document xmlns:w="${ns}"><w:body>
    ${labels.map(p).join('')}</w:body></w:document>`),
  })
  const inspect = async (file) => {
    const canvas = document.createElement('canvas')
    const c = canvas.getContext('2d'),
      faces = []
    const paint = c.fillText.bind(c)
    c.fillText = (text, ...args) => {
      if (text !== '東') faces.push(c.font)
      paint(text, ...args)
    }
    const items = await file.renderPage(0, canvas)
    return { faces, items }
  }
  const ordinary = await render(page, doc, inspect, { bundledFonts: false })
  assert.equal(selected(ordinary.items), '・東•東◦東◉東')
  const names = ['Microsoft YaHei', 'SimSun', 'Times New Roman', 'Cambria Math']
  assert.equal(ordinary.faces.length, names.length)
  for (const [i, name] of names.entries()) assert.match(ordinary.faces[i], new RegExp(name))
  const alias = await render(page, doc, inspect, {
    bundledFonts: false,
    fontAliases: { Calibri: 'Arial' },
  })
  assert.equal(alias.faces.length, labels.length)
  for (const face of alias.faces) assert.match(face, /Arial.*Calibri/)
})

test('Word keeps automatic numbers unkerned without changing the body', async (t) => {
  const page = await openPage(t)
  const font = '<w:rFonts w:ascii="Yu Gothic Light"/><w:sz w:val="20"/><w:kern w:val="2"/>'
  const doc = zipSync({
    'word/_rels/document.xml.rels': relationships('numbering', 'settings', 'styles'),
    'word/settings.xml': strToU8(`<w:settings xmlns:w="${ns}"><w:compat>
      <w:compatSetting w:name="compatibilityMode" w:uri="http://schemas.microsoft.com/office/word" w:val="15"/>
    </w:compat></w:settings>`),
    'word/styles.xml': strToU8(`<w:styles xmlns:w="${ns}">
      <w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:rPr>${font}</w:rPr></w:style>
    </w:styles>`),
    'word/numbering.xml': strToU8(`<w:numbering xmlns:w="${ns}">
      <w:abstractNum w:abstractNumId="0"><w:lvl w:ilvl="0"><w:start w:val="4"/>
        <w:numFmt w:val="lowerRoman"/><w:suff w:val="nothing"/><w:lvlText w:val="%1."/>
      </w:lvl></w:abstractNum>
      <w:num w:numId="1"><w:abstractNumId w:val="0"/></w:num></w:numbering>`),
    'word/document.xml': strToU8(`<w:document xmlns:w="${ns}"><w:body>
      <w:p><w:pPr><w:numPr><w:numId w:val="1"/></w:numPr></w:pPr>
        <w:r><w:t>iv.</w:t></w:r></w:p>
    </w:body></w:document>`),
  })
  const [[number, body]] = await render(page, doc)
  assert.equal(number.text, 'iv.')
  assert.equal(body.text, number.text)
  assert.ok(Math.abs(number.width * 0.75 - 8.88) < 0.1)
  assert.ok(Math.abs(body.x - number.x - number.width) < 0.01)
  assert.ok(Math.abs(body.width * 0.75 - 8.17) < 0.1)
})

test('Word draws symbol font slots while retaining searchable Unicode', async (t) => {
  const page = await openPage(t)
  // Simulate two distinct arrows with the same Unicode equivalent.
  // The Symbol bullet is indistinguishable from a missing glyph.
  await page.evaluate(() => {
    const proto = CanvasRenderingContext2D.prototype
    const measure = proto.measureText
    proto.measureText = function (text) {
      const metrics = measure.call(this, text)
      if (/^[\uf000-\uf0ff\uffff]$/.test(text)) {
        const size = Number(/([\d.]+)px/.exec(this.font)[1])
        const units =
          /Wingdings/i.test(this.font) && { '\uf0a7': 937, '\uf0e0': 2006, '\uf0e8': 2186 }[text]
        Object.defineProperty(metrics, 'width', { value: (size * (units || 1536)) / 2048 })
      }
      return metrics
    }
  })
  const doc = zipSync({
    'word/_rels/document.xml.rels': relationships('numbering'),
    'word/numbering.xml': strToU8(`<w:numbering xmlns:w="${ns}">
      <w:abstractNum w:abstractNumId="0"><w:lvl w:ilvl="0"><w:numFmt w:val="bullet"/>
      <w:suff w:val="nothing"/><w:lvlText w:val="&#xf0a7;"/><w:rPr>
      <w:rFonts w:ascii="Wingdings"/><w:sz w:val="24"/></w:rPr></w:lvl></w:abstractNum>
      <w:num w:numId="1"><w:abstractNumId w:val="0"/></w:num></w:numbering>`),
    'word/document.xml': strToU8(`<w:document xmlns:w="${ns}"><w:body>
      <w:p><w:pPr><w:numPr><w:numId w:val="1"/></w:numPr></w:pPr>
      <w:r><w:rPr><w:sz w:val="24"/></w:rPr><w:sym w:font="Wingdings" w:char="00E0"/>
      <w:sym w:font="Wingdings" w:char="F0E8"/><w:sym w:font="Symbol" w:char="F0B7"/></w:r></w:p>
      <w:sectPr/></w:body></w:document>`),
  })
  const { items, ink } = await render(page, doc, async (file) => {
    const canvas = document.createElement('canvas')
    const c = canvas.getContext('2d')
    const ink = []
    c.fillText = (text) => ink.push(text)
    return { items: await file.renderPage(0, canvas), ink }
  })
  assert.equal(selected(items), '▪➔➔•')
  assert.deepEqual(ink, ['\uf0a7', '\uf0e0', '\uf0e8', '•'])
  assert.deepEqual(
    items.slice(0, 3).map((item) => Math.round(item.width * 128)),
    [937, 2006, 2186],
  )
})

test('Word keeps a negative anchor fixed when preceding list text wraps', async (t) => {
  const page = await openPage(t)
  const p = (s, shape = '') => `<w:p><w:pPr>
    <w:numPr><w:ilvl w:val="0"/><w:numId w:val="1"/></w:numPr>
    <w:spacing w:before="0" w:after="0" w:line="360" w:lineRule="exact"/></w:pPr>
    <w:r><w:rPr><w:rFonts w:eastAsia="SimSun"/><w:sz w:val="24"/></w:rPr>${shape}<w:t>${s}</w:t></w:r></w:p>`
  const shape = `<w:drawing><wp:anchor distL="0" distR="0">
    <wp:positionH relativeFrom="column"><wp:posOffset>0</wp:posOffset></wp:positionH>
    <wp:positionV relativeFrom="paragraph"><wp:posOffset>-228600</wp:posOffset></wp:positionV>
    <wp:extent cx="914400" cy="457200"/><wp:wrapSquare wrapText="bothSides"/>
    <a:graphic><a:graphicData><wps:wsp><wps:spPr><a:prstGeom prst="rect"/></wps:spPr>
    </wps:wsp></a:graphicData></a:graphic></wp:anchor></w:drawing>`
  const doc = (height) =>
    zipSync({
      'word/_rels/document.xml.rels': relationships('numbering'),
      'word/numbering.xml': strToU8(`<w:numbering xmlns:w="${ns}">
      <w:abstractNum w:abstractNumId="0"><w:lvl w:ilvl="0"><w:start w:val="1"/>
      <w:numFmt w:val="decimal"/><w:suff w:val="space"/><w:lvlText w:val="%1."/></w:lvl></w:abstractNum>
      <w:num w:numId="1"><w:abstractNumId w:val="0"/></w:num></w:numbering>`),
      'word/document.xml': strToU8(`<w:document xmlns:w="${ns}"
      xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing"
      xmlns:wps="http://schemas.microsoft.com/office/word/2010/wordprocessingShape"
      xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main">
      <w:body>${p('春夏秋冬青山白雲')}${p('林間', shape)}${p('溪水')}
      <w:sectPr><w:pgSz w:w="4320" w:h="${height}"/>
      <w:pgMar w:left="720" w:right="720" w:top="720" w:bottom="720"/></w:sectPr>
      </w:body></w:document>`),
    })
  const [items] = await render(page, doc(4320))
  assert.equal(selected(items), '1.春夏秋冬青山白雲2.林間3.溪水')
  assert.deepEqual(
    textLines(items).map(([item]) => [Math.round(item.x), Math.round(item.y - items[0].y)]),
    [
      [144, 0],
      [144, 24],
      [48, 48],
      [48, 72],
    ],
  )
  // With just two lines available, rewrapping would push the anchor
  // off this page. The picture and its paragraph move together instead.
  const pages = await render(page, doc(2160))
  assert.deepEqual(pages.map(selected), ['1.春夏秋冬青山白雲', '2.林間3.溪水'])
  assert.deepEqual(
    pages.map((row) => Math.round(row[0].x)),
    [48, 144],
  )
})

test('Word fills vertical columns right to left and keeps the header horizontal', async (t) => {
  const page = await openPage(t)
  const p = (
    text,
  ) => `<w:p><w:pPr><w:spacing w:before="0" w:after="0" w:line="360" w:lineRule="exact"/></w:pPr>
 <w:r><w:rPr><w:rFonts w:eastAsia="SimSun" w:ascii="Calibri"/><w:sz w:val="24"/></w:rPr><w:t>${text}</w:t></w:r></w:p>`
  const text = '春夏秋冬青山白雲'
  const doc = zipSync({
    'word/_rels/document.xml.rels': relationships('header'),
    'word/header.xml': strToU8(`<w:hdr xmlns:w="${ns}">${p('新聞')}</w:hdr>`),
    'word/document.xml': strToU8(`<w:document xmlns:w="${ns}" xmlns:r="${rel}"><w:body>
   ${p(text)}${p('ABC')}<w:sectPr><w:headerReference w:type="default" r:id="header"/>
   <w:pgSz w:w="6000" w:h="2880"/><w:pgMar w:left="720" w:right="720" w:top="720" w:bottom="720" w:header="180"/>
   <w:textDirection w:val="tbRl"/></w:sectPr>
  </w:body></w:document>`),
  })
  const { items, upright, sideways } = await render(page, doc, async (file) => {
    const canvas = document.createElement('canvas')
    const c = canvas.getContext('2d')
    const fill = c.fillText.bind(c)
    let upright = '',
      sideways = ''
    c.fillText = (s, ...args) => {
      const { a, b } = c.getTransform()
      if (a > Math.abs(b)) upright += s
      if (b > Math.abs(a)) sideways += s
      fill(s, ...args)
    }
    const items = await file.renderPage(0, canvas)
    return { items, upright, sideways }
  })
  assert.equal(selected(items), '新聞' + text + 'ABC')
  assert.equal(upright, '新聞' + text)
  assert.equal(sideways, 'ABC')
  assert.ok(items[0].width > items[0].height)
  assert.ok(items.at(-1).height > items.at(-1).width)
  assert.deepEqual(
    items.slice(1, 9).map(({ x, y }) => [Math.round(x), Math.round(y)]),
    Array.from(text, (_, i) => [i < 6 ? 332 : 308, 48 + (i % 6) * 16]),
  )
})

function bluePhoto(page) {
  return page.evaluate(() => {
    const canvas = document.createElement('canvas')
    canvas.width = canvas.height = 4
    const c = canvas.getContext('2d')
    c.fillStyle = '#0088cc'
    c.fillRect(0, 0, 4, 4)
    return canvas.toDataURL().split(',')[1]
  })
}

function inlinePhoto(kind, grid = true, rule = 'auto', line = 240) {
  return `<w:p><w:pPr>${grid ? '' : '<w:snapToGrid w:val="0"/>'}<w:spacing w:before="0" w:after="0" w:line="${line}" w:lineRule="${rule}"/></w:pPr>
    <w:r><w:rPr>
    <w:rFonts w:ascii="MS Mincho" w:hAnsi="MS Mincho" w:eastAsia="MS Mincho"/>
    <w:sz w:val="24"/><w:u w:val="${kind}" w:color="FF0000"/><w:lang w:eastAsia="ja-JP"/>
    </w:rPr><w:drawing><wp:inline><wp:extent cx="914400" cy="552450"/>
      <wp:effectExtent l="0" t="0" r="28575" b="0"/>
      <a:graphic><a:graphicData><pic:pic>
        <pic:blipFill><a:blip r:embed="photo"/><a:stretch><a:fillRect/></a:stretch></pic:blipFill>
        <pic:spPr><a:prstGeom prst="rect"/></pic:spPr>
      </pic:pic></a:graphicData></a:graphic>
    </wp:inline></w:drawing></w:r></w:p>`
}

function photoDoc(png, body, mode = 15) {
  return zipSync({
    'word/document.xml': strToU8(`<w:document xmlns:w="${ns}" xmlns:r="${rel}"
    xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing"
    xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture"
    xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main">
    <w:body>${body}
    <w:sectPr><w:pgSz w:w="8640" w:h="12240"/>
      <w:pgMar w:top="720" w:left="720" w:right="720" w:bottom="720"/>
      <w:docGrid w:type="lines" w:linePitch="360"/></w:sectPr>
    </w:body></w:document>`),
    'word/_rels/document.xml.rels':
      strToU8(`<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
      <Relationship Id="photo" Type="${rel}/image" Target="media/photo.png"/>
      <Relationship Id="settings" Type="${rel}/settings" Target="settings.xml"/></Relationships>`),
    'word/settings.xml': strToU8(`<w:settings xmlns:w="${ns}"><w:compat><w:useFELayout/>
      <w:compatSetting w:name="compatibilityMode" w:uri="http://schemas.microsoft.com/office/word" w:val="${mode}"/>
    </w:compat></w:settings>`),
    'word/media/photo.png': Buffer.from(png, 'base64'),
  })
}

test('Word reserves a descender for underlined pictures on and off the line grid', async (t) => {
  const page = await openPage(t)
  const png = await bluePhoto(page)
  const doc = photoDoc(
    png,
    `${inlinePhoto('none')}${inlinePhoto('single')}${inlinePhoto('double')}${inlinePhoto('words', false)}${inlinePhoto('none', false)}`,
  )
  const pixels = await render(page, doc, async (file) => {
    const canvas = document.createElement('canvas')
    const { width, height } = file.pageSize(0)
    canvas.width = 4 * width
    canvas.height = 4 * height
    const c = canvas.getContext('2d', { willReadFrequently: true })
    await file.renderPage(0, canvas)
    const pixel = (x, y) => Array.from(c.getImageData(x * 4, y * 4, 1, 1).data.slice(0, 3))
    // Each 58px picture occupies three 24px grid rows. The underline
    // lifts the second picture and extends into its 3px right effect.
    return [
      pixel(50, 53),
      pixel(50, 56),
      pixel(50, 113),
      pixel(50, 125),
      pixel(50, 185),
      pixel(146, 185),
      pixel(148, 185),
      // The double rule has two full strokes one stroke apart.
      pixel(50, 257),
      pixel(50, 258),
      pixel(50, 259),
      // Off the grid the words underline also reserves a descender.
      pixel(50, 324.5),
      pixel(50, 325.75),
      pixel(50, 329),
    ]
  })
  const white = [255, 255, 255],
    blue = [0, 136, 204],
    red = [255, 0, 0]
  assert.deepEqual(pixels.slice(0, 7), [white, blue, white, blue, red, red, white])
  assert.deepEqual(pixels.slice(7), [red, white, red, red, white, blue])
})

test('Word keeps clipped picture ink out of table flow and reserves underline descent in minimum lines', async (t) => {
  const page = await openPage(t)
  const png = await bluePhoto(page)
  const label = (
    text,
  ) => `<w:p><w:pPr><w:spacing w:before="0" w:after="0" w:lineRule="exact" w:line="360"/></w:pPr>
 <w:r><w:t>${text}</w:t></w:r></w:p>`
  const body = `<w:tbl><w:tblGrid><w:gridCol w:w="5000"/></w:tblGrid>
 <w:tr><w:tc>${inlinePhoto('single', true, 'exact', 400)}${label('A')}</w:tc></w:tr></w:tbl>
 ${inlinePhoto('single', true, 'atLeast', 0)}${label('B')}
 ${inlinePhoto('none', true, 'atLeast', 0)}${label('C')}`
  for (const mode of [12, 15]) {
    const { items, rules } = await render(page, photoDoc(png, body, mode), async (file) => {
      const canvas = document.createElement('canvas')
      const { width, height } = file.pageSize(0)
      canvas.width = width
      canvas.height = height
      const c = canvas.getContext('2d')
      const move = c.moveTo.bind(c)
      const rules = []
      c.moveTo = (x, y) => {
        if (c.strokeStyle === '#ff0000') rules.push(y * 0.75)
        move(x, y)
      }
      const items = await file.renderPage(0, canvas)
      return { items, rules }
    })
    assert.equal(selected(items), 'ABC')
    const [a, b, c] = items.map((item) => (item.y + 0.86 * item.height) * 0.75)
    // The 43.5pt picture is clipped to a 20pt line at the top of the
    // first cell. Its ink above that line cannot push the row down.
    assert.ok(Math.abs(a - 70.4) < 0.15)
    assert.ok(Math.abs(b - a - 65) < 0.15)
    assert.ok(Math.abs(c - b - 61.5) < 0.15)
    assert.equal(rules.length, 2)
    assert.ok(Math.abs(rules[0] - 54) < 0.15)
    assert.ok(Math.abs(rules[1] - 119.5) < 0.15)
  }
})

test('Word fits the picture inside its wrapping extent before rotation', async (t) => {
  const page = await openPage(t)
  const png = await bluePhoto(page)
  const paragraph = (kind, cx, rotation = 0, first = false, extent = 914400) => {
    const floating = kind === 'anchor'
    const position = floating
      ? `<wp:positionH relativeFrom="column"><wp:posOffset>-114300</wp:posOffset></wp:positionH>
        <wp:positionV relativeFrom="paragraph"><wp:posOffset>304800</wp:posOffset></wp:positionV>`
      : ''
    return `<w:p><w:pPr>${first ? '' : '<w:pageBreakBefore/>'}
      <w:spacing w:before="0" w:after="0" w:line="240" w:lineRule="auto"/></w:pPr>
      <w:r><w:drawing><wp:${kind} distL="0" distR="0">${position}
        <wp:extent cx="${extent}" cy="457200"/>${floating ? '<wp:wrapSquare wrapText="bothSides"/>' : ''}
        <a:graphic><a:graphicData><pic:pic>
        <pic:blipFill><a:blip r:embed="photo"/><a:stretch><a:fillRect/></a:stretch></pic:blipFill>
        <pic:spPr><a:xfrm rot="${rotation}"><a:ext cx="${cx}" cy="457200"/></a:xfrm>
        <a:prstGeom prst="rect"/></pic:spPr></pic:pic></a:graphicData></a:graphic>
      </wp:${kind}></w:drawing></w:r>
      <w:r><w:rPr><w:rFonts w:ascii="Arial"/><w:sz w:val="24"/></w:rPr><w:t>sample</w:t></w:r>
      </w:p>`
  }
  const doc = zipSync({
    'word/document.xml': strToU8(`<w:document xmlns:w="${ns}" xmlns:r="${rel}"
    xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing"
    xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture"
    xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main">
    <w:body>${paragraph('inline', 228600, 0, true)}${paragraph('anchor', 228600, 5400000)}
    ${paragraph('inline', 0)}${paragraph('inline', 914400, 1800000)}
    ${paragraph('inline', 4572000, 0, false, 4572000)}${paragraph('inline', 4762500, 0, false, 4762500)}
    ${paragraph('inline', 5715000, 0, false, 5715000)}
    <w:sectPr><w:pgSz w:w="8640" w:h="12240"/>
      <w:pgMar w:top="720" w:left="720" w:right="720" w:bottom="720"/></w:sectPr>
    </w:body></w:document>`),
    'word/_rels/document.xml.rels':
      strToU8(`<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
     <Relationship Id="photo" Type="${rel}/image" Target="media/photo.png"/></Relationships>`),
    'word/media/photo.png': Buffer.from(png, 'base64'),
  })
  const results = await render(page, doc, async (file) => {
    const canvas = document.createElement('canvas')
    const { width, height } = file.pageSize(0)
    canvas.width = width
    canvas.height = height
    const c = canvas.getContext('2d', { willReadFrequently: true })
    const result = []
    for (let i = 0; i < file.pageCount; i++) {
      const items = await file.renderPage(i, canvas)
      const blue = (x, y) => c.getImageData(x, y, 1, 1).data[2] === 204
      if (i >= 4) {
        // Same height and next-line position at the margin, within
        // the margin and beyond the page. All start at x=48.
        result.push([items[0].y, blue(50, 95), blue(540, 60), blue(550, 60)])
        continue
      }
      if (i === 3) {
        // A 30-degree picture is clipped above the line but can descend below it.
        result.push([Math.round(items[0].x), blue(70, 40), blue(70, 52), blue(121, 108)])
        continue
      }
      const samples =
        i === 1
          ? [
              [26, 100],
              [69, 100],
              [82, 100],
              [69, 120],
            ]
          : [
              [52, 62],
              [70, 62],
              [74, 62],
              [140, 62],
            ]
      result.push([Math.round(items[0].x), ...samples.map((p) => blue(...p))])
    }
    return result
  })
  // The advance stays 96px for a 24px bitmap. The turned anchor
  // wraps around the full extent while the ink rotates about its own center.
  assert.deepEqual(results, [
    [144, true, true, false, false],
    [108, true, true, false, false],
    [144, true, true, true, true],
    [144, false, true, true],
    [results[4][0], true, false, false],
    [results[4][0], true, true, false],
    [results[4][0], true, true, true],
  ])
})

test('Word keeps inline pictures and tables upright when a vertical section ends', async (t) => {
  const page = await openPage(t)
  const p = (
    s,
    art = '',
    section = '',
  ) => `<w:p><w:pPr><w:spacing w:before="0" w:after="0" w:line="360" w:lineRule="exact"/>${section}</w:pPr>
 <w:r><w:rPr><w:rFonts w:eastAsia="SimSun"/><w:sz w:val="24"/></w:rPr>${art}<w:t>${s}</w:t></w:r></w:p>`
  const picture = `<w:drawing><wp:inline><wp:extent cx="457200" cy="228600"/>
 <a:graphic><a:graphicData><wps:wsp><wps:spPr><a:prstGeom prst="rect"/>
 <a:solidFill><a:srgbClr val="00CCFF"/></a:solidFill></wps:spPr></wps:wsp></a:graphicData></a:graphic></wp:inline></w:drawing>`
  const table = `<w:tbl><w:tblPr><w:tblW w:w="1600" w:type="dxa"/></w:tblPr><w:tblGrid><w:gridCol w:w="1600"/></w:tblGrid>
 <w:tr><w:tc>${p('田園')}</w:tc></w:tr></w:tbl>`
  const size =
    '<w:pgSz w:w="6000" w:h="4800"/><w:pgMar w:left="720" w:right="720" w:top="720" w:bottom="720"/>'
  const section = `<w:sectPr>${size}<w:textDirection w:val="tbRl"/></w:sectPr>`
  const doc = zipSync({
    'word/document.xml': strToU8(`<w:document xmlns:w="${ns}"
   xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"
   xmlns:wps="http://schemas.microsoft.com/office/word/2010/wordprocessingShape">
   <w:body>${p('初夏', picture)}${p('清風')}${table}${p('白雲', '', section)}
   ${p('夕陽')}<w:sectPr><w:type w:val="continuous"/>${size}</w:sectPr></w:body></w:document>`),
  })
  const [first, second] = await render(page, doc)
  assert.equal(selected(first), '初夏清風白雲田園')
  assert.equal(selected(second), '夕陽')
  assert.deepEqual(
    first.slice(0, 6).map(({ y }) => Math.round(y)),
    [72, 88, 72, 88, 72, 88],
  )
  assert.ok(first[0].x > first[2].x && first[2].x > first[4].x)
  assert.ok(first.at(-1).width > first.at(-1).height)
  assert.ok(second[0].width > second[0].height)
})

test('Word groups adjacent frame paragraphs and rotates their own text directions', async (t) => {
  const page = await openPage(t)
  const p = (s, d = '', x = 0, wrap = 'none') => {
    const frame = d
      ? `<w:framePr w:w="1320" w:h="1800" w:hRule="exact" w:hAnchor="page" w:vAnchor="page" w:x="${x}" w:y="720" w:wrap="${wrap}"/><w:textDirection w:val="${d}"/>`
      : ''
    return `<w:p><w:pPr><w:spacing w:before="0" w:after="0" w:line="360" w:lineRule="exact"/>${frame}</w:pPr>
   <w:r><w:rPr><w:rFonts w:eastAsia="SimSun"/><w:sz w:val="24"/></w:rPr><w:t>${s}</w:t></w:r></w:p>`
  }
  const doc = zipSync({
    'word/document.xml': strToU8(`<w:document xmlns:w="${ns}"><w:body>
    ${p('開頭')}${p('春日', 'tbRl', 2500)}${p('夏夜', 'tbRl', 2500)}${p('結尾')}
    ${p('秋天', 'btLr', 4200)}${p('冬雪', 'tbRlV', 5900)}
    <w:sectPr><w:pgSz w:w="8000" w:h="4800"/><w:pgMar w:left="720" w:right="720" w:top="720" w:bottom="720"/></w:sectPr>
   </w:body></w:document>`),
  })
  const { items, compact, down, up, upright } = await render(page, doc, async (file) => {
    const canvas = document.createElement('canvas'),
      c = canvas.getContext('2d')
    const compact = await file.renderPage(0, canvas, { compact: true })
    let down = '',
      up = '',
      upright = ''
    const fill = c.fillText.bind(c)
    c.fillText = (s, ...args) => {
      const { a, b } = c.getTransform()
      if (b > Math.abs(a)) down += s
      else if (b < -Math.abs(a)) up += s
      else upright += s
      fill(s, ...args)
    }
    const items = await file.renderPage(0, canvas)
    return { items, compact, down, up, upright }
  })
  assert.equal(selected(items), '開頭結尾春日夏夜秋天冬雪')
  assert.deepEqual(compact, items)
  assert.equal(down, '春日夏夜')
  assert.equal(up, '秋天')
  assert.equal(upright, '開頭結尾冬雪')
  const [start, end, spring, summer, autumn] = items
  assert.equal(Math.round(end.y - start.y), 24)
  assert.equal(Math.round(spring.x - summer.x), 24)
  assert.equal(Math.round(spring.y), 48)
  assert.equal(Math.round(autumn.y + autumn.height), 168)
})

test('Word aligns mixed fonts on a shared baseline in sideways frames', async (t) => {
  const page = await openPage(t)
  const frame = (direction, x) => `<w:p><w:pPr>
    <w:framePr w:w="1920" w:h="1800" w:hRule="exact" w:hAnchor="page" w:vAnchor="page" w:x="${x}" w:y="720" w:wrap="none"/>
    <w:spacing w:line="276" w:lineRule="auto"/><w:textDirection w:val="${direction}"/></w:pPr>
    <w:r><w:rPr><w:rFonts w:ascii="Cambria"/><w:sz w:val="22"/></w:rPr><w:t>M</w:t></w:r>
    <w:r><w:rPr><w:rFonts w:ascii="Calibri"/><w:sz w:val="22"/></w:rPr>
     <w:t>A</w:t><w:br/><w:t>B</w:t><w:br/><w:t>C</w:t><w:br/><w:t>D</w:t></w:r>
    <w:r><w:rPr><w:rFonts w:eastAsia="MS Mincho"/><w:sz w:val="22"/></w:rPr><w:t>空</w:t></w:r>
   </w:p>`
  const doc = zipSync({
    'word/document.xml': strToU8(`<w:document xmlns:w="${ns}"><w:body>
    ${frame('tbRl', 720)}${frame('btLr', 3400)}
    <w:sectPr><w:pgSz w:w="7000" w:h="4200"/><w:pgMar w:left="720" w:right="720" w:top="720" w:bottom="720"/></w:sectPr>
   </w:body></w:document>`),
  })
  const [items] = await render(page, doc)
  assert.equal(selected(items), 'MABCD空MABCD空')
  const x = items.flatMap((item) => Array.from(item.text, () => item.x * 0.75))
  for (const [start, sign] of [
    [0, 1],
    [6, -1],
  ]) {
    const [m, a, b, c, d, sky] = x.slice(start)
    assert.ok(Math.abs(m - a) < 0.01 && Math.abs(d - sky) < 0.01)
    assert.ok(Math.abs((a - b) * sign - 15.84) < 0.1)
    assert.ok(Math.abs((b - c) * sign - 15.84) < 0.1)
    assert.ok(Math.abs((c - d) * sign - 16.56) < 0.15)
  }
})

test('Word paints all four borders of a rotated frame after paragraph spacing', async (t) => {
  const page = await openPage(t)
  const rules = ['top', 'right', 'bottom', 'left']
    .map((side) => `<w:${side} w:val="single" w:sz="6" w:space="1" w:color="FF0000"/>`)
    .join('')
  const p = (text, props) => `<w:p><w:pPr>${props}</w:pPr>
   <w:r><w:rPr><w:rFonts w:eastAsia="SimSun"/><w:sz w:val="24"/></w:rPr><w:t>${text}</w:t></w:r></w:p>`
  const intro = p('開場', '<w:spacing w:before="0" w:after="200" w:line="360" w:lineRule="exact"/>')
  const frame = p(
    '青山',
    `<w:framePr w:w="2160" w:h="1800" w:hAnchor="margin" w:vAnchor="text"
  w:x="1600" w:y="0" w:wrap="around"/><w:pBdr>${rules}</w:pBdr>
  <w:spacing w:before="0" w:after="0" w:line="276" w:lineRule="auto"/><w:textDirection w:val="tbRl"/>`,
  )
  const doc = zipSync({
    'word/document.xml': strToU8(`<w:document xmlns:w="${ns}"><w:body>${intro}${frame}
   <w:sectPr><w:pgSz w:w="7200" w:h="5400"/>
   <w:pgMar w:left="720" w:right="720" w:top="720" w:bottom="720"/></w:sectPr>
  </w:body></w:document>`),
  })
  const { items, ink } = await render(page, doc, async (file) => {
    const canvas = document.createElement('canvas')
    const { width, height } = file.pageSize(0)
    canvas.width = width * 3
    canvas.height = height * 3
    const items = await file.renderPage(0, canvas)
    const c = canvas.getContext('2d')
    const red = (x, y) => {
      const [r, g, b] = c.getImageData(x, y, 1, 1).data
      return r > 225 && g < 50 && b < 50
    }
    // Four pixels per point. The lines span 116..224 pt horizontally,
    // projecting 3.25 pt beyond each end of the 64..154 pt text area.
    const ink = [red(465, 436), red(894, 436), red(680, 244), red(680, 627), red(680, 240)]
    return { items, ink }
  })
  assert.equal(selected(items), '開場青山')
  assert.equal(Math.round(items.find((item) => item.text.includes('青')).y * 3), 256)
  assert.deepEqual(ink, [true, true, true, true, false])
})

test('Word wraps cell text beside a nested table raised into the preceding line', async (t) => {
  const page = await openPage(t)
  const p = (text, indent = '') => `<w:p><w:pPr>
    <w:spacing w:before="0" w:after="0" w:line="360" w:lineRule="exact"/>
    <w:ind ${indent}/></w:pPr>
    <w:r><w:rPr><w:rFonts w:ascii="MS PMincho" w:eastAsia="MS PMincho"/>
    <w:sz w:val="24"/></w:rPr><w:t>${text}</w:t></w:r></w:p>`
  const table = (width, body, position = '') => `<w:tbl><w:tblPr>${position}
    <w:tblW w:w="${width}" w:type="dxa"/><w:tblLayout w:type="fixed"/>
    <w:tblCellMar><w:left w:w="0" w:type="dxa"/><w:right w:w="0" w:type="dxa"/></w:tblCellMar>
    </w:tblPr><w:tblGrid><w:gridCol w:w="${width}"/></w:tblGrid>
    <w:tr><w:tc>${body}</w:tc></w:tr></w:tbl>`
  const position =
    '<w:tblpPr w:vertAnchor="text" w:horzAnchor="margin" w:tblpY="-120" w:rightFromText="120"/>'
  const child = table(2400, p('X') + p('Y') + p('Z') + p('T'), position)
  const hanging = p('東西南北明月海', 'w:left="465" w:hanging="322"')
  const body = table(
    4000,
    p('A') + p('B') + child + p('青山白雲春夏秋冬', 'w:firstLine="120"') + hanging,
  )
  const doc = zipSync({
    'word/document.xml': strToU8(
      `<w:document xmlns:w="${ns}"><w:body>${body}${p('C')}</w:body></w:document>`,
    ),
    'word/_rels/document.xml.rels': relationships('settings'),
    'word/settings.xml': strToU8(`<w:settings xmlns:w="${ns}"><w:compat>
    <w:compatSetting w:name="compatibilityMode" w:uri="http://schemas.microsoft.com/office/word" w:val="15"/>
    </w:compat></w:settings>`),
  })
  const [items] = await render(page, doc)
  const at = (s) => items.find((item) => item.text === s)
  const origin = at('A')
  const near = (s, x, y) => {
    const item = at(s)
    assert.ok(item, s)
    assert.ok(Math.abs((item.x - origin.x) * 0.75 - x) < 0.15, s)
    assert.ok(Math.abs((item.y - origin.y) * 0.75 - y) < 0.15, s)
  }
  // The 120pt grid begins 6pt before the end of the second line.
  // Its outside pixel and right gutter leave 73.25pt for text.
  near('B', 126.75, 18)
  near('X', 0, 30)
  near('青山白雲春', 132.75, 36)
  near('夏秋冬', 126.75, 54)
  // The first line's hanging indent cannot enter the table's gutter.
  near('東西南北明月', 126.75, 72)
  near('海', 126.75, 90)
  near('C', 0, 108)
})

test('Word anchors sibling tables to intervening paragraphs inside a cell', async (t) => {
  const page = await openPage(t)
  const paragraph = (
    text,
    line = 280,
  ) => `<w:p><w:pPr><w:spacing w:before="0" w:after="0" w:line="${line}" w:lineRule="exact"/></w:pPr>
   <w:r><w:rPr><w:rFonts w:ascii="Arial"/><w:sz w:val="18"/></w:rPr><w:t>${text}</w:t></w:r></w:p>`
  const borders = ['top', 'bottom', 'left', 'right', 'insideH']
    .map((side) => `<w:${side} w:val="single" w:sz="4"/>`)
    .join('')
  const table = (width, rows, position = '') => `<w:tbl><w:tblPr>${position}
   <w:tblW w:type="dxa" w:w="${width}"/><w:tblLayout w:type="fixed"/>
   <w:tblBorders>${borders}</w:tblBorders>
   <w:tblCellMar><w:left w:type="dxa" w:w="108"/><w:right w:type="dxa" w:w="108"/></w:tblCellMar>
   </w:tblPr><w:tblGrid><w:gridCol w:w="${width}"/></w:tblGrid>
   ${rows.map((body) => `<w:tr><w:tc><w:tcPr><w:tcW w:type="dxa" w:w="${width}"/></w:tcPr>${body}</w:tc></w:tr>`).join('')}</w:tbl>`
  const child = (id, x, y) =>
    table(
      1200,
      [paragraph('L' + id, 300), paragraph('R' + id, 300)],
      `<w:tblpPr w:vertAnchor="text" w:horzAnchor="text" w:tblpX="${x}" w:tblpY="${y}"/>`,
    )
  for (const mode of [12, 15]) {
    const pair = (x, y) =>
      table(4900, [
        child(0, 0, 0) + paragraph('mid') + child(1, x, y) + paragraph('tail'),
        paragraph('below', 300),
      ])
    const doc = zipSync({
      'word/_rels/document.xml.rels': relationships('settings'),
      'word/settings.xml': strToU8(`<w:settings xmlns:w="${ns}"><w:compat>
    <w:compatSetting w:name="compatibilityMode" w:uri="http://schemas.microsoft.com/office/word" w:val="${mode}"/>
    </w:compat></w:settings>`),
      'word/document.xml': strToU8(`<w:document xmlns:w="${ns}"><w:body>
     ${pair(2000, 0)}${pair(0, 1300)}${pair(0, 0)}
     ${table(4900, [
       child(0, 0, 200) +
         paragraph('one') +
         child(1, 1600, 200) +
         paragraph('two') +
         child(2, 3050, 200) +
         paragraph('last'),
     ])}
   </w:body></w:document>`),
    })
    const [items] = await render(page, doc)
    const get = (text, i) => items.filter((item) => item.text === text)[i]
    const near = (px, pt) => assert.ok(Math.abs(px * 0.75 - pt) < 0.15, `${px * 0.75}pt vs ${pt}pt`)
    // Earlier modes stack a collision. In Word 2013 mode there is room
    // for a second grid on the same line, including both outside rules.
    const modern = mode === 15
    for (const [i, [x, y]] of [[100, 14], [0, 79], modern ? [61, 14] : [0, 31.5]].entries()) {
      const a = get('L0', i),
        b = get('L1', i),
        mid = get('mid', i),
        tail = get('tail', i)
      near(b.x - a.x, x)
      near(b.y - a.y, y)
      near(get('R1', i).y - b.y, 15.5)
      near(tail.x - mid.x, modern && i === 2 ? 61 : 0)
      near(tail.y - mid.y, 14)
      near(get('below', i).y - b.y, 31.5)
    }
    const one = get('one', 0),
      last = get('last', 0)
    near(get('L2', 0).x - get('L0', 3).x, 152.5)
    near(get('L2', 0).y - get('L0', 3).y, 28)
    // The last line crosses both the first bottom and the final top.
    near(last.y - one.y, modern ? 28 : 41.5)
    near(last.x - one.x, modern ? 0 : -60.5)
    assert.equal(items.length, 30)
  }
})

test('Word extends frame shading into indents and paints horizontal rules over corners', async (t) => {
  const page = await openPage(t)
  const border = ['top', 'right', 'bottom', 'left']
    .map(
      (side, i) =>
        `<w:${side} w:val="single" w:sz="32" w:space="0" w:color="${['FF0000', '00FF00', '0000FF', 'FF00FF'][i]}"/>`,
    )
    .join('')
  const frame = (x, y, turn, shade) => `<w:p><w:pPr>
    <w:framePr w:w="1920" w:h="1440" w:hRule="exact" w:hAnchor="page" w:vAnchor="page"
      w:x="${20 * x}" w:y="${20 * y}" w:wrap="none"/>
    ${shade ? '<w:shd w:fill="00FFFF"/><w:ind w:left="100" w:right="150"/>' : `<w:pBdr>${border}</w:pBdr>`}
    <w:spacing w:before="0" w:after="0" w:line="360" w:lineRule="exact"/>
    <w:textDirection w:val="${turn ? 'tbRl' : 'lrTb'}"/>
    </w:pPr><w:r><w:t>X</w:t></w:r></w:p>`
  const doc = zipSync({
    'word/document.xml': strToU8(`<w:document xmlns:w="${ns}"><w:body><w:p/>
    ${frame(24, 24, true, false)}${frame(145, 24, false, false)}
    ${frame(24, 136, false, true)}${frame(145, 136, true, true)}
    <w:sectPr><w:pgSz w:w="5400" w:h="4560"/>
      <w:pgMar w:top="240" w:left="240" w:right="240" w:bottom="240"/></w:sectPr>
    </w:body></w:document>`),
  })
  const ink = await render(page, doc, async (file) => {
    const canvas = document.createElement('canvas')
    const { width, height } = file.pageSize(0)
    canvas.width = 3 * width
    canvas.height = 3 * height
    await file.renderPage(0, canvas)
    const c = canvas.getContext('2d')
    const color = (x, y) => {
      const [r, g, b] = c.getImageData(4 * x, 4 * y, 1, 1).data
      return (r << 16) | (g << 8) | b
    }
    // Frame one turns the logical right rule into the lower edge.
    // The shaded frames extend 1.5 pt past each 5 pt and 7.5 pt indent.
    return [
      color(25, 100),
      color(118, 100),
      color(141, 25),
      color(245, 25),
      color(27, 180),
      color(28, 180),
      color(113, 180),
      color(115, 180),
      color(170, 139),
      color(170, 140),
      color(170, 201),
      color(170, 203),
    ]
  })
  assert.deepEqual(
    ink,
    [
      0x00ff00, 0x00ff00, 0xff0000, 0xff0000, 0xffffff, 0x00ffff, 0x00ffff, 0xffffff, 0xffffff,
      0x00ffff, 0x00ffff, 0xffffff,
    ],
  )
})

test('Word wraps a Western suffix with a fitted Japanese phrase', async (t) => {
  const page = await openPage(t)
  const title = '山川住民文化交流広場案内'
  const run = (text, fit = '') => `<w:r><w:rPr>
    <w:rFonts w:ascii="MS PMincho" w:hAnsi="MS PMincho" w:eastAsia="MS PMincho"/>
    <w:b/><w:sz w:val="${fit ? 24 : 21}"/><w:lang w:eastAsia="ja-JP"/>
    ${fit}</w:rPr><w:t>${text}</w:t></w:r>`
  const row = (separator, id, { off = false, target = 1658, tracking = 40 } = {}) => {
    const fit = `<w:w w:val="57"/><w:fitText w:val="${target}" w:id="${id}"/>`
    return `<w:tr><w:tc><w:tcPr><w:tcW w:w="2024" w:type="dxa"/></w:tcPr>
    <w:p><w:pPr><w:jc w:val="center"/>${off ? '<w:wordWrap w:val="0"/>' : ''}</w:pPr>
    ${run('春夏秋冬')}${run(separator)}
    ${run(title.slice(0, -1), fit)}${run(title.slice(-1), fit + `<w:spacing w:val="${tracking}"/>`)}
    </w:p></w:tc></w:tr>`
  }
  const doc = zipSync({
    'word/_rels/document.xml.rels': relationships('settings'),
    'word/settings.xml': strToU8(`<w:settings xmlns:w="${ns}">
     <w:characterSpacingControl w:val="compressPunctuation"/>
     <w:compat><w:balanceSingleByteDoubleByteWidth/><w:useFELayout/>
     <w:compatSetting w:name="compatibilityMode" w:uri="http://schemas.microsoft.com/office/word" w:val="15"/>
     </w:compat></w:settings>`),
    'word/document.xml': strToU8(`<w:document xmlns:w="${ns}"><w:body>
    <w:tbl><w:tblPr><w:tblW w:w="2024" w:type="dxa"/><w:tblLayout w:type="fixed"/></w:tblPr>
    <w:tblGrid><w:gridCol w:w="2024"/></w:tblGrid>
    ${row('/', 1)}${row('/', 2, { off: true })}
    ${row('-', 3, { target: 1460 })}${row(')', 4, { tracking: 0 })}
    </w:tbl><w:sectPr/></w:body></w:document>`),
  })
  const [items] = await render(page, doc)
  // Selection tops differ slightly for the two sizes on the same line.
  const lines = []
  for (const item of items) {
    if (!lines.length || Math.abs(lines.at(-1)[0].y - item.y) > 4) lines.push([])
    lines.at(-1).push(item)
  }
  assert.deepEqual(lines.map(selected), [
    '春夏秋冬',
    '/' + title,
    '春夏秋冬/',
    title,
    '春夏秋冬-',
    title,
    '春夏秋',
    '冬)' + title,
  ])
  // The tracked groups shrink to 57% and 50% respectively. Without
  // that final tracking the 82.9pt group gains 0.3pt per gap.
  for (const [phrase, advance] of [
    [lines[3], 6.75],
    [lines[5], 5.953125],
    [lines[7].slice(-title.length), 7.05],
  ]) {
    assert.equal(phrase.length, title.length)
    assert.ok(
      Math.abs((phrase.at(-1).x - phrase[0].x) * 0.75 - (title.length - 1) * advance) < 0.05,
    )
  }
})

test('Word fits runs with automatic spacing around numbers', async (t) => {
  const page = await openPage(t)
  const run = (text) => `<w:r><w:rPr><w:rFonts w:ascii="MS Gothic" w:eastAsia="MS Gothic"/>
    <w:sz w:val="24"/><w:fitText w:id="1" w:val="1080"/><w:lang w:eastAsia="ja-JP"/>
    </w:rPr><w:t>${text}</w:t></w:r>`
  const doc = zipSync({
    ...compressed,
    'word/document.xml': strToU8(`<w:document xmlns:w="${ns}"><w:body><w:p>
      ${run('東京')}${run('12')}${run('月')}
    </w:p><w:sectPr/></w:body></w:document>`),
  })
  const [items] = await render(page, doc)
  // The 54 pt group needs 3 pt on each side of the two digits.
  const start = items[0].x
  assert.deepEqual(
    items.map(({ x }) => Math.round((x - start) * 0.75)),
    [0, 12, 27, 33, 42],
  )
})

test('Word spaces display ellipses and retains the original dots for selection', async (t) => {
  const page = await openPage(t)
  const text = 'K=……+u⋮=Z'
  const doc = zipSync({
    'word/document.xml': strToU8(`<w:document xmlns:w="${ns}"
      xmlns:m="http://schemas.openxmlformats.org/officeDocument/2006/math">
      <w:body><w:p><m:oMathPara><m:oMath>
        <m:r><w:rPr><w:sz w:val="36"/></w:rPr><m:t>${text}</m:t></m:r>
      </m:oMath></m:oMathPara></w:p></w:body></w:document>`),
  })
  const { items, ink } = await render(page, doc, async (file) => {
    const canvas = document.createElement('canvas')
    const ink = []
    canvas.getContext('2d').fillText = (s) => ink.push(s)
    return { items: await file.renderPage(0, canvas), ink }
  })
  assert.equal(selected(items), text)
  assert.deepEqual(
    ink.filter((s) => /[⋯…⋮]/.test(s)),
    ['⋯', '…', '⋮'],
  )
  const gap = (i) => (items[i + 1].x - items[i].x - items[i].width) * 0.75
  for (const [index, points] of [
    [1, 5],
    [2, 3],
    [3, 3],
    [4, 4],
    [6, 0],
  ])
    assert.ok(Math.abs(gap(index) - points) < 0.1)
})

test('Word centers circled operators in a common cell and keeps the rings round', async (t) => {
  const page = await openPage(t)
  const doc = zipSync({
    'word/document.xml': strToU8(`<w:document xmlns:w="${ns}"
      xmlns:m="http://schemas.openxmlformats.org/officeDocument/2006/math">
      <w:body><w:p><m:oMathPara><m:oMath>
        <m:r><w:rPr><w:sz w:val="36"/></w:rPr><m:t>c⊗g⊕d⊙h</m:t></m:r>
      </m:oMath></m:oMathPara></w:p></w:body></w:document>`),
  })
  const { items, rings } = await render(page, doc, async (file) => {
    const canvas = document.createElement('canvas')
    const { width, height } = file.pageSize(0)
    canvas.width = 3 * width
    canvas.height = 3 * height
    const ctx = canvas.getContext('2d', { willReadFrequently: true })
    const items = await file.renderPage(0, canvas)
    const rings = items
      .filter((t) => /^[⊕⊗⊙]$/.test(t.text))
      .map(({ x, y, width, height }) => {
        const box = ctx.getImageData(x * 3, y * 3, width * 3, height * 3)
        let left = box.width,
          right = 0,
          top = box.height,
          bottom = 0
        for (let i = 0; i < box.data.length; i += 4) {
          if (box.data[i] > 180) continue
          const col = (i / 4) % box.width
          const row = Math.floor(i / 4 / box.width)
          left = Math.min(left, col)
          right = Math.max(right, col)
          top = Math.min(top, row)
          bottom = Math.max(bottom, row)
        }
        return { width, height, dx: right - left, dy: bottom - top }
      })
    return { items, rings }
  })
  assert.equal(selected(items), 'c⊗g⊕d⊙h')
  assert.equal(rings.length, 3)
  for (const r of rings) {
    assert.ok(Math.abs(r.width - 24) < 0.2)
    assert.ok(Math.abs(r.height - 20) < 0.5)
    assert.ok(r.dx > 54 && Math.abs(r.dx - r.dy) <= 2)
  }
})

test('Word uses the same optical positions for joined and separate script variables', async (t) => {
  const page = await openPage(t)
  const run = (text) => `<m:r><m:t>${text}</m:t></m:r>`
  const term = (body) => `
    <w:p><w:pPr><w:pageBreakBefore/><w:spacing w:line="900" w:lineRule="exact"/></w:pPr>
      <m:oMathPara><m:oMath>
        <m:sSub><m:e>${run('0')}</m:e><m:sub>${body}</m:sub></m:sSub>
      </m:oMath></m:oMathPara>
    </w:p>`
  const doc = zipSync({
    'word/document.xml': strToU8(`<w:document xmlns:w="${ns}"
      xmlns:m="http://schemas.openxmlformats.org/officeDocument/2006/math">
      <w:body>
        ${term(run('jkμ'))}${term(run('j') + run('k') + run('μ'))}
        <w:sectPr><w:pgSz w:w="3000" w:h="2000"/>
          <w:pgMar w:top="100" w:bottom="100" w:left="100" w:right="100"/>
        </w:sectPr>
      </w:body></w:document>`),
  })
  const { items, same, ink } = await render(page, doc, async (file) => {
    const canvas = document.createElement('canvas')
    const { width, height } = file.pageSize(0)
    canvas.width = 3 * width
    canvas.height = 3 * height
    const ctx = canvas.getContext('2d', { willReadFrequently: true })
    const pixels = () => ctx.getImageData(0, 0, canvas.width, canvas.height).data
    const items = await file.renderPage(0, canvas)
    const joined = pixels()
    await file.renderPage(1, canvas)
    const split = pixels()
    return {
      items,
      same: joined.every((v, i) => v === split[i]),
      ink: joined.some((v, i) => i % 4 === 0 && v < 180),
    }
  })
  assert.equal(selected(items), '0jkμ')
  assert.equal(items[1].text, 'jkμ')
  assert.ok(ink)
  assert.ok(same)
})

test('Word restores math tracking after expanded spaces', async (t) => {
  const page = await openPage(t)
  const doc = zipSync({
    'word/document.xml': strToU8(`<w:document xmlns:w="${ns}"
      xmlns:m="http://schemas.openxmlformats.org/officeDocument/2006/math">
      <w:body><w:p><m:oMathPara><m:oMath>
        <m:r><m:t>zz,  </m:t></m:r><m:r><m:t>zz</m:t></m:r>
      </m:oMath></m:oMathPara></w:p></w:body></w:document>`),
  })
  const result = await render(page, doc, async (file) => {
    const canvas = document.createElement('canvas')
    const { width, height } = file.pageSize(0)
    canvas.width = width
    canvas.height = height
    const ctx = canvas.getContext('2d')
    const fill = ctx.fillText
    const advances = []
    ctx.fillText = function (text, ...args) {
      if (text.normalize('NFKC') === 'zz') advances.push(this.measureText(text).width)
      return fill.call(this, text, ...args)
    }
    const items = await file.renderPage(0, canvas)
    return { items, advances }
  })
  assert.equal(selected(result.items), 'zz,  zz')
  assert.equal(result.advances.length, 2)
  assert.equal(result.advances[0], result.advances[1])
})

test('Word keeps the dots of matrix ellipses round in their own columns', async (t) => {
  const page = await openPage(t)
  const cell = (text) => `<m:e><m:r><m:t>${text}</m:t></m:r></m:e>`
  const doc = zipSync({
    'word/document.xml': strToU8(`<w:document xmlns:w="${ns}"
      xmlns:m="http://schemas.openxmlformats.org/officeDocument/2006/math">
      <w:body><w:p><m:oMathPara><m:oMath><m:m><m:mr>
        ${cell('⋮')}${cell('⋯')}${cell('⋰')}${cell('⋱')}${cell('⋮⋮')}
      </m:mr></m:m></m:oMath></m:oMathPara></w:p></w:body></w:document>`),
  })
  const { items, area } = await render(page, doc, async (file) => {
    const canvas = document.createElement('canvas')
    const { width, height } = file.pageSize(0)
    canvas.width = 4 * width
    canvas.height = 4 * height
    const ctx = canvas.getContext('2d', { willReadFrequently: true })
    const items = await file.renderPage(0, canvas)
    const area = items.map(({ x, y, width, height }) => {
      const pixels = ctx.getImageData(4 * x - 2, 4 * y - 2, 4 * width + 4, 4 * height + 4).data
      let sum = 0
      for (let i = 0; i < pixels.length; i += 4) sum += 255 - pixels[i]
      return sum
    })
    return { items, area }
  })
  assert.equal(selected(items), '⋮⋯⋰⋱⋮⋮')
  const [v, h, up, down, pair] = items
  assert.ok(v.width < up.width && up.width < h.width)
  assert.equal(up.width, down.width)
  assert.ok(Math.abs(pair.width - 2 * v.width) < 0.1)
  assert.ok(area[0] > 0)
  for (let i = 1; i < 4; i++) assert.ok(Math.abs(area[i] / area[0] - 1) < 0.2)
})

test('Word tucks subscripts under italic capitals according to their right corners', async (t) => {
  const page = await openPage(t)
  const pair = (base, sub, style = '') => `<m:sSub>
    <m:e><m:r>${style}<m:t>${base}</m:t></m:r></m:e>
    <m:sub><m:r><m:t>${sub}</m:t></m:r></m:sub>
  </m:sSub>`
  const doc = zipSync({
    'word/document.xml': strToU8(`<w:document xmlns:w="${ns}"
      xmlns:m="http://schemas.openxmlformats.org/officeDocument/2006/math">
      <w:body><w:p><w:pPr><w:rPr><w:sz w:val="24"/></w:rPr></w:pPr>
      <m:oMathPara><m:oMath>
        ${pair('Y', 'n')}${pair('F', 'n')}${pair('F', 'k')}
        ${pair('Y', 'n', '<m:rPr><m:sty m:val="p"/></m:rPr>')}
      </m:oMath></m:oMathPara></w:p></w:body></w:document>`),
  })
  const [items] = await render(page, doc)
  assert.equal(selected(items), 'YnFnFkYn')
  const tuck = (i) => (items[i].x + items[i].width - items[i + 1].x) * 0.75
  assert.ok(Math.abs(tuck(0) - 1.97) < 0.1)
  assert.ok(tuck(2) > tuck(4))
  assert.ok(Math.abs(tuck(6)) < 0.01)
})

test('Word keeps anchored brackets, fitted runs and equation groups together', async (t) => {
  const page = await openPage(t)
  const rows = ['p+q=1', 'r+s=2', 'x=3,&y=5', 'z+1=0']
    .map((row) => '<m:e><m:r><m:t>' + row.replace('&', '&amp;') + '</m:t></m:r></m:e>')
    .join('')
  const doc = zipSync({
    'word/document.xml': strToU8(`<w:document
      xmlns:w="${ns}"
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
  const result = await render(page, doc, async (file) => {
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
    return {
      bands,
      span: Math.round(end.x + end.width - fit[0].x),
      left: bracket(18),
      right: bracket(209),
      text: items.map((i) => i.text).join(''),
      brace: items.find((i) => i.text === '{')?.height,
    }
  })
  assert.equal(result.span, 160)
  assert.equal(result.bands.length, 3)
  assert.ok(result.bands[0] > result.bands[1])
  assert.ok(result.left && result.right)
  assert.ok(result.brace > 48)
  assert.match(result.text, /湾岸観測/)
  assert.doesNotMatch(result.text, /&/)
})

test('Word keeps a hyphenated suffix that exactly fills an AutoFit cell', async (t) => {
  const page = await openPage(t)
  const cell = (text, width) => `<w:tc><w:tcPr><w:tcW w:type="dxa" w:w="${width}"/></w:tcPr>
    <w:p><w:r><w:rPr><w:rFonts w:ascii="Arial" w:hAnsi="Arial"/><w:sz w:val="20"/></w:rPr>
    <w:t>${text}</w:t></w:r></w:p></w:tc>`
  for (const mode of [12, 15]) {
    const doc = zipSync({
      'word/_rels/document.xml.rels': relationships('settings'),
      'word/settings.xml': strToU8(`<w:settings xmlns:w="${ns}"><w:compat>
      <w:compatSetting w:name="compatibilityMode" w:uri="http://schemas.microsoft.com/office/word" w:val="${mode}"/>
      </w:compat></w:settings>`),
      'word/document.xml': strToU8(`<w:document xmlns:w="${ns}"><w:body>
        <w:tbl><w:tblPr><w:tblW w:type="dxa" w:w="1400"/><w:tblCellMar>
          <w:left w:type="dxa" w:w="108"/><w:right w:type="dxa" w:w="108"/>
        </w:tblCellMar></w:tblPr><w:tblGrid><w:gridCol w:w="3200"/><w:gridCol w:w="6160"/></w:tblGrid>
        <w:tr>${cell('long-preference', 3200)}${cell('W', 6160)}</w:tr></w:tbl>
      </w:body></w:document>`),
    })
    const [items] = await render(page, doc)
    assert.deepEqual(
      items.map((item) => item.text),
      ['long-', 'preference', 'W'],
    )
  }
})

test('Word classic AutoFit uses the East Asian document default for Chinese text', async (t) => {
  const page = await openPage(t)
  const cell = (text) => `<w:tc><w:tcPr><w:tcW w:w="860" w:type="dxa"/></w:tcPr>
   <w:p><w:r><w:rPr><w:rFonts w:ascii="Arial" w:eastAsia="SimSun"/><w:sz w:val="20"/>
   <w:lang w:val="en-US" w:eastAsia="zh-CN"/></w:rPr><w:t>${text}</w:t></w:r></w:p></w:tc>`
  for (const asian of [false, true]) {
    const doc = zipSync({
      'word/_rels/document.xml.rels': relationships('settings', 'styles'),
      'word/settings.xml': strToU8(`<w:settings xmlns:w="${ns}"><w:compat>
    <w:compatSetting w:name="compatibilityMode" w:uri="http://schemas.microsoft.com/office/word" w:val="12"/>
   </w:compat></w:settings>`),
      'word/styles.xml': strToU8(`<w:styles xmlns:w="${ns}"><w:docDefaults><w:rPrDefault>
    <w:rPr><w:rFonts w:ascii="Arial" ${asian ? 'w:eastAsia="SimSun"' : ''}/></w:rPr>
   </w:rPrDefault></w:docDefaults></w:styles>`),
      'word/document.xml': strToU8(`<w:document xmlns:w="${ns}"><w:body>
    <w:tbl><w:tblPr><w:tblW w:w="1720" w:type="dxa"/><w:tblCellMar>
     <w:left w:type="dxa" w:w="0"/><w:right w:type="dxa" w:w="0"/></w:tblCellMar>
    </w:tblPr><w:tblGrid><w:gridCol w:w="860"/><w:gridCol w:w="860"/></w:tblGrid>
    <w:tr>${cell('春夏秋冬春夏秋冬')}${cell('')}</w:tr></w:tbl>
   </w:body></w:document>`),
    })
    const [items] = await render(page, doc)
    assert.deepEqual(
      textLines(items).map(selected),
      asian ? ['春夏秋冬', '春夏秋冬'] : ['春夏秋冬春夏秋冬'],
    )
  }
})

test('Word shares one border across merged and unmerged rows', async (t) => {
  const page = await openPage(t)
  const cell = (text, span = 1) => `<w:tc><w:tcPr><w:gridSpan w:val="${span}"/></w:tcPr>
    <w:p><w:pPr><w:spacing w:before="0" w:after="0" w:line="240" w:lineRule="exact"/></w:pPr>
      <w:r><w:t>${text}</w:t></w:r></w:p></w:tc>`
  const doc = zipSync({
    'word/document.xml': strToU8(`<w:document xmlns:w="${ns}"><w:body><w:tbl>
      <w:tblPr><w:tblBorders><w:insideH w:val="single" w:sz="8"/></w:tblBorders></w:tblPr>
      <w:tblGrid>${'<w:gridCol w:w="1600"/>'.repeat(3)}</w:tblGrid>
      <w:tr>${cell('A', 3)}</w:tr><w:tr>${cell('B')}${cell('C')}${cell('D')}</w:tr>
    </w:tbl></w:body></w:document>`),
  })
  const [[a, b]] = await render(page, doc)
  // One 12pt line and one 1pt rule, even when the sums differ by roundoff.
  assert.ok(Math.abs((b.y - a.y) * 0.75 - 13) < 0.01)
})

test('Word splits cells by available space despite saved page boundaries', async (t) => {
  const page = await openPage(t)
  const line = (text, saved = false) => `<w:p><w:pPr><w:spacing w:before="0" w:after="0"
    w:line="360" w:lineRule="exact"/></w:pPr><w:r>${saved ? '<w:lastRenderedPageBreak/>' : ''}<w:t>${text}</w:t></w:r></w:p>`
  const cell = (text, hint = -1) =>
    `<w:tc>${[...text].map((char, i) => line(char, i === hint)).join('')}</w:tc>`
  const file = (a, b, props = '') =>
    zipSync({
      'word/document.xml': strToU8(`<w:document xmlns:w="${ns}"><w:body>${line('P')}
      <w:tbl><w:tblGrid><w:gridCol w:w="2400"/><w:gridCol w:w="2400"/></w:tblGrid>
        <w:tr><w:trPr><w:tblHeader/></w:trPr>${cell('H') + cell('K')}</w:tr>
        <w:tr>${cell('SSSS') + cell('X')}</w:tr>
        <w:tr><w:trPr>${props}</w:trPr>${cell('abcdefgh', a) + cell('123456', b)}</w:tr>
      </w:tbl><w:sectPr><w:pgSz w:w="7200" w:h="5040"/>
        <w:pgMar w:left="720" w:right="720" w:top="720" w:bottom="720"/></w:sectPr>
    </w:body></w:document>`),
    })
  // Four lines fit before the repeated header on the second page.
  const control = await render(page, file())
  assert.deepEqual(control.map(selected), ['PHKSSSSXabcd1234', 'HKefgh56'])
  assert.deepEqual(await render(page, file(0, 2)), control)
  assert.deepEqual(await render(page, file(-1, 2)), control)
  const together = await render(page, file(0, 2, '<w:cantSplit/>'))
  assert.deepEqual(together.map(selected), ['PHKSSSSX', 'HKabcdefgh123456'])
})

test('Word ignores a saved page boundary on the closing mark of a nested table', async (t) => {
  const page = await openPage(t)
  const p = (body) => `<w:p><w:pPr><w:spacing w:before="0" w:after="0" w:line="360"
    w:lineRule="exact"/></w:pPr><w:r>${body}</w:r></w:p>`
  const row = (body, flags = '') => `<w:tr><w:trPr>${flags}</w:trPr><w:tc>${body}</w:tc></w:tr>`
  const header = row(p('<w:t>H</w:t>'), '<w:tblHeader/>')
  const child = `<w:tbl>${row(p([...'abcd'].map((c) => '<w:t>' + c + '</w:t>').join('<w:br/>')))}</w:tbl>`
  // H and two lines fill each page. Only an authored break leaves
  // a further line in the cell and repeats H on the final page.
  for (const [mark, last] of [
    ['<w:lastRenderedPageBreak/>', 'E'],
    ['<w:br w:type="page"/>', 'HE'],
  ]) {
    const doc = zipSync({
      'word/document.xml': strToU8(`<w:document xmlns:w="${ns}"><w:body>
        <w:tbl>${header}${row(child + p(mark))}</w:tbl>${p('<w:t>E</w:t>')}
        <w:sectPr><w:pgSz w:w="8640" w:h="2520"/><w:pgMar w:top="720" w:bottom="720"/></w:sectPr>
        </w:body></w:document>`),
    })
    assert.deepEqual((await render(page, doc)).map(selected), ['Hab', 'Hcd', last])
  }
})

test('Word AutoFit reserves nested table margins and omits the closing paragraph', async (t) => {
  const page = await openPage(t)
  const paragraph = (
    text,
  ) => `<w:p><w:pPr><w:spacing w:before="0" w:after="0" w:line="280" w:lineRule="exact"/></w:pPr>
    <w:r><w:rPr><w:rFonts w:ascii="Arial"/><w:sz w:val="16"/></w:rPr><w:t>${text}</w:t></w:r></w:p>`
  const cell = (body) => `<w:tc><w:tcPr><w:tcW w:type="dxa" w:w="4680"/></w:tcPr>${body}</w:tc>`
  const borders = ['top', 'bottom', 'left', 'right', 'insideH', 'insideV']
    .map((side) => `<w:${side} w:val="single" w:sz="4"/>`)
    .join('')
  const table = (depth) => `<w:tbl>
    <w:tblPr><w:tblW w:type="dxa" w:w="1800"/><w:tblBorders>${borders}</w:tblBorders>
      <w:tblCellMar><w:left w:type="dxa" w:w="108"/><w:right w:type="dxa" w:w="108"/></w:tblCellMar></w:tblPr>
    <w:tblGrid><w:gridCol w:w="4680"/><w:gridCol w:w="4680"/></w:tblGrid>
    <w:tr>${cell(depth === 1 ? paragraph('A') : table(depth - 1) + '<w:p/>')}${cell(paragraph('B'))}</w:tr>
    <w:tr>${cell(paragraph('C'))}${cell(paragraph('D'))}</w:tr>
  </w:tbl>`
  const doc = zipSync({
    'word/_rels/document.xml.rels': relationships('settings'),
    'word/settings.xml': strToU8(`<w:settings xmlns:w="${ns}"><w:compat>
      <w:compatSetting w:name="compatibilityMode" w:uri="http://schemas.microsoft.com/office/word" w:val="15"/>
    </w:compat></w:settings>`),
    'word/document.xml': strToU8(`<w:document xmlns:w="${ns}"><w:body>
      ${paragraph('Start')}${table(4)}${paragraph('End')}
      <w:sectPr><w:pgSz w:w="12240" w:h="15840"/><w:pgMar w:left="1440" w:right="1440"/></w:sectPr>
    </w:body></w:document>`),
  })
  const [items] = await render(page, doc, renderPages, { bundledFonts: false })
  // Word places each B after its sibling's grid, margins and half-rules.
  const positions = items.filter(({ text }) => text === 'B').map(({ x }) => x * 0.75)
  assert.equal(positions.length, 4)
  for (const [index, expected] of [139.6, 190.2, 212.5, 234.7].entries())
    assert.ok(Math.abs(positions[index] - expected) < 0.25)
  // Between the two equal paragraphs Word fits five text rows and their borders.
  assert.equal(Math.round((items.at(-1).y - items[0].y) * 0.75), 90)
})

test('Word keeps fallback ideographs together in a Latin-only run', async (t) => {
  const page = await openPage(t)
  // Use full cells even when the system lacks a Chinese fallback face.
  await page.evaluate(() => {
    const proto = CanvasRenderingContext2D.prototype
    const measure = proto.measureText
    proto.measureText = function (text) {
      const result = measure.call(this, text)
      const space = text === ' ' || text === '\u00a0'
      if (space || /^[\u3000\p{Script=Han}]+$/u.test(text)) {
        const em = parseFloat(this.font.match(/[\d.]+px/)[0])
        Object.defineProperty(result, 'width', {
          value: em * (space ? 0.25 : text.length),
        })
      }
      return result
    }
  })
  const run = (text, east = 'Times New Roman') =>
    `<w:r><w:rPr>
      <w:rFonts w:ascii="Times New Roman" w:hAnsi="Times New Roman" w:eastAsia="${east}"/>
      <w:sz w:val="24"/><w:lang w:val="en-US" w:eastAsia="zh-CN"/>
    </w:rPr><w:t>${text}</w:t></w:r>`
  const paragraph = (space, wrap = 1, east = 'Times New Roman', suffix = east) =>
    `<w:p><w:pPr><w:jc w:val="both"/><w:wordWrap w:val="${wrap}"/></w:pPr>
      ${run('春夏' + space, east)}${run('天空星辰大地日月', suffix)}</w:p>`
  const doc = zipSync({
    'word/_rels/document.xml.rels': relationships('settings'),
    'word/settings.xml': strToU8(`<w:settings xmlns:w="${ns}">
      <w:characterSpacingControl w:val="doNotCompress"/><w:compat><w:useFELayout/></w:compat>
    </w:settings>`),
    'word/document.xml': strToU8(`<w:document xmlns:w="${ns}"><w:body>
      ${paragraph(' ')}${paragraph('\u3000')}${paragraph(' ', 0)}${paragraph(' ', 1, 'SimSun')}
      ${paragraph('\u00a0')}${paragraph(' 天空 ')}
      ${paragraph('秋', 1, 'Times New Roman', 'SimSun')}
      ${paragraph('秋', 1, 'SimSun', 'Times New Roman')}
      <w:sectPr><w:pgSz w:w="3500" w:h="14400"/><w:pgMar w:left="720" w:right="720"/></w:sectPr>
    </w:body></w:document>`),
  })
  const [items] = await render(page, doc, renderPages, { bundledFonts: false })
  const rows = textLines(items)
  assert.deepEqual(
    rows.map((line) => selected(line).trim()),
    [
      '春夏',
      '天空星辰大地日月',
      '春夏',
      '天空星辰大地日月',
      '春夏 天空星辰大地',
      '日月',
      '春夏 天空星辰大地',
      '日月',
      '春夏\u00a0天空星辰大地',
      '日月',
      '春夏 天空',
      '天空星辰大地日月',
      '春夏秋天空星辰大',
      '地日月',
      '春夏秋',
      '天空星辰大地日月',
    ],
  )
  // A change to an Asian face opens the first interval after
  // the fallback word. The three initial cells stay together.
  assert.equal(rows[12][0].text, '春夏秋')
  assert.equal(rows[12][0].width, 48)
  // A single word retains its two 12pt cells and trailing separator.
  const width = (row) => (row.at(-1).x + row.at(-1).width - row[0].x) * 0.75
  assert.equal(width(rows[0]), 27)
  assert.equal(width(rows[2]), 36)
  // With wordWrap off even the first two cells share the surplus.
  assert.ok(rows[4][1].x - rows[4][0].x > 16)
  // Interior nonbreaking and ordinary spaces push the next word
  // to the 103pt margin. Only the latter line has a trailing space.
  assert.ok(Math.abs(width(rows[8]) - 103) < 0.1)
  assert.ok(Math.abs(width(rows[10]) - 106) < 0.1)
})

test('Word wraps slash-separated text as one word after Japanese punctuation', async (t) => {
  const page = await openPage(t)
  const run = (text) => `<w:r><w:rPr>
   <w:rFonts w:ascii="MS Gothic" w:hAnsi="MS Gothic" w:eastAsia="MS Gothic"/>
   <w:sz w:val="24"/><w:lang w:val="en-US" w:eastAsia="ja-JP"/>
 </w:rPr><w:t>${text}</w:t></w:r>`
  const paragraph = (
    parts,
    props = '',
  ) => `<w:p><w:pPr>${props}<w:spacing w:line="340" w:lineRule="exact"/>
  <w:ind w:left="1174"/></w:pPr>${parts.map(run).join('')}</w:p>`
  const lead = '青山'.repeat(14) + '春'
  const link = '[https://demo.invalid/echo/lamp/]'
  const tail = '風'.repeat(53)
  const doc = zipSync({
    'word/_rels/document.xml.rels': relationships('settings'),
    'word/settings.xml':
      strToU8(`<w:settings xmlns:w="${ns}"><w:characterSpacingControl w:val="doNotCompress"/>
  <w:compat><w:balanceSingleByteDoubleByteWidth/><w:doNotLeaveBackslashAlone/><w:useFELayout/>
  <w:compatSetting w:name="compatibilityMode" w:uri="http://schemas.microsoft.com/office/word" w:val="15"/>
  </w:compat></w:settings>`),
    'word/document.xml': strToU8(`<w:document xmlns:w="${ns}"><w:body>
   ${paragraph([lead + '）' + link + tail])}
   ${paragraph([lead + 'し', link.slice(0, 8), link.slice(8)], '<w:jc w:val="both"/>')}
   ${paragraph([lead + '（alpha/beta/gamma'])}
   ${paragraph([lead + '。!' + link])}
   ${paragraph([lead + '）alpha-beta/gamma'])}
   ${paragraph([lead + '）' + link], '<w:wordWrap w:val="0"/>')}
   ${paragraph([lead + '）', ...link], '<w:wordWrap w:val="0"/><w:jc w:val="both"/>')}
  <w:sectPr><w:pgSz w:w="10800" w:h="14400"/><w:pgMar w:left="720" w:right="720"/></w:sectPr>
 </w:body></w:document>`),
  })
  const [items] = await render(page, doc)
  // 34 full cells fit. Keeping the URL intact adds a fourth line.
  assert.deepEqual(textLines(items).map(selected), [
    lead + '）',
    link + tail.slice(0, 17),
    tail.slice(17, 51),
    tail.slice(51),
    lead + 'し',
    link,
    lead,
    '（alpha/beta/gamma',
    lead.slice(0, -1),
    '春。!' + link,
    lead + '）alpha-',
    'beta/gamma',
    lead + '）' + link.slice(0, 8),
    link.slice(8),
    lead + '）' + link.slice(0, 8),
    link.slice(8),
  ])
})

test('Word wraps hyphens across formatted runs in paragraphs and table cells', async (t) => {
  const page = await openPage(t)
  const paragraph = (parts, right = 0, letters = false) =>
    `<w:p><w:pPr><w:ind w:right="${right}"/>${letters ? '<w:wordWrap w:val="0"/>' : ''}</w:pPr>${parts
      .map(
        (s, i) => `<w:r><w:rPr><w:rFonts w:ascii="Times New Roman" w:hAnsi="Times New Roman"/>
   <w:color w:val="${i % 2 ? '224466' : '000000'}"/><w:kern w:val="0"/><w:sz w:val="20"/></w:rPr>
   ${s ? '<w:t>' + s + '</w:t>' : '<w:noBreakHyphen/>'}</w:r>`,
      )
      .join('')}</w:p>`
  const cell = (
    parts,
    layout,
    letters = false,
  ) => `<w:tbl><w:tblPr><w:tblW w:type="dxa" w:w="1720"/>
   <w:tblLayout w:type="${layout}"/><w:tblCellMar><w:left w:w="0" w:type="dxa"/>
   <w:right w:w="0" w:type="dxa"/></w:tblCellMar></w:tblPr>
   <w:tblGrid><w:gridCol w:w="860"/><w:gridCol w:w="860"/></w:tblGrid><w:tr>
   ${[parts, []].map((content) => `<w:tc><w:tcPr><w:tcW w:type="dxa" w:w="860"/></w:tcPr>${paragraph(content, 0, letters)}</w:tc>`).join('')}
   </w:tr></w:tbl><w:p/>`
  for (const mode of [12, 15]) {
    const split = ['long-', 'prefe', 'rence']
    const joined = ['long', null, 'preference']
    const cases = [
      [paragraph(['long—preference'], 9940), 'long—|preference'],
      [paragraph(split, 9940), 'long-|preference'],
      [paragraph(joined, 9940), 'long‑prefe|rence'],
      [paragraph(['long', null, 'term'], 10360, true), 'lon|g‑ter|m'],
      [paragraph(['long', '‑', 'term'], 10360, true), 'long‑|term'],
      [paragraph(['long‐preference'], 9940), mode === 15 ? 'long‐|preference' : 'long‐prefe|rence'],
      [cell(split, 'fixed'), 'long-|preference'],
      [cell(['ab-abcdefghijklmn'], 'fixed'), 'ab-|abcdefghij|klmn'],
      [cell(['long/preference'], 'fixed'), 'long/prefe|rence'],
      [cell(['long/preference'], 'autofit', true), 'long/prefe|rence'],
      [cell(split, 'autofit'), 'long-|preference'],
      [cell(joined, 'autofit'), 'long‑preference'],
      [cell(['long/preference'], 'autofit'), 'long/preference'],
    ]
    const doc = zipSync({
      'word/_rels/document.xml.rels': relationships('settings'),
      'word/settings.xml': strToU8(`<w:settings xmlns:w="${ns}"><w:compat>
      <w:compatSetting w:name="compatibilityMode" w:uri="http://schemas.microsoft.com/office/word" w:val="${mode}"/>
      </w:compat></w:settings>`),
      'word/document.xml': strToU8(`<w:document xmlns:w="${ns}"><w:body>
      ${cases.map(([xml]) => xml).join('')}
      <w:sectPr><w:pgSz w:w="12240" w:h="15840"/><w:pgMar w:left="720" w:right="720"/></w:sectPr>
      </w:body></w:document>`),
    })
    const [items] = await render(page, doc)
    assert.deepEqual(
      textLines(items).map(selected),
      cases.flatMap(([, lines]) => lines.split('|')),
    )
  }
})

test('Word lets a fixed floating grid extend past the text column', async (t) => {
  const page = await openPage(t)
  const first = '春夏秋冬青山白雲海'
  const widths = [2400, 1440, 720]
  const cell = (text, i) => `<w:tc><w:tcPr><w:tcW w:type="dxa" w:w="${widths[i]}"/></w:tcPr>
    <w:p><w:r><w:rPr><w:rFonts w:ascii="MS PMincho" w:eastAsia="MS PMincho"/>
    <w:sz w:val="24"/></w:rPr><w:t>${text}</w:t></w:r></w:p></w:tc>`
  for (const mode of [14, 15]) {
    const doc = zipSync({
      'word/_rels/document.xml.rels': relationships('settings'),
      'word/settings.xml': strToU8(`<w:settings xmlns:w="${ns}"><w:compat>
    <w:compatSetting w:name="compatibilityMode" w:uri="http://schemas.microsoft.com/office/word" w:val="${mode}"/>
    </w:compat></w:settings>`),
      'word/document.xml': strToU8(`<w:document xmlns:w="${ns}"><w:body>
    <w:tbl><w:tblPr><w:tblpPr w:vertAnchor="text" w:horzAnchor="margin" w:tblpY="0"/>
    <w:tblW w:type="dxa" w:w="4560"/><w:tblLayout w:type="fixed"/>
    <w:tblCellMar><w:left w:type="dxa" w:w="108"/><w:right w:type="dxa" w:w="108"/></w:tblCellMar>
    </w:tblPr><w:tblGrid>${widths.map((w) => `<w:gridCol w:w="${w}"/>`).join('')}</w:tblGrid>
    <w:tr>${[first, 'B', 'C'].map(cell).join('')}</w:tr></w:tbl><w:p/>
    <w:sectPr><w:pgSz w:w="5760" w:h="7200"/>
    <w:pgMar w:left="720" w:right="720" w:top="720" w:bottom="720"/></w:sectPr>
    </w:body></w:document>`),
    })
    const [items] = await render(page, doc)
    // A 228pt grid exceeds the text column by 12pt. Reducing it
    // proportionally would move the ninth ideograph to a second line.
    assert.deepEqual(
      items.map((item) => item.text),
      [first, 'B', 'C'],
    )
    const [a, b, c] = items
    assert.ok(Math.abs(0.75 * a.x - (mode === 14 ? 36 : 41.4)) < 0.15)
    assert.ok(Math.abs(0.75 * (b.x - a.x) - 120) < 0.15)
    assert.ok(Math.abs(0.75 * (c.x - a.x) - 192) < 0.15)
  }
})

test('Word aligns a floating AutoFit grid before applying a horizontal offset', async (t) => {
  const page = await openPage(t)
  const cell = (w, text) => `<w:tc><w:tcPr><w:tcW w:type="dxa" w:w="${w}"/></w:tcPr>
    <w:p><w:r><w:t>${text}</w:t></w:r></w:p></w:tc>`
  for (const mode of [14, 15]) {
    for (const [align, x] of [
      ['left', mode === 14 ? 43.5 : 48.5],
      ['right', mode === 14 ? 37 : 27],
    ]) {
      const doc = zipSync({
        'word/_rels/document.xml.rels': relationships('settings'),
        'word/settings.xml': strToU8(`<w:settings xmlns:w="${ns}"><w:compat>
          <w:compatSetting w:name="compatibilityMode" w:uri="http://schemas.microsoft.com/office/word" w:val="${mode}"/>
        </w:compat></w:settings>`),
        'word/document.xml': strToU8(`<w:document xmlns:w="${ns}"><w:body>
          <w:tbl><w:tblPr><w:tblpPr w:vertAnchor="text" w:horzAnchor="margin" w:tblpX="150"/>
          <w:tblW w:type="dxa" w:w="4600"/><w:jc w:val="${align}"/>
          <w:tblCellMar><w:left w:type="dxa" w:w="100"/><w:right w:type="dxa" w:w="200"/></w:tblCellMar>
          </w:tblPr><w:tblGrid><w:gridCol w:w="2300"/><w:gridCol w:w="2300"/></w:tblGrid>
          <w:tr>${cell(3000, 'A')}${cell(1600, 'B')}</w:tr></w:tbl><w:p/>
          <w:sectPr><w:pgSz w:w="5760" w:h="7200"/>
          <w:pgMar w:left="720" w:right="720" w:top="720" w:bottom="720"/></w:sectPr>
        </w:body></w:document>`),
      })
      // The cells keep their preferred 150pt and 80pt widths in a
      // 216pt column. Only left-aligned grids take the 7.5pt offset.
      const [[a, b]] = await render(page, doc)
      assert.ok(Math.abs(0.75 * a.x - x) < 0.15)
      assert.ok(Math.abs(0.75 * (b.x - a.x) - 150) < 0.15)
    }
  }
})

test('Word offsets only the first floating table fragment and wraps beside the last', async (t) => {
  const page = await openPage(t)
  const p = (text) => `<w:p><w:pPr><w:spacing w:before="0" w:after="0"
    w:line="360" w:lineRule="exact"/></w:pPr>
    <w:r><w:t>${[...text].join('</w:t><w:br/><w:t>')}</w:t></w:r></w:p>`
  // Ten lines per page. The 10 pt offset after Z leaves seven lines
  // below H. Its continuation can hold nine and fills the second page.
  for (const [width, tail, modern = false] of [
    [5400, p('X')],
    [5400, p('X'), true],
    [10800, p('X')],
    [10800, ''],
  ]) {
    const doc = zipSync({
      ...(modern && {
        'word/_rels/document.xml.rels': relationships('settings'),
        'word/settings.xml': strToU8(`<w:settings xmlns:w="${ns}"><w:compat>
        <w:compatSetting w:name="compatibilityMode" w:uri="http://schemas.microsoft.com/office/word" w:val="15"/>
        </w:compat></w:settings>`),
      }),
      'word/document.xml': strToU8(`<w:document xmlns:w="${ns}"><w:body>
      ${p('Z')}<w:tbl><w:tblPr>
        <w:tblpPr w:vertAnchor="text" w:horzAnchor="margin" w:tblpY="200" w:rightFromText="142"/>
        <w:tblW w:type="dxa" w:w="${width}"/><w:tblLayout w:type="fixed"/>
      </w:tblPr><w:tblGrid><w:gridCol w:w="${width}"/></w:tblGrid>
      <w:tr><w:trPr><w:tblHeader/></w:trPr><w:tc>${p('H')}</w:tc></w:tr>
      <w:tr><w:tc>${p('abcdefghijklmnop')}</w:tc></w:tr></w:tbl>${tail}
      <w:sectPr><w:pgSz w:w="12240" w:h="5040"/>
      <w:pgMar w:top="720" w:bottom="720" w:left="720" w:right="720"/></w:sectPr>
      </w:body></w:document>`),
    })
    const pages = await render(page, doc)
    const narrow = width === 5400
    assert.deepEqual(pages.map(selected), [
      'ZHabcdefg',
      ...(narrow ? ['HhijklmnopX'] : ['Hhijklmnop', tail ? 'X' : '']),
    ])
    const [z, h] = pages[0]
    assert.ok(Math.abs((h.y - z.y) * 0.75 - 28) < 0.1)
    assert.ok(Math.abs(pages[1][0].y - z.y) < 0.1)
    if (narrow) {
      const x = pages[1].at(-1)
      assert.ok(Math.abs(x.y - z.y) < 0.1)
      // In classic mode the half-point cell margin sits outside the column.
      assert.ok(Math.abs(x.x * 0.75 - (modern ? 313.85 : 313.35)) < 0.1)
    }
  }
})

test('Word ignores manual page and column breaks in cells but keeps the paragraph mark', async (t) => {
  const page = await openPage(t)
  const p = (body) => `<w:p><w:pPr><w:spacing w:before="0" w:after="0" w:line="360"
    w:lineRule="exact"/></w:pPr><w:r>${body}</w:r></w:p>`
  const hard = '<w:br w:type="page"/>'
  const column = '<w:br w:type="column"/>'
  for (const split of [false, true]) {
    const doc = zipSync({
      'word/_rels/document.xml.rels': relationships('settings'),
      'word/settings.xml': strToU8(`<w:settings xmlns:w="${ns}"><w:compat>
        <w:splitPgBreakAndParaMark w:val="${Number(split)}"/></w:compat></w:settings>`),
      'word/document.xml': strToU8(`<w:document xmlns:w="${ns}"><w:body>
        <w:tbl><w:tr><w:tc>
        ${p('<w:t>A</w:t>')}${p(hard)}${p('<w:t>B</w:t>' + hard + '<w:t>C</w:t>')}
        ${p('<w:t>D</w:t>' + column + '<w:t>E</w:t>')}${p(column + column)}
        ${p('<w:t>F</w:t><w:br/><w:t>G</w:t>')}
        </w:tc></w:tr></w:tbl>${p('<w:t>H</w:t>')}
        </w:body></w:document>`),
    })
    const [items] = await render(page, doc)
    const lines = textLines(items)
    assert.deepEqual(lines.map(selected), ['A', 'BC', 'DE', 'F', 'G', 'H'])
    assert.deepEqual(
      lines.map(([item]) => Math.round((item.y - items[0].y) / 24)),
      [0, 2, 3, 5, 6, 7],
    )
  }
})

test('Word paints complete table rules at page breaks and below repeated headers', async (t) => {
  const page = await openPage(t)
  const rules = ['top', 'bottom', 'insideH']
    .map((side) => '<w:' + side + ' w:val="single" w:sz="4"/>')
    .join('')
  const cell = (text, merge = '') => `<w:tc><w:tcPr>${merge}</w:tcPr>
  <w:p><w:pPr><w:spacing w:line="300" w:lineRule="exact" w:before="0" w:after="0"/></w:pPr>
   <w:r><w:t>${text}</w:t></w:r></w:p></w:tc>`
  for (const repeat of [false, true]) {
    const rows = Array.from({ length: 6 }, (_, i) => {
      const header = repeat && !i ? '<w:tblHeader/>' : ''
      const merge = !repeat || !i ? '' : i === 1 ? '<w:vMerge w:val="restart"/>' : '<w:vMerge/>'
      const text = repeat && i === 2 ? Array(5).fill('X').join('</w:t><w:br/><w:t>') : 'X'
      return `<w:tr><w:trPr>${header}</w:trPr>${cell(repeat && i > 1 ? '' : 'A', merge)}${cell(text)}</w:tr>`
    })
    const doc = zipSync({
      'word/document.xml': strToU8(`<w:document xmlns:w="${ns}"><w:body>
     <w:tbl><w:tblPr><w:tblLayout w:type="fixed"/><w:tblBorders>${rules}</w:tblBorders></w:tblPr>
     <w:tblGrid><w:gridCol w:w="1800"/><w:gridCol w:w="1800"/></w:tblGrid>${rows.join('')}</w:tbl>
     <w:sectPr><w:pgSz w:w="4800" w:h="2400"/>
     <w:pgMar w:top="480" w:bottom="480" w:left="480" w:right="480"/></w:sectPr>
     </w:body></w:document>`),
    })
    const pages = await render(page, doc, async (file) => {
      const c = document.createElement('canvas').getContext('2d', { willReadFrequently: true })
      const pages = []
      // Four pixels per point. Count dark pixels in two clear columns.
      c.canvas.width = 960
      c.canvas.height = 480
      for (let i = 0; i < file.pageCount; i++) {
        await file.renderPage(i, c.canvas)
        pages.push(
          [360, 720].map((x) => {
            const bytes = c.getImageData(x, 0, 1, c.canvas.height).data
            return bytes.filter((v, k) => k % 4 === 0 && v < 128).length
          }),
        )
      }
      return pages
    })
    // Each rule occupies two pixels. A merge has no interior seams.
    assert.deepEqual(
      pages,
      repeat
        ? [
            [6, 8],
            [6, 6],
            [6, 10],
          ]
        : [
            [10, 10],
            [6, 6],
          ],
    )
  }
})

test('Word rounds vertical distances before fitting paragraphs and table cells', async (t) => {
  const page = await openPage(t)
  const p = (text, height = 360, breaks = 0) => `<w:p><w:pPr><w:widowControl w:val="0"/>
    <w:spacing w:line="${height}" w:lineRule="exact" w:before="0" w:after="0"/></w:pPr>
    <w:r>${'<w:br/>'.repeat(breaks)}<w:t>${text}</w:t></w:r></w:p>`
  const table = (body) => `<w:tbl><w:tblGrid><w:gridCol w:w="3600"/></w:tblGrid>
    <w:tr><w:tc>${body}</w:tc></w:tr></w:tbl>`
  const run = async (body, bottom, height = 6078, top = 567) => {
    const doc = zipSync({
      'word/document.xml': strToU8(`<w:document xmlns:w="${ns}"><w:body>${p('Z')}${body}
        <w:sectPr><w:pgSz w:w="7200" w:h="${height}"/><w:pgMar w:top="${top}"
        w:bottom="${bottom}" w:left="720" w:right="720"/></w:sectPr></w:body></w:document>`),
    })
    return (await render(page, doc)).map(selected)
  }
  const tail = p('A') + p('B')
  // Both sums fill the body exactly in twips. The first crosses the
  // rounded bottom edge by one 1/4096 pt unit. The second just fits.
  for (const wrap of [(body) => body, table]) {
    assert.deepEqual(await run(wrap(p('P', 4091) + tail), 700), ['ZP', 'AB'])
    assert.deepEqual(await run(wrap(p('P', 4090) + tail), 701), ['ZPA', 'B'])
  }
  // Eight 361-twip blocks each contribute a fraction of a unit.
  // Row minima, paragraph gaps and padding round independently.
  const rows = (height, inset) => `<w:tbl><w:tblGrid><w:gridCol w:w="3600"/></w:tblGrid>
    ${`<w:tr><w:trPr><w:trHeight w:val="${height}"/></w:trPr>
      <w:tc><w:tcPr><w:tcMar><w:top w:w="${inset}" w:type="dxa"/></w:tcMar></w:tcPr>
      ${p('R', 340)}</w:tc></w:tr>`.repeat(8)}</w:tbl>`
  for (const blocks of [
    p('R', 361).replace('lineRule="exact"', 'lineRule="atLeast"').repeat(8),
    p('R', 340).replace('before="0"', 'before="21"').repeat(8),
    rows(361, 0),
    rows(0, 21),
  ]) {
    const body = blocks + p('P', 5752) + tail
    assert.deepEqual(await run(body, 720, 10800, 720), ['ZRRRRRRRRP', 'AB'])
  }

  // Each 23-twip line rounds down by 0.4 units. After 512 lines
  // the accumulated difference makes room for one more twip.
  for (const count of [508, 512]) {
    const body = p('S', 23, count - 1) + table(p('P', 12241 - count * 23) + tail)
    assert.deepEqual(
      await run(body, 720, 14400, 720),
      count === 512 ? ['ZSPA', 'B'] : ['ZSP', 'AB'],
    )
  }
})

test('Word reserves complete table rules at split row boundaries', async (t) => {
  const page = await openPage(t)
  const p = (text, height = 360) => `<w:p><w:pPr><w:spacing w:line="${height}" w:lineRule="exact"
    w:before="0" w:after="0"/></w:pPr><w:r><w:t>${text}</w:t></w:r></w:p>`
  const row = (body, header = '') => `<w:tr><w:trPr>${header}</w:trPr><w:tc>${body}</w:tc></w:tr>`
  const rules = ['top', 'insideH', 'bottom']
    .map((edge) => `<w:${edge} w:val="single" w:sz="8"/>`)
    .join('')
  const table = (
    rows,
  ) => `<w:tbl><w:tblPr><w:tblLayout w:type="fixed"/><w:tblBorders>${rules}</w:tblBorders></w:tblPr>
    <w:tblGrid><w:gridCol w:w="3600"/></w:tblGrid>${rows}</w:tbl>`
  const run = (body, repeat = true) =>
    render(
      page,
      zipSync({
        'word/document.xml': strToU8(`<w:document xmlns:w="${ns}"><w:body>${p('Z')}
      ${table(row(p('H'), repeat ? '<w:tblHeader/>' : '') + row(body) + row(p('T')))}
      <w:sectPr><w:pgSz w:w="7200" w:h="5040"/>
      <w:pgMar w:top="720" w:bottom="720" w:left="720" w:right="720"/></w:sectPr>
      </w:body></w:document>`),
      }),
    )
  // The page has 3600 twips of text space. The three horizontal
  // rules take 60 twips even with another row waiting below.
  for (const [body, expected] of [
    [p('P', 2460) + p('A') + p('B'), ['ZHPA', 'HBT']],
    [p('P', 2461) + p('A') + p('B'), ['ZHP', 'HABT']],
    [p('P', 2461) + p('A'), ['ZHP', 'HAT']],
    [p('P', 2460) + p('A', 2160) + p('B', 1021), ['ZHP', 'HA', 'HBT']],
  ])
    assert.deepEqual((await run(body)).map(selected), expected)
  // Without the repeated header the top edge is a whole point.
  const pages = await run(p('P', 2461) + p('A') + p('B'), false)
  assert.deepEqual(pages.map(selected), ['ZHP', 'ABT'])
  assert.ok(Math.abs(pages[1][0].y - pages[0][0].y - 4 / 3) < 0.01)
  // An entire nested row ends at the break. Its bottom rule spans
  // the final point of the text area, from 215 to 216 pt.
  const nested = table(row(p('P', 2460)) + row(p('A')) + row(p('B')))
  const frame = (
    body,
  ) => `<w:tbl><w:tblPr><w:tblLayout w:type="fixed"/></w:tblPr><w:tblGrid><w:gridCol w:w="4000"/></w:tblGrid>
    ${row(p('H'))}${row(body + '<w:p/>')}</w:tbl>`
  const doc = zipSync({
    'word/document.xml': strToU8(`<w:document xmlns:w="${ns}"><w:body>${p('Z')}
      ${frame(nested)}<w:sectPr><w:pgSz w:w="7200" w:h="5040"/>
      <w:pgMar w:top="720" w:bottom="720" w:left="720" w:right="720"/></w:sectPr>
      </w:body></w:document>`),
  })
  const ink = await render(page, doc, async (file) => {
    const c = document.createElement('canvas').getContext('2d')
    c.canvas.width = 1440
    c.canvas.height = 1008
    await file.renderPage(0, c.canvas)
    return Array.from(c.getImageData(600, 860, 1, 4).data).filter((_, i) => i % 4 === 0)
  })
  assert.deepEqual(ink, [0, 0, 0, 0])
})

test('Word respects paragraph keeps and minimum height in split table rows', async (t) => {
  const page = await openPage(t)
  const p = (s, flags = '', height = 360) => `<w:p><w:pPr>${flags}
    <w:spacing w:line="${height}" w:lineRule="exact" w:before="0" w:after="0"/></w:pPr>
    <w:r><w:t>${[...s].join('</w:t><w:br/><w:t>')}</w:t></w:r></w:p>`
  const cell = (s) => `<w:tc><w:tcPr><w:vAlign w:val="center"/></w:tcPr>${s}</w:tc>`
  const row = (lead, content) =>
    render(
      page,
      zipSync({
        'word/document.xml': strToU8(`<w:document xmlns:w="${ns}"><w:body>${p(lead)}
      <w:tbl><w:tblGrid><w:gridCol w:w="1800"/><w:gridCol w:w="1800"/></w:tblGrid>
      <w:tr><w:trPr><w:trHeight w:val="480" w:hRule="atLeast"/></w:trPr>
      ${cell(p('L'))}${cell(content)}</w:tr></w:tbl>${p('E')}
      <w:sectPr><w:pgSz w:w="8640" w:h="3240"/><w:pgMar w:top="720" w:bottom="720"
        w:left="720" w:right="720"/></w:sectPr></w:body></w:document>`),
      }),
    )
  // Five lines fit. A three-line paragraph cannot split under widow control.
  const off = '<w:widowControl w:val="0"/>'
  for (const [lead, body, expected] of [
    ['123', p('a', off, 780), ['123', 'LaE']],
    ['123', p('abc'), ['123', 'LabcE']],
    ['12', p('abcd'), ['12Lab', 'cdE']],
    ['12', p('abcd', off + '<w:keepLines/>'), ['12', 'LabcdE']],
    // A keep taller than a fresh page still breaks at a complete line.
    ['123', p('abcdef', off + '<w:keepLines/>'), ['123', 'Labcde', 'fE']],
  ])
    assert.deepEqual((await row(lead, body)).map(selected), expected)
  const first = await row('123', p('P') + p('ab'))
  assert.deepEqual(first.map(selected), ['123LP', 'abE'])
  assert.equal(first[0].at(-1).y, first[0].at(-2).y)
  const split = await row('123', p('P') + p('ab', off))
  assert.deepEqual(split.map(selected), ['123LPa', 'bE'])
  // The last line starts at the top of a fresh 24 pt fragment.
  assert.ok(Math.abs(split[1][1].y - split[1][0].y - 32) < 0.01)
})

function cellParagraph(text, flags = '', line = 360, widow = false) {
  return `<w:p><w:pPr><w:widowControl w:val="${+widow}"/>${flags}
    <w:spacing w:before="0" w:after="0" w:line="${line}" w:lineRule="exact"/></w:pPr>
    <w:r><w:t>${[...text].join('</w:t><w:br/><w:t>')}</w:t></w:r></w:p>`
}

function cellRow(a, b, flags = '', merge = '', fill = '') {
  return `<w:tr><w:trPr>${flags}</w:trPr><w:tc><w:tcPr>${fill}</w:tcPr>${a}</w:tc>
    <w:tc><w:tcPr>${fill}${merge}</w:tcPr>${b}</w:tc></w:tr>`
}

function cellTable(rows, width = 4100, anchor = '') {
  return `<w:tbl><w:tblPr>${anchor}<w:tblLayout w:type="fixed"/></w:tblPr>
    <w:tblGrid><w:gridCol w:w="${width}"/><w:gridCol w:w="${width}"/></w:tblGrid>
    ${rows}</w:tbl>`
}

function cellDocument(lead, body, end = 120) {
  return zipSync({
    'word/document.xml': strToU8(`<w:document xmlns:w="${ns}"><w:body>
      ${cellParagraph('Z', '', lead * 360)}${body}${cellParagraph('X', '', end)}
      <w:sectPr><w:pgSz w:w="12240" w:h="5760"/>
      <w:pgMar w:top="720" w:bottom="720" w:left="720" w:right="720"/></w:sectPr>
    </w:body></w:document>`),
  })
}

test('Word distinguishes paragraph keeps in floating and inline tables', async (t) => {
  const page = await openPage(t)
  const anchor = '<w:tblpPr w:vertAnchor="text" w:horzAnchor="margin" w:tblpY="0"/>'
  const p = cellParagraph
  const right = p('abcdefghijklmno')
  const lead = p('P')
  const heading = p('D', '<w:keepNext/>')
  const tail = cellParagraph('UV', '', 360, true)
  // Of twelve lines per page, only three remain for the table.
  // A floating cell honors widow control even when it drops both keeps.
  for (const [body, inline, floating] of [
    [lead + p('1234', '<w:keepLines/>'), 'ZPabc', 'ZP12abc'],
    [lead + heading + tail, 'ZPabc', 'ZPDabc'],
    [lead + heading + p('F', '<w:keepNext/>') + tail, 'ZPabc', 'ZPDFabc'],
  ]) {
    for (const position of ['', anchor]) {
      const rows = cellRow(body, right)
      const pages = await render(page, cellDocument(9, cellTable(rows, 4100, position)))
      assert.equal(selected(pages[0]), position ? floating : inline)
    }
  }
})

test('Word links a row from the first paragraph of its first cell', async (t) => {
  const page = await openPage(t)
  const p = cellParagraph
  const left = p('D', '<w:keepNext/>') + p('UV'),
    right = p('abcd')
  const row = cellRow(left, right)
  const following = cellRow(p('123'), p('Y'))
  // Reserve the opening of the next row or of the paragraph after the table.
  for (const [lead, rows, end, first] of [
    [8, row, 120, 'Z'],
    [8, cellRow(right, left), 120, 'ZabcdDUV'],
    [7, row, 120, 'ZDUVabcdX'],
    [7, row, 720, 'Z'],
    [8, row + following, 120, 'Z'],
    [7, row + following, 120, 'ZDUVabcd1Y'],
  ])
    assert.equal(selected((await render(page, cellDocument(lead, cellTable(rows), end)))[0]), first)
  // The linked row is taller than a page. It displaces one repeated
  // heading, then allows the heading above the last fragment.
  const head = cellRow(p('H'), p('I'), '<w:tblHeader/>')
  const body = cellRow(left, p('abcdefghijklmno'))
  const pages = await render(page, cellDocument(10, cellTable(head + body)))
  assert.deepEqual(pages.map(selected), ['Z', 'HI', 'DUVabcdefghijkl', 'HImnoX'])
})

function mergedRows(text, fill = '') {
  const p = cellParagraph
  return (
    cellRow(p('ab'), p(text, '', 300), '', '<w:vMerge w:val="restart"/>', fill) +
    ['cde', 'fg'].map((s) => cellRow(p(s), p(''), '', '<w:vMerge/>', fill)).join('')
  )
}

test('Word paginates a merged column independently of neighboring rows', async (t) => {
  const page = await openPage(t)
  const p = cellParagraph
  const head = cellRow(p('H'), p('I'), '<w:tblHeader/>')
  const rows = mergedRows('12345678')
  for (const nested of [false, true]) {
    const body = nested
      ? cellRow(cellTable(rows, 1800) + p('T'), p(''))
      : rows + cellRow(p('T'), p(''))
    const pages = await render(page, cellDocument(7, cellTable(head + body)))
    assert.deepEqual(pages.map(selected), ['ZHIabcd1234', 'HIefg5678TX'])
    const at = (text) => pages[1].find((item) => item.text === text).y
    // The neighbors consume three 18 pt lines, the merge four 15 pt
    // lines. The following text starts below the deeper column.
    assert.ok(Math.abs(at('f') - at('e') - 24) < 0.01)
    assert.ok(Math.abs(at('6') - at('5') - 20) < 0.01)
    assert.ok(Math.abs(at('T') - at('e') - 80) < 0.01)
  }
})

test('Word extends table shading through the last line of a vertical merge', async (t) => {
  const page = await openPage(t)
  const p = cellParagraph
  const head = cellRow(p('H'), p('I'), '<w:tblHeader/>')
  const shaded = mergedRows('123456789ABCDEF', '<w:shd w:fill="BFE0CD"/>')
  const doc = cellDocument(10, cellTable(head + shaded))
  const bands = await render(page, doc, async (file) => {
    const ctx = document.createElement('canvas').getContext('2d', { willReadFrequently: true })
    ctx.canvas.width = 2448
    ctx.canvas.height = 1152
    const result = []
    for (let i = 0; i < file.pageCount; i++) {
      await file.renderPage(i, ctx.canvas)
      result.push(
        [612, 1280].map((x) => {
          const data = ctx.getImageData(x, 0, 1, ctx.canvas.height).data
          return data.filter((v, k) => k % 4 === 0 && v === 191).length
        }),
      )
    }
    return result
  })
  // Both fills continue even when only a merged line remains.
  assert.deepEqual(bands, [
    [72, 72],
    [780, 780],
    [60, 60],
  ])
})

test('Word wraps following text beside the last fragment of a nested floating table', async (t) => {
  const page = await openPage(t)
  const p = (text) => `<w:p><w:pPr>
    <w:spacing w:before="0" w:after="0" w:line="360" w:lineRule="exact"/></w:pPr>
    <w:r><w:rPr><w:rFonts w:ascii="MS PMincho" w:eastAsia="MS PMincho"/>
    <w:sz w:val="24"/></w:rPr><w:t>${text}</w:t></w:r></w:p>`
  const table = (width, rows, position = '') => `<w:tbl><w:tblPr>${position}
    <w:tblW w:w="${width}" w:type="dxa"/><w:tblLayout w:type="fixed"/>
    <w:tblCellMar><w:left w:w="0" w:type="dxa"/><w:right w:w="0" w:type="dxa"/></w:tblCellMar>
    </w:tblPr><w:tblGrid><w:gridCol w:w="${width}"/></w:tblGrid>
    ${rows.map((body) => `<w:tr><w:tc>${body}</w:tc></w:tr>`).join('')}</w:tbl>`
  // Five lines fit per page. A raised table moves intact to the next page.
  for (const [offset, first, last] of [
    [0, 'ZPAB', 'C'],
    [-120, 'ZP', 'ABC'],
  ]) {
    const child = table(
      2400,
      ['A', 'B', 'C'].map(p),
      `<w:tblpPr w:horzAnchor="margin" w:vertAnchor="text" w:tblpY="${offset}" w:rightFromText="120"/>`,
    )
    const body = table(4000, [p('P') + p('') + child + p('青山白雲春夏秋冬')])
    const doc = zipSync({
      'word/document.xml': strToU8(`<w:document xmlns:w="${ns}"><w:body>${p('Z')}${body}${p('E')}
      <w:sectPr><w:pgSz w:w="8640" w:h="3240"/>
      <w:pgMar w:top="720" w:bottom="720" w:left="720" w:right="720"/></w:sectPr>
      </w:body></w:document>`),
      'word/_rels/document.xml.rels': relationships('settings'),
      'word/settings.xml': strToU8(
        `<w:settings xmlns:w="${ns}"><w:compat><w:compatSetting w:name="compatibilityMode" w:uri="http://schemas.microsoft.com/office/word" w:val="15"/></w:compat></w:settings>`,
      ),
    })
    const pages = await render(page, doc)
    assert.equal(pages.length, 2)
    assert.equal(selected(pages[0]), first)
    assert.equal(selected(pages[1]).replace(/\p{Script=Han}/gu, ''), last + 'E')
    const text = pages[1].filter((item) => /\p{Script=Han}/u.test(item.text))
    assert.deepEqual(
      text.map((item) => item.text),
      ['青山白雲春夏', '秋冬'],
    )
    const start = pages[1].find((item) => item.text === last[0])
    assert.ok(Math.abs(text[0].y - start.y) < 0.15)
    assert.ok(Math.abs((text[0].x - start.x) * 0.75 - 126.75) < 0.15)
    assert.ok(Math.abs((text[1].x - start.x) * 0.75 - (offset ? 126.75 : 0)) < 0.15)
  }
})

test('Word continues nested rows at independent cell boundaries', async (t) => {
  const page = await openPage(t)
  const p = (text) => `<w:p><w:pPr><w:widowControl w:val="0"/>
    <w:spacing w:before="0" w:after="0" w:line="360" w:lineRule="exact"/></w:pPr>
    <w:r><w:t>${[...text].join('</w:t><w:br/><w:t>')}</w:t></w:r></w:p>`
  const row = (a, b, flags = '') => `<w:tr><w:trPr>${flags}</w:trPr>
    <w:tc>${a}</w:tc><w:tc>${b}</w:tc></w:tr>`
  const table = (width, rows) => `<w:tbl><w:tblPr><w:tblLayout w:type="fixed"/></w:tblPr>
    <w:tblGrid><w:gridCol w:w="${width}"/><w:gridCol w:w="${width}"/></w:tblGrid>
    ${rows}</w:tbl>`
  const header = '<w:tblHeader/>'
  // Five lines per page. The second lead leaves only one line,
  // so J must wait for the first fragment of its body row.
  for (const [lead, body, expected] of [
    ['Z', 'abcdefg', ['ZHJabXqrs', 'Hcdef', 'HgYE']],
    ['Zuv', 'abc', ['ZuvHq', 'HJabcXrs', 'HYE']],
  ]) {
    const child = table(1500, row(p('J'), p(''), header) + row(p(body), p('X'), '<w:cantSplit/>'))
    const outer = table(3400, row(p('H'), p(''), header) + row(child + p('Y'), p('qrs')))
    const doc = zipSync({
      'word/document.xml': strToU8(`<w:document xmlns:w="${ns}"><w:body>
      ${p(lead)}${outer}${p('E')}
      <w:sectPr><w:pgSz w:w="8640" w:h="3240"/><w:pgMar w:top="720" w:bottom="720"
        w:left="720" w:right="720"/></w:sectPr>
    </w:body></w:document>`),
    })
    const pages = await render(page, doc)
    assert.deepEqual(pages.map(selected), expected)
    const columns = pages
      .flat()
      .filter((item) => /^[a-g]$/.test(item.text))
      .map((item) => item.x)
    assert.equal(new Set(columns).size, 1)
  }
})

test('Word uses the section pitch for line-relative gaps in unsnapped table cells', async (t) => {
  const page = await openPage(t)
  const p = (s, gap = 'w:after="0"') => `<w:p><w:pPr><w:snapToGrid w:val="0"/>
    <w:spacing w:line="360" w:lineRule="exact" ${gap}/></w:pPr>
    <w:r><w:t>${s}</w:t></w:r></w:p>`
  const body =
    p('A') +
    p('B', 'w:beforeLines="30" w:before="200" w:after="0" w:afterLines="50"') +
    p('C') +
    p('D', 'w:beforeLines="0" w:before="108"')
  for (const [pitch, before, after] of [
    [0, 3.6, 6],
    [360, 5.4, 9],
    [345, 5.15, 8.6],
  ]) {
    const grid = pitch ? `<w:docGrid w:type="lines" w:linePitch="${pitch}"/>` : ''
    const doc = zipSync({
      'word/document.xml': strToU8(`<w:document xmlns:w="${ns}"><w:body>
        <w:tbl><w:tblGrid><w:gridCol w:w="3600"/></w:tblGrid>
        <w:tr><w:tc>${body}</w:tc></w:tr></w:tbl>
        <w:sectPr>${grid}</w:sectPr></w:body></w:document>`),
    })
    const [items] = await render(page, doc)
    assert.equal(selected(items), 'ABCD')
    const gaps = items
      .slice(1)
      .map((item, i) => (Math.round((item.y - items[i].y) * 75) - 1800) / 100)
    assert.deepEqual(gaps, [before, after, 5.4])
  }
})

test('Word splits a table row on the section line grid when enabled', async (t) => {
  const page = await openPage(t)
  const lines = [...'ABCDEFGHI'].map((s) => '<w:t>' + s + '</w:t>').join('<w:br/>')
  // The first paragraph leaves 90 pt. Two half-point rules leave room for four 18 pt lines.
  const doc = zipSync({
    'word/_rels/document.xml.rels': relationships('settings'),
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
  const pages = (await render(page, doc)).map(selected)
  assert.deepEqual(pages, ['ABCD', 'EFGHI'])
})

test('Word keeps the end of a heading with the next paragraph', async (t) => {
  const page = await openPage(t)
  const p = (text, flags = '', widow = 0) => `<w:p><w:pPr>${flags}
    <w:widowControl w:val="${widow}"/><w:spacing w:line="360" w:lineRule="exact" w:after="0"/>
    </w:pPr><w:r><w:t>${[...text].join('</w:t><w:br/><w:t>')}</w:t></w:r></w:p>`
  const keep = '<w:keepNext/>'
  // Each page holds five lines. Widow control binds the heading's last pair.
  const doc = zipSync({
    'word/document.xml': strToU8(`<w:document xmlns:w="${ns}"><w:body>
      ${p('abc')}${p('DE', keep)}${p('f')}
      ${p('g', '<w:pageBreakBefore/>')}${p('HIJK', keep, 1)}${p('l')}
      ${p('mn', '<w:pageBreakBefore/>')}${p('OP', keep)}${p('Q', keep)}${p('r')}
      <w:sectPr><w:pgSz w:w="8640" w:h="3240"/><w:pgMar w:top="720" w:bottom="720"/></w:sectPr>
    </w:body></w:document>`),
  })
  assert.deepEqual((await render(page, doc)).map(selected), [
    'abcD',
    'Ef',
    'gHI',
    'JKl',
    'mnO',
    'PQr',
  ])
})

test('Word uses the natural pitch for a zero minimum on a line grid', async (t) => {
  const page = await openPage(t)
  const pair = (size, minimum) => `<w:p><w:pPr>
    <w:spacing w:line="${minimum}" w:lineRule="atLeast" w:after="0"/></w:pPr>
    <w:r><w:rPr><w:rFonts w:eastAsia="MS PMincho"/><w:sz w:val="${size}"/></w:rPr>
    <w:t>東</w:t><w:br/><w:t>西</w:t></w:r></w:p>`
  const doc = zipSync({
    'word/_rels/document.xml.rels': relationships('settings'),
    'word/settings.xml': strToU8(`<w:settings xmlns:w="${ns}">
      <w:compat><w:adjustLineHeightInTable/></w:compat></w:settings>`),
    'word/document.xml': strToU8(`<w:document xmlns:w="${ns}"><w:body>
      ${pair(24, 0)}${pair(24, 1)}
      <w:tbl><w:tr><w:tc>${pair(30, 0)}${pair(30, 1)}</w:tc></w:tr></w:tbl>
      <w:sectPr><w:docGrid w:type="lines" w:linePitch="360"/></w:sectPr>
    </w:body></w:document>`),
  })
  const [items] = await render(page, doc, renderPages, { bundledFonts: false })
  assert.equal(selected(items), '東西'.repeat(4))
  const pitches = [0, 2, 4, 6].map((i) => (items[i + 1].y - items[i].y) * 0.75)
  assert.deepEqual(
    pitches.map((p) => Math.round(p * 100) / 100),
    [15.56, 18, 19.45, 36],
  )
})

test('Word resolves East Asian theme slots independently of the run language', async (t) => {
  const page = await openPage(t)
  const minor = 'w:eastAsiaTheme="minorEastAsia"'
  const major = 'w:eastAsiaTheme="majorEastAsia"'
  const latin = 'w:ascii="Arial" w:hAnsi="Arial"'
  const positions = async (defaults, language, slots) => {
    const paragraph = (fonts) => `<w:p><w:r><w:rPr>
      <w:rFonts ${fonts}/><w:lang w:eastAsia="ja-JP"/><w:sz w:val="24"/>
    </w:rPr><w:t>字</w:t></w:r></w:p>`
    const doc = zipSync({
      'word/_rels/document.xml.rels': relationships('settings', 'styles'),
      'word/settings.xml': strToU8(`<w:settings xmlns:w="${ns}">${language}</w:settings>`),
      'word/styles.xml': strToU8(
        `<w:styles xmlns:w="${ns}"><w:docDefaults>${defaults}</w:docDefaults></w:styles>`,
      ),
      'word/document.xml': strToU8(`<w:document xmlns:w="${ns}"><w:body>
        ${slots.map(paragraph).join('')}${paragraph('w:eastAsia="SimSun"')}
        <w:sectPr/>
      </w:body></w:document>`),
    })
    const [items] = await render(page, doc, renderPages, { bundledFonts: false })
    assert.equal(selected(items), '字'.repeat(slots.length + 1))
    return items.map(({ y }) => y)
  }
  // A missing rPrDefault selects the minor scheme. An empty one
  // uses the Latin slot when ASCII and high ANSI agree.
  for (const [defaults, language, expected] of [
    ['', '', ['DengXian', 'DengXian', 'DengXian', 'DengXian Light']],
    ['', '<w:themeFontLang w:eastAsia="ko-KR"/>', Array(4).fill('Malgun Gothic')],
    [
      '<w:rPrDefault/>',
      '<w:themeFontLang w:eastAsia="zh-CN"/>',
      ['SimSun', 'Microsoft YaHei', 'DengXian', 'DengXian Light'],
    ],
  ]) {
    const explicit = expected.map((name) => `w:eastAsia="${name}"`)
    assert.deepEqual(
      await positions(defaults, language, ['', latin, minor, major]),
      await positions(defaults, language, explicit),
    )
  }
})

test('Word keeps kerning across an East Asian hint inside a Latin word', async (t) => {
  const page = await openPage(t)
  const off = '<w:kern w:val="0"/>'
  const split = (left = '', right = '') => `<w:p>
    <w:r><w:rPr>${left}</w:rPr><w:t>T</w:t></w:r>
    <w:r><w:rPr><w:rFonts w:hint="eastAsia"/>${right}</w:rPr><w:t>eal</w:t></w:r>
  </w:p>`
  const doc = zipSync({
    ...compressed,
    'word/_rels/document.xml.rels': relationships('settings', 'styles'),
    'word/styles.xml': strToU8(`<w:styles xmlns:w="${ns}"><w:docDefaults><w:rPrDefault><w:rPr>
      <w:rFonts w:ascii="Calibri" w:hAnsi="Calibri" w:eastAsia="SimSun"/>
      <w:kern w:val="2"/><w:sz w:val="21"/><w:lang w:val="en-US" w:eastAsia="zh-CN"/>
    </w:rPr></w:rPrDefault></w:docDefaults></w:styles>`),
    'word/document.xml': strToU8(`<w:document xmlns:w="${ns}"><w:body>
      <w:p><w:r><w:t>Teal</w:t></w:r></w:p>
      ${split()}${split(off)}${split('', off)}
    </w:body></w:document>`),
  })
  const [items] = await render(page, doc)
  const lines = textLines(items)
  assert.deepEqual(lines.map(selected), Array(4).fill('Teal'))
  const [whole, joined, leftOff, rightOff] = lines.map(
    (line) => line.at(-1).x + line.at(-1).width - line[0].x,
  )
  assert.ok(Math.abs(whole - joined) < 0.01)
  assert.ok(leftOff > joined + 0.5)
  assert.ok(Math.abs(leftOff - rightOff) < 0.01)
})

async function rubyInk(file) {
  const canvas = document.createElement('canvas')
  const size = file.pageSize(0)
  canvas.width = size.width
  canvas.height = size.height
  const ctx = canvas.getContext('2d')
  const ink = []
  ctx.fillText = (s, x, y) => {
    const p = ctx.getTransform().transformPoint({ x, y })
    ink.push({ s, x: p.x, y: p.y, color: ctx.fillStyle })
  }
  return { items: await file.renderPage(0, canvas), ink }
}

test('Word places ruby over one selectable base and wraps each pair together', async (t) => {
  const page = await openPage(t)
  const run = (
    s,
    extra = '',
  ) => `<w:r><w:rPr><w:rFonts w:ascii="MS Mincho" w:hAnsi="MS Mincho" w:eastAsia="MS Mincho"/>
 <w:lang w:eastAsia="ja-JP"/><w:sz w:val="24"/>${extra}</w:rPr><w:t>${s}</w:t></w:r>`
  const pair = (
    align,
  ) => `<w:r><w:ruby><w:rubyPr><w:rubyAlign w:val="${align}"/><w:hps w:val="12"/><w:hpsRaise w:val="24"/></w:rubyPr>
 <w:rt>${run('とうきょう', '<w:color w:val="13569B"/>')}</w:rt>
 <w:rubyBase>${run('東')}${run('京')}</w:rubyBase></w:ruby></w:r>`
  const alignments = ['center', 'distributeLetter', 'distributeSpace', 'left', 'right']
  const row = (align, width = 84) => `<w:p><w:pPr><w:ind w:right="${(84 - width) * 20}"/>
 <w:spacing w:line="600" w:lineRule="exact" w:after="0"/></w:pPr>
 ${run('前')}${pair(align)}${run('後')}</w:p>`
  const doc = zipSync({
    'word/document.xml': strToU8(`<w:document xmlns:w="${ns}"><w:body>
 ${alignments.map((a) => row(a)).join('')}${row('center', 41.95)}${row('center', 42)}
 <w:sectPr><w:pgSz w:w="3120" w:h="14400"/><w:pgMar w:left="720" w:right="720" w:top="720" w:bottom="720"/></w:sectPr>
 </w:body></w:document>`),
  })
  const { items, ink } = await render(page, doc, rubyInk)
  const lines = textLines(items)
  assert.deepEqual(lines.map(selected), [
    ...alignments.map(() => '前東京後'),
    '前',
    '東京',
    '後',
    '前東京',
    '後',
  ])
  assert.equal(ink.map((t) => t.s).join(''), '前東京とうきょう後'.repeat(7))
  const left = ink.filter((t) => t.s === '東'),
    right = ink.filter((t) => t.s === '京')
  const reading = ink.filter((t) => t.color === '#13569b')
  assert.equal(reading.map((t) => t.s).join(''), 'とうきょう'.repeat(7))
  for (const [i, [x1, x2]] of [
    [3, 15],
    [0, 18],
    [1.5, 16.5],
    [0, 12],
    [6, 18],
  ].entries()) {
    const origin = lines[i][0].x * 0.75 + 12
    assert.ok(Math.abs(left[i].x * 0.75 - origin - x1) < 0.2)
    assert.ok(Math.abs(right[i].x * 0.75 - origin - x2) < 0.2)
    const top = reading.find((t) => Math.abs((left[i].y - t.y) * 0.75 - 12) < 0.15)
    assert.ok(top && Math.abs(top.x * 0.75 - origin) < 0.2)
  }
})

test('Word keeps vertical ruby upright and snaps the pair to the column grid', async (t) => {
  const page = await openPage(t)
  const run = (s) => `<w:r><w:rPr><w:rFonts w:eastAsia="MS Mincho"/>
    <w:lang w:eastAsia="ja-JP"/><w:sz w:val="24"/></w:rPr><w:t>${s}</w:t></w:r>`
  const pair = `<w:r><w:ruby><w:rubyPr><w:hps w:val="12"/><w:hpsRaise w:val="24"/></w:rubyPr>
    <w:rt>${run('とうきょう')}</w:rt><w:rubyBase>${run('東京')}</w:rubyBase></w:ruby></w:r>`
  const row = (
    rule,
  ) => `<w:p><w:pPr><w:spacing w:line="${rule === 'exact' ? 600 : 240}" w:lineRule="${rule}" w:after="0"/></w:pPr>
    ${run('前')}${pair}${run('後')}</w:p>`
  const doc = zipSync({
    'word/document.xml': strToU8(`<w:document xmlns:w="${ns}"><w:body>
    ${row('auto')}${row('exact')}
    <w:sectPr><w:pgSz w:w="7200" w:h="6000"/><w:pgMar w:left="720" w:right="720" w:top="720" w:bottom="720"/>
    <w:textDirection w:val="tbRl"/><w:docGrid w:type="lines" w:linePitch="360"/></w:sectPr>
    </w:body></w:document>`),
  })
  const { items, ink } = await render(page, doc, rubyInk)
  assert.equal(selected(items), '前東京後前東京後')
  assert.deepEqual(
    items.map((i) => Math.round(i.y * 0.75)),
    [36, 51, 63, 78, 36, 51, 63, 78],
  )
  const bases = ink.filter((i) => i.s === '東')
  const readings = ink.filter((i) => i.s === 'と')
  assert.equal(bases.length, 2)
  for (const [i, x] of [296, 258].entries()) {
    assert.ok(Math.abs(bases[i].x * 0.75 - x) < 0.2)
    assert.ok(Math.abs((readings[i].x - bases[i].x) * 0.75 - 15) < 0.2)
    assert.ok(Math.abs(readings[i].y * 0.75 - 53.16) < 0.2)
  }
})

test('Word spaces mixed vertical ruby per paragraph and turns Chinese readings', async (t) => {
  const page = await openPage(t)
  const run = (
    s,
    lang = 'ja-JP',
  ) => `<w:r><w:rPr><w:rFonts w:ascii="SimSun" w:hAnsi="SimSun" w:eastAsia="SimSun"/>
    <w:lang w:eastAsia="${lang}"/><w:sz w:val="24"/></w:rPr><w:t>${s}</w:t></w:r>`
  const row = (
    lang,
    off = false,
  ) => `<w:p><w:pPr><w:spacing w:line="600" w:lineRule="exact" w:after="0"/>
    ${off ? '<w:autoSpaceDE w:val="0"/>' : ''}</w:pPr>
    ${run('前')}<w:r><w:ruby><w:rubyPr><w:hps w:val="12"/><w:hpsRaise w:val="24"/><w:lid w:val="ja-JP"/></w:rubyPr>
    <w:rt>${run('とうきょう', lang)}</w:rt><w:rubyBase>${run('A東京')}</w:rubyBase></w:ruby></w:r>${run('後')}</w:p>`
  const doc = zipSync({
    'word/settings.xml': strToU8(
      `<w:settings xmlns:w="${ns}"><w:compat><w:useFELayout/></w:compat></w:settings>`,
    ),
    'word/document.xml': strToU8(`<w:document xmlns:w="${ns}"><w:body>
    ${row('ja-JP')}${row('ja-JP', true)}${row('zh-CN')}
    <w:sectPr><w:pgSz w:w="7200" w:h="6000"/><w:pgMar w:left="720" w:right="720" w:top="720" w:bottom="720"/>
    <w:textDirection w:val="tbRl"/></w:sectPr>
    </w:body></w:document>`),
  })
  const { items, ink } = await render(page, doc, rubyInk)
  assert.equal(selected(items), '前A東京後'.repeat(3))
  assert.deepEqual(
    items.filter((i) => i.text === '東').map((i) => Math.round(i.y * 0.75)),
    [57, 54, 57],
  )
  const reading = ink.filter((i) => i.s === 'と')
  assert.ok(Math.abs(reading[0].y * 0.75 - 54.66) < 0.15)
  assert.ok(Math.abs(reading[2].y * 0.75 - 49.5) < 0.15)
})

test('Word places ruby above Chinese text using the nominal size and automatic line spacing', async (t) => {
  const page = await openPage(t)
  const run = (s, name = 'SimSun') => `<w:r><w:rPr>
 <w:rFonts w:ascii="${name}" w:hAnsi="${name}" w:eastAsia="${name}" w:hint="eastAsia"/>
 <w:lang w:eastAsia="zh-CN"/><w:sz w:val="24"/></w:rPr><w:t>${s}</w:t></w:r>`
  const row = (
    raise = '',
  ) => `<w:p><w:pPr><w:spacing w:line="240" w:lineRule="auto" w:after="0"/></w:pPr>
 ${run('前')}<w:r><w:ruby><w:rubyPr><w:hps w:val="12"/><w:hpsBaseText w:val="20"/>${raise}</w:rubyPr>
 <w:rt>${run('zhōngguó', 'Arial')}</w:rt><w:rubyBase><w:ins>${run('中国')}</w:ins></w:rubyBase></w:ruby></w:r>${run('後')}</w:p>`
  const doc = zipSync({
    'word/document.xml': strToU8(`<w:document xmlns:w="${ns}"><w:body>
 ${row()}${row('<w:hpsRaise w:val="25"/>')}${row()}
 <w:sectPr><w:pgSz w:w="6120" w:h="14400"/><w:pgMar w:left="720" w:right="720" w:top="720" w:bottom="720"/></w:sectPr>
 </w:body></w:document>`),
  })
  const { items, ink } = await render(page, doc, rubyInk)
  const lines = textLines(items)
  assert.deepEqual(lines.map(selected), Array(3).fill('前中国後'))
  assert.equal(ink.map((t) => t.s).join(''), '前中国zhōngguó後'.repeat(3))
  const base = ink.filter((t) => t.s === '前'),
    reading = ink.filter((t) => t.s.startsWith('z'))
  for (const [i, rise] of [9, 12, 9].entries()) {
    assert.ok(Math.abs((base[i].y - reading[i].y) * 0.75 - rise) < 0.15)
    assert.ok(Math.abs(lines[i][1].x * 0.75 - 48.84) < 0.2)
  }
  assert.ok(Math.abs((base[1].y - base[0].y) * 0.75 - 21.52) < 0.15)
  assert.ok(Math.abs((base[2].y - base[1].y) * 0.75 - 18.52) < 0.15)
})

test('Word keeps emoji sequences selectable and positions adjacent glyphs independently', async (t) => {
  const page = await openPage(t)
  const cells = ['🎨', '👩‍🔬', '☀', '☀️', '👍🏽', '1️⃣', '👨‍👩‍👦']
  const text = cells.join('')
  const hinted = ['☝🏾', '1️⃣']
  const controls = ['🇯🇵', '©️', '™️', '🦊‍🚀', '1\u20e3', '🎨\ufe0e']
  const run = (
    s,
    hint = false,
  ) => `<w:p><w:pPr><w:spacing w:before="0" w:after="0" w:line="240" w:lineRule="auto"/></w:pPr>
      <w:r><w:rPr><w:rFonts w:ascii="Arial" w:hAnsi="Arial" w:eastAsia="${hint ? 'MS PGothic' : 'Arial'}" ${hint ? 'w:hint="eastAsia"' : ''}/><w:sz w:val="24"/></w:rPr>
      <w:t>${s}</w:t></w:r></w:p>`
  const doc = zipSync({
    'word/document.xml': strToU8(`<w:document xmlns:w="${ns}"><w:body>
      ${run(text)}${run('🎨')}${controls.map((s) => run(s)).join('')}${hinted.map((s) => run(s, true)).join('')}
    </w:body></w:document>`),
  })
  const inspect = async (file) => {
    const canvas = document.createElement('canvas')
    const ctx = canvas.getContext('2d')
    const size = file.pageSize(0)
    canvas.width = size.width
    canvas.height = size.height
    const ink = []
    ctx.fillText = (s, x, y) => {
      const at = ctx.getTransform().transformPoint({ x, y })
      ink.push({ s, x: at.x, y: at.y, face: ctx.font })
    }
    return { items: await file.renderPage(0, canvas), ink }
  }
  const { items, ink } = await render(page, doc, inspect)
  const lines = textLines(items)
  assert.deepEqual(lines.map(selected), [text, '🎨', ...controls, ...hinted])
  assert.deepEqual(
    ink.slice(0, cells.length).map(({ s }) => s),
    cells,
  )
  assert.match(ink[2].face, /Segoe UI Symbol/)
  assert.match(ink[3].face, /Segoe UI Emoji/)
  for (const { face } of ink.slice(cells.length + 1)) assert.doesNotMatch(face, /Segoe UI Emoji/)
  assert.ok(Math.abs((ink[1].x - ink[0].x) * 0.75 - 16.44) < 0.15)
  assert.ok(Math.abs((ink[3].x - ink[2].x) * 0.75 - 10.08) < 0.15)
  assert.ok(Math.abs((ink[cells.length].y - ink[0].y) * 0.75 - 15.96) < 0.15)
  const alias = await render(page, doc, inspect, { fontAliases: { Arial: 'Times New Roman' } })
  assert.doesNotMatch(alias.ink[0].face, /Segoe UI Emoji/)
  const override = await render(page, doc, inspect, {
    fontAliases: { 'Segoe UI Emoji': 'Times New Roman' },
  })
  assert.match(override.ink[0].face, /Times New Roman.*Segoe UI Emoji/)
})

test('Word fits a chart emoji as one cell when wrapping Western words', async (t) => {
  const page = await openPage(t)
  const line = (width) => `<w:p><w:pPr><w:ind w:right="${(220 - width) * 20}"/></w:pPr>
      <w:r><w:rPr><w:rFonts w:ascii="Arial" w:hAnsi="Arial" w:eastAsia="Arial"/><w:sz w:val="24"/></w:rPr>
      <w:t>quick 📊 red fox day</w:t></w:r></w:p>`
  const doc = zipSync({
    'word/document.xml': strToU8(`<w:document xmlns:w="${ns}"><w:body>
      ${line(86)}${line(90)}
      <w:sectPr><w:pgSz w:w="5840" w:h="14400"/><w:pgMar w:left="720" w:right="720" w:top="720" w:bottom="720"/></w:sectPr>
    </w:body></w:document>`),
  })
  const [items] = await render(page, doc)
  assert.deepEqual(
    textLines(items).map((row) => selected(row).trim()),
    ['quick 📊 red', 'fox day', 'quick 📊 red fox', 'day'],
  )
})

test('Word kerns small capitals across size changes in classic layout', async (t) => {
  const page = await openPage(t)
  const text = 'Av aV AV av Va vA VA va'
  const tracked = 'To Av aV Va Yo ac AV AV'
  for (const [mode, family, expected] of [
    [12, 'Times New Roman', 247.2],
    [15, 'Times New Roman', 263.4],
    [12, 'Cambria', 225.72],
    [15, 'Cambria', 231.72],
  ]) {
    const doc = zipSync({
      'word/_rels/document.xml.rels': relationships('settings'),
      'word/settings.xml': strToU8(`<w:settings xmlns:w="${ns}"><w:compat>
        <w:compatSetting w:name="compatibilityMode" w:uri="http://schemas.microsoft.com/office/word" w:val="${mode}"/>
      </w:compat></w:settings>`),
      'word/document.xml': strToU8(`<w:document xmlns:w="${ns}"><w:body>
        <w:p><w:r><w:rPr><w:rFonts w:ascii="${family}"/><w:sz w:val="47"/>
        <w:smallCaps/><w:kern w:val="2"/></w:rPr><w:t>${text}</w:t></w:r></w:p>
        <w:p><w:r><w:rPr><w:rFonts w:ascii="Times New Roman"/><w:sz w:val="31"/>
        <w:smallCaps/><w:kern w:val="2"/><w:spacing w:val="4"/></w:rPr><w:t>${tracked}</w:t></w:r></w:p>
      </w:body></w:document>`),
    })
    const [items] = await render(page, doc)
    const [plain, spaced] = textLines(items)
    const width = (line) => (line.at(-1).x + line.at(-1).width - line[0].x) * 0.75
    assert.equal(selected(plain), text)
    assert.equal(selected(spaced), tracked)
    assert.ok(Math.abs(width(plain) - expected) < 0.2)
    assert.ok(Math.abs(width(spaced) - (mode === 12 ? 172.44 : 181.68)) < 0.2)
  }
})

async function paintedCapitals(file) {
  const canvas = document.createElement('canvas')
  const size = file.pageSize(0)
  canvas.width = size.width
  canvas.height = size.height
  const ctx = canvas.getContext('2d')
  const ink = []
  ctx.fillText = (s, x, y) => ink.push({ s, x: ctx.getTransform().transformPoint({ x, y }).x })
  return { items: await file.renderPage(0, canvas), ink }
}

test('Word balances repeated spaces using the current document and the small-cap size', async (t) => {
  const page = await openPage(t)
  const line = (text, small = true) => `<w:p><w:r><w:rPr>
        <w:rFonts w:ascii="Times New Roman" w:hAnsi="Times New Roman" w:eastAsia="MS PGothic"/>
        <w:sz w:val="24"/><w:lang w:eastAsia="ja-JP"/><w:kern w:val="0"/>${small ? '<w:smallCaps/>' : ''}
      </w:rPr><w:t xml:space="preserve">${text}</w:t></w:r></w:p>`
  const texts = ['x  x', 'x \u00a0x', 'x\u00a0x', 'x  x']
  const rows = texts.map((text, i) => line(text, i < 3)).join('')
  const latin = [21.36, 20.52, 16.68, 21.6]
  const active = [23.28, 21.48, 16.68, 24]
  const han = line('春', false)
  const field = han.replace(
    '<w:t xml:space="preserve">春</w:t>',
    '<w:fldChar w:fldCharType="begin"/><w:instrText> IF 0 = 1 "春" "x" </w:instrText><w:fldChar w:fldCharType="separate"/><w:t>x</w:t><w:fldChar w:fldCharType="end"/>',
  )
  for (const [balance, extra, expected] of [
    [true, '', latin],
    [true, han, active],
    [true, han.replace('<w:rPr>', '<w:rPr><w:vanish/>'), active],
    [true, han.replace('春', '“'), latin],
    [true, han.replace('春', '“').replace('<w:rFonts ', '<w:rFonts w:hint="eastAsia" '), active],
    [true, han.replace('MS PGothic', 'MS Gothic'), latin],
    [true, field, active],
    [true, field.replace('MS PGothic', 'SimSun'), latin],
    [false, '', [18.48, 19.08, 16.68, 18]],
  ]) {
    const doc = zipSync({
      'word/_rels/document.xml.rels': relationships('settings'),
      'word/settings.xml': strToU8(`<w:settings xmlns:w="${ns}"><w:compat>
        <w:compatSetting w:name="compatibilityMode" w:uri="http://schemas.microsoft.com/office/word" w:val="15"/>
        ${balance ? '<w:balanceSingleByteDoubleByteWidth/>' : ''}
      </w:compat></w:settings>`),
      'word/document.xml': strToU8(`<w:document xmlns:w="${ns}"><w:body>
        ${rows}${extra}
      </w:body></w:document>`),
    })
    const [items] = await render(page, doc)
    const lines = textLines(items).slice(0, texts.length)
    assert.deepEqual(lines.map(selected), texts)
    for (const [i, row] of lines.entries()) {
      const width = (row.at(-1).x + row.at(-1).width - row[0].x) * 0.75
      assert.ok(Math.abs(width - expected[i]) < 0.15)
    }
  }
})

test('Word keeps balanced nonbreaking spaces in right tab and paragraph widths', async (t) => {
  const page = await openPage(t)
  const p = (text, tab, asian = 'MS Mincho') => `<w:p><w:pPr>
    ${tab ? '<w:tabs><w:tab w:val="right" w:pos="4800"/></w:tabs>' : '<w:jc w:val="right"/>'}
    </w:pPr>${tab ? '<w:r><w:tab/></w:r>' : ''}
    <w:r><w:rPr><w:rFonts w:ascii="Times New Roman" w:hAnsi="Times New Roman" w:eastAsia="${asian}"/>
    <w:lang w:val="en-US" w:eastAsia="ja-JP"/><w:sz w:val="20"/></w:rPr>
    <w:t xml:space="preserve">12${text}</w:t></w:r></w:p>`
  const doc = zipSync({
    'word/_rels/document.xml.rels': relationships('settings'),
    'word/settings.xml': strToU8(`<w:settings xmlns:w="${ns}"><w:compat>
      <w:balanceSingleByteDoubleByteWidth/><w:useFELayout/>
      <w:compatSetting w:name="compatibilityMode" w:uri="http://schemas.microsoft.com/office/word" w:val="15"/>
    </w:compat></w:settings>`),
    'word/document.xml': strToU8(`<w:document xmlns:w="${ns}"><w:body>
      ${[true, false].map((tab) => p(' ', tab) + p('\u00a0', tab) + p(' \u00a0', tab) + p('\u00a0', tab, 'Times New Roman')).join('')}
      <w:sectPr><w:pgSz w:w="6240" w:h="9600"/><w:pgMar w:left="720" w:right="720"/></w:sectPr>
    </w:body></w:document>`),
  })
  const [items] = await render(page, doc)
  const fields = items.filter((item) => item.text.startsWith('12'))
  assert.equal(fields.length, 8)
  // A half cell measures 5 pt, the Latin-only average about 4 pt.
  for (const [i, field] of fields.entries())
    assert.ok(Math.abs(field.x * 0.75 - [266, 261, 256, 262][i % 4]) < 0.15)
})

test('Word keeps nonbreaking spaces at full size between small capitals', async (t) => {
  const page = await openPage(t)
  const text = 'AvA\u00a0A v. AvA'
  for (const [mode, offset, width] of [
    [12, 54, 62.28],
    [15, 62.76, 71.16],
  ]) {
    const doc = zipSync({
      'word/_rels/document.xml.rels': relationships('settings'),
      'word/settings.xml': strToU8(`<w:settings xmlns:w="${ns}"><w:compat>
  <w:compatSetting w:name="compatibilityMode" w:uri="http://schemas.microsoft.com/office/word" w:val="${mode}"/>
 </w:compat></w:settings>`),
      'word/document.xml': strToU8(`<w:document xmlns:w="${ns}"><w:body>
 <w:p><w:r><w:rPr><w:rFonts w:ascii="Times New Roman" w:hAnsi="Times New Roman"/><w:sz w:val="23"/>
 <w:smallCaps/><w:kern w:val="2"/></w:rPr><w:t>${text}</w:t></w:r></w:p>
 </w:body></w:document>`),
    })
    const { items, ink } = await render(page, doc, paintedCapitals)
    assert.equal(selected(items), text)
    assert.ok(Math.abs((ink.at(-1).x - ink[0].x) * 0.75 - offset) < 0.2)
    assert.ok(Math.abs((items.at(-1).x + items.at(-1).width - items[0].x) * 0.75 - width) < 0.2)
  }
})

test('Word keeps accents attached when painting classic small capitals', async (t) => {
  const page = await openPage(t)
  const text = 'aVVaVa VaVaV a\u0301'
  const doc = zipSync({
    'word/_rels/document.xml.rels': relationships('settings'),
    'word/settings.xml': strToU8(`<w:settings xmlns:w="${ns}"><w:compat>
        <w:compatSetting w:name="compatibilityMode" w:uri="http://schemas.microsoft.com/office/word" w:val="12"/>
      </w:compat></w:settings>`),
    'word/document.xml': strToU8(`<w:document xmlns:w="${ns}"><w:body>
        <w:p><w:r><w:rPr><w:rFonts w:ascii="Times New Roman"/><w:sz w:val="23"/>
        <w:smallCaps/><w:kern w:val="2"/></w:rPr><w:t>${text}</w:t></w:r></w:p>
      </w:body></w:document>`),
  })
  const { items, ink } = await render(page, doc, paintedCapitals)
  assert.equal(selected(items), text)
  assert.equal(ink.at(-1).s, 'A\u0301')
  assert.ok(Math.abs((ink.at(-1).x - ink[0].x) * 0.75 - 75.36) < 0.2)
  assert.ok(Math.abs((items.at(-1).x + items.at(-1).width - items[0].x) * 0.75 - 81.84) < 0.2)
})

test('Word adds simulated weight to full-width Yu Mincho cells', async (t) => {
  const page = await openPage(t)
  const row = (weight) => `<w:p><w:r><w:rPr>
    <w:rFonts w:eastAsia="Yu Mincho"/><w:sz w:val="24"/><w:lang w:eastAsia="ja-JP"/>${weight}
    </w:rPr><w:t>${'春夏秋冬'.repeat(6)}</w:t></w:r></w:p>`
  const file = zipSync({
    ...compressed,
    'word/document.xml': strToU8(`<w:document xmlns:w="${ns}"><w:body>
      ${row('')}${row('<w:b/>')}</w:body></w:document>`),
  })
  const [items] = await render(page, file)
  const [regular, bold] = textLines(items).map(
    (line) => line.at(-1).x + line.at(-1).width - line[0].x,
  )
  assert.ok(Math.abs(regular - 24 * 16) < 0.01)
  assert.ok(Math.abs(bold - regular - (24 * 16) / 2048) < 0.01)
})

test('Word uses the original Yu Mincho face for simulated bold small caps', async (t) => {
  const page = await openPage(t)
  const text = 'Town WAVE yacht. May Revoke Yo AV'
  const doc = zipSync({
    'word/_rels/document.xml.rels': relationships('settings'),
    'word/settings.xml': strToU8(`<w:settings xmlns:w="${ns}"><w:compat>
      <w:compatSetting w:name="compatibilityMode" w:uri="http://schemas.microsoft.com/office/word" w:val="15"/>
    </w:compat></w:settings>`),
    'word/document.xml':
      strToU8(`<w:document xmlns:w="${ns}" xmlns:w14="http://schemas.microsoft.com/office/word/2010/wordml">
      <w:body><w:p><w:r><w:rPr><w:rFonts w:ascii="Yu Mincho"/><w:sz w:val="20"/>
        <w:b/><w:smallCaps/><w:kern w:val="2"/><w14:ligatures w14:val="standard"/>
      </w:rPr><w:t>${text}</w:t></w:r></w:p></w:body></w:document>`),
  })
  const { items, ink } = await render(page, doc, paintedCapitals)
  assert.equal(selected(items), text)
  assert.equal(ink.map(({ s }) => s).join(''), text.toUpperCase())
  // The reduced N follows the kerned OW in the simulated weight.
  const n = ink.find(({ s }) => s === 'N')
  assert.ok(n && Math.abs((n.x - ink[0].x) * 0.75 - 21.6) < 0.2)
  assert.ok(Math.abs((items.at(-1).x + items.at(-1).width - items[0].x) * 0.75 - 182.64) < 0.15)
})

test('Word respects the OpenType switch for Latin kerning in Yu Mincho', async (t) => {
  const page = await openPage(t)
  const text = 'P.23 AV WA To Ta Ty Pa'
  const line = (kern, feature = '') => `<w:p><w:r><w:rPr>
    <w:rFonts w:ascii="Yu Mincho" w:hAnsi="Yu Mincho"/><w:sz w:val="32"/>
    <w:kern w:val="${kern}"/>${feature}</w:rPr><w:t>${text}</w:t></w:r></w:p>`
  const doc = zipSync({
    'word/_rels/document.xml.rels': relationships('settings', 'styles'),
    'word/styles.xml': strToU8(`<w:styles xmlns:w="${ns}"><w:docDefaults>
      <w:rPrDefault><w:rPr><w:sz w:val="32"/></w:rPr></w:rPrDefault>
    </w:docDefaults></w:styles>`),
    'word/settings.xml': strToU8(`<w:settings xmlns:w="${ns}"><w:compat>
      <w:compatSetting w:name="compatibilityMode" w:uri="http://schemas.microsoft.com/office/word" w:val="15"/>
    </w:compat></w:settings>`),
    'word/document.xml':
      strToU8(`<w:document xmlns:w="${ns}" xmlns:w14="http://schemas.microsoft.com/office/word/2010/wordml"><w:body>
      ${line(0)}${line(2)}${line(2, '<w14:ligatures w14:val="standard"/>')}
    </w:body></w:document>`),
  })
  const [items] = await render(page, doc)
  const lines = textLines(items)
  assert.deepEqual(lines.map(selected), [text, text, text])
  const [plain, classic, modern] = lines.map((line) => line.at(-1).x + line.at(-1).width)
  assert.ok(Math.abs(classic - plain) < 0.1)
  assert.ok(modern < plain - 1)
})

test('Word keeps both opening marks selectable after classic kerning and justification', async (t) => {
  const page = await openPage(t)
  const text = '桜と梅（「樹木」）、第３号。'
  // At seven ems the paired opening marks also lose their leading white space.
  const doc = zipSync({
    'word/_rels/document.xml.rels': relationships('settings'),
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
  const result = await render(
    page,
    doc,
    async (file) => {
      const canvas = document.createElement('canvas')
      const context = canvas.getContext('2d')
      const fill = context.fillText.bind(context)
      let painted = ''
      context.fillText = (s, ...args) => {
        painted += s
        fill(s, ...args)
      }
      const items = await file.renderPage(0, canvas)
      return {
        painted,
        selected: items.map((item) => item.text).join(''),
        first: items
          .filter((item) => item.y === items[0].y)
          .map((item) => item.text)
          .join(''),
      }
    },
    { bundledFonts: false },
  )
  assert.equal(result.painted, text)
  assert.equal(result.selected, text)
  assert.equal(result.first, '桜と梅（「樹木」）、')
})

test('Word spaces East Asian text on both sides of a superscript digit', async (t) => {
  const page = await openPage(t)
  const run = (text, align = '') => `<w:r><w:rPr>
    <w:rFonts w:ascii="MS Mincho" w:eastAsia="MS Mincho"/><w:sz w:val="24"/>
    ${align}<w:lang w:eastAsia="ja-JP"/></w:rPr><w:t>${text}</w:t></w:r>`
  const doc = zipSync({
    ...compressed,
    'word/document.xml': strToU8(`<w:document xmlns:w="${ns}"><w:body><w:p>
      ${run('春')}${run('2', '<w:vertAlign w:val="superscript"/>')}${run('秋')}
    </w:p><w:sectPr/></w:body></w:document>`),
  })
  const [[left, digit, right]] = await render(page, doc)
  // Each side gets a quarter of the preceding run's em.
  const gap = (a, b) => b.x - a.x - a.width
  assert.ok(Math.abs(gap(left, digit) - left.height / 4) < 0.05)
  assert.ok(Math.abs(gap(digit, right) - digit.height / 4) < 0.05)
})

test('Word wraps superscript digits and terminal punctuation in classic Chinese text', async (t) => {
  const page = await openPage(t)
  const prefix = '春風和煦，山綠水秋日斜，黃河長江花開滿園風雨如晦'
  const run = (s, extra = '', language = 'zh-CN') => `<w:r><w:rPr>
    <w:rFonts w:ascii="Times New Roman" w:hAnsi="Times New Roman" w:eastAsia="SimSun"/>
    <w:lang w:eastAsia="${language}"/><w:sz w:val="20"/>${extra}</w:rPr><w:t>${s}</w:t></w:r>`
  const raised = '<w:vertAlign w:val="superscript"/>'
  const paragraph = (digits) => `<w:p><w:pPr><w:jc w:val="both"/><w:autoSpaceDN w:val="0"/></w:pPr>
    ${run(prefix)}${digits}${run('。日月星辰')}
  </w:p>`
  const range = prefix.slice(1) + '00～00甲乙'
  const interval = (language) => `<w:p><w:pPr><w:autoSpaceDN w:val="0"/></w:pPr>
    ${run(range, '', language)}
  </w:p>`
  const leader = '漢'.repeat(9) + '（漢漢︰甲乙'
  const vertical = (language) => `<w:p><w:pPr><w:ind w:right="2440"/></w:pPr>
    ${run(leader, '', language)}
  </w:p>`
  const pair = '春夏秋），' + '漢'.repeat(10)
  const kerned = (threshold) => `<w:p><w:pPr><w:ind w:right="2392"/></w:pPr>
    ${run(pair, `<w:kern w:val="${threshold}"/>`)}
  </w:p>`
  const citation = '漢「AAA」, pp.'
  const quote = '“222漢漢”漢“222漢漢”'
  const question = '青山綠水秋日斜陽黃河長？'
  const ask = (ending) => `<w:p><w:pPr><w:jc w:val="both"/><w:ind w:right="2440"/></w:pPr>
    ${run(question + ending)}
  </w:p>`
  const doc = zipSync({
    ...compressed,
    'word/document.xml': strToU8(`<w:document xmlns:w="${ns}"><w:body>
      ${paragraph(run('1', raised) + run('2', raised))}
      ${paragraph(run('1', raised))}
      ${ask('')}${ask('丙')}
      ${kerned(2)}${kerned(0)}
      ${vertical('zh-TW')}${vertical('zh-CN')}
      ${interval('zh-TW')}${interval('zh-CN')}
      <w:p><w:pPr><w:ind w:right="3652"/></w:pPr>${run(citation + ' 22')}</w:p>
      <w:p><w:pPr><w:jc w:val="both"/><w:ind w:right="2327"/></w:pPr><w:r><w:rPr>
        <w:rFonts w:ascii="Times New Roman" w:hAnsi="Times New Roman" w:eastAsia="SimSun" w:hint="eastAsia"/>
        <w:lang w:eastAsia="zh-CN"/><w:sz w:val="21"/></w:rPr><w:t>${quote}</w:t></w:r></w:p>
      <w:sectPr><w:pgSz w:w="6252" w:h="15840"/><w:pgMar w:left="720" w:right="720"/></w:sectPr>
    </w:body></w:document>`),
  })
  const [items] = await render(page, doc)
  assert.equal(
    selected(items),
    [
      prefix,
      '12。日月星辰',
      prefix,
      '1。日月星辰',
      question,
      question,
      '丙',
      pair,
      pair,
      leader,
      leader,
      range,
      range,
      citation + ' 22',
      quote,
    ].join(''),
  )
  // A multi-digit number needs room for its first digit at the
  // margin. Move both digits to the next line with the full stop.
  const digit = items.find((item) => item.text.startsWith('1'))
  assert.equal(digit.x, items[0].x)
  assert.ok(digit.y > items[0].y)
  const stop = items.find((item) => item.text.startsWith('。'))
  assert.ok(stop.x > digit.x && stop.x < digit.x + 12)
  // A single digit can use the preceding commas' spare width.
  const single = items.findLast((item) => item.text === '1')
  assert.ok(single.x > items[0].x + 300)
  assert.ok(items.findLast((item) => item.text.startsWith('。')).x > single.x)
  // A full-width question mark may hang only when more text follows.
  const questions = items.filter((item) => item.text.includes('？'))
  const lines = Map.groupBy(items, (item) => item.y)
  const line = ({ y }) => selected(lines.get(y))
  assert.deepEqual(questions.map(line), ['長？', question])
  // Kerning the adjacent closing marks frees half a cell before
  // Word chooses how much more punctuation to compress.
  const pairs = items.filter((item) => item.text.includes('）'))
  assert.deepEqual(pairs.map(line), [pair.slice(0, 13), pair.slice(0, 12)])
  const leaders = items.filter((item) => item.text.includes('︰'))
  assert.deepEqual(leaders.map(line), ['漢︰甲乙', '︰甲乙'])
  const tildes = items.filter((item) => item.text.includes('～'))
  assert.deepEqual(tildes.map(line), ['～00甲乙', range.slice(0, -4)])
  // A ragged line can tighten both brackets and hang the final period.
  assert.equal(line(items.find((item) => item.text.includes('AAA'))).trim(), citation)
  // The opening quote keeps its left bearing. Three balanced digits
  // and a quarter-em gap put the first Han 2.75 em from the margin.
  const quoted = lines.get(items.at(-1).y)
  assert.equal(selected(quoted), quote)
  assert.equal(quoted[0].x, items[0].x)
  assert.ok(
    Math.abs(quoted.find((item) => item.text.startsWith('漢')).x - items[0].x - 2.75 * 14) < 0.1,
  )
})

test('Word compresses Japanese punctuation within simulated bold cells', async (t) => {
  const page = await openPage(t)
  const text = '春夏秋冬山川・草木（日'
  const doc = zipSync({
    'word/_rels/document.xml.rels': relationships('settings'),
    'word/settings.xml': strToU8(`<w:settings xmlns:w="${ns}">
      <w:characterSpacingControl w:val="compressPunctuation"/>
      <w:compat><w:balanceSingleByteDoubleByteWidth/><w:useFELayout/>
        <w:compatSetting w:name="compatibilityMode" w:uri="http://schemas.microsoft.com/office/word" w:val="15"/>
      </w:compat></w:settings>`),
    'word/document.xml': strToU8(`<w:document xmlns:w="${ns}"><w:body>
      ${[0, 1]
        .map(
          (right) => `<w:p><w:pPr><w:ind w:right="${right}"/><w:jc w:val="both"/></w:pPr>
      <w:r><w:rPr><w:rFonts w:eastAsia="MS Gothic"/><w:lang w:eastAsia="ja-JP"/>
      <w:b/><w:sz w:val="24"/></w:rPr><w:t>${text}月</w:t></w:r></w:p>`,
        )
        .join('')}
      <w:sectPr><w:pgSz w:w="3850" w:h="15840"/><w:pgMar w:left="720" w:right="720"/></w:sectPr>
    </w:body></w:document>`),
  })
  const { items, x } = await render(page, doc, async (file) => {
    const canvas = document.createElement('canvas')
    Object.assign(canvas, file.pageSize(0))
    const context = canvas.getContext('2d')
    // Canvas dimensions are integers. Convert ink coordinates back to page units.
    const scale = canvas.width / file.pageSize(0).width
    const x = []
    context.fillText = (text, left, y) => {
      if (text === '・' || text === '（')
        x.push(context.getTransform().transformPoint({ x: left, y }).x / scale)
    }
    return { items: await file.renderPage(0, canvas), x }
  })
  // Two half-cell bearings leave ten 257-unit cells at 12 pt.
  // They fit in 120.50 pt. One twip less moves the bracket with its text.
  assert.deepEqual(textLines(items).map(selected), [text, '月', text.slice(0, -2), '（日月'])
  // Split the middle dot's trim. Take the bracket's trim from the left.
  const start = (i) => (x[i] - items[0].x) * 0.75
  assert.ok(Math.abs(start(0) - 69.28) < 0.05)
  assert.ok(Math.abs(start(1) - 96.41) < 0.05)
})

test('Word rechecks a closing group before a paired opening mark inside a table', async (t) => {
  const page = await openPage(t)
  const prefix = '日'.repeat(37) + '「' + '月'.repeat(7)
  const p = (tail) => `<w:p><w:pPr><w:jc w:val="both"/></w:pPr>
    <w:r><w:rPr><w:rFonts w:eastAsia="MS Mincho"/><w:sz w:val="21"/>
      <w:kern w:val="2"/><w:lang w:eastAsia="ja-JP"/></w:rPr>
      <w:t>${prefix}火」、${tail}水</w:t></w:r></w:p>`
  const doc = zipSync({
    'word/_rels/document.xml.rels': relationships('settings'),
    'word/settings.xml': strToU8(`<w:settings xmlns:w="${ns}">
      <w:characterSpacingControl w:val="compressPunctuation"/>
      <w:compat><w:balanceSingleByteDoubleByteWidth/><w:useFELayout/>
        <w:compatSetting w:name="compatibilityMode" w:uri="http://schemas.microsoft.com/office/word" w:val="15"/>
      </w:compat></w:settings>`),
    'word/document.xml': strToU8(`<w:document xmlns:w="${ns}"><w:body>
      <w:tbl><w:tblPr><w:tblW w:w="10062" w:type="dxa"/>
        <w:tblCellMar><w:left w:w="108" w:type="dxa"/><w:right w:w="108" w:type="dxa"/></w:tblCellMar>
      </w:tblPr>
        <w:tblGrid><w:gridCol w:w="10062"/></w:tblGrid>
        <w:tr><w:tc>${p('「')}${p('木')}</w:tc></w:tr></w:tbl>
      <w:sectPr><w:pgSz w:w="14000" w:h="15840"/><w:pgMar w:left="720" w:right="720"/></w:sectPr>
    </w:body></w:document>`),
  })
  const [items] = await render(page, doc)
  assert.deepEqual(textLines(items).map(selected), [
    prefix,
    '火」、「水',
    prefix + '火」、',
    '木水',
  ])
})

test('Word uses Normal for both character indents despite an explicit mark size', async (t) => {
  const page = await openPage(t)
  const p = (side, align) => `<w:p><w:pPr><w:ind w:${side}Chars="50" w:${side}="150"/>
    <w:jc w:val="${align}"/><w:rPr><w:sz w:val="16"/></w:rPr></w:pPr>
    <w:r><w:t>Text</w:t></w:r></w:p>`
  const doc = zipSync({
    'word/_rels/document.xml.rels': relationships('styles'),
    'word/styles.xml': strToU8(`<w:styles xmlns:w="${ns}">
      <w:style w:type="paragraph" w:styleId="Normal" w:default="1">
        <w:rPr><w:sz w:val="26"/></w:rPr></w:style>
    </w:styles>`),
    'word/document.xml': strToU8(`<w:document xmlns:w="${ns}"><w:body>
      ${p('left', 'left')}${p('right', 'right')}${p('end', 'right')}
      <w:sectPr><w:pgSz w:w="5440" w:h="7200"/><w:pgMar w:left="720" w:right="720"/></w:sectPr>
    </w:body></w:document>`),
  })
  const [[left, right, end]] = await render(page, doc)
  // The 200 pt text area starts at 36 pt. Half a 13 pt cell is 6.5 pt.
  assert.ok(Math.abs(left.x * 0.75 - 42.5) < 0.05)
  for (const item of [right, end]) assert.ok(Math.abs((item.x + item.width) * 0.75 - 229.5) < 0.05)
})

test('Word distributes the space freed by a Japanese final stop on a full line', async (t) => {
  const page = await openPage(t)
  const text = '春夏秋、山川草木空。'
  const paragraph = (right, extra = '') => `<w:p><w:pPr>
    <w:ind w:right="${right}"/><w:jc w:val="both"/>${extra}
  </w:pPr><w:r><w:rPr>
    <w:rFonts w:eastAsia="MS Gothic"/><w:lang w:eastAsia="ja-JP"/><w:sz w:val="24"/>
  </w:rPr><w:t>${text}</w:t></w:r></w:p>`
  const doc = zipSync({
    'word/_rels/document.xml.rels': relationships('settings'),
    'word/settings.xml': strToU8(`<w:settings xmlns:w="${ns}">
      <w:characterSpacingControl w:val="compressPunctuation"/>
      <w:compat><w:balanceSingleByteDoubleByteWidth/><w:useFELayout/>
        <w:compatSetting w:name="compatibilityMode" w:uri="http://schemas.microsoft.com/office/word" w:val="15"/>
      </w:compat></w:settings>`),
    'word/document.xml': strToU8(`<w:document xmlns:w="${ns}"><w:body>
      ${paragraph(180)}${paragraph(180, '<w:overflowPunct w:val="0"/>')}
      ${paragraph(120)}${paragraph(0)}
      <w:sectPr><w:pgSz w:w="3960" w:h="15840"/><w:pgMar w:left="720" w:right="720"/></w:sectPr>
    </w:body></w:document>`),
  })
  const [items] = await render(page, doc)
  const lines = textLines(items)
  assert.deepEqual(lines.map(selected), Array(4).fill(text))
  // A half-width stop leaves 3 pt on the 117 pt line. Each of the
  // nine gaps receives a third of a point. Disabling hanging keeps
  // the interior at its natural width.
  const [full, off, exact, short] = lines
  const start = (line, i) => (line.at(i).x - line[0].x) * 0.75
  assert.ok(Math.abs(start(full, -1) - 111) < 0.05)
  assert.ok(Math.abs(start(full, 3) - 37) < 0.05)
  assert.ok(Math.abs(start(off, -1) - 108) < 0.05)
  for (const line of [exact, short]) {
    assert.ok(Math.abs(start(line, -1) + line.at(-1).width * 0.75 - 120) < 0.05)
  }
})

test('Word keeps a balanced Japanese space with the preceding Western word', async (t) => {
  const page = await openPage(t)
  const run = (text) => `<w:r><w:rPr>
      <w:rFonts w:ascii="Times New Roman" w:hAnsi="Times New Roman" w:eastAsia="MS Mincho"/>
      <w:sz w:val="21"/><w:kern w:val="2"/><w:lang w:val="en-US" w:eastAsia="ja-JP"/>
    </w:rPr><w:t xml:space="preserve">${text}</w:t></w:r>`
  const p = (text) => `<w:p><w:pPr><w:jc w:val="both"/></w:pPr>
    ${run(text)}${run(' Ａ' + '日'.repeat(62))}</w:p>`
  const doc = zipSync({
    'word/_rels/document.xml.rels': relationships('settings'),
    'word/settings.xml': strToU8(`<w:settings xmlns:w="${ns}">
    <w:characterSpacingControl w:val="compressPunctuation"/>
    <w:compat><w:useFELayout/><w:balanceSingleByteDoubleByteWidth/>
      <w:compatSetting w:name="compatibilityMode" w:uri="http://schemas.microsoft.com/office/word" w:val="15"/>
    </w:compat></w:settings>`),
    'word/document.xml': strToU8(`<w:document xmlns:w="${ns}"><w:body>
    <w:tbl><w:tblPr><w:tblW w:w="10062" w:type="dxa"/>
      <w:tblCellMar><w:left w:w="108" w:type="dxa"/><w:right w:w="108" w:type="dxa"/></w:tblCellMar>
    </w:tblPr><w:tblGrid><w:gridCol w:w="10062"/></w:tblGrid>
    <w:tr><w:tc>${p('A')}${p('x xx')}</w:tc></w:tr></w:tbl>
    <w:sectPr><w:pgSz w:w="14000" w:h="15840"/><w:pgMar w:left="720" w:right="720"/></w:sectPr>
    </w:body></w:document>`),
  })
  const [items] = await render(page, doc)
  const [single, phrase] = items.filter((item) => item.text.startsWith('Ａ'))
  const origin = items[0].x
  // The pair with A survives the run break. Both words in the
  // second paragraph share an interval with their following space.
  assert.ok(Math.abs((single.x - origin) * 0.75 - 12.36) < 0.2)
  assert.ok(Math.abs((phrase.x - origin) * 0.75 - 24.96) < 0.3)
})

test('Word justifies Japanese body and table text across split Western words', async (t) => {
  const page = await openPage(t)
  const line = (parts) => `<w:p><w:pPr><w:jc w:val="both"/></w:pPr>
    ${['「', ...parts, '」' + '山川'.repeat(14)]
      .map(
        (text, i) => `<w:r><w:rPr>
      <w:rFonts w:ascii="MS PGothic" w:eastAsia="MS PGothic" ${i % 2 ? 'w:hint="eastAsia"' : ''}/>
      <w:lang w:eastAsia="ja-JP"/><w:color w:val="${i % 2 ? '001177' : '000000'}"/>
      <w:sz w:val="21"/><w:kern w:val="2"/>
      </w:rPr><w:t>${text}</w:t></w:r>`,
      )
      .join('')}</w:p>`
  // Each sequence must justify like the corresponding unsplit word.
  const paragraphs = [
    ['ABC3.2'],
    ['A', 'BC', '3', '.2'],
    ['ABC3', '.', '2'],
    ['ABC3.', '2'],
    ['(0)AB'],
    ['(', '0', ')', 'AB'],
    ['(0', ')A', 'B'],
    ['(0)', 'AB'],
  ]
    .map(line)
    .join('')
  const doc = zipSync({
    'word/_rels/document.xml.rels': relationships('settings'),
    'word/settings.xml': strToU8(`<w:settings xmlns:w="${ns}">
      <w:characterSpacingControl w:val="compressPunctuation"/>
      <w:compat><w:balanceSingleByteDoubleByteWidth/><w:useFELayout/>
      <w:compatSetting w:name="compatibilityMode" w:uri="http://schemas.microsoft.com/office/word" w:val="15"/>
      </w:compat></w:settings>`),
    'word/document.xml': strToU8(`<w:document xmlns:w="${ns}"><w:body>
      ${paragraphs}
      <w:tbl><w:tblPr><w:tblW w:w="4820" w:type="dxa"/></w:tblPr>
      <w:tblGrid><w:gridCol w:w="4820"/></w:tblGrid>
      <w:tr><w:tc>${paragraphs}</w:tc></w:tr></w:tbl>
      <w:sectPr><w:pgSz w:w="6260" w:h="15840"/><w:pgMar w:left="720" w:right="720"/></w:sectPr>
    </w:body></w:document>`),
  })
  const [items] = await render(page, doc)
  const firstLines = textLines(items).filter((line) => line[0].text === '「')
  assert.equal(firstLines.length, 16)
  for (const offset of [0, 4, 8, 12]) {
    const [whole, ...split] = firstLines.slice(offset, offset + 4)
    for (const line of split) {
      assert.equal(selected(line), selected(whole))
      const end = line.findIndex((x) => x.text === '」')
      assert.ok(end > 2)
      for (let i = 2; i < end; i++)
        assert.ok(Math.abs(line[i].x - line[i - 1].x - line[i - 1].width) < 0.01)
      assert.ok(Math.abs(line[end].x - whole[2].x) < 0.01)
    }
  }
})

test('Word shares underlines across raised runs, size changes and picture captions', async (t) => {
  const page = await openPage(t)
  const run = (text, extra = '', color = 'FF0000', kind = 'single', size = 24) => `<w:r><w:rPr>
  <w:rFonts w:ascii="MS Mincho" w:hAnsi="MS Mincho" w:eastAsia="MS Mincho"/>
  <w:sz w:val="${size}"/><w:u w:val="${kind}" w:color="${color}"/><w:lang w:eastAsia="ja-JP"/>${extra}
 </w:rPr><w:t xml:space="preserve">${text}</w:t></w:r>`
  const p = (...runs) => `<w:p>${runs.join('')}</w:p>`
  const sup = '<w:vertAlign w:val="superscript"/>',
    sub = '<w:vertAlign w:val="subscript"/>'
  const a = run('AB'),
    b = run('CD'),
    raised = run('2', sup)
  const doc = photoDoc(
    await bluePhoto(page),
    [
      p(run('山'), raised, run('川')),
      p(a, run('2', sub), b),
      p(a, run('2', '<w:position w:val="6"/>', '0000FF'), b),
      p(a, run('X', '', 'FF0000', 'single', 36), b),
      inlinePhoto('single', false).replace('</w:p>', raised + run('Caption') + '</w:p>'),
      p(run('AB ', '', 'FF0000', 'words'), run('2', sup, 'FF0000', 'words')),
    ].join(''),
  )
  const { items, rules } = await render(page, doc, async (file) => {
    const canvas = document.createElement('canvas'),
      c = canvas.getContext('2d')
    const rules = []
    let start
    c.moveTo = (x) => {
      start = x
    }
    c.lineTo = (x, y) => {
      if (['#ff0000', '#0000ff'].includes(c.strokeStyle))
        rules.push({ start, x, y, weight: c.lineWidth, color: c.strokeStyle })
    }
    return { items: await file.renderPage(0, canvas), rules }
  })
  const [han, left, lower, right, before, blue, after, large, caption, word, alone] = rules
  assert.equal(rules.length, 11)
  // Fill both script gaps without changing the raised selection.
  assert.ok(items[1].y < items[0].y && items[1].x > items[0].x + items[0].width)
  assert.equal(han.start, items[0].x)
  assert.ok(Math.abs(han.x - items[2].x - items[2].width) < 0.01)
  assert.ok(lower.y > left.y && Math.abs(left.y - right.y) < 0.01)
  assert.equal(blue.color, '#0000ff')
  assert.ok(Math.abs(blue.y - before.y) < 0.01 && Math.abs(blue.y - after.y) < 0.01)
  assert.ok(large.weight > han.weight && large.weight < 1.2)
  // The bitmap's right effect occupies three pixels before the caption.
  assert.ok(Math.abs(caption.start - han.start) < 0.01)
  assert.ok(caption.x - caption.start > 99 && Math.abs(caption.weight - han.weight) < 0.01)
  assert.ok(word.x < alone.start && alone.y < word.y)
})

test('Word underlines automatic and distributed spacing within one run group', async (t) => {
  const page = await openPage(t)
  const run = (text, u = 'single', color = 'FF0000') => `<w:r><w:rPr>
    <w:rFonts w:ascii="MS Gothic" w:eastAsia="MS Gothic"/>
    <w:sz w:val="21"/><w:lang w:eastAsia="ja-JP"/><w:u w:val="${u}" w:color="${color}"/>
    </w:rPr><w:t>${text}</w:t></w:r>`
  const doc = zipSync({
    ...compressed,
    'word/document.xml': strToU8(`<w:document xmlns:w="${ns}"><w:body>
      <w:p>${run('山A')}${run('川')}</w:p>
      <w:p><w:pPr><w:jc w:val="distribute"/></w:pPr>${run('ABC')}</w:p>
      <w:p>${run('山A川', 'words')}</w:p>
      <w:p>${run('山')}${run('A', 'single', '0000FF')}${run('川')}</w:p>
      <w:sectPr><w:pgSz w:w="4320" w:h="5760"/><w:pgMar w:top="720" w:bottom="720"
        w:left="720" w:right="720"/></w:sectPr>
    </w:body></w:document>`),
  })
  const rows = await render(page, doc, async (file) => {
    const canvas = document.createElement('canvas')
    const size = file.pageSize(0)
    canvas.width = size.width * 4
    canvas.height = size.height * 4
    const c = canvas.getContext('2d', { willReadFrequently: true })
    const items = await file.renderPage(0, canvas)
    return [...Map.groupBy(items, (item) => item.y).values()].map((row) =>
      row.slice(1).map((next, i) => {
        const prev = row[i]
        const gap = next.x - prev.x - prev.width
        const x = next.x - gap / 2
        const y = next.y + next.height
        const pixel = c.getImageData(x * 4, y * 4 - 1, 1, 1).data
        return { gap, red: pixel[0] > 200 && pixel[1] < 50 }
      }),
    )
  })
  // The quarter-em script gaps remain outside the selection boxes.
  assert.deepEqual(
    rows[0].map(({ gap }) => gap),
    [3.5, 3.5],
  )
  assert.deepEqual(
    rows.map((row) => row.map(({ red }) => red)),
    [
      [true, true],
      [true, true],
      [false, false],
      [false, false],
    ],
  )
})

test('Word fits Western spaces within modern justified Han lines without punctuation compression', async (t) => {
  const page = await openPage(t)
  const p = (
    lang,
    face,
    width,
    text,
  ) => `<w:p><w:pPr><w:jc w:val="both"/><w:ind w:right="${(180 - width) * 20}"/></w:pPr>
   <w:r><w:rPr><w:rFonts w:ascii="${face}" w:hAnsi="${face}" w:eastAsia="${face}" w:hint="eastAsia"/>
    <w:sz w:val="24"/><w:lang w:eastAsia="${lang}"/>
   </w:rPr><w:t>${text}</w:t></w:r></w:p>`
  const doc = zipSync({
    'word/_rels/document.xml.rels': relationships('settings'),
    'word/settings.xml': strToU8(`<w:settings xmlns:w="${ns}">
   <w:characterSpacingControl w:val="doNotCompress"/>
   <w:compat><w:useFELayout/>
    <w:compatSetting w:name="compatibilityMode" w:uri="http://schemas.microsoft.com/office/word" w:val="15"/>
   </w:compat></w:settings>`),
    'word/document.xml': strToU8(`<w:document xmlns:w="${ns}"><w:body>
    ${p('ja-JP', 'MS Gothic', 148.5, '山川田木林(AB CD)春夏秋冬天地')}
    ${p('ja-JP', 'MS Gothic', 148.4, '山川田木林(AB CD)春夏秋冬天地')}
    ${p('zh-CN', 'SimSun', 153, '山川田木林AB CD春夏秋冬天地')}
    ${p('zh-CN', 'SimSun', 152, '山川田木林AB CD春夏秋冬天地')}
    ${p('zh-CN', 'SimSun', 118, 'Volume 12 春夏秋冬山川田木春夏秋冬')}
    ${p('ja-JP', 'MS Gothic', 145.25, '第8回ABC研究会 09:30 午前')}
    <w:sectPr><w:pgSz w:w="5040" w:h="15840"/><w:pgMar w:left="720" w:right="720"/></w:sectPr>
  </w:body></w:document>`),
  })
  const [items] = await render(page, doc)
  const rows = textLines(items)
  // A 6pt space yields 1.5pt. With automatic script spacing the
  // two 3pt gaps can each yield another 1.5pt before wrapping.
  assert.deepEqual(rows.map(selected), [
    '山川田木林(AB CD)春夏秋冬',
    '天地',
    '山川田木林(AB CD)春夏秋',
    '冬天地',
    '山川田木林AB CD春夏秋冬天',
    '地',
    '山川田木林AB CD春夏秋冬',
    '天地',
    'Volume 12 春夏秋冬山',
    '川田木春夏秋冬',
    // The shorter alternative drops the trailing space after the time.
    '第8回ABC研究会 09:30 午',
    '前',
  ])
  // After the word space reaches 9pt, each adjacent Han pair
  // receives 1/64em before the remaining surplus is shared.
  const gap = (rows[2][1].x - rows[2][0].x) * 0.75
  assert.ok(Math.abs(gap - 13.08) < 0.05)
})

test('Word shares classic Han justification across cells and preserves initial spaces', async (t) => {
  const page = await openPage(t)
  const p = (
    text,
    width,
    align = 'both',
  ) => `<w:p><w:pPr><w:jc w:val="${align}"/><w:ind w:right="${(160 - width) * 20}"/></w:pPr>
   <w:r><w:rPr><w:rFonts w:ascii="MS Gothic" w:eastAsia="MS Gothic" w:hint="eastAsia"/>
    <w:sz w:val="24"/><w:lang w:eastAsia="ja-JP"/>
   </w:rPr><w:t xml:space="preserve">${text}天地</w:t></w:r></w:p>`
  const doc = zipSync({
    'word/_rels/document.xml.rels': relationships('settings'),
    'word/settings.xml': strToU8(`<w:settings xmlns:w="${ns}">
   <w:characterSpacingControl w:val="doNotCompress"/>
   <w:compat><w:useFELayout/></w:compat></w:settings>`),
    'word/document.xml': strToU8(`<w:document xmlns:w="${ns}"><w:body>
    ${p('山川田木林\u3000春夏秋冬', 130)}
    ${p('  山川田木林春夏秋冬', 130)}
    ${p('山川田木林AB CD春夏秋冬', 147)}
    ${p('山川田木林(AB CD)春夏秋冬', 160, 'distribute')}
    <w:sectPr><w:pgSz w:w="4640" w:h="15840"/><w:pgMar w:left="720" w:right="720"/></w:sectPr>
  </w:body></w:document>`),
  })
  const [items] = await render(page, doc)
  const rows = textLines(items)
  const x = (i, text) =>
    (rows[i].find((item) => item.text.startsWith(text)).x - rows[i][0].x) * 0.75
  // Ten points are shared over nine intervals including the full-width space.
  assert.equal(selected(rows[0]), '山川田木林\u3000春夏秋冬')
  assert.ok(Math.abs(x(0, '春') - 78.67) < 0.15)
  assert.ok(Math.abs(x(2, '山') - 12) < 0.15)
  // Three points go entirely to the two script gaps. Distribution
  // instead shares ten points across all fifteen character intervals.
  assert.ok(Math.abs(x(4, '春') - 99) < 0.15)
  assert.ok(Math.abs(x(6, 'B') - 76.67) < 0.15)
})

test('Word distributes modern uncompressed lines across words and centers a single word', async (t) => {
  const page = await openPage(t)
  const p = (
    width,
    ...parts
  ) => `<w:p><w:pPr><w:ind w:right="${(160 - width) * 20}"/><w:jc w:val="distribute"/></w:pPr>
 ${parts
   .map(
     (text, i) => `<w:r><w:rPr><w:rFonts w:ascii="SimSun" w:eastAsia="SimSun" w:hint="eastAsia"/>
    <w:color w:val="${i ? '185490' : '000000'}"/><w:sz w:val="24"/><w:lang w:eastAsia="zh-CN"/>
   </w:rPr><w:t xml:space="preserve">${text}</w:t></w:r>`,
   )
   .join('')}</w:p>`
  const doc = zipSync({
    'word/_rels/document.xml.rels': relationships('settings'),
    'word/settings.xml': strToU8(`<w:settings xmlns:w="${ns}">
   <w:characterSpacingControl w:val="doNotCompress"/>
   <w:compat><w:useFELayout/>
    <w:compatSetting w:name="compatibilityMode" w:uri="http://schemas.microsoft.com/office/word" w:val="15"/>
   </w:compat></w:settings>`),
    'word/document.xml': strToU8(`<w:document xmlns:w="${ns}"><w:body>
    ${p(160, '山川田木林(AB CD)春夏秋冬')}
    ${p(148.5, '山川田木林(AB CD)春夏秋冬天地')}
    ${p(160, '  山川田木林(AB CD)春夏秋冬天地')}
    ${p(160, 'A', 'BC')}
    <w:sectPr><w:pgSz w:w="4640" w:h="15840"/><w:pgMar w:left="720" w:right="720"/></w:sectPr>
  </w:body></w:document>`),
  })
  const [items] = await render(page, doc)
  const rows = textLines(items)
  assert.deepEqual(rows.map(selected), [
    '山川田木林(AB CD)春夏秋冬',
    '山川田木林(AB CD)春夏秋冬',
    '天地',
    '  山川田木林(AB CD)春夏秋',
    '冬天地',
    'ABC',
  ])
  const x = (i, text) =>
    (rows[i].find((item) => item.text.startsWith(text)).x - rows[0][0].x) * 0.75
  // The phrase keeps its letter advances, including on a final line.
  assert.ok(Math.abs(x(0, 'CD)') - 91.3) < 0.15)
  assert.ok(Math.abs(x(3, '山') - 12) < 0.15)
  // The 18pt word is centered as one unit across the color change.
  assert.ok(Math.abs(x(5, 'A') - 71) < 0.15)
  assert.ok(Math.abs(x(5, 'BC') - 77) < 0.15)
})

test('Word distributes balanced letters after indentation and centers a lone cell', async (t) => {
  const page = await openPage(t)
  const p = (
    text,
    width = 160,
  ) => `<w:p><w:pPr><w:ind w:right="${(160 - width) * 20}"/><w:jc w:val="distribute"/></w:pPr>
 <w:r><w:rPr><w:rFonts w:ascii="SimSun" w:eastAsia="SimSun" w:hint="eastAsia"/>
    <w:sz w:val="24"/><w:lang w:eastAsia="zh-CN"/>
   </w:rPr><w:t xml:space="preserve">${text}</w:t></w:r></w:p>`
  const doc = zipSync({
    'word/_rels/document.xml.rels': relationships('settings'),
    'word/settings.xml': strToU8(`<w:settings xmlns:w="${ns}">
   <w:characterSpacingControl w:val="doNotCompress"/>
   <w:compat><w:useFELayout/><w:balanceSingleByteDoubleByteWidth/>
    <w:compatSetting w:name="compatibilityMode" w:uri="http://schemas.microsoft.com/office/word" w:val="15"/>
   </w:compat></w:settings>`),
    'word/document.xml': strToU8(`<w:document xmlns:w="${ns}"><w:body>
    ${p('  ABC')}
    ${p('山')}
    ${p('山川田木林(AB CD)春夏秋冬天地', 148.5)}
    ${p('山川田木林(AB  CD)春夏秋冬天地', 166)}
    ${p('山川田木林 春夏秋冬天地', 124)}
    <w:sectPr><w:pgSz w:w="4640" w:h="15840"/><w:pgMar w:left="720" w:right="720"/></w:sectPr>
  </w:body></w:document>`),
  })
  const [items] = await render(page, doc)
  const rows = textLines(items)
  assert.deepEqual(rows.map(selected), [
    '  ABC',
    '山',
    '山川田木林(AB CD)春夏秋冬',
    '天地',
    '山川田木林(AB  CD)春夏秋冬',
    '天地',
    '山川田木林 春夏秋冬',
    '天地',
  ])
  const x = (i, text) =>
    (rows[i].find((item) => item.text.startsWith(text)).x - rows[0][0].x) * 0.75
  // The initial spaces occupy 12 pt before the three letters share the rest.
  assert.ok(Math.abs(x(0, 'A') - 12) < 0.15)
  assert.ok(Math.abs(x(0, 'B') - 83) < 0.15)
  assert.ok(Math.abs(x(1, '山') - 74) < 0.15)
  // A space between ideographs shares the same expansion as the other cells.
  assert.ok(Math.abs(x(6, '春') - 72.67) < 0.15)
})

test('Word fits full-width Greek letters and closing quotes in the East Asian slot', async (t) => {
  const page = await openPage(t)
  const quote = '“AB CD” “EF GH” “IJ KL” “MN OP”'
  const greek = 'ΑΒ ΓΔ ΕΖ ΗΘ ΙΚ ΛΜ ΝΞ ΟΠ ΡΣ ΤΥ ΦΧ ΨΩ'
  const p = (
    width,
    face,
    text,
  ) => `<w:p><w:pPr><w:ind w:right="${(165 - width) * 20}"/><w:jc w:val="both"/></w:pPr>
  <w:r><w:rPr><w:rFonts w:ascii="${face}" w:hAnsi="${face}" w:eastAsia="${face}" w:hint="eastAsia"/>
   <w:sz w:val="24"/><w:lang w:val="en-US" w:eastAsia="zh-CN"/></w:rPr>
  <w:t>${text}</w:t></w:r></w:p>`
  for (const modern of [false, true]) {
    const doc = zipSync({
      'word/_rels/document.xml.rels': relationships('settings'),
      'word/settings.xml': strToU8(`<w:settings xmlns:w="${ns}">
  <w:characterSpacingControl w:val="doNotCompress"/><w:compat><w:useFELayout/>
   ${modern ? '<w:compatSetting w:name="compatibilityMode" w:uri="http://schemas.microsoft.com/office/word" w:val="15"/>' : ''}
  </w:compat></w:settings>`),
      'word/document.xml': strToU8(`<w:document xmlns:w="${ns}"><w:body>
  ${p(155, 'SimSun', quote)}${p(165, 'SimSun', quote)}
  ${p(146, 'SimSun', greek)}${p(146, 'Arial', greek)}
  <w:sectPr><w:pgSz w:w="4740" w:h="15840"/><w:pgMar w:left="720" w:right="720"/></w:sectPr>
 </w:body></w:document>`),
    })
    const [items] = await render(page, doc)
    const pairs = ['ΑΒ ΓΔ ΕΖ ΗΘ ΙΚ', 'ΛΜ ΝΞ ΟΠ ΡΣ ΤΥ', 'ΦΧ ΨΩ']
    assert.deepEqual(
      textLines(items).map((line) => selected(line).trimEnd()),
      [
        '“AB CD” “EF GH” “IJ',
        'KL” “MN OP”',
        '“AB CD” “EF GH” “IJ KL”',
        '“MN OP”',
        ...pairs,
        ...(modern ? ['ΑΒ ΓΔ ΕΖ ΗΘ ΙΚ Λ', 'Μ ΝΞ ΟΠ ΡΣ ΤΥ ΦΧ', 'ΨΩ'] : pairs),
      ],
    )
  }
})

test('Word preserves Greek kerning and fits Western closing quotes on justified lines', async (t) => {
  const page = await openPage(t)
  const joined = 'ΑΒΓΔΕΖΗΘΙΚΛΜΝΞΟΠΡΣΤΥΦΧΨΩ'
  const quote = '“AB CD” “EF GH” “IJ KL” “MN OP”'
  const greek = 'ΑΒ ΓΔ ΕΖ ΗΘ ΙΚ ΛΜ ΝΞ ΟΠ ΡΣ ΤΥ ΦΧ ΨΩ'
  const p = (
    width,
    face,
    text,
  ) => `<w:p><w:pPr><w:ind w:right="${(165 - width) * 20}"/><w:jc w:val="${text === joined ? 'left' : 'both'}"/></w:pPr>
  <w:r><w:rPr><w:rFonts w:ascii="${face}" w:hAnsi="${face}" w:eastAsia="${face}" w:hint="default"/>
   <w:sz w:val="24"/><w:lang w:val="en-US" w:eastAsia="zh-CN"/></w:rPr>
  <w:t>${text}</w:t></w:r></w:p>`
  for (const modern of [false, true]) {
    const doc = zipSync({
      'word/_rels/document.xml.rels': relationships('settings'),
      'word/settings.xml': strToU8(`<w:settings xmlns:w="${ns}">
  <w:characterSpacingControl w:val="doNotCompress"/><w:compat><w:useFELayout/>
   ${modern ? '<w:compatSetting w:name="compatibilityMode" w:uri="http://schemas.microsoft.com/office/word" w:val="15"/>' : ''}
  </w:compat></w:settings>`),
      'word/document.xml': strToU8(`<w:document xmlns:w="${ns}"><w:body>
  ${p(150, 'Times New Roman', joined)}${p(modern ? 143 : 148, 'Times New Roman', greek)}
  ${p(150, 'Arial', joined)}${p(150, 'Calibri', joined)}${p(155, 'Calibri', quote)}
  <w:sectPr><w:pgSz w:w="4740" w:h="15840"/><w:pgMar w:left="720" w:right="720"/></w:sectPr>
 </w:body></w:document>`),
    })
    const [items] = await render(page, doc)
    const split = ['ΑΒΓΔΕΖΗΘΙΚΛΜΝΞΟΠΡΣΤ', 'ΥΦΧΨΩ']
    assert.deepEqual(
      textLines(items).map((line) => selected(line).trimEnd()),
      [
        ...split,
        'ΑΒ ΓΔ ΕΖ ΗΘ ΙΚ ΛΜ ΝΞ ΟΠ',
        'ΡΣ ΤΥ ΦΧ ΨΩ',
        ...split,
        'ΑΒΓΔΕΖΗΘΙΚΛΜΝΞΟΠΡΣΤΥΦΧ',
        'ΨΩ',
        ...(modern ? [quote] : ['“AB CD” “EF GH” “IJ KL” “MN', 'OP”']),
      ],
    )
  }
})

test('Word justifies full-width quoted letters and hangs a closing quote before a space', async (t) => {
  const page = await openPage(t)
  const quote = '“AB CD” “EF GH” “IJ KL” “MN OP”'
  const cells = '“ΑΒ” “ΓΔ” “ΕΖ” “ΗΘ” “ΙΚ” “ΛΜ”'
  const p = (
    width,
    text,
    lang = 'zh-CN',
    hint = 'eastAsia',
    align = 'both',
  ) => `<w:p><w:pPr><w:ind w:right="${(165 - width) * 20}"/><w:jc w:val="${align}"/></w:pPr>
  <w:r><w:rPr><w:rFonts w:ascii="SimSun" w:hAnsi="SimSun" w:eastAsia="SimSun" w:hint="${hint}"/>
   <w:sz w:val="24"/><w:lang w:val="en-US" w:eastAsia="${lang}"/></w:rPr>
  <w:t>${text}</w:t></w:r></w:p>`
  const doc = zipSync({
    'word/_rels/document.xml.rels': relationships('settings'),
    'word/settings.xml': strToU8(`<w:settings xmlns:w="${ns}">
  <w:characterSpacingControl w:val="doNotCompress"/><w:compat><w:useFELayout/></w:compat>
 </w:settings>`),
    'word/document.xml': strToU8(`<w:document xmlns:w="${ns}"><w:body>
   ${p(148, cells)}${p(165, quote, 'ja-JP')}${p(165, quote, 'zh-CN', 'default')}
   ${p(165, quote, 'zh-CN', 'eastAsia', 'left')}
  <w:sectPr><w:pgSz w:w="4740" w:h="15840"/><w:pgMar w:left="720" w:right="720"/></w:sectPr>
 </w:body></w:document>`),
  })
  const [items] = await render(page, doc)
  const lines = textLines(items)
  const split = ['“AB CD” “EF GH” “IJ KL”', '“MN OP”']
  assert.deepEqual(
    lines.map((line) => selected(line).trimEnd()),
    ['“ΑΒ” “ΓΔ” “ΕΖ”', '“ΗΘ” “ΙΚ” “ΛΜ”', ...split, ...split, ...split],
  )
  for (const [i, width] of [
    [0, 148],
    [2, 165],
    [6, 165],
  ]) {
    const line = lines[i],
      mark = line.findLast((item) => item.text === '”')
    assert.ok(mark)
    assert.ok(Math.abs((mark.x - line[0].x) * 0.75 - width) < 0.25)
  }
})

test('Word uses Cambria for precomposed Greek and final sigma outside the SimSun alphabet', async (t) => {
  const page = await openPage(t)
  const p = (text, hint, face = 'SimSun') => `<w:p>
  <w:r><w:rPr><w:rFonts w:ascii="${face}" w:hAnsi="${face}" w:eastAsia="${face}" w:hint="${hint}"/>
   <w:sz w:val="24"/><w:lang w:val="en-US" w:eastAsia="zh-CN"/></w:rPr>
  <w:t>${text}</w:t></w:r></w:p>`
  const doc = zipSync({
    'word/_rels/document.xml.rels': relationships('settings'),
    'word/settings.xml': strToU8(`<w:settings xmlns:w="${ns}">
  <w:characterSpacingControl w:val="doNotCompress"/><w:compat><w:useFELayout/></w:compat>
 </w:settings>`),
    'word/document.xml': strToU8(`<w:document xmlns:w="${ns}"><w:body>
   ${p('Άέ', 'default')}${p('Άέ', 'eastAsia')}${p('αβςω', 'eastAsia', 'Arial')}
  <w:sectPr><w:pgSz w:w="4740" w:h="15840"/><w:pgMar w:left="720" w:right="720"/></w:sectPr>
 </w:body></w:document>`),
  })
  const [items] = await render(page, doc)
  const lines = textLines(items)
  assert.deepEqual(lines.map(selected), ['Άέ', 'Άέ', 'αβςω'])
  const widths = lines.map((line) => (line.at(-1).x + line.at(-1).width - line[0].x) * 0.75)
  for (const [i, expected] of [12.72, 12.72, 41.16].entries())
    assert.ok(Math.abs(widths[i] - expected) < 0.2)
})

test('Word retains Calibri capital pairs and accented Greek in each weight and slant', async (t) => {
  const page = await openPage(t)
  const letters = 'ΑΤΛΤΡΑΤΟΤΑΓΑ'
  const p = (text, cut = '') => `<w:p><w:r><w:rPr>
   <w:rFonts w:ascii="Calibri" w:hAnsi="Calibri" w:eastAsia="Calibri" w:hint="default"/>
   <w:sz w:val="24"/><w:lang w:val="en-US" w:eastAsia="zh-CN"/>${cut}</w:rPr>
  <w:t>${text}</w:t></w:r></w:p>`
  const doc = zipSync({
    'word/_rels/document.xml.rels': relationships('settings'),
    'word/settings.xml': strToU8(`<w:settings xmlns:w="${ns}">
  <w:characterSpacingControl w:val="doNotCompress"/><w:compat><w:useFELayout/></w:compat>
 </w:settings>`),
    'word/document.xml': strToU8(`<w:document xmlns:w="${ns}"><w:body>
   ${p(letters)}${p(letters, '<w:i/>')}${p(letters, '<w:b/>')}${p(letters, '<w:b/><w:i/>')}
   ${p('ήίΰϊϋόύώς')}${p('ЖЯ')}
  <w:sectPr><w:pgSz w:w="4740" w:h="15840"/><w:pgMar w:left="720" w:right="720"/></w:sectPr>
 </w:body></w:document>`),
  })
  const [items] = await render(page, doc)
  const lines = textLines(items)
  assert.deepEqual(lines.map(selected), [letters, letters, letters, letters, 'ήίΰϊϋόύώς', 'ЖЯ'])
  const widths = lines.map((line) => (line.at(-1).x + line.at(-1).width - line[0].x) * 0.75)
  for (const [i, expected] of [70.92, 71.16, 73.2, 73.56, 52.2, 16.2].entries())
    assert.ok(Math.abs(widths[i] - expected) < 0.3)
})

test('Word retains initial tonos and kerns accented Cambria in both Greek slots', async (t) => {
  const page = await openPage(t)
  const text = 'ΆΈΉΊΌΎΏΐΪΫάέ'
  const p = (face, hint, content = text) => `<w:p>
  <w:r><w:rPr><w:rFonts w:ascii="${face}" w:hAnsi="${face}" w:eastAsia="${face}" w:hint="${hint}"/>
   <w:sz w:val="24"/><w:lang w:val="en-US" w:eastAsia="zh-CN"/></w:rPr>
  <w:t>${content}</w:t></w:r></w:p>`
  for (const modern of [false, true]) {
    const doc = zipSync({
      'word/_rels/document.xml.rels': relationships('settings'),
      'word/settings.xml': strToU8(`<w:settings xmlns:w="${ns}">
  <w:characterSpacingControl w:val="doNotCompress"/><w:compat><w:useFELayout/>
  ${modern ? '<w:compatSetting w:name="compatibilityMode" w:uri="http://schemas.microsoft.com/office/word" w:val="15"/>' : ''}
  </w:compat></w:settings>`),
      'word/document.xml': strToU8(`<w:document xmlns:w="${ns}"><w:body>
   ${p('SimSun', 'default')}${p('SimSun', 'eastAsia')}${p('Cambria', 'default')}${p('Cambria', 'default', 'ΑΤΛΤΡΑΤΟΤΑΓΑ')}
  <w:sectPr><w:pgSz w:w="4740" w:h="15840"/><w:pgMar w:left="720" w:right="720"/></w:sectPr>
 </w:body></w:document>`),
    })
    const [items] = await render(page, doc)
    const lines = textLines(items)
    assert.deepEqual(lines.map(selected), [text, text, text, 'ΑΤΛΤΡΑΤΟΤΑΓΑ'])
    // The classic East Asian fallback skips the high ANSI pair in Ϋά.
    const expected = modern ? [83.16, 83.16, 83.16, 80.52] : [84, 85.08, 84, 80.52]
    for (const [i, line] of lines.entries()) {
      const width = (line.at(-1).x + line.at(-1).width - line[0].x) * 0.75
      assert.ok(Math.abs(width - expected[i]) < 0.2, `Greek line ${i} measured ${width} pt`)
    }
  }
})

test('Word shares a bearing between adjacent full-width curly quotes by language', async (t) => {
  const page = await openPage(t)
  const text = '“ΑΒ”“ΓΔ”'
  const p = (
    face,
    lang,
    disabled = false,
    content = text,
    narrow = false,
  ) => `<w:p>${narrow ? '<w:pPr><w:ind w:right="2220"/></w:pPr>' : ''}<w:r><w:rPr>
  <w:rFonts w:ascii="${face}" w:hAnsi="${face}" w:eastAsia="${face}" w:hint="eastAsia"/>
   <w:sz w:val="24"/><w:lang w:val="en-US" w:eastAsia="${lang}"/>
   ${disabled ? '<w:kern w:val="0"/>' : ''}</w:rPr><w:t>${content}</w:t></w:r></w:p>`
  const doc = zipSync({
    'word/_rels/document.xml.rels': relationships('settings'),
    'word/settings.xml': strToU8(`<w:settings xmlns:w="${ns}">
  <w:characterSpacingControl w:val="doNotCompress"/><w:compat><w:useFELayout/></w:compat>
 </w:settings>`),
    'word/document.xml': strToU8(`<w:document xmlns:w="${ns}"><w:body>
   ${p('SimSun', 'zh-CN')}${p('SimSun', 'zh-TW')}${p('SimSun', 'ja-JP')}
   ${p('MS Gothic', 'ja-JP')}${p('MS Gothic', 'ja-JP', true)}${p('Yu Mincho', 'ja-JP')}
   ${p('MS Gothic', 'ja-JP', false, 'ςάέ')}${p('Yu Mincho', 'ja-JP', false, 'ςάέ')}${p('MS PGothic', 'ja-JP', false, 'ςάέ')}
  ${p('MS Gothic', 'ja-JP', false, '‘’‘’“”‘’“”‘’‘’“”', true)}
  <w:sectPr><w:pgSz w:w="4740" w:h="15840"/><w:pgMar w:left="720" w:right="720"/></w:sectPr>
 </w:body></w:document>`),
  })
  const [items] = await render(page, doc)
  const lines = textLines(items)
  assert.deepEqual(lines.map(selected), [
    ...Array(6).fill(text),
    'ςάέ',
    'ςάέ',
    'ςάέ',
    '‘’‘’“”',
    '‘’“”‘’',
    '‘’“”',
  ])
  const widths = lines.map((line) => (line.at(-1).x + line.at(-1).width - line[0].x) * 0.75)
  for (const [i, expected] of [90, 96, 90, 90, 96, 68.88, 18, 36, 17.28, 54, 54, 42].entries())
    assert.ok(Math.abs(widths[i] - expected) < 0.3, `Quote line ${i} measured ${widths[i]} pt`)
})

test('Word lays out bidirectional runs across style changes in logical reading order', async (t) => {
  const page = await openPage(t)
  const r = (text, rtl = true) => `<w:r><w:rPr>
 <w:rFonts w:ascii="Arial" w:hAnsi="Arial" w:cs="Arial"/>
 <w:sz w:val="24"/><w:szCs w:val="24"/>${rtl ? '<w:rtl/>' : ''}
 </w:rPr><w:t xml:space="preserve">${text}</w:t></w:r>`
  const p = (content, jc = '', bidi = true) => `<w:p><w:pPr>${bidi ? '<w:bidi/>' : ''}
 <w:ind w:start="480" w:end="160" w:firstLine="220"/>
 ${jc ? '<w:jc w:val="' + jc + '"/>' : ''}</w:pPr>${content}</w:p>`
  const arabic = r('مرحبا بالعالم')
  const mixed = r('שלום ') + r('Test ', false) + r('42', false) + r(' עולם')
  const split = r('שלום') + r(' (') + r('ID') + r('-') + r('42') + r(') ') + r('עולם')
  const percent = (left, right, dir) =>
    [left, ' 12', '.', '34% ', right].map((text) => r(text, dir)).join('')
  const doc = zipSync({
    'word/document.xml': strToU8(`<w:document xmlns:w="${ns}"><w:body>
 ${p(arabic)}${p(arabic, 'end')}${p(arabic, 'center')}
 ${p(mixed)}${p(mixed, '', false)}${p(split)}${p(r('(לימוד) 7.25%'))}
 ${p(percent('שלום', 'עולם', true))}${p(percent('مرحبا', 'بالعالم', true))}
 ${p(percent('مرحبا', 'بالعالم', false))}
 <w:sectPr><w:pgSz w:w="5840" w:h="15840"/><w:pgMar w:left="720" w:right="720"/></w:sectPr>
 </w:body></w:document>`),
  })
  const { items, compact, ink } = await render(page, doc, async (file) => {
    const canvas = document.createElement('canvas')
    const c = canvas.getContext('2d')
    const compact = await file.renderPage(0, canvas, { compact: true })
    const ink = []
    c.fillText = (s) => ink.push([s, c.direction, c.textAlign])
    return { items: await file.renderPage(0, canvas), compact, ink }
  })
  assert.deepEqual(items, compact)
  const lines = textLines(items)
  assert.deepEqual(lines.map(selected), [
    ...Array(3).fill('مرحبا بالعالم'),
    'שלום Test 42 עולם',
    'שלום Test 42 עולם',
    'שלום (ID-42) עולם',
    '(לימוד) 7.25%',
    'שלום 12.34% עולם',
    'مرحبا 12.34% بالعالم',
    'مرحبا 12.34% بالعالم',
  ])
  const [[start], [end], [center], rtl, ltr, styled] = lines
  // The 220 pt text area has a 35 pt start indent on the first line
  // and an 8 pt end indent. The right edge is at 256 pt on the page.
  assert.equal(Math.round((start.x + start.width) * 0.75), 221)
  assert.equal(Math.round(end.x * 0.75), 44)
  assert.equal(Math.round((2 * center.x + center.width) * 0.75), 265)
  const visual = (line) => selected(line.toSorted((a, b) => a.x - b.x))
  assert.equal(visual(rtl), ' עולםTest 42שלום ')
  assert.equal(visual(ltr), 'שלום Test 42 עולם')
  assert.equal(visual(styled), 'עולם) ID-42 (שלום')
  const numbers = lines.slice(7).map((line) => visual(line).replaceAll(/[^0-9.%]/g, ''))
  assert.deepEqual(numbers, ['12.34%', '%12.34', '%12.34'])
  assert.ok(
    ink.some(([s, dir, align]) => s === '(לימוד) 7.25%' && dir === 'rtl' && align === 'left'),
  )
  assert.ok(ink.some(([s, dir]) => s.includes('Test') && dir === 'ltr'))
})

test('Word keeps Cambria Cyrillic advances and quotation pairs in each cut', async (t) => {
  const page = await openPage(t)
  const text = '“ЖЯ” ‘БЩ’“А”'
  const p = (cut) => `<w:p><w:r><w:rPr>
  <w:rFonts w:ascii="Cambria" w:hAnsi="Cambria" w:eastAsia="Cambria" w:hint="default"/>
  ${cut}<w:kern w:val="2"/><w:sz w:val="24"/><w:lang w:val="en-US" w:eastAsia="zh-CN"/>
 </w:rPr><w:t>${text}</w:t></w:r></w:p>`
  const doc = zipSync({
    'word/_rels/document.xml.rels': relationships('settings'),
    'word/settings.xml': strToU8(`<w:settings xmlns:w="${ns}">
   <w:characterSpacingControl w:val="doNotCompress"/><w:compat><w:useFELayout/>
   <w:compatSetting w:name="compatibilityMode" w:uri="http://schemas.microsoft.com/office/word" w:val="15"/>
   </w:compat></w:settings>`),
    'word/document.xml': strToU8(`<w:document xmlns:w="${ns}"><w:body>
   ${p('')}${p('<w:i/>')}${p('<w:b/>')}${p('<w:b/><w:i/>')}
   <w:sectPr><w:pgSz w:w="5840" w:h="15840"/><w:pgMar w:left="720" w:right="720"/></w:sectPr>
  </w:body></w:document>`),
  })
  const [items] = await render(page, doc)
  const lines = textLines(items)
  assert.deepEqual(lines.map(selected), Array(4).fill(text))
  const expected = [67.92, 66.24, 72.24, 70.2]
  for (const [i, line] of lines.entries()) {
    const width = (line.at(-1).x + line.at(-1).width - line[0].x) * 0.75
    assert.ok(Math.abs(width - expected[i]) < 0.2, `Cyrillic line ${i} measured ${width} pt`)
  }
})

test('Word tightens interword spaces on a justified right-to-left line', async (t) => {
  const page = await openPage(t)
  const prefix = 'יום חדש בעיר ליד הים הכחול'
  const p = (text, align, rtl = true) => `<w:p><w:pPr><w:bidi/><w:jc w:val="${align}"/></w:pPr>
   <w:r><w:rPr><w:rFonts w:ascii="Arial" w:hAnsi="Arial" w:cs="Arial"/>
   <w:sz w:val="24"/><w:szCs w:val="24"/>${rtl ? '<w:rtl/>' : ''}</w:rPr>
   <w:t>${text}</w:t></w:r></w:p>`
  const doc = (body, width) =>
    zipSync({
      'word/_rels/document.xml.rels': relationships('settings'),
      'word/settings.xml': strToU8(`<w:settings xmlns:w="${ns}"><w:compat>
    <w:compatSetting w:name="compatibilityMode" w:uri="http://schemas.microsoft.com/office/word" w:val="15"/>
    </w:compat></w:settings>`),
      'word/document.xml': strToU8(`<w:document xmlns:w="${ns}"><w:body>${body}
    <w:sectPr><w:pgSz w:w="${width + 1440}" w:h="15840"/>
    <w:pgMar w:left="720" w:right="720"/></w:sectPr></w:body></w:document>`),
    })
  // Allow two points less than the natural width in the current face.
  const [[measure]] = await render(page, doc(p(prefix, 'left'), 9000))
  const width = Math.round(measure.width * 15) - 40
  const text = prefix + ' היום'
  const [items] = await render(
    page,
    doc(p(text, 'both') + p(text, 'left') + p(text, 'both', false), width),
  )
  const lines = textLines(items)
  assert.deepEqual(lines.map(selected), [
    prefix + ' ',
    'היום',
    'יום חדש בעיר ליד הים ',
    'הכחול היום',
    'יום חדש בעיר ליד הים ',
    'הכחול היום',
  ])
  const first = lines[0]
  assert.ok(first[0].x > first.at(-1).x)
  assert.ok(Math.abs(first[0].x + first[0].width - 48 - width / 15) < 0.05)
})

test('Word underlines RTL words at their visual positions and joined widths', async (t) => {
  const page = await openPage(t)
  const p = (...parts) =>
    `<w:p><w:pPr><w:bidi/></w:pPr>${parts
      .map(
        (text, i) => `<w:r><w:rPr>
    <w:rFonts w:cs="Arial"/><w:rtl/><w:szCs w:val="24"/>
    <w:color w:val="${i ? '106020' : '602010'}"/><w:u w:val="words" w:color="993399"/>
    </w:rPr><w:t>${text}</w:t></w:r>`,
      )
      .join('')}</w:p>`
  const doc = zipSync({
    'word/document.xml': strToU8(`<w:document xmlns:w="${ns}"><w:body>
    ${p('ים אחרונים')}${p('م', 'رحبا')}
    </w:body></w:document>`),
  })
  const { items, rules } = await render(page, doc, async (file) => {
    const canvas = document.createElement('canvas')
    const c = canvas.getContext('2d')
    const rules = []
    let start
    c.moveTo = (x) => {
      start = x
    }
    c.lineTo = (x) => {
      if (c.strokeStyle === '#993399') rules.push([start, x])
    }
    return { items: await file.renderPage(0, canvas), rules }
  })
  const [[words], [first]] = textLines(items)
  assert.equal(rules.length, 4)
  const [left, right] = rules.slice(0, 2).toSorted((a, b) => a[0] - b[0])
  assert.ok(left[1] - left[0] > right[1] - right[0])
  assert.ok(Math.abs(left[0] - words.x) < 0.05 && Math.abs(right[1] - words.x - words.width) < 0.05)
  assert.ok(
    rules
      .slice(2)
      .some(([a, b]) => Math.abs(a - first.x) < 0.05 && Math.abs(b - a - first.width) < 0.05),
  )
})

test('Word keeps contextual Arabic forms across color changes', async (t) => {
  const page = await openPage(t)
  const p = (...parts) =>
    `<w:p><w:pPr><w:bidi/></w:pPr>${parts
      .map(
        (text, index) => `<w:r><w:rPr>
 <w:rFonts w:ascii="Arial" w:hAnsi="Arial" w:cs="Arial"/><w:rtl/><w:szCs w:val="24"/>
 <w:color w:val="${index ? '325A13' : '421045'}"/></w:rPr><w:t>${text}</w:t></w:r>`,
      )
      .join('')}</w:p>`
  const doc = zipSync({
    'word/document.xml': strToU8(`<w:document xmlns:w="${ns}"><w:body>
 ${p('مرحبا')}${p('م', 'رحبا')}${p('مر', 'حبا')}${p('ل', 'ا')}${p('م\u200c', 'رحبا')}
 </w:body></w:document>`),
  })
  const { items, ink } = await render(page, doc, async (file) => {
    const canvas = document.createElement('canvas')
    const ink = []
    canvas.getContext('2d').fillText = (s) => ink.push(s)
    return { items: await file.renderPage(0, canvas), ink }
  })
  const lines = textLines(items)
  assert.deepEqual(lines.map(selected), ['مرحبا', 'مرحبا', 'مرحبا', 'لا', 'م\u200cرحبا'])
  const [[whole], joined] = lines
  assert.ok(joined[0].x > joined[1].x)
  assert.ok(Math.abs(joined[1].x - whole.x) < 0.1)
  assert.deepEqual(ink, ['مرحبا', 'م\u200d', '\u200dرحبا', 'مر', 'حبا', 'لا', 'م\u200c', 'رحبا'])
})

test('Word keeps Arial advances for Hebrew and Arabic when the host substitutes the face', async (t) => {
  const page = await openPage(t)
  // Regular and bold design advances at 12 pt.
  const cases = [
    ['שלום עולם', 49.412, 51.551],
    ['مرحبا بالعالم', 48.158, 49.014],
  ]
  const body = cases
    .flatMap(([text]) =>
      ['', '<w:b/><w:bCs/>'].map(
        (weight) => `<w:p><w:pPr><w:bidi/></w:pPr><w:r><w:rPr>
     <w:rFonts w:ascii="Arial" w:hAnsi="Arial" w:cs="Arial"/><w:rtl/>${weight}
     <w:sz w:val="24"/><w:szCs w:val="24"/></w:rPr>
     <w:t>${text}</w:t></w:r></w:p>`,
      ),
    )
    .join('')
  const doc = zipSync({
    'word/document.xml': strToU8(`<w:document xmlns:w="${ns}"><w:body>${body}
    <w:sectPr><w:pgSz w:w="5840" w:h="15840"/><w:pgMar w:left="720" w:right="720"/></w:sectPr>
   </w:body></w:document>`),
  })
  const [items] = await render(page, doc)
  assert.deepEqual(
    items.map((item) => item.text),
    cases.flatMap(([text]) => [text, text]),
  )
  for (const [i, item] of items.entries()) {
    const expected = cases[Math.floor(i / 2)][1 + (i % 2)]
    assert.ok(Math.abs(item.width * 0.75 - expected) < 0.2)
    assert.ok(Math.abs((item.x + item.width) * 0.75 - 256) < 0.05)
  }
})

test('Word uses independent complex-script size and emphasis for run text and indents', async (t) => {
  const page = await openPage(t)
  const p = (properties, size = '<w:szCs w:val="28"/>') => `<w:p>
   <w:pPr><w:bidi/><w:ind w:firstLineChars="100"/></w:pPr>
   <w:r><w:rPr><w:rFonts w:ascii="Arial" w:hAnsi="Arial" w:cs="Arial"/>
   <w:sz w:val="18"/>${size}${properties}</w:rPr><w:t>שלום עולם</w:t></w:r></w:p>`
  const doc = zipSync({
    'word/document.xml': strToU8(`<w:document xmlns:w="${ns}"><w:body>
    ${p('<w:rtl/><w:b/>')}${p('<w:cs/><w:bCs/>')}${p('<w:b/><w:bCs w:val="0"/>')}
    ${p('<w:rtl/><w:b/>', '')}
    <w:sectPr><w:pgSz w:w="5840" w:h="15840"/><w:pgMar w:left="720" w:right="720"/></w:sectPr>
   </w:body></w:document>`),
  })
  const [items] = await render(page, doc)
  assert.deepEqual(
    items.map((item) => item.text),
    Array(4).fill('שלום עולם'),
  )
  // The first-line indent is one em of the first run.
  for (const [i, item] of items.entries()) {
    const size = [14, 14, 9, 12][i]
    const width = (([1, 2].includes(i) ? 51.551 : 49.412) * size) / 12
    assert.ok(Math.abs(item.width * 0.75 - width) < 0.2)
    assert.ok(Math.abs((item.x + item.width) * 0.75 + size - 256) < 0.05)
  }
})

test('Word selects Arabic italic fallback by run direction and keeps the original space', async (t) => {
  const page = await openPage(t)
  const arabic = 'مرحبا بالعالم'
  const p = (props, text = arabic, cs = 'Arial') => `<w:p><w:pPr><w:bidi/></w:pPr><w:r><w:rPr>
   <w:rFonts w:ascii="Arial" w:hAnsi="Arial" w:cs="${cs}"/>
   <w:i/><w:iCs/><w:sz w:val="24"/><w:szCs w:val="24"/>${props}
   </w:rPr><w:t>${text}</w:t></w:r></w:p>`
  const doc = zipSync({
    'word/document.xml': strToU8(`<w:document xmlns:w="${ns}"><w:body>
    ${p('<w:rtl/><w:cs/>')}${p('<w:bCs/><w:rtl/>')}${p('<w:rtl/><w:lang w:bidi="he-IL"/>')}
    ${p('<w:cs/>')}${p('')}${p('<w:bCs/><w:cs/>')}
    ${p('<w:cs/>', 'שלום עולם')}${p('<w:rtl/>', arabic, 'Tahoma')}
   </w:body></w:document>`),
  })
  const [items] = await render(page, doc)
  const lines = textLines(items)
  assert.deepEqual(lines.map(selected), [...Array(6).fill(arabic), 'שלום עולם', arabic])
  // A Hebrew language keeps Arial Italic and links Arabic to Tahoma,
  // as do runs without explicit RTL.
  // Only the explicit Tahoma face on the last line also supplies the space.
  const expected = [48.16, 49.01, 61.37, 61.37, 61.37, 70.72, 49.41, 61.78]
  for (const [i, line] of lines.entries()) {
    const width = line.reduce((sum, item) => sum + item.width, 0) * 0.75
    assert.ok(Math.abs(width - expected[i]) < 0.15, `Line ${i} measured ${width} pt`)
  }
})

test('Word keeps the upright widths of mixed RTL text in Segoe UI Semibold', async (t) => {
  const page = await openPage(t)
  const text = 'مرحبا AVA 99'
  const doc = zipSync({
    'word/_rels/document.xml.rels': relationships('settings'),
    'word/settings.xml': strToU8(`<w:settings xmlns:w="${ns}"><w:compat>
      <w:compatSetting w:name="compatibilityMode" w:uri="http://schemas.microsoft.com/office/word" w:val="15"/>
    </w:compat></w:settings>`),
    'word/document.xml': strToU8(
      `<w:document xmlns:w="${ns}"><w:body>${['', '<w:iCs/>']
        .map(
          (style) => `<w:p><w:pPr><w:bidi/></w:pPr><w:r><w:rPr>
     <w:rFonts w:cs="Segoe UI Semibold"/><w:szCs w:val="24"/><w:rtl/>${style}
    </w:rPr><w:t>${text}</w:t></w:r></w:p>`,
        )
        .join('')}</w:body></w:document>`,
    ),
  })
  const [items] = await render(page, doc)
  const lines = textLines(items)
  assert.deepEqual(lines.map(selected), [text, text])
  for (const line of lines) {
    const width = line.reduce((sum, item) => sum + item.width, 0) * 0.75
    assert.ok(Math.abs(width - 68.531) < 0.15)
  }
})

test('Word preserves Arabic space kerning across a color change', async (t) => {
  const page = await openPage(t)
  const p = (...words) =>
    `<w:p><w:pPr><w:bidi/></w:pPr>${words
      .map(
        (s, i) => `<w:r><w:rPr>
   <w:rFonts w:ascii="Calibri" w:hAnsi="Calibri" w:cs="Calibri"/><w:rtl/>
   <w:szCs w:val="24"/><w:bCs/><w:iCs/><w:color w:val="${i ? '335566' : '000000'}"/>
   </w:rPr><w:t xml:space="preserve">${s}</w:t></w:r>`,
      )
      .join('')}</w:p>`
  const text = 'مرحبا بالعالم'
  const doc = zipSync({
    'word/document.xml': strToU8(`<w:document xmlns:w="${ns}"><w:body>
   ${p(text)}${p('مرحبا', ' بالعالم')}${p('مرحبا', ' ', 'بالعالم')}
  </w:body></w:document>`),
  })
  const [items] = await render(page, doc)
  const lines = textLines(items)
  assert.deepEqual(lines.map(selected), [text, text, text])
  const widths = lines.map((line) => line.reduce((sum, item) => sum + item.width, 0))
  // The bold Arabic cut includes positional pairs and a kerned space.
  assert.ok(Math.abs(widths[0] * 0.75 - 51.973) < 0.15)
  for (const width of widths.slice(1)) assert.ok(Math.abs(width - widths[0]) < 0.05)
})

test('Word distributes letters across run boundaries after automatic script spacing', async (t) => {
  const page = await openPage(t)
  const text = '山川12海34木56林'
  const paragraph = (parts, align = 'distribute') => `<w:p><w:pPr><w:jc w:val="${align}"/></w:pPr>
 ${parts
   .map(
     (part, i) => `<w:r><w:rPr>
  <w:rFonts w:ascii="MS Gothic" w:eastAsia="MS Gothic"/><w:color w:val="${i % 2 ? '001177' : '000000'}"/>
  <w:sz w:val="24"/><w:lang w:eastAsia="ja-JP"/>
 </w:rPr><w:t xml:space="preserve">${part}</w:t></w:r>`,
   )
   .join('')}</w:p>`
  const doc = zipSync({
    ...compressed,
    'word/document.xml': strToU8(`<w:document xmlns:w="${ns}"><w:body>
   ${paragraph([text])}${paragraph(['山川1', '2海34', '木56林'])}
   ${paragraph(['ABCD.'])}${paragraph(['ABCD.'], 'both')}
   ${paragraph(['A\u0301BC'])}
   ${paragraph(['AB CD'])}${paragraph(['A'])}
   <w:sectPr><w:pgSz w:w="4700" w:h="15840"/><w:pgMar w:left="720" w:right="720"/></w:sectPr>
  </w:body></w:document>`),
  })
  const [items] = await render(page, doc)
  const lines = textLines(items)
  assert.deepEqual(lines.map(selected), [text, text, 'ABCD.', 'ABCD.', 'A\u0301BC', 'AB CD', 'A'])
  const origins = (line) => line.map(({ x }) => Math.round((x - line[0].x) * 75) / 100)
  // The six automatic spaces grow to 6 pt, leaving 31 pt for ten gaps.
  for (const line of lines.slice(0, 2))
    assert.deepEqual(
      origins(line),
      [0, 15.1, 36.2, 45.3, 60.4, 81.5, 90.6, 105.7, 126.8, 135.9, 151],
    )
  assert.deepEqual(origins(lines[2]), [0, 39.25, 78.5, 117.75, 157])
  assert.ok(
    Math.abs((lines[3].at(-1).x + lines[3].at(-1).width - lines[3][0].x) * 0.75 - 30) < 0.05,
  )
  assert.deepEqual(
    lines[4].map((item) => item.text),
    ['A\u0301', 'B', 'C'],
  )
  // A balanced half-cell space is already at its classic maximum.
  // The remaining room is shared by all four intervals.
  assert.deepEqual(origins(lines[5]), [0, 39.25, 78.5, 117.75, 157])
  assert.ok(Math.abs((lines[6][0].x - lines[0][0].x) * 0.75 - 78.5) < 0.05)
})

test('Word keeps Calibri and Aptos ligatures together in distributed text', async (t) => {
  const page = await openPage(t)
  const row = (
    text,
    mode = 'standard',
    face = 'Calibri',
    kern = 2,
  ) => `<w:p><w:pPr><w:jc w:val="distribute"/></w:pPr>
    <w:r><w:rPr><w:rFonts w:ascii="${face}" w:hAnsi="${face}"/>
    <w:sz w:val="24"/><w:kern w:val="${kern}"/><w14:ligatures w14:val="${mode}"/>
    </w:rPr><w:t>${text}</w:t></w:r></w:p>`
  const file = zipSync({
    'word/_rels/document.xml.rels': relationships('settings'),
    'word/settings.xml': strToU8(`<w:settings xmlns:w="${ns}"><w:compat>
    <w:useFELayout/><w:balanceSingleByteDoubleByteWidth/>
    <w:compatSetting w:name="compatibilityMode" w:uri="http://schemas.microsoft.com/office/word" w:val="15"/>
    </w:compat></w:settings>`),
    'word/document.xml':
      strToU8(`<w:document xmlns:w="${ns}" xmlns:w14="http://schemas.microsoft.com/office/word/2010/wordml">
    <w:body>${row('office.')}${row('fi')}${row('fi', 'none')}${row('fftf')}${row('tti')}
    ${row('fi\u0301')}${row('A\u0301fi', 'standard', 'Aptos', 0)}${row('fi\u0301fi', 'standard', 'Aptos', 0)}
    <w:sectPr><w:pgSz w:w="4700" w:h="15840"/><w:pgMar w:left="720" w:right="720"/></w:sectPr>
    </w:body></w:document>`),
  })
  const [items] = await render(page, file, renderPages, { bundledFonts: false })
  const rows = textLines(items)
  assert.deepEqual(
    rows.map((line) => line.map((item) => item.text)),
    [
      ['o', 'ffi', 'c', 'e', '.'],
      ['fi'],
      ['f', 'i'],
      ['fft', 'f'],
      ['tti'],
      ['fi\u0301'],
      ['A\u0301', 'fi'],
      ['f', 'i\u0301', 'fi'],
    ],
  )
  // A single cluster occupies the center of the 163 pt text area.
  assert.ok(Math.abs(rows[1][0].x * 0.75 - 114.3) < 0.1)
  assert.ok(Math.abs(rows[5][0].x - rows[1][0].x) < 0.1)
})

test('Word distributes shaped Latin clusters without splitting ligatures or accents', async (t) => {
  const page = await openPage(t)
  // Simulate an installed cut with three standard ligatures and a
  // kerned ft pair. Its widths are independent of local font versions.
  await page.evaluate(() => {
    const proto = CanvasRenderingContext2D.prototype
    const measure = proto.measureText
    proto.measureText = function (text) {
      const result = measure.call(this, text)
      // Give only the simulated face consistent widths for availability probes too.
      if (!this.font.includes('Folio Test')) return result
      const letters = text.replaceAll('\u0301', '')
      const em = Number(/([\d.]+)px/.exec(this.font)[1])
      let units = letters.length / 2
      if (this.textRendering !== 'optimizeSpeed') {
        for (const [part] of text.matchAll(/ffi|ff|fi/g)) units -= (part.length - 1) / 8
      }
      if (this.fontKerning === 'normal' && text.includes('ft')) units -= 1 / 8
      Object.defineProperty(result, 'width', { value: units * em })
      return result
    }
  })
  const p = (text, mode = 'standard') => `<w:p><w:pPr><w:jc w:val="distribute"/></w:pPr>
   <w:r><w:rPr><w:rFonts w:ascii="Folio Test" w:hAnsi="Folio Test"/>
    <w:sz w:val="24"/><w:kern w:val="2"/><w14:ligatures w14:val="${mode}"/>
   </w:rPr><w:t>${text}</w:t></w:r></w:p>`
  const doc = zipSync({
    'word/_rels/document.xml.rels': relationships('settings'),
    'word/settings.xml': strToU8(`<w:settings xmlns:w="${ns}">
   <w:characterSpacingControl w:val="compressPunctuation"/>
   <w:compat><w:useFELayout/><w:balanceSingleByteDoubleByteWidth/>
    <w:compatSetting w:name="compatibilityMode" w:uri="http://schemas.microsoft.com/office/word" w:val="15"/>
   </w:compat></w:settings>`),
    'word/document.xml':
      strToU8(`<w:document xmlns:w="${ns}" xmlns:w14="http://schemas.microsoft.com/office/word/2010/wordml"><w:body>
    ${p('office.')}${p('fi')}${p('fi', 'none')}${p('ft')}${p('A\u0301fi')}${p('A\u0301')}${p('ffl')}
    <w:sectPr><w:pgSz w:w="4700" w:h="15840"/><w:pgMar w:left="720" w:right="720"/></w:sectPr>
  </w:body></w:document>`),
  })
  const [items] = await render(page, doc)
  const rows = textLines(items)
  assert.deepEqual(
    rows.map((line) => line.map((item) => item.text)),
    [
      ['o', 'ffi', 'c', 'e', '.'],
      ['fi'],
      ['f', 'i'],
      ['f', 't'],
      ['A\u0301', 'fi'],
      ['A\u0301'],
      ['ff', 'l'],
    ],
  )
  const pt = (item) => (item.x - rows[0][0].x) * 0.75
  assert.ok(Math.abs(pt(rows[0].at(-1)) - 157) < 0.05)
  assert.ok(Math.abs(pt(rows[1][0]) - 76.25) < 0.05)
  assert.ok(Math.abs(pt(rows[5][0]) - 78.5) < 0.05)
})

test('Word compresses a katakana middle dot only in Japanese text', async (t) => {
  const page = await openPage(t)
  const row = (lang) => `<w:p><w:pPr><w:jc w:val="both"/></w:pPr><w:r><w:rPr>
  <w:rFonts w:eastAsia="MS Gothic" w:hint="eastAsia"/><w:lang w:eastAsia="${lang}"/>
  <w:sz w:val="24"/></w:rPr><w:t>青岩水・南山月雲日天地日月</w:t></w:r></w:p>`
  const doc = zipSync({
    ...compressed,
    'word/document.xml': strToU8(`<w:document xmlns:w="${ns}"><w:body>
   ${row('zh-CN')}${row('zh-TW')}${row('ja-JP')}
   <w:sectPr><w:pgSz w:w="3500" w:h="15840"/><w:pgMar w:left="720" w:right="720"/></w:sectPr>
   </w:body></w:document>`),
  })
  const [items] = await render(page, doc)
  // Nine cells overrun the 103 pt column by 5 pt.
  assert.deepEqual(textLines(items).map(selected), [
    '青岩水・南山月雲',
    '日天地日月',
    '青岩水・南山月雲',
    '日天地日月',
    '青岩水・南山月雲日',
    '天地日月',
  ])
})

test('Word places compressed Chinese opening marks and centered stops', async (t) => {
  const page = await openPage(t)
  const run = (text, color = '000000', lang = 'zh-CN') => `<w:r><w:rPr>
  <w:rFonts w:eastAsia="SimSun" w:hint="eastAsia"/><w:lang w:eastAsia="${lang}"/>
  <w:sz w:val="24"/><w:color w:val="${color}"/></w:rPr><w:t>${text}</w:t></w:r>`
  const stop = (right, overflow = '') => `<w:p><w:pPr><w:jc w:val="both"/>
  <w:ind w:right="${right}"/>${overflow}</w:pPr>
  ${run('青岩「南山月雲日', '000000', 'zh-TW')}${run('。', '006688', 'zh-TW')}</w:p>`
  const doc = zipSync({
    'word/_rels/document.xml.rels': relationships('settings'),
    'word/settings.xml': strToU8(`<w:settings xmlns:w="${ns}">
    <w:characterSpacingControl w:val="compressPunctuation"/>
    <w:compat><w:useFELayout/>
     <w:compatSetting w:name="compatibilityMode" w:uri="http://schemas.microsoft.com/office/word" w:val="15"/>
    </w:compat></w:settings>`),
    'word/document.xml': strToU8(`<w:document xmlns:w="${ns}"><w:body>
   <w:p>${run('春「')}${run('「', '006688')}${run('山')}</w:p>
   <w:p><w:pPr><w:jc w:val="both"/><w:ind w:right="170"/></w:pPr>
   ${run('春夏、冬山')}${run('「', '006688')}${run('青空海」')}</w:p>
   ${stop(260)}${stop(360)}${stop(360, '<w:overflowPunct w:val="0"/>')}
   <w:sectPr><w:pgSz w:w="3840" w:h="15840"/><w:pgMar w:left="720" w:right="720"/></w:sectPr>
  </w:body></w:document>`),
  })
  const x = await render(page, doc, async (file) => {
    const canvas = document.createElement('canvas')
    Object.assign(canvas, file.pageSize(0))
    const context = canvas.getContext('2d')
    const x = []
    context.fillText = (_, left, y) => {
      if (context.fillStyle === '#006688')
        x.push(context.getTransform().transformPoint({ x: left, y }).x * 0.75)
    }
    await file.renderPage(0, canvas)
    return x
  })
  // One adjacent pair saves 6 pt. In the second line, the comma and
  // the bracket share an 8.5 pt cut equally.
  assert.equal(x.length, 5)
  assert.ok(Math.abs(x[0] - (36 + 24 - 6)) < 0.01)
  assert.ok(Math.abs(x[1] - (36 + 60 - 8.5)) < 0.01)
  // The centered stop has 3 pt of trailing space. At a 1 pt excess
  // the other 2 pt expand the line. At 6 pt the opening mark and the
  // stop share the cut. Disabling hanging spends the trailing 3 pt first.
  assert.ok(Math.abs(x[2] - (36 + 96 + 2)) < 0.01)
  assert.ok(Math.abs(x[3] - (36 + 96 - 6)) < 0.01)
  assert.ok(Math.abs(x[4] - (36 + 96 - 3)) < 0.01)
})

test('Word balances Chinese closing marks against interior bearings', async (t) => {
  const page = await openPage(t)
  const text = '春夏秋冬（山水田）花木，'
  const closing = '山《青山水、林田春夏秋》'
  const opening = '（山水田）'
  const plain = '春夏秋冬山水田花木林雨，'
  const inside = '<w:overflowPunct w:val="0"/>'
  const p = (
    lang,
    right,
    props = '',
    sample = text,
    kern = 0,
  ) => `<w:p><w:pPr><w:ind w:right="${right}"/>${props}</w:pPr>
    <w:r><w:rPr><w:rFonts w:eastAsia="SimSun"/><w:lang w:eastAsia="${lang}"/>
      <w:sz w:val="20"/><w:kern w:val="${kern}"/></w:rPr><w:t>${sample}</w:t></w:r></w:p>`
  const doc = zipSync({
    ...compressed,
    'word/document.xml': strToU8(`<w:document xmlns:w="${ns}"><w:body>
      ${p('zh-CN', 188)}${p('zh-TW', 88)}${p('zh-TW', 35)}${p('zh-CN', 188, '<w:overflowPunct w:val="0"/>')}
      ${p('zh-TW', 35, '', closing + opening, 2)}
      ${p('zh-TW', 55, '', plain)}
      ${p('zh-TW', 55, '', plain + '木林山木')}
      ${p('zh-TW', 88, '<w:jc w:val="left"/>')}
      ${p('zh-TW', 88, '<w:jc w:val="both"/>', text + '花木林雨')}
      ${p('zh-TW', 220, inside)}${p('zh-TW', 220, inside, text + '木林山木')}
      <w:sectPr><w:pgSz w:w="3840" w:h="15840"/><w:pgMar w:left="720" w:right="720"/></w:sectPr>
    </w:body></w:document>`),
  })
  const [items] = await render(page, doc)
  const lines = textLines(items)
  assert.deepEqual(lines.map(selected), [
    text,
    text,
    text,
    text,
    closing,
    opening,
    plain.slice(0, -2),
    '雨，',
    plain,
    '木林山木',
    text,
    text,
    '花木林雨',
    text,
    text.slice(0, -2),
    '木，木林山木',
  ])
  const point = (v) => v * 0.75
  const last = lines.map((l) => l.at(-1))
  const start = point(items[0].x)
  // A 9.4 pt excess tightens both brackets by 4.7 pt.
  assert.ok(Math.abs(point(lines[0].find((item) => item.text === '（').width) - 5.3) < 0.05)
  // The centered comma has just 2.5 pt of trailing space.
  assert.ok(Math.abs(point(lines[1].find((item) => item.text === '）').width) - 7.8) < 0.05)
  assert.ok(Math.abs(point(last[2].x) - start - 110.75) < 0.05)
  assert.ok(Math.abs(point(last[2].width) - 7.5) < 0.05)
  assert.ok(Math.abs(point(last[3].width) - 5) < 0.05)
  // The opening parenthesis moves to the next line. The closing
  // bracket keeps its position and loses its right bearing.
  assert.ok(Math.abs(point(last[4].x) - start - 110) < 0.05)
  assert.ok(Math.abs(point(last[4].width) - 5) < 0.05)
  // A paragraph-final centered comma wraps with the preceding
  // character. On a continuing line it can take the full 2.75 pt cut.
  assert.ok(Math.abs(point(last[8].x) - start - 110) < 0.05)
  assert.ok(Math.abs(point(last[8].width) - 7.25) < 0.05)
  // Explicit left and wrapped justification can both tighten the
  // brackets while keeping the terminal comma at full width.
  for (const i of [10, 11]) {
    for (const mark of ['（', '）']) {
      const bracket = lines[i].find((item) => item.text === mark)
      assert.ok(Math.abs(point(bracket.width) - 7.8) < 0.05)
    }
    assert.ok(Math.abs(point(last[i].x + last[i].width) - start - 115.6) < 0.05)
  }
  // With overflow disabled the paragraph end shares the 11 pt cut
  // across all three marks. On a continuing line the brackets alone
  // can absorb only 10 pt, so the comma wraps with the preceding letter.
  for (const mark of ['（', '）', '，']) {
    const cell = lines[13].find((item) => item.text === mark)
    assert.ok(Math.abs(point(cell.width) - 19 / 3) < 0.05)
  }
})

test('Word tightens the last intervals before a centered Chinese stop', async (t) => {
  const page = await openPage(t)
  const line = '山'.repeat(35) + '00山山，'
  const doc = zipSync({
    ...compressed,
    'word/document.xml': strToU8(`<w:document xmlns:w="${ns}"><w:body>
    <w:p><w:r><w:rPr><w:rFonts w:ascii="SimSun" w:hAnsi="SimSun" w:eastAsia="SimSun" w:hint="eastAsia"/>
     <w:lang w:eastAsia="zh-TW"/><w:sz w:val="20"/><w:kern w:val="0"/></w:rPr>
     <w:t>${line}木林山木</w:t></w:r></w:p>
    <w:sectPr><w:pgSz w:w="9252" w:h="15840"/><w:pgMar w:left="720" w:right="720"/></w:sectPr>
    </w:body></w:document>`),
  })
  const [items] = await render(page, doc)
  const lines = textLines(items)
  assert.deepEqual(lines.map(selected), [line, '木林山木'])
  // The two automatic gaps absorb 2.5 pt. The remaining 1.9 pt
  // tightens only the last sixteen intervals in printer dots.
  const digits = lines[0].find((item) => item.text.startsWith('0'))
  assert.ok(Math.abs((digits.x - items[0].x) * 0.75 - 349.8) < 0.12)
})

test('Word uses the document East Asian default for punctuation spacing', async (t) => {
  const page = await openPage(t)
  const quote = '“222漢漢”漢“222漢漢”'
  const stops = '，2222漢漢。漢，2222漢漢。'
  const p = (text, hint = true) => {
    const latin = hint ? 'Times New Roman' : 'SimSun'
    return `<w:p><w:pPr><w:jc w:val="both"/></w:pPr><w:r><w:rPr>
    <w:rFonts w:ascii="${latin}" w:hAnsi="${latin}" w:eastAsia="SimSun"${hint ? ' w:hint="eastAsia"' : ''}/>
    <w:lang w:eastAsia="zh-CN"/><w:sz w:val="21"/></w:rPr><w:t>${text}</w:t></w:r></w:p>`
  }
  const doc = zipSync({
    'word/_rels/document.xml.rels': relationships('settings', 'styles'),
    'word/settings.xml': strToU8(`<w:settings xmlns:w="${ns}">
      <w:characterSpacingControl w:val="compressPunctuation"/>
      <w:compat><w:balanceSingleByteDoubleByteWidth/></w:compat>
    </w:settings>`),
    'word/styles.xml': strToU8(`<w:styles xmlns:w="${ns}"><w:docDefaults><w:rPrDefault>
      <w:rPr><w:rFonts w:eastAsia="宋体"/></w:rPr>
    </w:rPrDefault></w:docDefaults></w:styles>`),
    'word/document.xml': strToU8(`<w:document xmlns:w="${ns}"><w:body>
      ${p(quote)}${p(stops)}${p(quote, false)}
      <w:sectPr><w:pgSz w:w="3925" w:h="15840"/><w:pgMar w:left="720" w:right="720"/></w:sectPr>
    </w:body></w:document>`),
  })
  const [items] = await render(page, doc)
  assert.deepEqual(textLines(items).map(selected), [
    quote,
    stops.slice(0, -2),
    '漢。',
    quote.slice(0, -2),
    '漢”',
  ])
})

test('Word uses the document default face before Asian punctuation spacing', async (t) => {
  const page = await openPage(t)
  const row = (text) => `<w:p><w:pPr><w:jc w:val="both"/></w:pPr><w:r><w:rPr>
   <w:rFonts w:ascii="SimSun" w:hAnsi="SimSun" w:eastAsia="SimSun" w:hint="eastAsia"/>
   <w:sz w:val="24"/><w:lang w:eastAsia="zh-CN"/></w:rPr><w:t>${text}天地日月</w:t></w:r></w:p>`
  for (const asian of [false, true]) {
    const doc = zipSync({
      'word/_rels/document.xml.rels': relationships('settings', 'styles'),
      'word/settings.xml': strToU8(`<w:settings xmlns:w="${ns}">
      <w:characterSpacingControl w:val="compressPunctuation"/>
      <w:compat><w:useFELayout/><w:compatSetting w:name="compatibilityMode"
       w:uri="http://schemas.microsoft.com/office/word" w:val="15"/></w:compat></w:settings>`),
      'word/styles.xml': strToU8(`<w:styles xmlns:w="${ns}"><w:docDefaults><w:rPrDefault><w:rPr>
      ${asian ? '<w:rFonts w:eastAsia="SimSun"/>' : ''}<w:sz w:val="24"/>
     </w:rPr></w:rPrDefault></w:docDefaults>
     <w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:rPr>
      <w:rFonts w:eastAsia="SimSun"/><w:kern w:val="2"/>
     </w:rPr></w:style></w:styles>`),
      'word/document.xml': strToU8(`<w:document xmlns:w="${ns}"><w:body>
      ${row('青岩水「（南山月雲')}${row('青岩水南山月雲日。')}${row('青岩水123南山月雲日')}
      <w:sectPr><w:pgSz w:w="3500" w:h="15840"/><w:pgMar w:left="720" w:right="720"/></w:sectPr>
     </w:body></w:document>`),
    })
    const [items] = await render(page, doc)
    const lines = textLines(items).map(selected)
    assert.deepEqual(
      lines,
      asian
        ? [
            '青岩水「（南山月雲',
            '天地日月',
            '青岩水南山月雲日。',
            '天地日月',
            '青岩水123南山月',
            '雲日天地日月',
          ]
        : [
            '青岩水「（南山月',
            '雲天地日月',
            '青岩水南山月雲',
            '日。天地日月',
            '青岩水123南山月雲',
            '日天地日月',
          ],
    )
  }
})

test('Word applies Western line breaks in classic and modern documents', async (t) => {
  const page = await openPage(t)
  const quote = '“222漢漢”漢“222漢漢”'
  const dash = '文字測量木—春秋山水田園三甲乙丙'
  const p = (
    text,
    language,
    right = 0,
  ) => `<w:p><w:pPr><w:jc w:val="both"/><w:ind w:right="${right}"/></w:pPr><w:r><w:rPr>
    <w:rFonts w:ascii="SimSun" w:hAnsi="SimSun" w:eastAsia="SimSun" w:hint="eastAsia"/>
    <w:lang w:eastAsia="${language}"/><w:sz w:val="20"/></w:rPr><w:t>${text}</w:t></w:r></w:p>`
  for (const mode of [11, 15]) {
    const doc = zipSync({
      'word/_rels/document.xml.rels': relationships('settings', 'styles'),
      'word/settings.xml': strToU8(`<w:settings xmlns:w="${ns}">
        <w:characterSpacingControl w:val="compressPunctuation"/>
        <w:compat><w:compatSetting w:name="compatibilityMode" w:uri="http://schemas.microsoft.com/office/word" w:val="${mode}"/></w:compat>
      </w:settings>`),
      'word/styles.xml': strToU8(`<w:styles xmlns:w="${ns}"><w:docDefaults><w:rPrDefault>
        <w:rPr><w:rFonts w:eastAsia="Arial"/></w:rPr>
      </w:rPrDefault></w:docDefaults></w:styles>`),
      'word/document.xml': strToU8(`<w:document xmlns:w="${ns}"><w:body>
        ${p(quote, 'zh-CN')}${p(dash, 'ja-JP', 27)}
        <w:sectPr><w:pgSz w:w="3807" w:h="15840"/><w:pgMar w:left="720" w:right="720"/></w:sectPr>
      </w:body></w:document>`),
    })
    const [items] = await render(page, doc)
    const cut = mode === 11 ? 6 : 11
    assert.deepEqual(textLines(items).map(selected), [
      quote.slice(0, -1),
      '”',
      dash.slice(0, cut),
      dash.slice(cut),
    ])
    // A full quote and three half-width digits occupy exactly 2.5 em.
    const han = items.find((item) => item.text.startsWith('漢'))
    assert.ok(Math.abs(han.x - items[0].x - (2.5 * 40) / 3) < 0.1)
  }
})

test('Word balances spaces beside hinted symbols and complete emoji', async (t) => {
  const page = await openPage(t)
  const row = (symbol, hint, chinese = false) => {
    const run = (text, active = false) => `<w:r><w:rPr>
    <w:rFonts w:ascii="Times New Roman" w:hAnsi="Times New Roman" w:eastAsia="${chinese ? 'SimSun' : 'MS PGothic'}" ${active ? 'w:hint="eastAsia"' : ''}/>
    <w:sz w:val="21"/><w:lang w:eastAsia="${chinese ? 'zh-CN' : 'ja-JP'}"/></w:rPr>
    <w:t xml:space="preserve">${text}</w:t></w:r>`
    return `<w:p>${run('green')}${run(' ')}${run(symbol, hint)}${run(' ')}${run('leaf')}</w:p>`
  }
  const doc = zipSync({
    ...compressed,
    'word/document.xml': strToU8(`<w:document xmlns:w="${ns}"><w:body>
    ${row('🙂', false)}${row('👩‍🔬', true)}${row('☀️', true)}${row('✅', false)}
    ${row('✅', true)}${row('𠮷', false)}${row('✅', true, true)}${row('🚀', true, true)}
   </w:body></w:document>`),
  })
  const [items] = await render(page, doc)
  assert.deepEqual(
    textLines(items).map((line) =>
      line.filter((item) => item.text === ' ').map((item) => item.width),
    ),
    [3.5, 3.5, 3.5, 3.5, 7, 7, 7, 3.5].map((w) => [w, w]),
  )
})

test('Word balances a classic Chinese space using the next run’s font slot', async (t) => {
  const page = await openPage(t)
  const run = (text, hint = false) => `<w:r><w:rPr>
    <w:rFonts w:ascii="Times New Roman" w:hAnsi="Times New Roman" w:eastAsia="SimSun" ${hint ? 'w:hint="eastAsia"' : ''}/>
    <w:sz w:val="21"/><w:lang w:eastAsia="zh-CN"/></w:rPr><w:t xml:space="preserve">${text}</w:t></w:r>`
  const line = (space, numeral) =>
    `<w:p>${run('A')}${run(' ', space)}${run('Ⅲ', numeral)}${run(' ')}${run('B')}</w:p>`
  const doc = zipSync({
    ...compressed,
    'word/document.xml': strToU8(`<w:document xmlns:w="${ns}"><w:body>
      ${line(false, true)}${line(true, false)}${line(true, true)}${line(false, false)}
    </w:body></w:document>`),
  })
  const [items] = await render(page, doc)
  assert.deepEqual(
    textLines(items).map((row) => row.filter(({ text }) => text === ' ').map(({ width }) => width)),
    [
      [7, 7],
      [3.5, 3.5],
      [7, 7],
      [3.5, 3.5],
    ],
  )
})

test('Word balances a space using the following quote’s font slot', async (t) => {
  const page = await openPage(t)
  const run = (text, hint = false) => `<w:r><w:rPr><w:rFonts w:ascii="Times New Roman"
    w:hAnsi="Times New Roman" w:eastAsia="MS PGothic" ${hint ? 'w:hint="eastAsia"' : ''}/>
    <w:sz w:val="21"/><w:lang w:eastAsia="ja-JP"/></w:rPr>
    <w:t xml:space="preserve">${text}</w:t></w:r>`
  const line = (space, quote) => `<w:p><w:pPr><w:jc w:val="both"/></w:pPr>
    ${run('green')}${run(' ', space)}${run('“', quote)}${run('leaf', true)}</w:p>`
  const doc = zipSync({
    'word/_rels/document.xml.rels': relationships('settings'),
    'word/settings.xml': strToU8(`<w:settings xmlns:w="${ns}">
      <w:characterSpacingControl w:val="compressPunctuation"/>
      <w:compat><w:balanceSingleByteDoubleByteWidth/><w:useFELayout/>
      <w:compatSetting w:name="compatibilityMode" w:uri="http://schemas.microsoft.com/office/word" w:val="15"/>
      </w:compat></w:settings>`),
    'word/document.xml': strToU8(`<w:document xmlns:w="${ns}"><w:body>
      ${line(false, true)}${line(true, true)}${line(true, false)}
      <w:p><w:pPr><w:jc w:val="both"/></w:pPr>
        ${run('one two fresh roses ')}${run('“', true)}${run('leaf word', true)}</w:p>
      <w:sectPr><w:pgSz w:w="3640" w:h="15840"/><w:pgMar w:left="720" w:right="720"/></w:sectPr>
    </w:body></w:document>`),
  })
  const [items] = await render(page, doc)
  const [plain, hinted, western, wrapped, last] = textLines(items)
  assert.deepEqual(
    [plain, hinted, western].map((line) => line.find((item) => item.text === ' ').width),
    [7, 7, 3.5],
  )
  assert.equal(selected(wrapped), 'one two fresh roses “leaf ')
  assert.equal(selected(last), 'word')
  // Only earlier interword spaces expand on the justified line.
  const [space, quote, word] = wrapped.slice(-3)
  assert.ok(Math.abs(quote.x - space.x - 7) < 0.01)
  assert.ok(Math.abs(word.x - quote.x - quote.width) < 0.01)
})

test('Word justifies split Western quotes and hangs a full Chinese closing mark', async (t) => {
  const page = await openPage(t)
  const parts = ['“', '222', '漢漢”漢“', '222', '漢漢”']
  const quote = parts.join('')
  const p = (hint, props = '') => `<w:p><w:pPr><w:jc w:val="both"/>${props}</w:pPr>
    ${parts
      .map(
        (text, i) => `<w:r><w:rPr>
      <w:rFonts w:ascii="SimSun" w:hAnsi="SimSun" w:eastAsia="SimSun"${hint ? ' w:hint="eastAsia"' : ''}/>
      <w:lang w:eastAsia="zh-TW"/><w:sz w:val="20"/>${i % 2 ? '<w:color w:val="3C71A9"/>' : ''}
    </w:rPr><w:t>${text}</w:t></w:r>`,
      )
      .join('')}</w:p>`
  for (const modern of [false, true]) {
    const doc = zipSync({
      'word/_rels/document.xml.rels': relationships('settings'),
      'word/settings.xml': strToU8(`<w:settings xmlns:w="${ns}">
        <w:characterSpacingControl w:val="compressPunctuation"/>
        <w:compat><w:balanceSingleByteDoubleByteWidth/><w:useFELayout/>
        ${modern ? '<w:compatSetting w:name="compatibilityMode" w:uri="http://schemas.microsoft.com/office/word" w:val="15"/>' : ''}
        </w:compat></w:settings>`),
      'word/document.xml': strToU8(`<w:document xmlns:w="${ns}"><w:body>
        ${p(false)}${modern ? p(true) + p(false, '<w:overflowPunct w:val="0"/>') : ''}
        <w:sectPr><w:pgSz w:w="3807" w:h="15840"/><w:pgMar w:left="720" w:right="720"/></w:sectPr>
      </w:body></w:document>`),
    })
    const [items] = await render(page, doc)
    const lines = textLines(items)
    const split = [quote.slice(0, -2), '漢”']
    assert.deepEqual(lines.map(selected), modern ? [quote, quote, ...split] : split)
    // A Western quote touches the next digit even across a color change.
    const origin = lines[0][0].x
    assert.ok(Math.abs(lines[0][1].x - origin - 40 / 3) < 0.1)
    if (modern) {
      // The final quote starts at the 118.35 pt margin in both slots.
      for (const line of lines.slice(0, 2)) {
        const tail = line.at(-1)
        assert.ok(Math.abs((tail.x + tail.width - origin) * 0.75 - 10 - 118.35) < 0.1)
      }
    }
  }
})

test('Word expands balanced spaces in a Western prefix on a justified Japanese line', async (t) => {
  const page = await openPage(t)
  const plain = 'Ａ' + '天'.repeat(62)
  const marks = '天'.repeat(15) + '、' + '地'.repeat(20) + '。' + '日'.repeat(20)
  const p = (
    align,
    text,
    right = 0,
  ) => `<w:p><w:pPr><w:jc w:val="${align}"/><w:ind w:right="${right}"/></w:pPr>
   <w:r><w:rPr><w:sz w:val="20"/></w:rPr><w:t>1</w:t></w:r>
   <w:r><w:t xml:space="preserve">  ${text}</w:t></w:r></w:p>`
  const doc = zipSync({
    'word/_rels/document.xml.rels': relationships('styles', 'settings'),
    'word/settings.xml': strToU8(`<w:settings xmlns:w="${ns}">
   <w:characterSpacingControl w:val="compressPunctuation"/>
   <w:compat><w:useFELayout/><w:balanceSingleByteDoubleByteWidth/>
     <w:compatSetting w:name="compatibilityMode" w:uri="http://schemas.microsoft.com/office/word" w:val="15"/>
   </w:compat></w:settings>`),
    'word/styles.xml': strToU8(`<w:styles xmlns:w="${ns}"><w:docDefaults><w:rPrDefault><w:rPr>
   <w:rFonts w:ascii="MS Mincho" w:hAnsi="MS Mincho" w:eastAsia="MS Mincho"/>
   <w:kern w:val="2"/><w:sz w:val="21"/><w:lang w:val="en-US" w:eastAsia="ja-JP"/>
   </w:rPr></w:rPrDefault></w:docDefaults></w:styles>`),
    'word/document.xml': strToU8(`<w:document xmlns:w="${ns}"><w:body>
   <w:tbl><w:tblPr><w:tblW w:w="10062" w:type="dxa"/>
    <w:tblCellMar><w:left w:w="108" w:type="dxa"/><w:right w:w="108" w:type="dxa"/></w:tblCellMar>
   </w:tblPr><w:tblGrid><w:gridCol w:w="10062"/></w:tblGrid>
   <w:tr><w:tc>${p('both', plain)}${p('left', plain)}${p('both', marks, 210)}</w:tc></w:tr></w:tbl>
   <w:sectPr><w:pgSz w:w="14000" w:h="15840"/><w:pgMar w:left="720" w:right="720"/></w:sectPr>
   </w:body></w:document>`),
  })
  const [items] = await render(page, doc)
  const [both, left] = items.filter((item) => item.text === '1')
  const [expanded, normal] = items.filter((item) => item.text.startsWith('Ａ'))
  // The two balanced spaces absorb the available 4.3 points.
  assert.ok(Math.abs((expanded.x - both.x) * 0.75 - 19.8) < 0.2)
  assert.ok(Math.abs((normal.x - left.x) * 0.75 - 15.5) < 0.2)
  // With two compressible punctuation marks Word still chooses
  // the shorter line when those spaces can stretch.
  assert.equal(selected(textLines(items).at(-1)), marks.slice(44))
})

test('Word counts a Western prefix when comparing breaks inside Japanese text', async (t) => {
  const page = await openPage(t)
  const plain = 'x'.repeat(21),
    spaced = 'Riding by a riverside'
  const tail = '日月。火水木金土春夏秋冬山、'
  const p = (text) => `<w:p><w:pPr><w:jc w:val="both"/></w:pPr>
    <w:r><w:t>${text}</w:t></w:r><w:r><w:t>${tail}川空</w:t></w:r></w:p>`
  const doc = zipSync({
    'word/_rels/document.xml.rels': relationships('styles', 'settings'),
    'word/settings.xml': strToU8(`<w:settings xmlns:w="${ns}">
    <w:characterSpacingControl w:val="compressPunctuation"/>
    <w:compat><w:useFELayout/><w:balanceSingleByteDoubleByteWidth/>
      <w:compatSetting w:name="compatibilityMode" w:uri="http://schemas.microsoft.com/office/word" w:val="15"/>
    </w:compat></w:settings>`),
    'word/styles.xml': strToU8(`<w:styles xmlns:w="${ns}"><w:docDefaults><w:rPrDefault><w:rPr>
    <w:rFonts w:ascii="MS Mincho" w:hAnsi="MS Mincho" w:eastAsia="MS Mincho"/>
    <w:sz w:val="16"/><w:lang w:val="en-US" w:eastAsia="ja-JP"/>
  </w:rPr></w:rPrDefault></w:docDefaults></w:styles>`),
    'word/document.xml': strToU8(`<w:document xmlns:w="${ns}"><w:body>
    <w:tbl><w:tblPr><w:tblW w:w="4232" w:type="dxa"/>
      <w:tblCellMar><w:left w:w="108" w:type="dxa"/><w:right w:w="108" w:type="dxa"/></w:tblCellMar>
    </w:tblPr><w:tblGrid><w:gridCol w:w="4232"/></w:tblGrid>
    <w:tr><w:tc>${p(spaced)}${p(plain)}</w:tc></w:tr></w:tbl>
    <w:sectPr><w:pgSz w:w="8000" w:h="12000"/><w:pgMar w:left="720" w:right="720"/></w:sectPr>
  </w:body></w:document>`),
  })
  const [items] = await render(page, doc)
  // Both prefixes have 21 half-width cells. Three stretchable spaces
  // let Word fill the shorter line without taking the next ideograph.
  assert.deepEqual(textLines(items).map(selected), [
    spaced + tail,
    '川空',
    plain + tail + '川',
    '空',
  ])
})

test('Word tightens a Western prefix to fit the first Japanese cell', async (t) => {
  const page = await openPage(t)
  const p = (
    width,
  ) => `<w:p><w:pPr><w:jc w:val="both"/><w:ind w:right="${(540 - width) * 20}"/></w:pPr>
    <w:r><w:t>one two fresh roses 東bird</w:t></w:r></w:p>`
  const doc = zipSync({
    'word/_rels/document.xml.rels': relationships('settings', 'styles'),
    'word/settings.xml': strToU8(`<w:settings xmlns:w="${ns}">
      <w:characterSpacingControl w:val="compressPunctuation"/>
      <w:compat><w:balanceSingleByteDoubleByteWidth/><w:useFELayout/>
      <w:compatSetting w:name="compatibilityMode" w:uri="http://schemas.microsoft.com/office/word" w:val="15"/>
      </w:compat></w:settings>`),
    'word/styles.xml': strToU8(`<w:styles xmlns:w="${ns}"><w:docDefaults><w:rPrDefault><w:rPr>
     <w:rFonts w:ascii="Times New Roman" w:eastAsia="MS PGothic"/><w:sz w:val="21"/>
     <w:lang w:val="en-US" w:eastAsia="ja-JP"/>
   </w:rPr></w:rPrDefault></w:docDefaults></w:styles>`),
    'word/document.xml': strToU8(`<w:document xmlns:w="${ns}"><w:body>
    ${p(93.75)}${p(94)}
    <w:p><w:pPr><w:jc w:val="distribute"/><w:ind w:right="800"/></w:pPr>
    <w:r><w:t>w. boat green stone rose “bloom flower” water cloud, dark birds other sun visit till won trees 東road summerhouse and the rain</w:t></w:r></w:p>
    <w:p><w:pPr><w:jc w:val="distribute"/><w:ind w:right="820"/></w:pPr>
    <w:r><w:t>${'w. boat green stone rose a bloom flower water cloud, dark birds other sun visit till won trees'.replace(/[ae]/g, '$&\u0301')} 東road summerhouse and the rain</w:t></w:r></w:p>
    <w:sectPr><w:pgSz w:w="12240" w:h="15840"/><w:pgMar w:left="720" w:right="720"/></w:sectPr>
   </w:body></w:document>`),
  })
  const [items] = await render(page, doc)
  const [first, second, distributed] = items.filter((item) => item.text === '東')
  assert.ok(Math.abs(first.x * 0.75 - 36) < 0.05)
  assert.ok(Math.abs(second.x * 0.75 - 119.64) < 0.25)
  assert.ok(Math.abs(distributed.x * 0.75 - 442.56) < 0.25)
  // Combining marks do not give the shorter line extra room to stretch.
  assert.equal(selected(textLines(items).at(-1)), 'the rain')
})

test('Word can tighten balanced script gaps in modern Chinese text', async (t) => {
  const page = await openPage(t)
  const text = '漢22漢漢漢漢漢22漢漢漢'
  const doc = zipSync({
    'word/_rels/document.xml.rels': relationships('settings'),
    'word/settings.xml': strToU8(`<w:settings xmlns:w="${ns}">
    <w:characterSpacingControl w:val="compressPunctuation"/><w:compat>
    <w:balanceSingleByteDoubleByteWidth/><w:useFELayout/>
    <w:compatSetting w:name="compatibilityMode" w:uri="http://schemas.microsoft.com/office/word" w:val="15"/>
    </w:compat></w:settings>`),
    'word/document.xml': strToU8(`<w:document xmlns:w="${ns}"><w:body>
    <w:p><w:pPr><w:jc w:val="both"/></w:pPr><w:r><w:rPr>
     <w:rFonts w:ascii="Times New Roman" w:hAnsi="Times New Roman" w:eastAsia="SimSun"/>
     <w:lang w:eastAsia="zh-CN"/><w:sz w:val="21"/></w:rPr><w:t>${text}</w:t></w:r></w:p>
    <w:sectPr><w:pgSz w:w="3925" w:h="15840"/><w:pgMar w:left="720" w:right="720"/></w:sectPr>
  </w:body></w:document>`),
  })
  const [items] = await render(page, doc)
  assert.deepEqual(textLines(items).map(selected), [text])
})

test('Word justifies Han text across a Western phrase with a space', async (t) => {
  const page = await openPage(t)
  const line = '山川田木林(AB CD)春夏秋冬'
  for (const [family, lang, compat] of [
    ['SimSun', 'zh-CN', '<w:useFELayout/>'],
    ['MS Gothic', 'ja-JP', '<w:useFELayout/>'],
    ['SimSun', 'zh-CN', ''],
    ['MS Gothic', 'ja-JP', ''],
  ]) {
    const doc = zipSync({
      'word/_rels/document.xml.rels': relationships('settings'),
      'word/settings.xml': strToU8(`<w:settings xmlns:w="${ns}">
      <w:characterSpacingControl w:val="doNotCompress"/><w:compat>${compat}</w:compat>
    </w:settings>`),
      'word/document.xml': strToU8(`<w:document xmlns:w="${ns}"><w:body>
      <w:p><w:pPr><w:jc w:val="both"/></w:pPr><w:r><w:rPr>
        <w:rFonts w:ascii="${family}" w:eastAsia="${family}" w:hint="eastAsia"/>
        <w:lang w:eastAsia="${lang}"/><w:sz w:val="24"/>
      </w:rPr><w:t>${line}天地</w:t></w:r></w:p>
      <w:sectPr><w:pgSz w:w="4640" w:h="15840"/><w:pgMar w:left="720" w:right="720"/></w:sectPr>
    </w:body></w:document>`),
    })
    const [items] = await render(page, doc)
    const lines = textLines(items)
    assert.deepEqual(lines.map(selected), [line, '天地'])
    const x = (text) =>
      (lines[0].find((item) => item.text.startsWith(text)).x - lines[0][0].x) * 0.75
    // The 150 pt line has 10 pt to share across the Han and word boundaries.
    assert.ok(Math.abs(x('(AB') - 65) < 0.15)
    assert.ok(Math.abs(x('CD)') - 90) < 0.15)
  }
})

test('Word hangs an uncompressed Chinese closing quote at the margin', async (t) => {
  const page = await openPage(t)
  const text = '漢'.repeat(33) + '。”'
  const pair = '漢'.repeat(24) + '，“' + '漢'.repeat(14)
  const mixed = '漢，0000漢•漢0000' + '漢'.repeat(19) + '“漢漢漢”'
  const quoted = (
    props,
    content = pair,
  ) => `<w:p><w:pPr><w:jc w:val="both"/><w:ind w:firstLine="480"/></w:pPr><w:r><w:rPr>
    <w:rFonts w:ascii="SimSun" w:hAnsi="SimSun" w:eastAsia="SimSun" w:hint="eastAsia"/>
    <w:lang w:eastAsia="zh-CN"/><w:sz w:val="24"/>${props}</w:rPr><w:t>${content}</w:t></w:r></w:p>`
  const paragraph = (props) => `<w:p><w:pPr><w:jc w:val="both"/>${props}</w:pPr><w:r><w:rPr>
    <w:rFonts w:ascii="SimSun" w:hAnsi="SimSun" w:eastAsia="SimSun"/>
    <w:lang w:eastAsia="zh-CN"/><w:sz w:val="24"/></w:rPr><w:t>${text}</w:t></w:r></w:p>`
  const settings = (disable) =>
    strToU8(`<w:settings xmlns:w="${ns}">
      <w:noPunctuationKerning w:val="${disable}"/><w:characterSpacingControl w:val="doNotCompress"/><w:compat><w:useFELayout/></w:compat>
    </w:settings>`)
  const parts = {
    'word/_rels/document.xml.rels': relationships('settings', 'styles'),
    'word/styles.xml': strToU8(`<w:styles xmlns:w="${ns}">
      <w:docDefaults><w:rPrDefault><w:rPr><w:sz w:val="24"/></w:rPr></w:rPrDefault></w:docDefaults>
    </w:styles>`),
    'word/settings.xml': settings(0),
    'word/document.xml': strToU8(`<w:document xmlns:w="${ns}"><w:body>
      ${paragraph('')}${paragraph('<w:overflowPunct w:val="0"/>')}
      ${quoted('')}${quoted('<w:kern w:val="2"/>')}
      ${quoted('', mixed + '——甲乙')}
      <w:sectPr><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:left="1800" w:right="1800"/></w:sectPr>
    </w:body></w:document>`),
  }
  const [items] = await render(page, zipSync(parts))
  const lines = textLines(items)
  // Run defaults keep the full comma before an opening quote.
  // An explicit kerning threshold frees half a cell for the next Han.
  assert.deepEqual(lines.map(selected), [
    text,
    text.slice(0, -3),
    '漢。”',
    pair.slice(0, 32),
    pair.slice(32),
    pair.slice(0, 33),
    pair.slice(33),
    mixed,
    '——甲乙',
  ])
  assert.ok(Math.abs(items.find((item) => item.text.includes('”')).x * 0.75 - 505.3) < 0.01)
  // The document setting disables punctuation pairs even with explicit w:kern.
  const [disabled] = await render(page, zipSync({ ...parts, 'word/settings.xml': settings(1) }))
  assert.equal(selected(textLines(disabled)[5]), pair.slice(0, 32))
})

test('Word joins fixed Japanese horizontal bars without changing selection or tracking', async (t) => {
  const page = await openPage(t)
  // Model a substitute with a side bearing on each horizontal bar.
  await page.evaluate(() => {
    const proto = CanvasRenderingContext2D.prototype
    const font = Object.getOwnPropertyDescriptor(proto, 'font')
    Object.defineProperty(proto, 'font', {
      ...font,
      set(value) {
        font.set.call(this, value.replace(/MS Mincho|ＭＳ 明朝/gi, 'MissingMincho'))
      },
    })
    const measure = proto.measureText
    proto.measureText = function (text) {
      if (text !== '―') return measure.call(this, text)
      const em = parseFloat(this.font.match(/[\d.]+px/)[0])
      return { width: em, actualBoundingBoxLeft: -em / 16, actualBoundingBoxRight: (em * 15) / 16 }
    }
  })
  const p = (text, spacing = 0) => `<w:p><w:r><w:rPr>
   <w:rFonts w:ascii="MS Mincho" w:hAnsi="MS Mincho" w:eastAsia="MS Mincho"/>
   <w:lang w:eastAsia="ja-JP"/><w:sz w:val="21"/><w:spacing w:val="${spacing}"/>
   </w:rPr><w:t>${text}</w:t></w:r></w:p>`
  const doc = zipSync({
    ...compressed,
    'word/document.xml': strToU8(`<w:document xmlns:w="${ns}"><w:body>
    ${p('日――――月')}${p('日――月', 10)}${p('日——月')}
    <w:sectPr><w:pgSz w:w="9000" w:h="12000"/><w:pgMar w:left="720" w:right="720"/></w:sectPr>
   </w:body></w:document>`),
  })
  const { items, ink } = await render(page, doc, async (file) => {
    const canvas = document.createElement('canvas')
    Object.assign(canvas, file.pageSize(0))
    const c = canvas.getContext('2d'),
      ink = []
    c.fillText = (text, x, y) => {
      if (text !== '―') return
      const t = c.getTransform(),
        m = c.measureText(text)
      const origin = t.transformPoint({ x, y }).x
      ink.push([origin - m.actualBoundingBoxLeft * t.a, origin + m.actualBoundingBoxRight * t.a])
    }
    const items = await file.renderPage(0, canvas)
    return { items, ink: ink.map((pair) => pair.map((x) => Math.round((x - items[0].x) * 3))) }
  })
  assert.equal(selected(items), '日――――月日――月日——月')
  // In thirds of a pixel, a full cell is 42 units, and the two
  // tracked bars have a four-unit space between their strokes.
  assert.deepEqual(ink, [
    [42, 84],
    [84, 126],
    [126, 168],
    [168, 210],
    [46, 88],
    [92, 134],
  ])
  const widths = textLines(items).map((line) =>
    Math.round(line.reduce((n, item) => n + item.width, 0) * 3),
  )
  // The last pair are em dashes (U+2014), each a half cell.
  assert.deepEqual(widths, [252, 184, 126])
})

test('Word preserves East Asian cell origins when painting a substitute', async (t) => {
  const page = await openPage(t)
  // Exercise substitution even when the requested fonts are installed.
  await page.evaluate(() => {
    const proto = CanvasRenderingContext2D.prototype
    const font = Object.getOwnPropertyDescriptor(proto, 'font')
    Object.defineProperty(proto, 'font', {
      ...font,
      set(value) {
        font.set.call(this, value.replace(/SimSun|宋体|MS Gothic|ＭＳ ゴシック/gi, 'MissingSerif'))
      },
    })
  })
  const doc = zipSync({
    ...compressed,
    'word/document.xml': strToU8(`<w:document xmlns:w="${ns}"><w:body>
      <w:p><w:r><w:rPr><w:rFonts w:eastAsia="SimSun" w:hint="eastAsia"/>
      <w:lang w:eastAsia="zh-CN"/><w:sz w:val="24"/><w:kern w:val="0"/>
      </w:rPr><w:t>春·夏」），</w:t></w:r></w:p>
      <w:p><w:r><w:rPr><w:rFonts w:eastAsia="MS Gothic"/>
      <w:lang w:eastAsia="ja-JP"/><w:sz w:val="21"/>
      </w:rPr><w:t xml:space="preserve">　　（春</w:t></w:r></w:p>
    </w:body></w:document>`),
  })
  const origins = await render(page, doc, async (file) => {
    const canvas = document.createElement('canvas')
    Object.assign(canvas, file.pageSize(0))
    const c = canvas.getContext('2d')
    const x = []
    c.fillText = (_, left, y) => x.push(c.getTransform().transformPoint({ x: left, y }).x)
    await file.renderPage(0, canvas)
    return x.map((value) => Math.round(value - x[0]))
  })
  assert.deepEqual(origins, [0, 16, 32, 48, 64, 80, 0, 28, 42])

  // Model a substitute with a full-cell bullet and a shaped double dash.
  await page.evaluate(() => {
    const proto = CanvasRenderingContext2D.prototype
    const measure = proto.measureText
    proto.measureText = function (text) {
      if (text !== '•' && text !== '——') return measure.call(this, text)
      const em = parseFloat(this.font.match(/[\d.]+px/)[0])
      return { width: text === '•' ? em : 1.5 * em }
    }
  })
  const symbols = zipSync({
    'word/_rels/document.xml.rels': relationships('settings'),
    'word/settings.xml': strToU8(`<w:settings xmlns:w="${ns}">
      <w:characterSpacingControl w:val="doNotCompress"/><w:compat><w:useFELayout/></w:compat>
    </w:settings>`),
    'word/document.xml': strToU8(`<w:document xmlns:w="${ns}"><w:body>
      <w:p><w:r><w:rPr><w:rFonts w:eastAsia="SimSun" w:hint="eastAsia"/>
        <w:lang w:eastAsia="zh-CN"/><w:sz w:val="24"/>
      </w:rPr><w:t>•山——山•。</w:t></w:r></w:p>
    </w:body></w:document>`),
  })
  const painted = await render(page, symbols, async (file) => {
    const canvas = document.createElement('canvas')
    Object.assign(canvas, file.pageSize(0))
    const c = canvas.getContext('2d')
    const runs = []
    c.fillText = (text, x, y) => {
      if (text !== '•' && text !== '——') return
      const m = c.getTransform()
      runs.push([text, m.transformPoint({ x, y }).x, c.measureText(text).width * m.a])
    }
    const [first] = await file.renderPage(0, canvas)
    return runs.map(([text, left, width]) => [text, Math.round(left - first.x), Math.round(width)])
  })
  // Both bullets remain round and centered in their half cells.
  assert.deepEqual(painted, [
    ['•', -4, 16],
    ['——', 24, 32],
    ['•', 68, 16],
  ])
})

test('Word fits a SimSun bullet in half a cell with punctuation compression', async (t) => {
  const page = await openPage(t)
  const text = '漢漢•漢漢漢'
  const doc = zipSync({
    'word/_rels/document.xml.rels': relationships('settings'),
    'word/settings.xml': strToU8(`<w:settings xmlns:w="${ns}">
      <w:characterSpacingControl w:val="compressPunctuation"/>
      <w:compat><w:balanceSingleByteDoubleByteWidth/><w:useFELayout/></w:compat>
    </w:settings>`),
    'word/document.xml': strToU8(`<w:document xmlns:w="${ns}"><w:body>
      <w:p><w:pPr><w:jc w:val="both"/></w:pPr><w:r><w:rPr>
        <w:rFonts w:ascii="Times New Roman" w:hAnsi="Times New Roman" w:eastAsia="SimSun" w:hint="eastAsia"/>
        <w:lang w:eastAsia="zh-CN"/><w:sz w:val="23"/></w:rPr><w:t>${text}</w:t></w:r></w:p>
      <w:sectPr><w:pgSz w:w="2720" w:h="15840"/><w:pgMar w:left="720" w:right="720"/></w:sectPr>
    </w:body></w:document>`),
  })
  const [items] = await render(page, doc)
  assert.deepEqual(textLines(items).map(selected), [text])
  assert.ok(Math.abs(items.reduce((sum, item) => sum + item.width, 0) * 0.75 - 63.25) < 0.02)
})

test('Word compresses Western spaces in a classic East Asian text cell', async (t) => {
  const page = await openPage(t)
  const words = (n) => Array(n).fill('AA').join(' ')
  const prefix = '漢漢，漢（漢00漢+AAAA='
  const phrase = '「漢漢漢漢」；漢漢漢 '
  const quote = '漢漢漢漢漢。漢漢漢漢「漢漢漢漢'
  const lead = '漢漢（漢22漢'
  const long = '{' + 'A'.repeat(25) + '='
  const mixed = (
    tail,
  ) => `<w:p><w:pPr><w:jc w:val="both"/><w:ind w:right="1487"/></w:pPr><w:r><w:rPr>
    <w:rFonts w:ascii="Times New Roman" w:hAnsi="Times New Roman" w:eastAsia="SimSun"/>
    <w:lang w:eastAsia="zh-CN"/><w:sz w:val="20"/><w:kern w:val="0"/></w:rPr><w:t>${phrase + tail}</w:t></w:r></w:p>`
  const short = '漢' + 'AA '.repeat(12) + "'QQQ"
  const paragraph = (text, right = 0, family = 'SimSun') => {
    const run = (s) => `<w:r><w:rPr>
    <w:rFonts w:ascii="${family}" w:hAnsi="${family}" w:eastAsia="SimSun" w:hint="eastAsia"/>
    <w:lang w:eastAsia="zh-TW"/><w:sz w:val="21"/><w:kern w:val="2"/></w:rPr><w:t xml:space="preserve">${s}</w:t></w:r>`
    return `<w:p><w:pPr><w:ind w:right="${right}"/></w:pPr>${[text].flat().map(run).join('')}</w:p>`
  }
  const doc = zipSync({
    ...compressed,
    'word/document.xml': strToU8(`<w:document xmlns:w="${ns}"><w:body>
      ${paragraph('　　' + lead + long, 1560).replace('<w:pPr>', '<w:pPr><w:jc w:val="both"/>')}
      ${paragraph('　　' + lead + long, 1560).replace('<w:pPr>', '<w:pPr><w:wordWrap w:val="0"/>')}
      ${paragraph(words(22))}${paragraph(prefix + ' Ⅲ　甲乙', 1615)}${paragraph(prefix + ' A　甲乙', 1615)}
      ${mixed("ABC', ZZZZ")}${mixed('A~B，甲乙')}${mixed('2, W. 2）甲乙')}
      ${paragraph('0000 0 0000. 000', 2924)}${paragraph('0000 0 0000% 000', 2924)}
      ${paragraph('00 ' + 'A'.repeat(14) + ' AAA', 1684, 'Times New Roman')}
      ${paragraph([short.slice(0, -3), 'QQQ', ' KKKKKKKKKKK'])}
      ${paragraph('漢漢漢漢漢──漢', 2787)}${paragraph('漢漢漢漢漢——漢', 2787)}
      ${paragraph(quote + '」（漢', 662)}${paragraph(quote + '。（漢', 662)}${paragraph(quote + '、AAA、', 557)}
      <w:sectPr><w:pgSz w:w="7647" w:h="16838"/><w:pgMar w:left="1800" w:right="1800"/></w:sectPr>
    </w:body></w:document>`),
  })
  const [items] = await render(page, doc)
  const lines = textLines(items)
  // Justification does not spread a forced fragment to the full measure.
  const fragment = lines[1]
  assert.ok(Math.abs(fragment.at(-1).x + fragment.at(-1).width - fragment[0].x - 23 * 7) < 0.1)
  assert.deepEqual(
    lines.map((items) => selected(items).trim()),
    [
      // Even a word wider than a fresh line moves there before splitting.
      lead,
      long.slice(0, 23),
      long.slice(23),
      // w:wordWrap off fills the remaining space with individual letters.
      lead + long.slice(0, 7),
      long.slice(7),
      words(14),
      words(8),
      // Only the space before the Western letter can tighten here.
      prefix,
      'Ⅲ　甲乙',
      prefix + ' A',
      '甲乙',
      // Words with punctuation still use the preceding marks' spare width.
      phrase + "ABC',",
      'ZZZZ',
      phrase + 'A~B，',
      '甲乙',
      phrase + '2, W. 2）',
      '甲乙',
      // A period can hang in Traditional Chinese, a percent sign cannot.
      '0000 0 0000.',
      '000',
      '0000 0',
      '0000% 000',
      // The pair with the trailing space makes the final A fit.
      '00 ' + 'A'.repeat(14),
      'AAA',
      // A run break after the apostrophe leaves the word intact.
      short,
      'KKKKKKKKKKK',
      // Box drawing can break between cells. A Traditional Chinese
      // em dash sequence stays with the preceding ideograph.
      '漢漢漢漢漢─',
      '─漢',
      '漢漢漢漢',
      '漢——漢',
      // The side that loses its bearing changes the next break.
      quote + '」',
      '（漢',
      quote + '。（漢',
      // The final centered comma stays with the Western word.
      // The earlier marks cannot give up enough space for both.
      quote + '、',
      'AAA、',
    ],
  )
})

test('Word counts the last paragraph gap in fitted and fixed text boxes', async (t) => {
  const page = await openPage(t)
  const box = (text, after, fit) => `<w:p><w:r><w:pict>
    <v:rect id="${text}" filled="f" stroked="f" style="position:absolute;width:48pt;height:160pt;
      mso-position-horizontal:center;mso-position-horizontal-relative:page;
      mso-position-vertical:bottom;mso-position-vertical-relative:margin;v-text-anchor:middle">
      <v:textbox style="layout-flow:vertical;mso-layout-flow-alt:bottom-to-top;mso-fit-shape-to-text:${fit}">
        <w:txbxContent><w:p><w:pPr><w:spacing w:before="0" w:after="${after}" w:line="240" w:lineRule="exact"/></w:pPr>
          <w:r><w:t>${text}</w:t></w:r></w:p></w:txbxContent>
      </v:textbox>
    </v:rect></w:pict></w:r></w:p>`
  const doc = zipSync({
    'word/document.xml':
      strToU8(`<w:document xmlns:w="${ns}" xmlns:v="urn:schemas-microsoft-com:vml">
      <w:body>${box('A', 0, 't')}${box('B', 200, 't')}${box('C', 0, 'f')}${box('D', 200, 'f')}
      ${box('E', 600, 'f')}
      <w:sectPr><w:pgSz w:w="12240" w:h="15840"/><w:pgMar w:bottom="1440"/></w:sectPr>
    </w:body></w:document>`),
  })
  const [items] = await render(page, doc)
  const x = (text) => items.find((item) => item.text === text).x * 0.75
  // Centering either the frame or its contents halves the 10 pt change.
  assert.ok(Math.abs(x('A') - x('B') - 5) < 0.01)
  assert.ok(Math.abs(x('C') - x('D') - 5) < 0.01)
  // A 12 pt line and 30 pt gap exceed the 33.6 pt interior.
  assert.ok(Math.abs(x('C') - x('E') - 15) < 0.01)
})

test('Word lays out grouped text boxes outside the anchor paragraph', async (t) => {
  const page = await openPage(t)
  const offset = (x, y, w, h) =>
    `<a:off x="${9525 * x}" y="${9525 * y}"/><a:ext cx="${9525 * w}" cy="${9525 * h}"/>`
  const run = (s) =>
    `<w:r><w:rPr><w:rFonts w:ascii="Aptos" w:hAnsi="Aptos"/><w:lang w:val="en-US"/><w:sz w:val="22"/></w:rPr><w:t>${s}</w:t></w:r>`
  const box = (position, text, pen = '') => `<wps:wsp><wps:spPr>
    <a:xfrm>${position}</a:xfrm><a:prstGeom prst="rect"/>${pen}
    </wps:spPr><wps:txbx><w:txbxContent><w:p>${run(text)}</w:p></w:txbxContent></wps:txbx>
    <wps:bodyPr><a:noAutofit/></wps:bodyPr></wps:wsp>`
  const doc = zipSync({
    'word/document.xml': strToU8(`<w:document
      xmlns:w="${ns}"
      xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing"
      xmlns:wps="http://schemas.microsoft.com/office/word/2010/wordprocessingShape"
      xmlns:wpg="http://schemas.microsoft.com/office/word/2010/wordprocessingGroup"
      xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"
      xmlns:mc="http://schemas.openxmlformats.org/markup-compatibility/2006">
      <w:body><w:p>${run('Begin')}<w:r><mc:AlternateContent><mc:Choice Requires="wpg"><w:drawing>
        <wp:anchor><wp:positionH relativeFrom="page"><wp:posOffset>952500</wp:posOffset></wp:positionH>
        <wp:positionV relativeFrom="page"><wp:posOffset>1524000</wp:posOffset></wp:positionV>
        <wp:extent cx="4000500" cy="2476500"/><wp:wrapNone/>
        <a:graphic><a:graphicData><wpg:wgp><wpg:grpSpPr><a:xfrm>
          ${offset(0, 0, 420, 260)}<a:chOff x="47625" y="95250"/><a:chExt cx="2000250" cy="1238250"/>
        </a:xfrm></wpg:grpSpPr>
        ${box(offset(10, 15, 95, 36), 'North', '<a:ln w="57150"><a:noFill/></a:ln>')}
        <wpg:grpSp><wpg:grpSpPr><a:xfrm rot="5400000" flipH="1">
          ${offset(117, 15, 90, 80)}<a:chOff x="0" y="0"/><a:chExt cx="1714500" cy="1524000"/>
        </a:xfrm></wpg:grpSpPr>
        ${box(offset(20, 22, 120, 60), 'East')}</wpg:grpSp>
        ${box(offset(10, 63, 95, 36), 'South')}
        </wpg:wgp></a:graphicData></a:graphic></wp:anchor>
      </w:drawing></mc:Choice><mc:Fallback><w:pict><w:txbxContent><w:p>${run('Skip')}</w:p></w:txbxContent></w:pict></mc:Fallback>
      </mc:AlternateContent></w:r>${run('End')}</w:p></w:body></w:document>`),
  })
  const [items] = await render(page, doc)
  assert.equal(selected(items), 'BeginEndNorthEastSouth')
  const [begin, end, north, east, south] = items
  const near = (a, b) => assert.ok(Math.abs(a - b) < 0.05, `${a} differs from ${b}`)
  near(end.x, begin.x + begin.width)
  near(end.y, begin.y)
  // Default horizontal inset is 9.6 CSS px. A nominal 6 px pen
  // reserves 3 px on every side even with no visible paint.
  near(south.x, 119.6)
  near(north.x, south.x + 3)
  near(south.y - north.y, 96 - 3)
  // The nested frame moves with the horizontal mirror. Its text
  // still reads from the top down, at the original 11 pt size.
  near(east.y, 209.6)
  near(east.width, 44 / 3)
  near(north.height, east.width)
  assert.ok(east.height > east.width)
})

test('Word fits a quarter-turned text box along its local width', async (t) => {
  const page = await openPage(t)
  const shape = (rotation, after) => `<w:r><w:drawing><wp:anchor>
    <wp:positionH relativeFrom="page"><wp:align>center</wp:align></wp:positionH>
    <wp:positionV relativeFrom="page"><wp:align>center</wp:align></wp:positionV>
    <wp:extent cx="1905000" cy="571500"/><wp:wrapNone/><a:graphic><a:graphicData>
      <wps:wsp><wps:spPr><a:xfrm rot="${rotation}"/><a:prstGeom prst="rect"/></wps:spPr>
      <wps:txbx><w:txbxContent><w:p><w:pPr><w:spacing w:after="${after}" w:line="240" w:lineRule="exact"/></w:pPr>
        <w:r><w:t>Box</w:t></w:r></w:p></w:txbxContent></wps:txbx>
      <wps:bodyPr anchor="ctr"><a:spAutoFit/></wps:bodyPr></wps:wsp>
    </a:graphicData></a:graphic></wp:anchor></w:drawing></w:r>`
  const doc = zipSync({
    'word/document.xml': strToU8(`<w:document xmlns:w="${ns}"
      xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing"
      xmlns:wps="http://schemas.microsoft.com/office/word/2010/wordprocessingShape"
      xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main">
      <w:body><w:p>${shape(5400000, 0)}${shape(5400000, 200)}
      ${shape(16200000, 0)}${shape(16200000, 200)}</w:p></w:body></w:document>`),
  })
  const [[a, b, c, d]] = await render(page, doc)
  // Both the centered frame and the centered text move half the 10 pt gap.
  for (const [first, last] of [
    [a, b],
    [d, c],
  ]) {
    assert.ok(Math.abs((last.x - first.x) * 0.75 - 5) < 0.05)
    assert.ok(Math.abs((first.y - last.y) * 0.75 - 5) < 0.05)
  }
})

test('Word wraps a text box inside its outline and sizes unwrapped paragraphs together', async (t) => {
  const page = await openPage(t)
  const text = (
    s,
    align = 'left',
  ) => `<w:p><w:pPr><w:spacing w:after="0"/><w:jc w:val="${align}"/></w:pPr>
    <w:r><w:rPr><w:rFonts w:ascii="Aptos" w:hAnsi="Aptos"/><w:lang w:val="en-US"/><w:sz w:val="22"/></w:rPr><w:t>${s}</w:t></w:r></w:p>`
  const shape = (x, story, pen = '', wrap = 'square', rot = 0) => `<w:r><w:drawing><wp:anchor>
    <wp:positionH relativeFrom="page"><wp:posOffset>${x * 12700}</wp:posOffset></wp:positionH>
    <wp:positionV relativeFrom="page"><wp:posOffset>1905000</wp:posOffset></wp:positionV>
    <wp:extent cx="1524000" cy="1270000"/><wp:wrapNone/><a:graphic><a:graphicData>
      <wps:wsp><wps:spPr><a:xfrm rot="${rot}"/><a:prstGeom prst="rect"/>${pen}</wps:spPr>
      <wps:txbx><w:txbxContent>${story}</w:txbxContent></wps:txbx>
      <wps:bodyPr wrap="${wrap}"><a:noAutofit/></wps:bodyPr></wps:wsp>
    </a:graphicData></a:graphic></wp:anchor></w:drawing></w:r>`
  const phrase = text('bright hold next swift')
  const doc = zipSync({
    'word/document.xml': strToU8(`<w:document
      xmlns:w="${ns}"
      xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing"
      xmlns:wps="http://schemas.microsoft.com/office/word/2010/wordprocessingShape"
      xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main">
      <w:body><w:p>
        ${shape(35, phrase)}
        ${shape(170, phrase, '<a:ln w="254000"><a:solidFill><a:srgbClr val="408080"/></a:solidFill></a:ln>')}
        ${shape(310, text('oak', 'right') + text('green willows and tall pines'), '', 'none')}
        ${shape(440, text('elm'), '', 'none', 5400000)}
        ${shape(480, text('elm'), '', 'square', 5400000)}
      </w:p></w:body></w:document>`),
  })
  const [items] = await render(page, doc)
  assert.deepEqual(
    items.map((i) => i.text.trim()),
    [
      'bright hold next swift',
      'bright hold next',
      'swift',
      'oak',
      'green willows and tall pines',
      'elm',
      'elm',
    ],
  )
  const [plain, outlined, wrap, oak, pines, fitted, fixed] = items
  assert.ok(Math.abs(outlined.y - plain.y - 40 / 3) < 0.05)
  assert.ok(wrap.y > outlined.y)
  assert.ok(Math.abs(oak.x + oak.width - pines.x - pines.width) < 0.05)
  assert.ok(pines.width > (120 * 4) / 3)
  // A fitted quarter-turned box keeps the top of its vertical line.
  assert.ok(Math.abs(fitted.y - fixed.y) < 0.05)
  assert.ok(Math.abs(fixed.x - fitted.x - 160 / 3) < 0.05)
})
