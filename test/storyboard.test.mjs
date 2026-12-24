import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import test from 'node:test'
import { strToU8, zipSync } from 'fflate'
import { chromium } from 'playwright-core'

test('one click replaces the visible object and its searchable text together', async (t) => {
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
      <p:cSld><p:spTree>${shape(2, 'First')}${shape(3, 'Second')}</p:spTree></p:cSld>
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
      const read = async (d, i) => (await d.renderPage(i, canvas)).map((v) => v.text).join('')
      const text = [await read(view, 0), await read(view, 1), await read(doc, 0)]
      doc.dispose?.()
      return { count: doc.pageCount, steps: view.frames, text, registered: document.fonts.size }
    },
    { code, bytes: [...data] },
  )
  assert.equal(result.count, 1)
  assert.deepEqual(result.steps, [
    { slideIndex: 0, stepIndex: 0 },
    { slideIndex: 0, stepIndex: 1 },
  ])
  assert.deepEqual(result.text, ['First', 'Second', 'FirstSecond'])
  assert.equal(result.registered, 0)
})
