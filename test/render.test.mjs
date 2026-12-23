import assert from 'node:assert/strict'
import test from 'node:test'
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
    </p:spPr></p:sp>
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

test('offline module paints slides in presentation order, respects geometry and rejects invalid inputs', async (t) => {
  const browser = await chromium.launch(
    process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: 'chrome' },
  )
  t.after(() => browser.close())
  const page = await browser.newPage({ offline: true })
  const requests = []
  page.on('request', (request) => {
    if (!request.url().startsWith('blob:')) requests.push(request.url())
  })
  const module = await readFile(new URL('../dist/index.js', import.meta.url), 'utf8')
  const result = await page.evaluate(
    async ({ module, bytes }) => {
      const url = URL.createObjectURL(new Blob([module], { type: 'text/javascript' }))
      const { openPresentation } = await import(url)
      URL.revokeObjectURL(url)
      const deck = await openPresentation(new Uint8Array(bytes))
      const canvas = document.createElement('canvas')
      canvas.width = canvas.height = 100
      const pixel = (pos) => [...canvas.getContext('2d').getImageData(pos, pos, 1, 1).data]
      await deck.renderSlide(0, canvas)
      const first = [pixel(0), pixel(4), pixel(50)]
      await deck.renderSlide(1, canvas)
      const rejected = await Promise.allSettled([
        deck.renderSlide(2, canvas),
        openPresentation(new Blob(['bad'])),
      ])
      return {
        first,
        second: pixel(50),
        size: [deck.width, deck.height, deck.slideCount],
        errors: rejected.map((r) => r.status),
      }
    },
    { module, bytes: Array.from(zipSync(parts)) },
  )
  assert.deepEqual(result.size, [100, 100, 2])
  assert.deepEqual(result.first, [
    [255, 255, 255, 255],
    [255, 0, 0, 255],
    [255, 0, 0, 255],
  ])
  assert.deepEqual(result.second, [0, 0, 255, 255])
  assert.deepEqual(result.errors, ['rejected', 'rejected'])
  assert.deepEqual(requests, [])
})
