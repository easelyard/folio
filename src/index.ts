import type { OfficeDocument, OpenOptions, PackageLimits, Presentation } from './api.js'
import { prepareFonts } from './fonts/registry.js'
import { binarySlides } from './presentation/legacy/ppt.js'
import { binaryWord } from './word/legacy/doc.js'
import { compound, readCompound } from './container/binary.js'
import { binaryWorkbook } from './spreadsheet/legacy/xls.js'
import { Package } from './container/package.js'
import { slidesDocument } from './presentation/slides.js'
import { workbook } from './spreadsheet/workbook.js'
import { wordDocument } from './word/document.js'

export type {
  PackageLimits,
  OpenOptions,
  FontOwner,
  Pages,
  PageSize,
  TextItem,
  OfficeDocument,
  Presentation,
  Cell,
  Sheet,
  Picture,
} from './api.js'

type Input = Blob | ArrayBuffer | Uint8Array

async function bytes(input: Input, limits: PackageLimits = {}) {
  for (const v of [limits.maxBytes, limits.maxEntries, limits.maxUncompressedBytes]) {
    if (v !== undefined && (!Number.isSafeInteger(v) || v < 0))
      throw RangeError('Invalid package limit')
  }
  if (
    (input instanceof Blob ? input.size : input.byteLength) > (limits.maxBytes ?? 50 * 1024 * 1024)
  )
    throw Error('Document too large')
  return input instanceof Uint8Array
    ? input
    : new Uint8Array(input instanceof Blob ? await input.arrayBuffer() : input)
}

function load(data: Uint8Array, limits: PackageLimits = {}) {
  const pkg = new Package(data, limits)
  const main =
    pkg.link('', 'officeDocument') ||
    ['ppt/presentation.xml', 'word/document.xml', 'xl/workbook.xml'].find((path) => pkg.bytes(path))
  if (!main) throw Error('Missing Office document')
  return { pkg, main }
}

export async function openPresentation(input: Input, limits?: OpenOptions): Promise<Presentation> {
  const { pkg, main } = load(await bytes(input, limits), limits)
  const dispose = await prepareFonts(pkg, main, limits)
  let slides
  try {
    slides = slidesDocument(pkg, main)
  } catch (e) {
    dispose?.()
    throw e
  }
  return {
    dispose,
    width: slides.width,
    height: slides.height,
    slideCount: slides.pageCount,
    async renderSlide(index, target) {
      await slides.renderPage(index, target)
    },
  }
}

export async function openDocument(input: Input, limits?: OpenOptions): Promise<OfficeDocument> {
  const data = await bytes(input, limits)
  if (compound(data)) {
    const streams = readCompound(data, limits ?? {})
    const slides = streams('PowerPoint Document')
    if (slides) return { kind: 'ppt', ...binarySlides(streams, slides) }
    const word = streams('WordDocument')
    if (word) return { kind: 'doc', ...binaryWord(streams, word) }
    const book = streams('Workbook') ?? streams('Book')
    if (book) return { kind: 'xls', ...binaryWorkbook(book) }
    throw Error('Unsupported compound document')
  }
  const { pkg, main } = load(data, limits)
  const dispose = await prepareFonts(pkg, main, limits)
  try {
    switch (pkg.xml(main)?.localName) {
      case 'presentation':
        return { dispose, kind: 'pptx', ...slidesDocument(pkg, main) }
      case 'document':
        return { dispose, kind: 'docx', ...wordDocument(pkg, main) }
      case 'workbook':
        return { dispose, kind: 'xlsx', ...workbook(pkg, main) }
      default:
        throw Error('Unsupported Office document')
    }
  } catch (e) {
    dispose?.()
    throw e
  }
}
