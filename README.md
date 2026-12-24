# Folio

Folio reads DOCX, XLSX and PPTX entirely in a browser. Open a local file
in the standalone reader, embed the viewer in your app or draw individual
pages using the ES module. All three paths work without a conversion
service or remote fonts. This private preview targets current desktop Chrome
and Edge.

## Run locally

Use Node.js 24 or newer with npm. Run `npm ci` and `npm run build`. Copy
`dist/folio.html` to an offline machine and open it directly from disk.
Drop a file on the window or choose one from disk. Use Ctrl+F or Cmd+F to
find text, Enter and Shift+Enter to step through results, and Escape to
close search. The bottom bar controls zoom, pages or sheet tabs.

Word opens with inter-page whitespace folded. Switch to the paper view
to see margins, headers and footers. The two views share pagination.
Presentations scroll vertically. For spreadsheets, click a cell to select
it, use arrow keys to move and copy its displayed value.

## Embed the reader

Use a container with a defined height. The viewer module includes the
reader and styles. It creates a sandboxed frame with an opaque origin,
passes document bytes through a message channel and replaces the frame
when opening another file.

```js
import { createViewer, supports } from '@easelyard/folio/viewer'

const viewer = createViewer(document.querySelector('#preview'), {
  onEscape: () => viewer.destroy(),
})

async function preview(file) {
  if (!supports(file.name)) throw new Error('Unsupported file extension')
  await viewer.open({ data: file, filename: file.name })
}
```

`supports` checks the extension. The parser inspects the bytes. Handle
rejections from `open` to offer a download or display an error. Destroying
the viewer or opening another file cancels a pending open with AbortError.
The optional `onStep(offset)` callback receives −1 or 1 for unmodified
left and right keys outside spreadsheets, text selection and input fields.
Apply host file access controls before calling the viewer. Host content
policies must allow the local frame and bundled script and styles.

## Work with document bytes

```js
import { openDocument } from '@easelyard/folio'

async function firstPage(file, canvas) {
  const doc = await openDocument(file)
  if ('sheets' in doc) {
    return doc.sheets[0]?.cell(0, 0)?.text
  }
  if (!doc.pageCount) return
  const { width, height } = doc.pageSize(0)
  canvas.width = Math.round(width * 2)
  canvas.height = Math.round(height * 2)
  const items = await doc.renderPage(0, canvas)
  return items.map(item => item.text).join('')
}
```

- Input accepts Blob (including File), ArrayBuffer or Uint8Array. Indices
  start at zero. Drop references when finished.
- Pages use CSS pixels at 96 dpi. Set canvas backing dimensions first.
  Painting resets the canvas, fits the page while preserving aspect ratio
  and returns positioned text fragments. Calls on one canvas run in order.
  For compact Word mode pass `{ compact: true }` as the third argument and
  crop the safe `top` and `bottom` distances from the full paper coordinates.
- Sheets expose row heights, column widths, frozen counts, cell spans,
  sparse entries and picture anchors. Hidden sheets are skipped. Formula
  results come from the file's cached values. Folio does not calculate
  formulas. Text and style values are for display. Use textContent for text.
- `openPresentation(input)` retains the original PPTX API with `width`,
  `height`, `slideCount` and `renderSlide(index, canvas)`.
- For custom integrations, use local fonts and allow blob images. The
  default limits are 50 MiB of input, 10,000 ZIP entries and 256 MiB of
  declared expansion. Both open functions accept a second argument with
  optional `maxBytes`, `maxEntries` and `maxUncompressedBytes`. Individual
  XML, image, table and layout budgets also apply.

## Scope

This is a static reader. Text layout, pagination, table styles, floating
objects, numbering, drawings, font substitution, conditional formatting
and complex number formats are approximate. Charts, equations, SmartArt,
OLE and media may be absent. Macros, password-protected files and slide
shows are unsupported. Linked external content is skipped. Parsing runs
on the main thread. Use trusted documents and check critical content in
the authoring application.

## Development

Run `npm run check` for strict TypeScript checks and `npm test` for a small
offline browser test with generated in-memory parts. It uses local Chrome
by default. Set `CHROME_PATH` to select a Chromium executable.

For a standalone sample page, pass demo files explicitly to
`node build.mjs report.docx data.xlsx slides.pptx` after building. The
optional `dist/demo.html` contains those files and stays outside the package.
Only use files you can share with the audience.

Format references include ECMA-376 Part 1 (WordprocessingML,
SpreadsheetML, PresentationML and DrawingML) and Part 2 (OPC).
The ZIP decoder is fflate, with its MIT notice included in the build.
Source and package remain private pending license and release review.
