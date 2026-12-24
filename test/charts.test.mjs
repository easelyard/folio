import assert from 'node:assert/strict'
import test from 'node:test'
import { build } from 'esbuild'
import { chromium } from 'playwright-core'

test('shared value axes respect all series, label space and explicit units', async (t) => {
  const browser = await chromium.launch(
    process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: 'chrome' },
  )
  t.after(() => browser.close())
  const page = await browser.newPage({ offline: true })
  const { outputFiles } = await build({
    entryPoints: ['src/charts/scales.ts'],
    bundle: true,
    format: 'esm',
    write: false,
  })
  const result = await page.evaluate(async (code) => {
    const { valueAxes } = await import(
      URL.createObjectURL(new Blob([code], { type: 'text/javascript' }))
    )
    const ctx = { size: 16, textSize: () => 16, measure: (s) => s.length * 8, autoPlot: true }
    const ticks = (height, settings = '') => {
      const xml = '<valAx>' + settings + '</valAx>'
      const axis = new DOMParser().parseFromString(xml, 'application/xml').documentElement
      const groups = ['area', 'bar'].map((type, i) => ({
        type,
        axis,
        series: [{ points: [{ high: i ? 7.2 : -2 }] }],
      }))
      return valueAxes(ctx, groups, false, 400, height).axes.get(axis).ticks
    }
    const fixed = '<scaling><min val="-5"/><max val="10"/></scaling><majorUnit val="5"/>'
    return { tall: ticks(400), short: ticks(100), fixed: ticks(400, fixed) }
  }, outputFiles[0].text)
  for (const ticks of [result.tall, result.short]) {
    assert.ok(ticks[0] <= -2 && ticks.at(-1) >= 7.2)
    assert.ok(ticks.includes(0))
  }
  assert.ok(result.tall.length > result.short.length)
  assert.deepEqual(result.fixed, [-5, 0, 5, 10])
})
