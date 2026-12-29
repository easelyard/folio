import assert from 'node:assert/strict'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { build } from 'esbuild'
import { generatedDataPlugin } from '../scripts/generated.mjs'

async function loadFonts() {
  const { outputFiles } = await build({
    stdin: {
      resolveDir: fileURLToPath(new URL('../src/fonts/', import.meta.url)),
      contents: `export const host = document
                 export { WordStyles } from '../word/styles.ts'
                 export { paintCell } from '../word/vertical.ts'
                 export { WordMeasure } from '../word/typography.ts'
                 export { LegacyParts } from '../container/legacy.ts'
                 export { layoutText } from '../drawing/lines.ts'
                 export { runFormat } from '../drawing/typography.ts'
                 export { documentCells, fontWarnings } from './fallback.ts'
                 export { japaneseWidths } from './japaneseWidths.ts'
                 export { prepareRomanWidths } from '../drawing/tokenMetrics.ts'
                 export { wordSymbolFace, wordSymbolSlot } from './wordSymbols.ts'
                 export { fontParts } from '../word/fontSlots.ts'
                 export { deviceLatinWidths, latinWidths } from './latinWidths.ts'
                 export { embeddedFaces, wordAlternates } from './family.ts'
                 export { prepareFonts, WordFontTable } from './registry.ts'
                 export { fontIdentity, calibratedWidth, digitEm, textCell, windowsCell } from './metrics.ts'`,
    },
    banner: { js: 'const document = { fonts: new Set() }, FontFace = class { load() {} }' },
    plugins: [generatedDataPlugin({ emptyFonts: true })],
    bundle: true,
    format: 'esm',
    write: false,
  })
  const url =
    'data:text/javascript;base64,' + Buffer.from(outputFiles[0].contents).toString('base64')
  return import(url)
}

test('Song extensions share a Windows cell without inheriting SimSun widths', async () => {
  const { fontIdentity, digitEm, textCell, windowsCell, embeddedFaces } = await loadFonts()
  for (const name of ['SimSun-ExtB', 'SimSun-ExtG', '宋体-ExtB', '宋体-ExtG']) {
    for (const style of [0, 1, 2, 3]) {
      const face = fontIdentity(name, undefined, !!(style & 1), !!(style & 2))
      assert.deepEqual(windowsCell(face), { ascent: 220 / 256, leading: 1 })
      assert.equal(textCell(face), undefined)
      assert.equal(digitEm(face), undefined)
    }
  }
  assert.equal(windowsCell(fontIdentity('SimSun-ExtB Other')), undefined)
  const key = 'simsun-extb'
  const aliases = new Map([[key, 'PrivateFace']])
  assert.equal(windowsCell(fontIdentity(key, aliases)), undefined)
  const cell = { ascent: 0.8, leading: 1.1 }
  embeddedFaces.set(aliases, new Map([[key, new Map([['embedRegular', cell]])]]))
  assert.equal(windowsCell(fontIdentity(key, aliases)), cell)
})

test('Word uses the JhengHei missing cell only for unresolved private characters', async (t) => {
  const { host, WordStyles, WordMeasure, fontParts } = await loadFonts()
  const family = 'Microsoft JhengHei'
  const css = { family, status: 'loaded' }
  t.after(() => {
    delete host.createElement
    host.fonts.delete(css)
  })
  const context = {
    save() {},
    restore() {},
    measureText(ch) {
      const alternate = /px monospace,/.test(this.font)
      const em = Number(/([\d.]+)px/.exec(this.font)[1])
      if (!/^[\p{Private_Use}\uffff]$/u.test(ch))
        return {
          width: this.font.endsWith('serif') && !this.font.endsWith('sans-serif') ? em : em / 2,
        }
      // One actual symbol has the same advance, another even has the
      // same ink bounds but keeps its width on the alternate stack.
      const width = alternate && ch !== '\ue003' ? em / 2 : em
      if (ch === '\ue004') return { width }
      return {
        width,
        actualBoundingBoxLeft: 0,
        actualBoundingBoxRight: ch === '\ue002' ? 7 : 8,
        actualBoundingBoxAscent: 9,
        actualBoundingBoxDescent: 1,
      }
    },
  }
  host.createElement = () => ({ getContext: () => context })
  const firstElementChild = {
    localName: 'rPrDefault',
    nextElementSibling: { localName: 'pPrDefault' },
  }
  const xml = () => ({ firstElementChild: { localName: 'docDefaults', firstElementChild } })
  const resolve = (name, fonts = new Map()) => {
    const word = new WordStyles({ fonts, link() {}, xml }, '')
    const props = { 'w:eastAsia': name, 'w:hint': 'eastAsia' }
    const node = { localName: 'rFonts', attributes: [], getAttribute: (key) => props[key] }
    return word.runFonts([{ firstElementChild: node }], false, false)
  }
  for (const name of [family, 'Microsoft JhengHei UI']) {
    const { slot, asian } = resolve(name)
    const text = '\ue000\ue001'
    const parts = [...fontParts(text, slot)]
    assert.equal(parts.length, 1)
    const { font } = parts[0]
    assert.equal(font.face, asian.face)
    assert.equal(new WordMeasure(context).measure(text, font), (2 * font.size * 1428) / 2048)
    for (const ch of ['\ue002', '\ue003', '\ue004', '\ue000\u0301', '漢'])
      assert.equal(slot(ch), asian)
  }
  host.fonts.add(css)
  for (const { slot, asian } of [
    resolve(family),
    resolve(family, new Map([[family.toLowerCase(), 'Private']])),
    resolve('SimSun'),
  ])
    assert.equal(slot('\ue000'), asian)
})

test('Japanese aliases and embedded metrics resolve through the same registration', async () => {
  const { embeddedFaces, fontIdentity, calibratedWidth, digitEm } = await loadFonts()
  const registered = 'ＭＳ　ゴシック'.toLowerCase()
  const fonts = new Map([[registered, 'PrivateFace']])
  const metrics = { ascent: 0.8, leading: 1.15 }
  embeddedFaces.set(fonts, new Map([[registered, new Map([['embedRegular', metrics]])]]))

  const identity = fontIdentity('MS Gothic', fonts)
  assert.equal(identity.alias, 'PrivateFace')
  assert.equal(identity.embedded, metrics)
  const font = { identity, face: '16px PrivateFace', size: 16, spacing: 0, widthScale: 1 }
  assert.equal(calibratedWidth(font, '12', 19, 'fixed'), 19)
  assert.equal(fontIdentity('ＭＳ Ｐゴシック', fonts).alias, undefined)

  fonts.set('ms gothic', 'Verdana')
  const direct = fontIdentity('MS Gothic', fonts)
  assert.equal(direct.alias, 'Verdana')
  assert.equal(direct.embedded, undefined)
  assert.equal(digitEm(direct), 0.636)
})

// Minimal table records for registration tests. No outlines or installed font required.
function suppliedFont(before, after) {
  const data = new Uint8Array(324)
  const view = new DataView(data.buffer)
  const words = (at, ...values) => values.forEach((v, i) => view.setUint16(at + 2 * i, v))
  const tables = [
    ['head', 92, 54],
    ['OS/2', 148, 78],
    ['maxp', 228, 6],
    ['cmap', 236, 52],
    ['kern', 288, 36],
  ]
  words(0, 1, 0, tables.length)
  tables.forEach(([tag, offset, length], i) => {
    data.set(new TextEncoder().encode(tag), 12 + 16 * i)
    words(20 + 16 * i, 0, offset, 0, length)
  })
  words(92 + 18, 2048)
  words(148 + 74, 1900, 500)
  words(228, 0, 0x5000, 4)
  // Unicode format 4 maps space, f and g to glyphs 1, 2 and 3.
  words(236, 0, 1, 3, 1, 0, 12)
  words(248, 4, 40, 0, 6, 4, 1, 2, 32, 103, 65535, 0, 32, 102, 65535, -31, -100, 1, 0, 0, 0)
  words(288, 0, 1, 0, 32, 1, 3, 12, 1, 6, 1, 3, after, 2, 1, before, 2, 3, -20)
  return data
}

test('fontFaces keep only signed space adjustments, including for synthetic bold', async (t) => {
  const { prepareFonts, fontIdentity } = await loadFonts()
  const fonts = new Map()
  const invalid = suppliedFont(42, 0)
  new DataView(invalid.buffer).setUint16(250, 42) // exceeds the declared cmap
  const fontFaces = [
    { family: 'Pairs', data: suppliedFont(128, -64) },
    { family: 'Plain', data: suppliedFont(0, 0).buffer },
    { family: 'Invalid', data: invalid },
  ]
  t.after(await prepareFonts(fonts, { fontFaces }))
  const regular = fontIdentity('Pairs', fonts).embedded
  const bold = fontIdentity('Pairs', fonts, true).embedded
  assert.deepEqual(
    regular.spacePairs,
    new Map([
      ['f ', 1 / 16],
      [' g', -1 / 32],
    ]),
  )
  assert.equal(bold.syntheticBold, true)
  assert.equal(bold.spacePairs, regular.spacePairs)
  for (const name of ['Plain', 'Invalid'])
    assert.equal(fontIdentity(name, fonts).embedded.spacePairs, undefined)
})

test('device advances require a matching installed style before correcting synthetic bold italic', async (t) => {
  const { host, fontIdentity, deviceLatinWidths, latinWidths } = await loadFonts()
  const probe = (fonts) => fontIdentity('Garamond', fonts, true, true)
  const fonts = new Map()
  const cut = (bold, italic) =>
    latinWidths(fontIdentity('Garamond', fonts, bold, italic), fonts, false, false)
  const italic = cut(false, true),
    bold = cut(true, false),
    plain = cut(false, false)
  let variant = false
  // The browser emboldens the italic. Device text instead slants
  // the bold weight. A changed final ASCII width invalidates the match.
  t.after(() => {
    delete host.createElement
  })
  host.createElement = () => ({
    getContext: () => ({
      save() {},
      restore() {},
      measureText(text) {
        const table = this.font.includes('italic')
          ? italic
          : this.font.includes('bold')
            ? bold
            : plain
        const em = Number(/(\d+)px/.exec(this.font)[1])
        let units = 0
        for (const ch of text)
          units += table.ascii[ch.charCodeAt(0) - 32] + Number(variant && ch === '~')
        return { width: (units * em) / table.em }
      },
    }),
  })
  const resolve = (map) => deviceLatinWidths(probe(map), map, false, true)
  assert.equal(deviceLatinWidths(probe(fonts), fonts), undefined)
  const cutWidths = resolve(fonts)
  assert.notEqual(bold.ascii[1], italic.ascii[1])
  assert.equal(cutWidths.units('!'), bold.ascii[1])
  assert.equal(cutWidths.simulatedBold, false)
  assert.equal(resolve(new Map([['garamond', 'Private']])), undefined)
  variant = true
  assert.equal(resolve(new Map()), undefined)
  assert.equal(resolve(fonts).units('!'), bold.ascii[1])
})

test('Word preserves real marks and uses measured substitutes only for missing glyphs', async (t) => {
  const { host, fontIdentity, wordSymbolFace, wordSymbolSlot } = await loadFonts()
  const css = { family: 'Carlito', status: 'unloaded' }
  t.after(() => {
    host.fonts.delete(css)
    delete host.createElement
  })
  host.createElement = () => ({
    getContext: () => ({
      save() {},
      restore() {},
      measureText(text) {
        // Both generic stacks agree for the check mark. Two local
        // alternatives reveal fallback. The star has a real glyph.
        if (this.font.includes('"Calibri"'))
          return { width: this.font.endsWith('monospace') ? 4800 : 4100 }
        if (text === '◆') return { width: 0 }
        if (text === '✓' && this.font.includes('"MS Gothic"')) return { width: 4096 }
        return { width: 3600 }
      },
    }),
  })
  const fonts = new Map()
  const times = fontIdentity('Times New Roman', fonts)
  assert.equal(wordSymbolFace(times, fonts, '★'), undefined)
  assert.equal(wordSymbolFace(times, fonts, '◆'), undefined)
  assert.equal(wordSymbolFace(times, fonts, '✓'), 'Segoe UI Symbol')
  assert.equal(wordSymbolFace({ ...times, alias: 'Custom' }, fonts, '✓'), undefined)
  const calibri = fontIdentity('Calibri', fonts, true)
  assert.equal(wordSymbolFace(calibri, fonts, '∙'), 'Calibri')
  const slot = wordSymbolSlot(calibri, fonts, '∙', 'CALIBRI')
  assert.equal(slot.widths.symbols['∙'], 548)
  assert.equal(slot.symbols, undefined)
  assert.equal(wordSymbolFace(calibri, fonts, '▲'), 'Arial')
  host.fonts.add(css)
  assert.equal(wordSymbolFace(calibri, new Map(), '∙'), undefined)
})

test('Word retains a substitute across missing symbols until a real glyph resumes', async () => {
  const { fontParts, fontIdentity, wordSymbolSlot } = await loadFonts()
  const fonts = new Map()
  const source = 'Lucida Sans Typewriter'
  const slot = (name, ch) => ({
    wordSymbol: wordSymbolSlot(fontIdentity(name, fonts), fonts, ch, source).symbols,
  })
  const primary = {},
    check = slot('Segoe UI Symbol', '✓'),
    arrow = slot('Courier New', '→')
  const parts = Array.from(
    fontParts('✓→a→✓', (s) => (s[0] === '✓' ? check : s[0] === '→' ? arrow : primary)),
  )
  assert.deepEqual(
    parts.map((p) => p.text),
    ['✓→', 'a', '→', '✓'],
  )
  assert.equal(parts[0].font, check)
  assert.equal(parts[2].font, arrow)
})

test('Word keeps missing single-weight advances and a Roman FFN substitute', async (t) => {
  const {
    host,
    WordStyles,
    WordMeasure,
    LegacyParts,
    WordFontTable,
    wordAlternates,
    prepareFonts,
  } = await loadFonts()
  const css = { family: 'Yu Gothic UI', status: 'loaded' }
  t.after(() => {
    delete host.createElement
    host.fonts.delete(css)
  })
  host.createElement = () => ({
    getContext: () => ({
      save() {},
      restore() {},
      measureText() {
        return {
          width: this.font.endsWith('serif') && !this.font.endsWith('sans-serif') ? 3700 : 4200,
        }
      },
    }),
  })
  const run = (name, fonts = new Map()) => {
    const firstElementChild = {
      localName: 'rFonts',
      attributes: [],
      getAttribute: (k) => (k === 'w:ascii' ? name : null),
    }
    return new WordStyles(new LegacyParts(fonts), '').font([{ firstElementChild }], false)
  }
  const measure = new WordMeasure(host.createElement().getContext('2d'))
  const aliases = (name) => new Map([[name.toLowerCase(), 'Private']])
  // Compare the rendered advance in points at 11 pt with Word.
  const advance = (text, font) => (11 * measure.advance(text, font)) / font.size
  const calibri = run('Calibri')
  assert.equal(calibri.noLigatures, true)
  assert.ok(Math.abs(advance('Blue sky', calibri) - 36.48) < 0.1)
  assert.equal(run('Calibri', aliases('Calibri')).latinWidths, undefined)
  assert.equal(run('Calibri', aliases('Carlito')).latinWidths, undefined)
  for (const [name, points] of [
    ['Candara Light', 37.08],
    ['Corbel Light', 35.52],
    ['Gabriola', 27.96],
    ['Ink Free', 38.4],
  ]) {
    const font = run(name)
    assert.equal(font.identity.name, name)
    assert.ok(Math.abs(advance('Blue sky', font) - points) < 0.1, name)
    assert.equal(run(name, aliases(name)).latinWidths, undefined)
  }
  for (const name of ['Yu Gothic UI Light', 'Yu Gothic UI Semilight']) {
    assert.ok(Math.abs(advance('青い空', run(name)) - 30.96) < 0.1, name)
    assert.equal(run(name, aliases(name)).measuredAsian, undefined)
  }
  const supplied = new Map()
  const fontFaces = ['Ink Free', 'Yu Gothic UI Light'].map((family) => ({
    family,
    data: suppliedFont(0, 0),
  }))
  t.after(await prepareFonts(supplied, { fontFaces }))
  assert.equal(run('Ink Free', supplied).latinWidths, undefined)
  assert.equal(run('Yu Gothic UI Light', supplied).measuredAsian, undefined)

  const table = new WordFontTable()
  const roman = 'Missing Book Face'
  table.add(roman, undefined, undefined, true)
  const map = new Map()
  wordAlternates.set(map, table)
  assert.equal(run(roman, map).latinWidths, run('Cambria').latinWidths)
  const alias = aliases('Cambria')
  wordAlternates.set(alias, table)
  assert.equal(run(roman, alias).latinWidths, undefined)

  host.fonts.add(css)
  assert.equal(run('Yu Gothic UI Semilight').measuredAsian, undefined)
  css.family = 'Candara Light'
  assert.equal(run('Candara Light').latinWidths, undefined)
})

test('Word and slides substitute missing faces and report the requested family', async (t) => {
  const {
    host,
    runFormat,
    WordStyles,
    WordMeasure,
    LegacyParts,
    embeddedFaces,
    documentCells,
    fontWarnings,
    deviceLatinWidths,
    fontIdentity,
  } = await loadFonts()
  const family = 'Myriad Pro'
  const css = { family, status: 'loaded' }
  t.after(() => {
    delete host.createElement
    host.fonts.delete(css)
  })
  let present = false
  host.createElement = () => ({
    getContext: () => ({
      save() {},
      restore() {},
      measureText() {
        return { width: present || this.font.endsWith('monospace') ? 4200 : 3700 }
      },
    }),
  })
  const node = (localName, key, value) => ({
    localName,
    attributes: [],
    getAttribute: (k) => (key === k ? value : null),
  })
  function select(name, fonts = new Map(), slide = true, cell = undefined) {
    const props = { ...node('rPr', 'i', '1'), firstElementChild: node('latin', 'typeface', name) }
    return runFormat(
      { bodies: [], theme: { fonts }, cell },
      [],
      1,
      slide && !cell,
      slide,
    )(props, false).font
  }
  const fonts = new Map()
  const warnings = []
  documentCells(fonts).listener = (w) => warnings.push([w.code, w.family, w.reason])
  // Empty defaults let the reader resolve the run without a browser DOM.
  const firstElementChild = {
    localName: 'rPrDefault',
    nextElementSibling: { localName: 'pPrDefault' },
  }
  const styles = { firstElementChild: { localName: 'docDefaults', firstElementChild } }
  const word = new WordStyles({ fonts, link() {}, xml: () => styles }, '')
  const run = (name) => word.font([{ firstElementChild: node('rFonts', 'w:ascii', name) }], false)
  const binary = (name, map = new Map()) =>
    new WordStyles(new LegacyParts(map), '').font(
      [{ firstElementChild: node('rFonts', 'w:ascii', name) }],
      false,
    ).latinWidths
  assert.equal(binary('Cambria')?.ascii[0], 451)
  assert.equal(binary('Century')?.classicPair(65, 86), -227 / 2048)
  assert.equal(binary('Cambria', new Map([['cambria', 'Private']])), undefined)
  const supplied = new Map([['display', 'Private']])
  const regular = { ascent: 0.8, leading: 1.15 }
  const classic = new WordStyles({ fonts: supplied, link() {}, xml: () => styles }, '')
  const display = [{ firstElementChild: node('rFonts', 'w:ascii', 'Display') }]
  assert.equal(classic.font(display, false).kerning, 'none')
  embeddedFaces.set(supplied, new Map([['display', new Map([['embedRegular', regular]])]]))
  assert.equal(classic.font(display, false).kerning, 'none')
  const explicit = { firstElementChild: node('kern', 'w:val', '2') }
  assert.equal(classic.font([...display, explicit], false).kerning, 'normal')
  const latin = run('Palatino')
  assert.equal(latin.identity.name, 'Palatino Linotype')
  assert.equal(latin.face, run('Palatino Linotype').face)
  documentCells(fonts).preset(latin.declaredPreset)
  const font = select(family, fonts)
  assert.equal(font.identity.name, 'Segoe UI')
  assert.equal(font.face, select('Segoe UI').face)
  assert.equal(font.identity.italic, true)
  const report = fontWarnings(fonts)
  report(font)
  report(select(family, fonts))
  assert.deepEqual(warnings, [
    ['font-metrics-fallback', 'Palatino', 'font-unavailable'],
    ['font-metrics-fallback', family, 'font-unavailable'],
  ])

  const light = run('Myriad Pro Light')
  assert.equal(light.identity.name, 'Segoe UI Light')
  assert.ok(light.latinWidths)
  assert.equal(light.latinWidths, run('Segoe UI Light').latinWidths)
  assert.equal(light.latinWidths.ascii['i'.charCodeAt(0) - 32], 420)
  const profile = (name, bold = false, italic = false, fonts = new Map()) =>
    deviceLatinWidths(fontIdentity(name, fonts, bold, italic), fonts, true, true)
  assert.equal(profile('Segoe UI Light', true, true).units('i'), 428)
  const adjustment = (face, text) => profile(face).pair(text.charCodeAt(0), text.charCodeAt(1))
  assert.equal(adjustment('Segoe UI', 'Y.'), -195 / 2048)
  assert.equal(adjustment('Segoe UI Light', 'Yo'), -274 / 2048)
  // A direct Word run can enable classic kerning despite empty defaults.
  // Its punctuation forms differ from the slide device pairs.
  const kerned = (name) =>
    word.font(
      [
        {
          firstElementChild: {
            ...node('rFonts', 'w:ascii', name),
            nextElementSibling: node('kern', 'w:val', '2'),
          },
        },
      ],
      false,
    ).latinWidths
  const measure = new WordMeasure(host.createElement().getContext('2d'))
  const century = run('Century')
  for (const [curly, plain] of [
    ['“Hi”', '"Hi"'],
    ['‘Hi’', "'Hi'"],
  ])
    assert.equal(measure.advance(curly, century), measure.advance(plain, century))
  const ui = kerned('Segoe UI')
  assert.equal(ui.classicPair(65, 86), -117 / 2048)
  assert.equal(ui.classicPair(107, 45), -139 / 2048)
  assert.equal(adjustment('Segoe UI', 'k-'), 0)
  assert.equal(kerned('Tahoma').classicPair(84, 59), -190 / 2048)
  assert.equal(adjustment('Tahoma', 'T;'), 0)
  assert.equal(profile('Microsoft Sans Serif', true).simulatedBold, true)
  assert.equal(profile('Tahoma', true).units('0'), 1304)
  assert.equal(adjustment('Tahoma', 'Te'), -209 / 2048)
  assert.equal(profile('Tahoma', false, false, new Map([['tahoma', 'Private']])), undefined)
  const subset = { family: 'Segoe UI Light', status: 'loaded' }
  host.fonts.add(subset)
  try {
    assert.equal(profile('Segoe UI Light'), undefined)
  } finally {
    host.fonts.delete(subset)
  }
  assert.equal(select('MYRIAD PRO LIGHT').identity.name, 'Segoe UI Light')
  assert.equal(select('Helvetica Neue').identity.name, 'Arial')
  assert.equal(select('Myriad Pro Light Cond').identity.name, 'Segoe UI Light')
  assert.equal(select('Helvetica Neue Light').identity.name, 'Helvetica Neue Light')
  assert.equal(select('Myriad Web Pro').identity.name, 'Myriad Web Pro')
  assert.equal(select(family, new Map(), false).identity.name, family)
  assert.equal(select(family, fonts, true, {}).identity.name, 'Segoe UI')
  assert.equal(select(family, fonts, false, {}).identity.name, family)
  assert.equal(select(family, new Map([['myriad pro', 'Private']])).identity.alias, 'Private')
  assert.equal(select(family, new Map([['segoe ui', family]])).identity.name, family)
  host.fonts.add(css)
  assert.equal(select(family).identity.name, family)
  host.fonts.delete(css)
  present = true
  assert.equal(binary('Cambria'), undefined)
  assert.equal(binary('Century'), undefined)
  assert.equal(profile('Tahoma'), undefined)
  assert.equal(select(family).identity.name, family)
})

test('slides fit missing or verified Cambria Math text and preserve supplied faces', async (t) => {
  const { host, fontIdentity, prepareRomanWidths } = await loadFonts()
  const family = 'Cambria Math'
  const css = { family, status: 'loaded' }
  t.after(() => {
    delete host.createElement
    host.fonts.delete(css)
  })
  let present = false
  host.createElement = () => ({
    getContext: () => ({
      save() {},
      restore() {},
      measureText() {
        return { width: present || this.font.endsWith('monospace') ? 4000 : 3600 }
      },
    }),
  })
  function profile(kern = false, traits = {}) {
    const fonts = new Map()
    const run = { font: { identity: { ...fontIdentity(family, fonts), ...traits } } }
    prepareRomanWidths({ theme: { fonts } }, run, kern)
    return run.substituteWidths
  }
  const plain = profile()
  assert.equal(plain.nominal('U'), 1327 / 2048)
  assert.equal(plain.nominal(' '), 451 / 2048)
  assert.equal(plain.nominal('+'), 1530 / 2048)
  assert.equal(plain.nominal('字'), 0)
  assert.equal(plain.pairs, undefined)
  assert.equal(profile(false, { bold: true }).nominal('+'), 1501 / 2048)
  const pairs = profile(true).pairs
  assert.equal(pairs.get('ΥΑ'), -182 / 2048)
  assert.equal(profile(true, { alias: 'Custom' }), undefined)
  assert.equal(profile(true, { embedded: {} }), undefined)
  host.fonts.add(css)
  assert.equal(profile(), undefined)
  host.fonts.delete(css)
  present = true
  assert.equal(profile(), undefined)

  // A synthetic bold cut must agree with the upright advances and
  // pair positions. A one-unit difference leaves it to the browser.
  let altered = ''
  host.createElement = () => ({
    getContext: () => ({
      save() {},
      restore() {},
      measureText(text) {
        const em = Number(/(\d+)px/.exec(this.font)[1])
        let width = 0
        for (const ch of text) width += plain.nominal(ch)
        if (this.fontKerning === 'normal') width += pairs.get(text) ?? 0
        if (this.font.includes('bold') && text === altered) width += 1 / 2048
        return { width: width * em }
      },
    }),
  })
  assert.equal(profile(true, { bold: true }).nominal('+'), 1501 / 2048)
  for (altered of ['~', 'λ', 'AV']) assert.equal(profile(true, { bold: true }), undefined)
})

test('PowerPoint zero disables inherited kana kerning but keeps stop handling', async () => {
  const { runFormat } = await loadFonts()
  const node = (localName, props, firstElementChild) => ({
    localName,
    firstElementChild,
    attributes: [],
    getAttribute: (key) => props[key] ?? null,
  })
  const ea = node('ea', { typeface: 'Noto Sans JP' })
  const defaults = node('defRPr', { lang: 'ja-JP', sz: '1100', kern: '1100' }, ea)
  const style = runFormat({ bodies: [], theme: { fonts: new Map() } }, [defaults], 1, true)
  const inherited = style(node('rPr', {}), true)
  const off = style(node('rPr', { kern: '0' }), true)
  assert.ok(inherited.kernFace)
  assert.equal(off.kernFace, undefined)
  assert.equal(off.stopFace, inherited.kernFace)
  assert.equal(style(node('rPr', { kern: '1200' }), true).kernFace, undefined)
  const table = (...defs) =>
    runFormat(
      { bodies: [], cell: node('tcPr', {}), theme: { fonts: new Map() } },
      defs,
      1,
      false,
      true,
    )
  const regular = node('rPr', { lang: 'ja-JP', sz: '1200' }, ea)
  assert.ok(style(regular, true).kernFace)
  for (const typeface of ['Noto Serif JP', 'Noto Sans SC']) {
    const run = node('rPr', { lang: 'ja-JP', sz: '1200' }, node('ea', { typeface }))
    assert.equal(table()(run, true).kernFace, undefined)
    assert.ok(style(run, true).kernFace)
  }
  const implicit = table()(regular, true)
  assert.equal(implicit.kernFace, undefined)
  assert.equal(implicit.stopFace, inherited.kernFace)
  assert.equal(table(defaults)(regular, true).kernFace, inherited.kernFace)
  assert.equal(
    table()(node('rPr', { lang: 'ja-JP', sz: '1200', kern: '1200' }, ea), true).kernFace,
    inherited.kernFace,
  )
})

test('PowerPoint respects kana language boundaries and leaves justified stops unkerned', async (t) => {
  const { host, layoutText } = await loadFonts()
  const node = slideNode
  const c = {
    fontKerning: 'auto',
    textRendering: 'auto',
    save() {},
    restore() {},
    measureText(text) {
      const size = Number(/([\d.]+)px/.exec(this.font)[1])
      const paired = this.fontKerning === 'normal' && ['して', 'て、', 'て。'].includes(text)
      return { width: size * (text.length - (paired ? 0.2 : 0)) }
    },
  }
  host.createElement = () => ({ getContext: () => c })
  t.after(() => {
    delete host.createElement
  })
  const run = (text, altLang, lang = 'ja-JP') =>
    node(
      'r',
      {},
      node(
        'rPr',
        { lang, altLang, sz: '1000', kern: '100' },
        node('ea', { typeface: 'Noto Sans JP' }),
      ),
      { ...node('t'), textContent: text },
    )
  const layout = (algn, ...runs) => {
    const body = node('txBody', {}, node('p', {}, node('pPr', { algn }), ...runs))
    body.namespaceURI = 'http://schemas.openxmlformats.org/drawingml/2006/main'
    const cell = {
      ...node('tcPr'),
      ownerDocument: {
        documentElement: {
          namespaceURI: 'http://schemas.openxmlformats.org/presentationml/2006/main',
        },
      },
    }
    const { rows } = layoutText(
      { c, theme: { fonts: new Map() }, bodies: [body], styles: [], cell, width: 52, wrap: true },
      1,
    )
    return rows.map((row) => row.runs.map((run) => run.text).join(''))
  }
  // Four 10 pt glyphs fit in 39 pt only with the 2 pt pair adjustment.
  assert.deepEqual(layout('l', run('青し'), run('て空')), ['青して空'])
  assert.deepEqual(layout('l', run('青し', 'en-US'), run('て空')), ['青して', '空'])
  assert.deepEqual(layout('l', run('青し', 'en-US'), run('て空', 'en-US')), ['青して空'])
  assert.deepEqual(layout('l', run('青し', 'en-US'), run('て空', 'en-GB')), ['青して', '空'])
  assert.deepEqual(layout('l', run('青し'), run('て空', undefined, 'ja')), ['青して', '空'])
  assert.deepEqual(layout('just', run('青して空')), ['青して空'])
  for (const stop of ['、', '。']) {
    assert.deepEqual(layout('l', run('青て' + stop + '空')), ['青て' + stop + '空'])
    for (const algn of ['just', 'dist'])
      assert.deepEqual(layout(algn, run('青て' + stop + '空')), ['青て' + stop, '空'])
  }
})

test('PowerPoint table kana inherit only the matching master kerning threshold', async (t) => {
  const { host, layoutText } = await loadFonts()
  const c = { save() {}, restore() {}, measureText: (text) => ({ width: 16 * text.length }) }
  host.createElement = () => ({ getContext: () => c })
  t.after(() => {
    delete host.createElement
  })
  const node = slideNode
  const cell = {
    ...node('tcPr'),
    ownerDocument: {
      documentElement: {
        namespaceURI: 'http://schemas.openxmlformats.org/presentationml/2006/main',
      },
    },
  }
  const cellStyle = node(
    'otherStyle',
    {},
    node('defPPr', {}, node('defRPr', { kern: '1200' })),
    node('lvl2pPr', { marL: '914400' }, node('defRPr', { kern: '1200', sz: '3300', b: '1' })),
    node('lvl3pPr', {}, node('defRPr', { kern: '2400' })),
  )
  const paragraph = (lvl, kern, local) =>
    node(
      'p',
      {},
      node('pPr', { lvl }, node('defRPr', { kern: local })),
      node(
        'r',
        {},
        node('rPr', { lang: 'ja-JP', sz: '1400', kern }, node('ea', { typeface: 'Noto Sans JP' })),
        { ...node('t'), textContent: 'し' },
      ),
    )
  const local = node('defRPr', { kern: '0' })
  local.parentElement = node('defPPr', {}, local)
  const list = node(
    'lstStyle',
    {},
    local.parentElement,
    node('lvl4pPr', {}, node('defRPr', { kern: '1200' })),
  )
  const body = node(
    'txBody',
    {},
    list,
    paragraph('0'),
    paragraph('1'),
    paragraph('2'),
    paragraph('1', '0'),
    paragraph('1', undefined, '0'),
    paragraph('2', '1200'),
    paragraph('3'),
  )
  const { rows } = layoutText(
    {
      c,
      theme: { fonts: new Map() },
      bodies: [body],
      styles: [],
      cell,
      cellStyle,
      width: 240,
      wrap: true,
    },
    1,
  )
  assert.deepEqual(
    rows.map((row) => !!row.runs[0].kernFace),
    [false, true, false, false, false, true, true],
  )
  assert.equal(rows[1].left, 0)
  assert.equal(rows[1].runs[0].font.identity.bold, false)
})

test('PowerPoint leaves regular Yu Gothic Light and Medium kana unkerned', async () => {
  const { runFormat } = await loadFonts()
  const node = slideNode
  const select = (typeface, b = '0', fonts = new Map()) => {
    const properties = node(
      'rPr',
      { sz: '1200', lang: 'ja-JP', kern: '100', b },
      node('ea', { typeface }),
    )
    return runFormat({ bodies: [], theme: { fonts } }, [], 1, true)(properties, true).kernFace
  }
  for (const family of ['Yu Gothic Medium', '游ゴシック Medium', 'Yu Gothic Light']) {
    assert.equal(select(family), undefined)
    assert.ok(select(family, '1'))
    assert.ok(select(family, '0', new Map([[family.toLowerCase(), 'Other Face']])))
  }
  assert.ok(select('Yu Gothic UI'))
  assert.ok(select('Noto Sans JP'))
})

function slideNode(localName, props = {}, ...children) {
  for (let i = 1; i < children.length; i++) children[i - 1].nextElementSibling = children[i]
  return {
    localName,
    children,
    firstElementChild: children[0],
    attributes: [],
    getAttribute: (k) => props[k] ?? null,
  }
}

test('worksheet shapes use scaled font cells and independent list margins', async () => {
  const { layoutText } = await loadFonts()
  const c = { save() {}, restore() {}, measureText: (text) => ({ width: 8 * text.length }) }
  const node = slideNode
  const run = (typeface, sz = '1000', baseline) =>
    node('r', {}, node('rPr', { sz, baseline }, node('latin', { typeface })), {
      ...node('t'),
      textContent: 'X',
    })
  const jp = 'MS PGothic'
  const body = node(
    'txBody',
    {},
    node('p', {}, node('pPr', { lvl: '1', indent: '0' }), run(jp, '1000', '30000')),
    node('p', {}, node('pPr', { lvl: '1', marL: '0' }), run('Calibri')),
    node('p', {}, node('pPr', { lvl: '2' }, node('buChar', { char: '•' })), run(jp, '1125')),
  )
  body.parentElement = node(
    'sp',
    {},
    node('spPr', {}, node('xfrm', { rot: '5400000' }), node('prstGeom', { prst: 'ellipse' })),
    body,
  )
  body.parentElement.parentElement = node('grpSp')
  body.namespaceURI = 'http://schemas.openxmlformats.org/drawingml/2006/spreadsheetDrawing'
  const layout = (scale = 1, fonts = new Map()) =>
    layoutText({ c, theme: { fonts }, bodies: [body], styles: [], width: 240, wrap: true }, scale)
  const { rows, y } = layout()
  const pt = (value) => Number((value * 0.75).toFixed(3))
  assert.deepEqual(
    rows.map((row) => pt(row.top)),
    [10.095, 22.52, 36.565],
  )
  assert.equal(pt(y), 39.835)
  assert.deepEqual(
    rows.map((row) => pt(row.left + (row.bullet?.offset ?? 0))),
    [36, 0, 72],
  )
  assert.equal(rows[2].left - 96, rows[2].bullet.width)
  assert.equal(pt(layout(0.8).rows[1].top), 18.015)
  assert.equal(pt(layout(1, new Map([['ms pgothic', 'Private']])).rows[1].top), 21.52)
  // Raised ink shrinks while the cell keeps its full authored em.
  const first = rows[0].runs[0]
  assert.equal(pt(first.font.size), 6.665)
  assert.equal(pt(first.shift), 3)
})

test('worksheet marks use the last run size and the mark face', async () => {
  const { layoutText } = await loadFonts()
  const c = { save() {}, restore() {}, measureText: (text) => ({ width: 8 * text.length }) }
  const node = slideNode
  const format = (tag, typeface, sz) => node(tag, { sz }, node('latin', { typeface }))
  const run = (size) =>
    node('r', {}, format('rPr', 'MS PGothic', size), { ...node('t'), textContent: 'A' })
  const mark = () => format('endParaRPr', 'Meiryo', '1800')
  const body = node(
    'txBody',
    {},
    node('p', {}, run('800'), mark()),
    node('p', {}, run('1600'), run('800'), mark()),
    node('p', {}, run('800'), run('1600'), mark()),
    node('p', {}, mark()),
  )
  body.namespaceURI = 'http://schemas.openxmlformats.org/drawingml/2006/spreadsheetDrawing'
  const { rows, y } = layoutText(
    { c, theme: { fonts: new Map() }, bodies: [body], styles: [], width: 240, wrap: true },
    1,
  )
  // The second line combines the 16 pt Japanese ascent with the
  // descent of an 8 pt mark. Only the empty line uses an 18 pt cell.
  assert.equal(rows.length, 4)
  assert.equal(Number((y * 0.75).toFixed(3)), 15.6 + 21.47 + 31.2 + 35.1)
})

test('worksheet Japanese advances survive substitution and hanging respects line rules', async (t) => {
  const { host, layoutText, japaneseWidths } = await loadFonts()
  let grouped = false
  let changed = false
  const c = {
    save() {},
    restore() {},
    measureText(text) {
      const size = Number(/([\d.]+)px/.exec(this.font)[1])
      if (grouped && this.font.includes('"Yu Mincho"')) {
        const bold = this.font.startsWith('bold')
        const cut = japaneseWidths.get(bold ? 'Yu Mincho Demibold' : 'Yu Mincho')
        const units = Array.from(text, (ch) =>
          !bold && changed && ch === '~' ? 0 : (cut.ascii[ch.charCodeAt(0) - 32] ?? cut.em),
        )
        return { width: (units.reduce((sum, x) => sum + x, 0) * size) / cut.em }
      }
      // Simulate a missing local face. The CJK fallback occupies a full em.
      const alternate = this.font.endsWith('monospace') || this.font.endsWith('JP", serif')
      return { width: size * text.length * (alternate ? 0.75 : 1) }
    },
  }
  host.createElement = () => ({ getContext: () => c })
  t.after(() => {
    delete host.createElement
  })
  const node = slideNode
  const layout = (
    text,
    width,
    flags = {},
    fonts = new Map(),
    bold = false,
    name = 'MS PGothic',
  ) => {
    const rp = node(
      'rPr',
      { sz: '1000', lang: 'ja-JP', b: bold ? '1' : '0' },
      node('latin', { typeface: name }),
      node('ea', { typeface: name }),
    )
    const pp = node(
      'pPr',
      flags,
      ...(flags.lvl ? [node('buAutoNum', { type: 'arabicPeriod' })] : []),
    )
    const body = node(
      'txBody',
      {},
      node('p', {}, pp, node('r', {}, rp, { ...node('t'), textContent: text })),
    )
    body.namespaceURI = 'http://schemas.openxmlformats.org/drawingml/2006/spreadsheetDrawing'
    return layoutText(
      { c, theme: { fonts }, bodies: [body], styles: [], width: width / 0.75, wrap: true },
      1,
    ).rows
  }
  const lengths = (rows) => rows.map((r) => r.runs.map((v) => v.text).join(''))
  const pt = (n) => Number((0.75 * n).toFixed(3))
  const phrase = '東西南北春夏秋。冬'
  assert.deepEqual(lengths(layout(phrase, 70)), ['東西南北春夏秋。', '冬'])
  assert.deepEqual(lengths(layout(phrase, 70, { hangingPunct: '0' })), ['東西南北春夏', '秋。冬'])
  assert.deepEqual(lengths(layout(phrase, 70, { eaLnBrk: '0' })), ['東西南北春夏秋', '。冬'])
  const first = layout('きょう', 90, { lvl: '1' })[0]
  assert.equal(pt(first.left), 43.03)
  assert.equal(pt(first.width), 22.775)
  assert.equal(pt(first.runs[0].measured.inkAdvance), 8.44)
  assert.equal(pt(layout('きょう', 90, {}, new Map(), true)[0].width), 22.89)
  const aliases = new Map([['ms pgothic', 'Private']])
  assert.equal(pt(layout('きょう', 90, {}, aliases)[0].width), 30)
  // UI families have proportional kana and separate bold advances.
  const widths = (family, bold) =>
    ['かなのカナ', 'Green 1208'].map((text) =>
      pt(layout(text, 90, {}, new Map(), bold, family)[0].width),
    )
  assert.deepEqual(widths('Yu Gothic UI', false), [39.82, 50.755])
  assert.deepEqual(widths('游ゴシック UI', true), [40.8, 50.565])
  assert.deepEqual(widths('Meiryo UI', false), [40.045, 57.37])
  assert.deepEqual(widths('メイリオ UI', true), [43.07, 62.045])
  // Bold on a light cut or the base Mincho preserves that design,
  // with compressed glyphs. Named heavier cuts have their own widths.
  assert.deepEqual(widths('メイリオ', true), [50, 62.045])
  assert.deepEqual(widths('游ゴシック', true), [50, 55.27])
  assert.deepEqual(widths('Yu Gothic Medium', true), [49.05, 51.94])
  assert.deepEqual(widths('Yu Gothic UI Semilight', true), [39.065, 47.325])
  assert.deepEqual(widths('Yu Gothic UI Semibold', false), [40.8, 50.565])
  assert.deepEqual(widths('Yu Mincho', false), [50, 51.84])
  assert.deepEqual(widths('游明朝', true), [49.05, 50.87])
  assert.deepEqual(widths('Yu Mincho Demibold', false), [50, 52.01])
  assert.deepEqual(widths('ＭＳ 明朝', true), [50.2, 50.4])
  assert.deepEqual(widths('MS UI Gothic', true), [40.24, 48.715])
  const mixed = (typeface) => {
    const run = (name, b) =>
      node('r', {}, node('rPr', { sz: '1000', lang: 'ja-JP', b }, node('ea', { typeface: name })), {
        ...node('t'),
        textContent: '春',
      })
    const body = node('txBody', {}, node('p', {}, run('Yu Mincho', '0'), run(typeface, '1')))
    body.namespaceURI = 'http://schemas.openxmlformats.org/drawingml/2006/spreadsheetDrawing'
    return pt(
      layoutText(
        { c, theme: { fonts: new Map() }, bodies: [body], styles: [], width: 100, wrap: true },
        1,
      ).y,
    )
  }
  assert.equal(mixed('Yu Mincho'), 16.73)
  assert.equal(mixed('Yu Mincho Demibold'), 16.89)
  // A grouped heavy face must match both designs. One unrelated
  // advance in the regular cut leaves the local bold face intact.
  grouped = true
  assert.deepEqual(widths('Yu Mincho', true), [49.05, 50.87])
  changed = true
  assert.deepEqual(widths('Yu Mincho', true), [50, 52.01])
})

test('worksheet labels use missing Latin advances and warn once per authored face', async (t) => {
  const { host, layoutText, documentCells } = await loadFonts()
  let courier = 0
  const c = {
    save() {},
    restore() {},
    measureText(text) {
      const size = Number(/([\d.]+)px/.exec(this.font)[1])
      if (courier && /px "?Courier"?(?:,|$)/.test(this.font))
        return { width: (size * text.length * courier) / 2048 }
      const alternate = this.font.endsWith('monospace') && !this.font.includes('Local Test')
      return { width: size * text.length * (alternate ? 0.75 : 1) }
    },
  }
  const css = { family: 'CSS Test', status: 'loaded' }
  host.fonts.add(css)
  host.createElement = () => ({ getContext: () => c })
  t.after(() => {
    delete host.createElement
    host.fonts.delete(css)
  })
  const node = slideNode
  const layout = (typeface, fonts = new Map(), bold = false, extra = {}) => {
    const rp = node(
      'rPr',
      { sz: '1000', lang: 'en-US', b: bold ? '1' : '0', ...extra },
      node('latin', { typeface }),
    )
    const body = node(
      'txBody',
      {},
      node('p', {}, node('r', {}, rp, { ...node('t'), textContent: 'Green Park 2028' })),
    )
    body.namespaceURI = 'http://schemas.openxmlformats.org/drawingml/2006/spreadsheetDrawing'
    const { rows, y } = layoutText(
      { c, theme: { fonts }, bodies: [body], styles: [], width: 300, wrap: true },
      1,
    )
    const pt = (n) => Number((n * 0.75).toFixed(3))
    return [rows[0].runs[0].font.identity.name, pt(rows[0].width), pt(y)]
  }
  const fonts = new Map()
  const events = []
  documentCells(fonts).listener = (event) => events.push(event)
  assert.deepEqual(layout('Panel Mystery', fonts), ['Calibri', 67.785, 12.205])
  assert.deepEqual(layout('Panel Mystery', fonts, true), ['Calibri', 68.77, 12.205])
  assert.deepEqual(layout('Arial', fonts), ['Arial', 76.15, 11.5])
  assert.deepEqual(layout('Myriad Pro', fonts), ['Segoe UI', 72.63, 13.3])
  assert.deepEqual(
    events,
    ['Panel Mystery', 'Arial', 'Myriad Pro'].map((family) => ({
      code: 'font-metrics-fallback',
      reason: 'font-unavailable',
      family,
      provenance: 'preset',
    })),
  )
  assert.deepEqual(layout('Helvetica'), ['Arial', 76.15, 11.5])
  assert.deepEqual(layout('Courier'), ['Courier New', 90, 11.33])
  // Local Courier keeps its own name, including when it matches the
  // complete monospaced cut. A different local design stays untouched.
  courier = 1229
  assert.deepEqual(layout('Courier'), ['Courier', 90, 11.33])
  courier = 1024
  assert.deepEqual(layout('Courier'), ['Courier', 75, 12])
  courier = 0
  assert.deepEqual(layout('MS Sans Serif', new Map(), true), [
    'Microsoft Sans Serif',
    75.975,
    11.32,
  ])
  assert.deepEqual(layout('Times New Roman'), ['Times New Roman', 67.76, 11.5])
  assert.deepEqual(layout('Aptos'), ['Aptos', 71.205, 12.205])
  // A positive threshold enables pair positioning at the requested
  // size. The bold Aptos example includes a negative half step.
  const active = { sz: '1400', kern: '1200' }
  assert.equal(layout('Aptos', fonts, true, active)[1], 102.76)
  assert.equal(layout('Aptos', fonts, true, { ...active, kern: '1500' })[1], 103.355)
  assert.equal(layout('Segoe UI', fonts, false, active)[1], 101.04)
  assert.equal(layout('Palatino Linotype', fonts, false, active)[1], 101.1)
  // If the metric substitute is also absent, an active threshold
  // must not replace the nominal design with an unrelated font.
  assert.equal(layout('Arial', fonts, false, active)[1], 106.61)
  assert.equal(layout('Times New Roman', fonts, false, active)[1], 94.86)
  assert.equal(layout('Calibri', fonts, false, active)[1], 94.885)
  assert.equal(
    layout('Times New Roman', new Map([['liberation serif', 'Private']]), false, active)[1],
    210,
  )
  assert.deepEqual(layout('CSS Test'), ['CSS Test', 150, 12])
  assert.deepEqual(layout('Local Test'), ['Local Test', 150, 12])
  assert.deepEqual(layout('Arial', new Map([['arial', 'Private']])), ['Arial', 150, 12])
})

test('worksheet East Asian glyphs use their own line cells beside Western runs', async (t) => {
  const { host, layoutText } = await loadFonts()
  const c = {
    save() {},
    restore() {},
    measureText(text) {
      const size = Number(/([\d.]+)px/.exec(this.font)[1])
      const alternate = this.font.endsWith('monospace') || this.font.endsWith('JP", serif')
      return { width: size * text.length * (alternate ? 0.75 : 1) }
    },
  }
  host.createElement = () => ({ getContext: () => c })
  t.after(() => {
    delete host.createElement
  })
  const node = slideNode
  const root = node(
    'themeElements',
    {},
    node(
      'fontScheme',
      {},
      node(
        'minorFont',
        {},
        node('latin', { typeface: 'Calibri' }),
        node('ea', { typeface: '' }),
        node('font', { script: 'Hans', typeface: 'SimSun' }),
        node('font', { script: 'Jpan', typeface: 'MS PGothic' }),
      ),
    ),
  )
  const pitch = (typeface, lang = 'ja-JP', fonts = new Map(), text = '春夏', options = {}) => {
    const rp = node(
      'rPr',
      { sz: '1000', lang, ...options },
      node('latin', { typeface: 'Calibri' }),
      ...(typeface ? [node('ea', { typeface })] : []),
    )
    const p = node('p', {}, node('r', {}, rp, { ...node('t'), textContent: text }))
    const body = node('txBody', {}, p)
    body.namespaceURI = 'http://schemas.openxmlformats.org/drawingml/2006/spreadsheetDrawing'
    const { rows, y } = layoutText(
      { c, theme: { fonts, root }, bodies: [body], styles: [], width: 200, wrap: true },
      1,
    )
    if (options.b) assert.equal(Number((rows[0].width * 0.75).toFixed(3)), 22.09)
    return Number((y * 0.75).toFixed(3))
  }
  assert.equal(pitch('Arial'), 17.155)
  assert.equal(pitch('Calibri', 'en-US'), 17.155)
  assert.equal(pitch('Aptos', 'zh-CN'), 17.155)
  assert.equal(pitch('Panel Unknown Sans'), 17.155)
  assert.equal(pitch('Times New Roman'), 13)
  assert.equal(pitch('+mn-ea', 'en-US'), 17.155)
  assert.equal(pitch('+mn-ea', 'zh-CN'), 13)
  assert.equal(pitch('+mn-ea', 'ja-JP'), 13)
  assert.equal(pitch(undefined, 'en-US'), 17.155)
  assert.equal(pitch(undefined, 'en-US', new Map(), '春夏', { altLang: 'ja-JP' }), 13)
  assert.equal(pitch('Times New Roman', 'en-US', new Map(), '、。', { sz: '1100', b: '1' }), 14.3)
  assert.equal(pitch('Arial', 'ja-JP', new Map(), 'AB'), 12.205)
  assert.equal(pitch('Arial', 'ja-JP', new Map([['arial', 'Private']])), 12)
})

test('PowerPoint tables let Japanese stops hang when the preceding text fits', async (t) => {
  const { host, layoutText } = await loadFonts()
  const c = {
    save() {},
    restore() {},
    measureText(text) {
      const size = Number(/([\d.]+)px/.exec(this.font)[1])
      return { width: size * text.length }
    },
  }
  host.createElement = () => ({ getContext: () => c })
  t.after(() => {
    delete host.createElement
  })
  const node = slideNode
  const layout = (text, props = {}) => {
    const face = { typeface: 'Yu Gothic' }
    const style = node('rPr', { lang: 'ja-JP', sz: '1000' }, node('latin', face), node('ea', face))
    const r = node('r', {}, style, { ...node('t'), textContent: text })
    const p = node('p', {}, node('pPr', props), r)
    const body = node('txBody', {}, p)
    body.namespaceURI = 'http://schemas.openxmlformats.org/drawingml/2006/main'
    const doc = {
      documentElement: {
        namespaceURI: 'http://schemas.openxmlformats.org/presentationml/2006/main',
      },
    }
    const cell = { ...node('tcPr'), ownerDocument: doc }
    const { rows, y } = layoutText(
      { c, theme: { fonts: new Map() }, bodies: [body], styles: [], cell, width: 80, wrap: true },
      1,
    )
    return [rows.map((row) => row.runs.map((run) => run.text).join('')), Math.round(y * 0.75)]
  }
  // Six 10 pt characters fill the cell. Moving the last pair to
  // the next line would add a third line to the measured row.
  for (const mark of '、。，．') {
    const head = '東西南北春夏' + mark
    assert.deepEqual(layout(head + '秋冬季節行'), [[head, '秋冬季節行'], 24])
    assert.deepEqual(layout(head), [[head], 12])
  }
  const text = '東西南北春夏、秋冬季節行'
  assert.deepEqual(layout(text, { hangingPunct: '0' }), [['東西南北春', '夏、秋冬季節', '行'], 36])
  assert.deepEqual(layout(text, { eaLnBrk: '0', hangingPunct: '0' }), [
    ['東西南北春夏', '、秋冬季節行'],
    24,
  ])
  assert.deepEqual(layout('東西南北春夏・秋冬季節行'), [['東西南北春', '夏・秋冬季節', '行'], 36])
})

test('PowerPoint tables distribute characters after wrapping and justify by run language', async (t) => {
  const { host, layoutText } = await loadFonts()
  const node = slideNode
  const c = {
    save() {},
    restore() {},
    measureText(text) {
      const size = Number(/([\d.]+)px/.exec(this.font)[1])
      let width = 0
      for (const ch of text) width += ch === ' ' ? 0.25 : ch.charCodeAt(0) < 128 ? 0.504 : 1
      return { width: size * width }
    },
  }
  host.createElement = () => ({ getContext: () => c })
  t.after(() => {
    delete host.createElement
  })
  const face = { typeface: 'Example Sans' }
  const run = (text, lang = 'en-US', altLang) =>
    node(
      'r',
      {},
      node('rPr', { lang, altLang, sz: '1000' }, node('latin', face), node('ea', face)),
      {
        ...node('t'),
        textContent: text,
      },
    )
  const layout = (props, ...content) => {
    const body = node('txBody', {}, node('p', {}, node('pPr', props), ...content))
    body.namespaceURI = 'http://schemas.openxmlformats.org/drawingml/2006/main'
    const doc = {
      documentElement: {
        namespaceURI: 'http://schemas.openxmlformats.org/presentationml/2006/main',
      },
    }
    const cell = { ...node('tcPr'), ownerDocument: doc }
    const { rows } = layoutText(
      { c, theme: { fonts: new Map() }, bodies: [body], styles: [], cell, width: 80, wrap: true },
      1,
    )
    return rows
  }
  const positions = (algn, ...content) =>
    layout({ algn }, ...content).map((row) => {
      let x = row.left
      return row.runs.map((r) => {
        const start = Math.round(x * 75) / 100
        x += r.width
        return start
      })
    })
  const ja = 'ja-JP'
  // A fresh line fits twelve Latin letters. Slash and run boundaries
  // do not split a word. A hard hyphen still supplies a legal break.
  const lines = (props, ...runs) =>
    layout(props, ...runs).map((row) => row.runs.map((r) => r.text).join(''))

  // Japanese line-start rules use the run's language or alternate
  // language, even for Western marks. Kana alone do not select them.
  const lead = '青山白雲春夏'
  const marks = () => [run(lead, ja), run('!?', 'en-US', ja), run('桜', ja)]
  assert.deepEqual(lines({}, ...marks()), ['青山白雲春', '夏!?桜'])
  assert.deepEqual(lines({ eaLnBrk: '0' }, ...marks()), [lead, '!?桜'])
  assert.deepEqual(lines({}, run(lead, ja), run('!?'), run('桜', ja)), [lead, '!?桜'])
  assert.deepEqual(lines({}, run(lead + 'ッ秋', 'en-JP')), [lead, 'ッ秋'])
  assert.deepEqual(lines({}, run(lead, ja), node('br'), run('!?', ja)), [lead, '!?'])
  assert.deepEqual(lines({}, run(lead + 'ッ秋', ja)), ['青山白雲春', '夏ッ秋'])
  // A closing mark takes intervening spaces, or a styled Western
  // word and its opener, to the next line.
  assert.deepEqual(lines({}, run('青山白雲ッカ 】春', ja)), ['青山白雲ッ', 'カ 】春'])
  assert.deepEqual(lines({}, run('青山白（', ja), run('※'), run('9'), run('）', ja)), [
    '青山白',
    '（※9）',
  ])

  for (const zh of ['zh-CN', 'zh-TW']) {
    // Chinese text allows hanging closers. Small kana retain a
    // legal boundary even when a Japanese face supplies their ink.
    assert.deepEqual(lines({}, run(lead + '）秋', zh)), [lead + '）', '秋'])
    assert.deepEqual(lines({ hangingPunct: '0' }, run(lead + '）秋', zh)), ['青山白雲春', '夏）秋'])
    assert.deepEqual(lines({}, run(lead + 'ッ秋', zh)), [lead, 'ッ秋'])
    assert.deepEqual(lines({}, run(lead + '!?秋', zh)), ['青山白雲春', '夏!?秋'])
    assert.deepEqual(lines({}, run(lead + '%秋', zh)), [lead, '%秋'])
  }
  assert.deepEqual(lines({}, run(lead + '々秋', 'zh-CN')), ['青山白雲春', '夏々秋'])
  assert.deepEqual(lines({}, run(lead + '々秋', 'zh-TW')), [lead, '々秋'])
  assert.deepEqual(lines({}, run(lead + '．秋', 'zh-CN')), ['青山白雲春', '夏．秋'])
  // Each mark follows its own run language.
  assert.deepEqual(lines({}, run('青山白雲春（'), run('秋', ja)), ['青山白雲春（', '秋'])
  assert.deepEqual(lines({}, run('青山白雲春（', ja), run('秋')), ['青山白雲春', '（秋'])
  assert.deepEqual(lines({}, run(lead, ja), run('】秋')), [lead, '】秋'])
  // A nonbreaking space binds both neighbors in any language.
  assert.deepEqual(lines({}, run(lead + '\u00a0秋')), ['青山白雲春', '夏\u00a0秋'])
  assert.deepEqual(lines({ eaLnBrk: '0' }, run(lead + '\u00a0秋', ja)), [
    '青山白雲春',
    '夏\u00a0秋',
  ])
  // The final letter travels with a following closer when Latin
  // wrapping is explicitly enabled.
  const mixed = () => run('青山白雲春AB）秋', ja)
  assert.deepEqual(lines({}, mixed()), ['青山白雲春', 'AB）秋'])
  assert.deepEqual(lines({ latinLnBrk: '1' }, mixed()), ['青山白雲春A', 'B）秋'])

  const head = () => run('春夏', ja)
  const url = 'https://x.invalid/'
  const expected = ['春夏', url.slice(0, 12), url.slice(12)]
  assert.deepEqual(lines({}, head(), run(url)), expected)
  assert.deepEqual(
    lines({}, head(), run('https:/'), run('/'), run('x.'), run('invalid/')),
    expected,
  )
  assert.deepEqual(lines({}, head(), run('aa-bb/cc_dd.ee')), ['春夏aa-', 'bb/cc_dd.ee'])
  assert.deepEqual(lines({}, head(), run('「', ja), run('abc/'), run('defghi')), [
    '春夏',
    '「abc/defghi',
  ])
  assert.deepEqual(lines({ latinLnBrk: '1' }, head(), run('abcdefghijkl')), [
    '春夏abcdefgh',
    'ijkl',
  ])
  // Twelve Latin advances round from 5.04 pt to 5 pt each. A Japanese
  // run after a break must still leave them on one 60 pt line.
  assert.deepEqual(positions('l', run('A'.repeat(12)), node('br'), run('春', ja)), [[0], [0]])
  assert.deepEqual(positions('dist', run('春', ja), run('AB')), [[0, 30, 55]])
  assert.deepEqual(positions('dist', run('A')), [[27.5]])
  assert.deepEqual(positions('just', run('AB CD', ja), node('br'), run('EF', ja)), [
    [0, 13.75, 27.5, 41.25, 55],
    [0],
  ])
  assert.deepEqual(positions('just', run('AB'), run('秋冬', ja), node('br'), run('EF')), [
    [0, 25, 50],
    [0],
  ])
  assert.deepEqual(positions('just', run('AB'), node('br'), run('CD')), [[25], [0]])
  assert.deepEqual(positions('just', run('AB CCCCCCCCCCC')), [[0], [0]])
})

test('PowerPoint tables align East Asian fallback ink inside the authored line', async (t) => {
  const { host, layoutText } = await loadFonts()
  const node = slideNode
  const c = {
    save() {},
    restore() {},
    measureText(text) {
      const size = Number(/([\d.]+)px/.exec(this.font)[1])
      const alternate = this.font.endsWith('monospace') || this.font.endsWith('JP", serif')
      return { width: size * text.length * (alternate ? 0.75 : 1) }
    },
  }
  host.createElement = () => ({ getContext: () => c })
  t.after(() => {
    delete host.createElement
  })
  const cell = {
    ...node('tcPr'),
    ownerDocument: {
      documentElement: {
        namespaceURI: 'http://schemas.openxmlformats.org/presentationml/2006/main',
      },
    },
  }
  const layout = (typeface, fontAlgn, text = '春夏', fonts = new Map()) => {
    const rp = node(
      'rPr',
      { lang: 'ja-JP', sz: '1000' },
      node('latin', { typeface }),
      node('ea', { typeface }),
    )
    const run = node('r', {}, rp, { ...node('t'), textContent: text })
    const body = node('txBody', {}, node('p', {}, node('pPr', { fontAlgn }), run))
    const { rows, y } = layoutText(
      { c, theme: { fonts }, bodies: [body], styles: [], cell, width: 200, wrap: true },
      1,
    )
    assert.equal(rows.length, 1)
    assert.equal(y, 16)
    const row = rows[0]
    assert.equal(row.runs[0].font.identity.name, typeface)
    return Math.round((row.top - row.runs[0].shift) * 75)
  }
  // Hundredths of a point from the top of a 12 pt line. Base alignment
  // still uses the requested face. A supported slot needs no fallback.
  assert.equal(layout('Arial', 't'), 1058)
  assert.equal(layout('Arial', 'ctr'), 998)
  assert.equal(layout('Arial', 'b'), 955)
  assert.equal(layout('Arial', 'base'), 972)
  assert.equal(layout('Times New Roman', 't'), 859)
  assert.equal(layout('Arial', 't', 'A'), 905)
  assert.equal(layout('Yu Gothic', 't'), 985)
  assert.equal(layout('Arial', 't', '春', new Map([['arial', 'Yu Gothic']])), 985)
  assert.equal(layout('Arial', 't', '春', new Map([['microsoft yahei', 'Private']])), 905)
})

test('PowerPoint aligns mixed font cells and applies custom line spacing', async () => {
  const { layoutText } = await loadFonts()
  const c = { save() {}, restore() {}, measureText: (text) => ({ width: 8 * text.length }) }
  const run = (sz) =>
    slideNode('r', {}, slideNode('rPr', { sz }, slideNode('latin', { typeface: 'Meiryo' })), {
      ...slideNode('t'),
      textContent: 'H',
    })
  const layout = (fontAlgn, spacing) => {
    const line = slideNode('lnSpc', {}, slideNode('spcPct', { val: String(spacing) }))
    const pp = slideNode('pPr', { fontAlgn }, ...(spacing ? [line] : []))
    const body = slideNode(
      'txBody',
      {},
      slideNode('lstStyle', {}, slideNode('lvl1pPr', { fontAlgn: 'ctr' })),
      slideNode('p', {}, pp, run('2000'), run('1000')),
    )
    body.namespaceURI = 'http://schemas.openxmlformats.org/presentationml/2006/main'
    const { rows, y } = layoutText(
      { c, theme: {}, bodies: [body], styles: [], width: 240, wrap: true },
      1,
    )
    assert.equal(rows.length, 1)
    if (spacing) return Math.round(y * 75)
    assert.equal(y, 32)
    // Report baseline offsets in hundredths of a point.
    return rows[0].runs.map((r) => Math.round(r.shift * 75))
  }
  assert.deepEqual(layout('auto'), [0, 0])
  assert.deepEqual(layout('base'), [0, 0])
  assert.deepEqual(layout('t'), [-424, 636])
  assert.deepEqual(layout(), [-124, 186])
  assert.deepEqual(layout('b'), [88, -132])
  // A 24 pt line at 125% is 30 pt. The selected alignment changes
  // how much of the last line is retained for anchoring.
  assert.equal(layout('base', 125000), 2850)
  assert.equal(layout('t', 125000), 3000)
  assert.equal(layout(undefined, 125000), 3000)
  assert.equal(layout('b', 125000), 2602)
  assert.equal(layout('b', 85000), 2040)
})

test('PowerPoint measures verified symbol slots and keeps the searchable run text', async (t) => {
  const { host, layoutText } = await loadFonts()
  let installed = true
  const c = {
    save() {},
    restore() {},
    measureText(text) {
      const em = Number(/([\d.]+)px/.exec(this.font)[1])
      const slot = installed && /"Symbol"/.test(this.font) && text === '\uf0de'
      return { width: slot ? (em * 2021) / 2048 : (text.length * em) / 2 }
    },
  }
  host.createElement = () => ({ getContext: () => c })
  t.after(() => {
    delete host.createElement
  })
  const node = slideNode
  const name = 'Lucida Sans Unicode'
  const props = node(
    'rPr',
    { sz: '2700', i: '1' },
    node('latin', { typeface: name }),
    node('sym', { typeface: 'Symbol' }),
  )
  const content = { ...node('t'), textContent: 'n\uf0de l' }
  const body = node('txBody', {}, node('p', {}, node('r', {}, props, content)))
  body.namespaceURI = 'http://schemas.openxmlformats.org/presentationml/2006/main'
  const lines = (width, fonts = new Map()) =>
    layoutText({ c, theme: { fonts }, bodies: [body], styles: [], width, wrap: true }, 1).rows
  const { runs } = lines(300)[0]
  assert.equal(runs.map((r) => r.text).join(''), 'n⇒ l')
  assert.deepEqual(
    runs.map((r) => r.font.identity.name),
    [name, 'Symbol', name, name],
  )
  assert.equal(runs[1].displayText, '\uf0de')
  assert.equal(runs[1].font.identity.italic, true)
  assert.equal(runs[1].width, (36 * 2021) / 2048)
  content.textContent = '\uf0de\uf0de'
  assert.equal(lines(71).length, 2)
  assert.equal(lines(72).length, 1)
  const fallback = (fonts) => {
    const { runs } = lines(300, fonts)[0]
    assert.equal(runs[0].font.identity.name, name)
    assert.equal(runs[0].text, '⇒⇒')
    assert.equal(runs[0].displayText, undefined)
  }
  fallback(new Map([['symbol', 'Private']]))
  installed = false
  fallback()
})
test('upright Chinese punctuation uses vertical bearings without replacing the glyph', async () => {
  const { fontIdentity, paintCell } = await loadFonts()
  let bearing = 0.75
  const fonts = new Set([{ family: 'SimSun', status: 'loaded' }])
  const painted = []
  const sampled = []
  let probes = 0
  const states = []
  const c = {
    canvas: { ownerDocument: { fonts } },
    save() {
      states.push([this.font, this.letterSpacing])
    },
    restore() {
      ;[this.font, this.letterSpacing] = states.pop()
    },
    translate() {},
    rotate() {},
    scale() {},
    measureText(ch) {
      probes++
      sampled.push(this.font)
      const size = Number(/([\d.]+)px/.exec(this.font)[1])
      const center = ch === '\ufe15' ? bearing : ch === '\ufe16' ? 0.6875 : 0.25
      return {
        width: size,
        actualBoundingBoxLeft: -(center - 0.0625) * size,
        actualBoundingBoxRight: (center + 0.0625) * size,
      }
    },
    fillText(ch, x, y) {
      painted.push([ch, x, y])
    },
  }
  const show = (name, ch, fonts) => {
    const font = {
      identity: fontIdentity(name, fonts),
      face: '512px "' + name + '", serif',
      size: 512,
      spacing: 1,
      widthScale: 1,
      leading: 1,
    }
    paintCell(c, ch, font, 0, 0)
    return painted.at(-1)
  }
  const mark = show('SimSun', '！')
  const n = probes
  assert.deepEqual(show('SimSun', '！'), mark)
  assert.equal(probes, n)
  assert.deepEqual(mark, ['！', 0, 440])
  assert.deepEqual(show('SimSun', '？'), ['？', -32, 440])
  assert.deepEqual(show('SimSun', 'Ａ'), ['Ａ', -256, 440])
  assert.equal(show('Yu Gothic', '！')[1], -256)
  assert.equal(show('SimSun', '？', new Map([['simsun', 'Private']]))[1], -256)
  // The same canvas and CSS stack can resolve to different glyphs on the next render.
  await Promise.resolve()
  fonts.clear()
  fonts.add({ family: 'SimSun', status: 'loaded' })
  bearing = 0.625
  assert.deepEqual(show('SimSun', '！'), ['！', -64, 440])
  await Promise.resolve()
  fonts.clear()
  fonts.add({ family: 'SimSun', status: 'loading' })
  sampled.length = 0
  show('SimSun', '！')
  assert.ok(sampled.every((font) => !font.includes('SimSun')))
  assert.equal(c.letterSpacing, '1px')
  assert.equal(states.length, 0)
})
