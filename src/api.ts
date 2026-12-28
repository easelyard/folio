export interface PackageLimits {
  /** Maximum archive length in bytes. Defaults to 50 MiB. */
  maxBytes?: number
  /** Maximum number of ZIP entries or compound directory entries. Defaults to 10,000. */
  maxEntries?: number
  /** Maximum combined uncompressed entry or stream size in bytes. Defaults to 256 MiB. */
  maxUncompressedBytes?: number
}

const passwordMessages = {
  PASSWORD_REQUIRED: 'A password is required to open this document',
  PASSWORD_INCORRECT: 'Incorrect document password',
  UNSUPPORTED_ENCRYPTION: 'Unsupported Office encryption',
  INTEGRITY_FAILED: 'Encrypted document integrity check failed',
}
export class PasswordError extends Error {
  constructor(readonly code: keyof typeof passwordMessages) {
    super(passwordMessages[code])
    this.name = 'PasswordError'
  }
}

export interface FontMetricWarning {
  readonly code: 'font-metrics-fallback'
  readonly family: string
  readonly reason: 'missing-profile' | 'font-unavailable' | 'metrics-unavailable'
  readonly provenance: 'browser' | 'preset' | 'estimate'
}

export interface OpenOptions extends PackageLimits {
  /** Password supplied by the reader to open this document. */
  password?: string
  /** Substitute installed local family names. Values are names, never font sources. */
  fontAliases?: Readonly<Record<string, string>>
  /** Raw TTF/OTF faces for this document, after explicit aliases and embedded families. */
  fontFaces?: readonly {
    family: string
    data: Uint8Array | ArrayBuffer
    bold?: boolean
    italic?: boolean
  }[]
  /** Preview permitted embedded Office fonts by default. Set false to disable. Call dispose after reading. */
  embeddedFonts?: boolean
  /** Fall back to bundled Carlito Latin and STIX Two Math. Defaults to true. */
  bundledFonts?: boolean
  /** Reports each font metric fallback once per family and reason during layout or rendering. */
  onWarning?: (warning: FontMetricWarning) => void
}

export interface FontOwner {
  /** Removes all fonts registered by this document. */
  dispose?(): void
}

export interface TextItem {
  text: string
  x: number
  y: number
  width: number
  height: number
}

export interface PageSize {
  width: number
  height: number
  top: number
  bottom: number
}

export interface Pages {
  pageCount: number
  pageSize(index: number): PageSize
  /** Compact omits Word headers and footers. Coordinates remain full-page. */
  renderPage(
    index: number,
    canvas: HTMLCanvasElement,
    options?: { compact?: boolean },
  ): Promise<TextItem[]>
}

/** Zero-based source position in a static presentation view. */
export interface SlideFrame {
  readonly slideIndex: number
  readonly stepIndex?: number
  /** Some effects could not be resolved. The original slide remains available. */
  readonly partial?: boolean
}

export interface Storyboard extends Pages {
  readonly frames: readonly SlideFrame[]
}

interface SlideReader {
  /** Optional static build states sharing the parent document's resources. */
  storyboard(): Storyboard | undefined
}

export interface Presentation extends SlideReader {
  dispose?(): void
  readonly slideCount: number
  readonly width: number
  readonly height: number
  renderSlide(index: number, target: HTMLCanvasElement): Promise<void>
}

export interface SheetTarget {
  sheet: number
  row: number
  col: number
}

export interface Cell {
  target?: SheetTarget
  /** Only formatting is present. A formula returning an empty string is not blank. */
  blank?: true
  /** Full display value, or the source serial for invalid dates. */
  text: string
  /** A numeric value using General can display fewer significant digits in the grid. */
  general?: true
  numberKind?: 'number' | 'date' | 'invalid-date'
  style?: Partial<CSSStyleDeclaration>
  /** Center the label over this many columns in sheet order. Cells stay independent. */
  centerAcross?: number
  rowSpan?: number
  colSpan?: number
  covered?: boolean
  ownerRow?: number
  ownerCol?: number
}

export interface Picture {
  target?: SheetTarget
  /** Positioned chart or diagram labels from the last render, relative to this picture. */
  textItems?: TextItem[]
  row: number
  col: number
  /** Offset from the column's leading edge in increasing column order. */
  x: number
  y: number
  width: number
  height: number
  render(canvas: HTMLCanvasElement): Promise<void>
}

export interface Sheet {
  /** Column A starts at the right edge. Cell text direction is independent. */
  rightToLeft?: boolean
  /** Whether the active workbook view displays grid lines. Defaults to true. */
  showGridLines?: boolean
  pictures: Picture[]
  entries(): Iterable<{ row: number; col: number; cell: Cell }>
  name: string
  rows: number
  columns: number
  frozenRows: number
  frozenColumns: number
  rowHeight(row: number): number
  columnWidth(col: number): number
  cell(row: number, col: number): Cell | undefined
}

export type OfficeDocument = FontOwner &
  (
    | ({
        kind: 'ppt'
        /** A legacy image fill was omitted or approximated during import. */
        incompleteFills?: true
      } & Pages &
        SlideReader)
    | ({ kind: 'doc' } & Pages)
    | ({ kind: 'docx' } & Pages)
    | ({ kind: 'pptx' } & Pages & SlideReader)
    | { kind: 'xlsx'; sheets: Sheet[]; activeSheet?: number }
    | { kind: 'xls'; sheets: Sheet[]; activeSheet?: number }
  )
