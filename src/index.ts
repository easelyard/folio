import { Package, type PackageLimits } from './package'
import { slidesDocument, type Presentation } from './slides'
import type { Pages } from './pages'
import { workbook, type Sheet } from './sheets'
import { wordDocument } from './word'

export type { PackageLimits } from './package'
export type { PageSize, TextItem } from './pages'
export type { Presentation } from './slides'
export type { Cell, Sheet, Picture } from './sheets'

export type OfficeDocument =
  | ({ kind: 'docx' } & Pages)
  | ({ kind: 'pptx' } & Pages)
  | { kind: 'xlsx'; sheets: Sheet[] }

type Input = Blob | ArrayBuffer | Uint8Array

async function load(input: Input, limits: PackageLimits = {}) {
  for (const v of [limits.maxBytes, limits.maxEntries, limits.maxUncompressedBytes]) {
    if (v !== undefined && (!Number.isSafeInteger(v) || v < 0)) throw RangeError('Invalid package limit')
  }
  if ((input instanceof Blob ? input.size : input.byteLength) > (limits.maxBytes ?? 50 * 1024 * 1024))
    throw Error('Document too large')
  const pkg = new Package(
    input instanceof Uint8Array
      ? input
      : new Uint8Array(input instanceof Blob ? await input.arrayBuffer() : input),
    limits,
  )
  const main =
    pkg.link('', 'officeDocument') ||
    ['ppt/presentation.xml', 'word/document.xml', 'xl/workbook.xml'].find((path) => pkg.bytes(path))
  if (!main) throw Error('Missing Office document')
  return { pkg, main }
}

export async function openPresentation(input: Input, limits?: PackageLimits): Promise<Presentation> {
  const { pkg, main } = await load(input, limits)
  const slides = slidesDocument(pkg, main)
  return {
    width: slides.width,
    height: slides.height,
    slideCount: slides.pageCount,
    async renderSlide(index, target) {
      await slides.renderPage(index, target)
    },
  }
}

export async function openDocument(input: Input, limits?: PackageLimits): Promise<OfficeDocument> {
  const { pkg, main } = await load(input, limits)
  switch (pkg.xml(main)?.localName) {
    case 'presentation':
      return { kind: 'pptx', ...slidesDocument(pkg, main) }
    case 'document':
      return { kind: 'docx', ...wordDocument(pkg, main) }
    case 'workbook':
      return { kind: 'xlsx', sheets: workbook(pkg, main) }
    default:
      throw Error('Unsupported Office document')
  }
}
