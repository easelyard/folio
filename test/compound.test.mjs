import assert from 'node:assert/strict'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { build } from 'esbuild'
import { chromium } from 'playwright-core'
import { generatedDataPlugin } from '../scripts/generated.mjs'

test('compound outline retains an extended tip and a transparent gap', async () => {
  const bundle = await build({
    entryPoints: [fileURLToPath(new URL('../src/drawing/shape.ts', import.meta.url))],
    bundle: true,
    write: false,
    globalName: 'drawing',
    plugins: [generatedDataPlugin()],
  })
  const browser = await chromium.launch(
    process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: 'chrome' },
  )
  try {
    const page = await browser.newPage()
    await page.addScriptTag({ content: bundle.outputFiles[0].text })
    const samples = await page.evaluate(async () => {
      const c = document.createElement('canvas').getContext('2d')
      c.canvas.width = 400
      c.canvas.height = 160
      c.translate(180, 30)
      // The tip at (-140,50) lies outside the nominal 160 by 100 frame.
      const shape = new DOMParser().parseFromString(
        `<sp><spPr>
        <custGeom><avLst><gd name="tip" fmla="val -1333500"/></avLst>
        <pathLst><path><moveTo><pt x="tip" y="vc"/></moveTo>
        <lnTo><pt x="l" y="t"/></lnTo><lnTo><pt x="r" y="t"/></lnTo>
        <lnTo><pt x="r" y="b"/></lnTo><lnTo><pt x="l" y="b"/></lnTo>
        <close/></path></pathLst></custGeom>
        <noFill/><ln w="95250" cmpd="thickThin"><solidFill><srgbClr val="FFFFFF"/></solidFill></ln>
      </spPr></sp>`,
        'application/xml',
      ).documentElement
      const pr = shape.firstElementChild
      await window.drawing.paintShape(c, {}, {}, undefined, {
        shape,
        chain: [shape],
        props: [pr],
        pr,
        groupScale: 1,
        w: 160,
        h: 100,
      })
      const alpha = (x, y) => c.getImageData(x, y, 1, 1).data[3]
      return [alpha(32, 80), alpha(37, 80), alpha(250, 27), alpha(250, 32), alpha(250, 34)]
    })
    const [outside, tip, outer, gap, inner] = samples
    assert.ok(
      outside === 0 && tip > 200 && outer > 200 && gap < 32 && inner > 200,
      JSON.stringify(samples),
    )
  } finally {
    await browser.close()
  }
})
