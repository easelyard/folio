# Folio

Render static PPTX slides on an HTML canvas. The browser reads the file locally.
No conversion service, remote font download or framework is required. This
private preview targets current desktop Chromium browsers.

## Try it offline

With Node.js 24 and npm, run `npm ci` and `npm run build`. Open
`dist/folio.html` directly in a browser. You can copy that file alone to an
offline machine. Drop a PPTX onto the window or use the file picker. Use the
arrow keys, Page Up, Page Down, Home, End or the page field to navigate.
Escape exits full screen.

## Embed the renderer

Import the bundled ES module from a browser application. TypeScript declarations
ship alongside it. For example, given a file input and a canvas on the page:

```js
import { openPresentation } from './dist/index.js'

const canvas = document.querySelector('canvas')
document.querySelector('input[type=file]').onchange = async (event) => {
  const [file] = event.target.files
  if (!file) return
  try {
    const deck = await openPresentation(file)
    if (!deck.slideCount) throw new Error('Empty presentation')
    const scale = 1920 / Math.max(deck.width, deck.height)
    canvas.width = Math.round(deck.width * scale)
    canvas.height = Math.round(deck.height * scale)
    await deck.renderSlide(0, canvas)
  } catch (error) {
    console.error('Could not display the presentation', error)
  }
}
```

- `openPresentation(input)` accepts a Blob (including File), ArrayBuffer or
  Uint8Array. It resolves to a presentation with `slideCount`, `width` and
  `height`. Dimensions are CSS pixels at 96 dpi.
- `await deck.renderSlide(index, canvas)` paints one zero-based slide in document
  order. It resets the canvas and fits the slide into its backing dimensions,
  preserving aspect ratio. Set dimensions before painting. Invalid indices
  reject with RangeError. Calls on the same canvas run in order.
- The caller controls navigation and lifetime. Drop references to the deck
  when done. The viewer is separate from the module. For embedded pictures
  allow `blob:` in the host page's image policy. Use local fonts and avoid
  remote CSS font rules in offline hosts.

## Coverage and limits

Folio reads presentation relationships, slide layouts, masters and themes.
It draws common preset and custom shapes, groups, text, tables, bitmap
pictures and a restricted SVG subset. It skips external image relationships.
Font availability, typesetting, automatic fitting, uncommon shapes, effects,
SVG and table formatting can differ from the authoring application.

Use the original application to check critical content. Unsupported elements
can be missing, including charts, SmartArt, equations, OLE and media.
The preview does not play animations or transitions, execute macros, unlock
encrypted files or read legacy PPT files. Text is painted as pixels.

Parsing and rendering use the main thread. Input is capped at 160 MB, with
additional package and XML limits. Large or malformed inputs may still
consume significant memory and CPU. Use trusted files during incubation.

## Development

Run `npm run check` for strict type checking. `npm test` builds the public
module and checks it in a locally installed Chrome with networking disabled.
Set `CHROME_PATH` to use another Chromium executable. The fixture is generated
in memory.

The format references are ECMA-376 Part 1 (PresentationML and DrawingML)
and Part 2 (Open Packaging Conventions). The build bundles fflate for ZIP
decoding and includes its MIT notice. The project is private pending license
and release review.
