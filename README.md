# Folio

Folio reads DOCX, XLSX, PPTX and Office 97–2003 DOC, XLS and PPT files in
a browser. Open a standalone HTML file, embed a sandboxed reader or draw
a page using the ES module. All three work offline. Documents stay on
the device. This private preview targets current Chrome and Edge.

## Build and run

Use Node.js 24 or newer. Run `npm ci` and `npm run build`. Copy
`dist/folio.html` to an offline device and open it from disk. Drop a
document onto the window or use the file picker.

- Word opens with the gaps between pages folded. Switch to Paper for
  margins, headers and footers. Both views use the same pagination.
- Presentations scroll vertically. Open thumbnails or enter a page
  number to jump. The reader releases canvases outside the reading window.
- Switch sheets using the tabs, move between cells with the arrow keys
  and copy a selected value. The grid renders visible and frozen cells.
- Press Ctrl+F or Cmd+F to find text. Enter and Shift+Enter step through
  matches. Escape dismisses the current panel. Click the zoom percentage
  to reset. The interface supports Chinese, English and Japanese.

To use the modules in an app, run `npm pack` after the build and install the
resulting tarball. The documentation site and example files are maintained
separately.

## Embed the reader

Give the container a height. The viewer module includes the application
and styles. Each document opens in a sandboxed iframe with an opaque origin.
The host supplies bytes through a private message channel.

```js
import { createViewer, supports } from '@easelyard/folio/viewer'

const viewer = createViewer(document.querySelector('#preview'), {
  language: 'en',
  onChange: ({ kind, index, count, scale }) => {
    console.log(kind, index + 1, count, scale)
  },
  onClose: () => viewer.destroy(),
})

async function preview(file) {
  if (!supports(file.name)) throw new Error('Unsupported file extension')
  await viewer.open({ data: file, filename: file.name })
}
```

`supports` checks an extension. Import it from `@easelyard/folio/formats`
when routing before loading the viewer. Folio identifies the actual format
from the bytes. Opening another document or calling `destroy()` cancels a
pending open with `AbortError`. Handle other errors in the host and offer
access to the original file.

After `open` resolves, `goTo(index)` changes the page, slide or sheet.
Indices start at zero. `zoom(scale)` accepts 0.15 to 4 and `zoom()` resets
the view. Use `find(text)` for search, `setWordView('paper')` or
`setWordView('continuous')` for Word and `setTheme('dark')` to change the
interface. The theme can be `light`, `dark` or `system`. Destroy the viewer when the host unmounts.

Set `language` to `'zh'`, `'en'` or `'ja'`, `theme` for the initial theme,
and `tabIndex` for keyboard focus order. Optional `onStep(offset)` receives
−1 or 1 for unmodified left and right arrows outside spreadsheets, inputs
and text selections. `onEscape` fires when internal panels are closed.
Providing `onClose` enables the close button.

## Work with document bytes

```js
import { openDocument } from '@easelyard/folio'

async function firstPage(file, canvas) {
  const doc = await openDocument(file)
  try {
    if ('sheets' in doc) {
      return doc.sheets[doc.activeSheet ?? 0]?.cell(0, 0)?.text
    }
    if (!doc.pageCount) return
    const { width, height } = doc.pageSize(0)
    canvas.width = Math.round(width * 2)
    canvas.height = Math.round(height * 2)
    const items = await doc.renderPage(0, canvas)
    return items.map(item => item.text).join('')
  } finally {
    doc.dispose?.()
  }
}
```

Input accepts a Blob (including File), ArrayBuffer or Uint8Array. Keep
the document until the final draw. Release registered fonts with
`doc.dispose?.()` and drop references to documents and canvases afterwards.

Pages use CSS pixels at 96 dpi. Set the backing dimensions before drawing.
Painting resets the target, fits the page while preserving its aspect ratio
and returns positioned text. Operations on one canvas run in order. For
compact Word reading pass `{ compact: true }` to `renderPage` and crop the
safe `top` and `bottom` distances from full paper coordinates.

Sheets expose dimensions, frozen counts, sparse entries, merged cells,
styles and anchored pictures. Hidden sheets are skipped. `activeSheet`
indexes the visible sheets. Formulas use stored results. An uncached XLSX
formula may appear as inert text. Assign display text to `textContent`.
The original PPTX interface `openPresentation` still exposes `width`,
`height`, `slideCount` and `renderSlide(index, canvas)`.

## Offline operation and limits

The optional second argument to `openDocument`, `openPresentation` and
`viewer.open` accepts `maxBytes` (50 MiB), `maxEntries` (10,000) and
`maxUncompressedBytes` (256 MiB). XML, image, table and layout limits apply
independently. Parsing runs on the main thread. Validate file access and
handle resource limits before relying on a preview. Use trusted documents.

Use `fontAliases` to map family names to installed local fonts. Enable
`embeddedFonts` only where licensed. This option accepts some raw SFNT
faces after embedding-rights and browser checks. Wrapped and obfuscated
formats are skipped. The reader never loads remote fonts or linked files.

A host content security policy must allow the local frame, the exact
bundled script hash, inline styles and blob and data images. The standalone
reader carries its own restrictive policy. The iframe uses `allow-scripts`
without same-origin access.

## Compatibility

Binary files require a Word 97 or later piece table, BIFF8 workbook or
PowerPoint 97–2003 document stream. Renaming HTML, CSV, plain text or RTF
will not convert it. Folio skips macros and cannot open encrypted files.
It provides static reading. Editing, formula calculation, slide shows,
animations, transitions and presenter controls are outside its scope.

Fonts, pagination, floating objects, table styles, conditional formatting,
number formats and older drawing objects may differ from the authoring app.
Common charts and a subset of Office Math are supported in modern formats.
3D charts use 2D approximations. SmartArt uses stored shapes or hierarchical
text. OLE and metafile support is limited to selected previews. Media and
complex graphics may be absent. Verify critical content in the original app.

## Development and attribution

`npm run check` runs strict TypeScript checks. `npm test` builds the library
and runs a small offline browser check with in-memory examples. Set
`CHROME_PATH` to use a particular Chromium executable.

Format references include ECMA-376 Parts 1 and 2 and the Microsoft Open
Specifications MS-CFB, MS-XLS, MS-DOC, MS-PPT, MS-ODRAW, MS-EMF and MS-WMF.
The bundled ZIP decoder is fflate. The build includes its MIT notice.
The Folio icon is covered separately by `LICENSE-BRAND`. Source and package
remain private pending license and release review.
