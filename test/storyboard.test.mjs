import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import test from 'node:test'
import { strToU8, zipSync } from 'fflate'
import { chromium } from 'playwright-core'

test('one click replaces the visible object and its searchable text together', async (t) => {
  const first = 'River Station 川の駅 on the ferry route'
  const shape = (id, label) => `<p:sp>
    <p:nvSpPr><p:cNvPr id="${id}" name="Card"/></p:nvSpPr>
    <p:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="2800000" cy="720000"/></a:xfrm></p:spPr>
    <p:txBody><a:bodyPr/><a:p><a:r><a:t>${label}</a:t></a:r></a:p></p:txBody>
  </p:sp>`
  const effect = (id, role, visibility) => `<p:par><p:cTn id="${id}" nodeType="${role}">
    <p:childTnLst><p:set><p:cBhvr><p:cTn id="${id + 5}" dur="1"/>
      <p:tgtEl><p:spTgt spid="${id}"/></p:tgtEl>
      <p:attrNameLst><p:attrName>style.visibility</p:attrName></p:attrNameLst>
    </p:cBhvr><p:to><p:strVal val="${visibility}"/></p:to></p:set></p:childTnLst>
  </p:cTn></p:par>`
  const rel = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships'
  const ns = 'http://schemas.openxmlformats.org/presentationml/2006/main'
  const data = zipSync({
    'ppt/presentation.xml': strToU8(`<p:presentation xmlns:p="${ns}" xmlns:r="${rel}">
      <p:sldIdLst><p:sldId id="256" r:id="s"/></p:sldIdLst>
      <p:sldSz cx="3000000" cy="1000000"/></p:presentation>`),
    'ppt/_rels/presentation.xml.rels': strToU8(`<Relationships>
      <Relationship Id="s" Type="${rel}/slide" Target="slides/a.xml"/></Relationships>`),
    'ppt/slides/a.xml':
      strToU8(`<p:sld xmlns:p="${ns}" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main">
      <p:cSld><p:spTree>${shape(2, first)}${shape(3, 'Second')}</p:spTree></p:cSld>
      <p:timing><p:tnLst><p:seq><p:cTn id="1" nodeType="mainSeq"><p:childTnLst>
        ${effect(2, 'clickEffect', 'hidden')}${effect(3, 'withEffect', 'visible')}
      </p:childTnLst></p:cTn></p:seq></p:tnLst></p:timing></p:sld>`),
  })
  const browser = await chromium.launch(
    process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: 'chrome' },
  )
  t.after(() => browser.close())
  const page = await browser.newPage({ offline: true })
  const code = await readFile(new URL('../dist/index.js', import.meta.url), 'utf8')
  const result = await page.evaluate(
    async ({ code, bytes }) => {
      const api = await import(URL.createObjectURL(new Blob([code], { type: 'text/javascript' })))
      const doc = await api.openDocument(new Uint8Array(bytes))
      const view = doc.storyboard()
      const canvas = document.createElement('canvas')
      const read = (items) => items.map((v) => v.text).join('')
      const small = await view.renderPage(0, canvas)
      const text = [
        read(small),
        read(await view.renderPage(1, canvas)),
        read(await doc.renderPage(0, canvas)),
      ]
      canvas.width = 1091
      canvas.height = 370
      canvas.style.letterSpacing = '8px'
      document.body.append(canvas)
      const large = await view.renderPage(0, canvas)
      doc.dispose?.()
      return {
        count: doc.pageCount,
        steps: view.frames,
        text,
        registered: document.fonts.size,
        small,
        large,
      }
    },
    { code, bytes: [...data] },
  )
  assert.equal(result.count, 1)
  assert.deepEqual(result.steps, [
    { slideIndex: 0, stepIndex: 0 },
    { slideIndex: 0, stepIndex: 1 },
  ])
  assert.deepEqual(result.text, [first, 'Second', first + 'Second'])
  await t.test(
    'wrapped slide text keeps its logical positions across target sizes and CSS spacing',
    () => {
      assert.ok(result.small.length > 1)
      assert.deepEqual(
        result.large.map((item) => item.text),
        result.small.map((item) => item.text),
      )
      for (const [i, item] of result.small.entries())
        for (const key of ['x', 'y', 'width', 'height'])
          assert.ok(Math.abs(item[key] - result.large[i][key]) < 0.001, `line ${i} ${key}`)
    },
  )
  assert.equal(result.registered, 0)
  await t.test('fit keeps the selected step and its label visible after resizing', async () => {
    await page.setViewportSize({ width: 920, height: 260 })
    await page.goto(new URL('../dist/folio.html', import.meta.url).href)
    await page.locator('#picker').setInputFiles({
      name: 'steps.pptx',
      mimeType: 'application/octet-stream',
      buffer: Buffer.from(data),
    })
    await page.locator('#storyboard').click()
    await page.locator('#next').click()
    const step = page.locator('.page').nth(1)
    const fits = () =>
      step.evaluate((el) => {
        const view = document.querySelector('#stage').getBoundingClientRect()
        const label = el.previousElementSibling.getBoundingClientRect()
        return label.top >= view.top && el.getBoundingClientRect().bottom <= view.bottom
      })
    const initialHeight = await step.evaluate((el) => el.clientHeight)
    assert.ok(await fits())
    await page.setViewportSize({ width: 920, height: 460 })
    await page.waitForFunction(
      (h) => document.querySelector('.page').clientHeight > h,
      initialHeight,
    )
    assert.equal(await page.locator('#page').inputValue(), '1.2')
    assert.ok(await fits())
  })
})
