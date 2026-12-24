export interface PackageLimits {
  /** Maximum archive length in bytes. Defaults to 50 MiB. */
  maxBytes?: number
  /** Maximum number of ZIP entries or compound directory entries. Defaults to 10,000. */
  maxEntries?: number
  /** Maximum combined uncompressed entry or stream size in bytes. Defaults to 256 MiB. */
  maxUncompressedBytes?: number
}

export interface OpenOptions extends PackageLimits {
  /** Substitute installed local family names. Values are names, never font sources. */
  fontAliases?: Readonly<Record<string, string>>
  /** Preview permitted embedded Office fonts by default. Set false to disable. Call dispose after reading. */
  embeddedFonts?: boolean
}

export interface FontOwner {
  /** Removes any embedded fonts registered by this document. */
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

export interface Presentation {
  dispose?(): void
  readonly slideCount: number
  readonly width: number
  readonly height: number
  renderSlide(index: number, target: HTMLCanvasElement): Promise<void>
}

export interface Cell {
  /** Full display value, or the source serial for invalid dates. */
  text: string
  numberKind?: 'number' | 'date' | 'invalid-date'
  style?: Partial<CSSStyleDeclaration>
  rowSpan?: number
  colSpan?: number
  covered?: boolean
  ownerRow?: number
  ownerCol?: number
}

export interface Picture {
  /** Positioned chart or diagram labels from the last render, relative to this picture. */
  textItems?: TextItem[]
  row: number
  col: number
  x: number
  y: number
  width: number
  height: number
  render(canvas: HTMLCanvasElement): Promise<void>
}

export interface Sheet {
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
    | ({ kind: 'ppt' } & Pages)
    | ({ kind: 'doc' } & Pages)
    | ({ kind: 'docx' } & Pages)
    | ({ kind: 'pptx' } & Pages)
    | { kind: 'xlsx'; sheets: Sheet[]; activeSheet?: number }
    | { kind: 'xls'; sheets: Sheet[]; activeSheet?: number }
  )
