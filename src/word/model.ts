import type { Formula } from '../drawing/math.js'
import type { Font } from './styles.js'
export const sides = ['top', 'right', 'bottom', 'left'] as const
export type Side = (typeof sides)[number]
export interface Edge {
  color: string
  width: number
  kind: string
  space: number
  priority: number
  frame?: boolean
  /** Side of a collapsed table seam that supplied the winning border. */
  shared?: 'before' | 'after'
}
export type Borders = Partial<Record<Side, Edge>>
export type Box = {
  x: number
  y: number
  width: number
  height: number
}

export interface Note {
  label: string
  body?: Element
  end: boolean
}

// The source survives line copies and remeasurement on a later pagination pass.
export interface PageField {
  name: 'PAGE' | 'NUMPAGES' | 'SECTIONPAGES'
  source: Element
  format?: string
  cached: string
  /** A change can affect a pair even when the new glyph has the same width. */
  paired?: boolean
}
export type FieldValues = (field: PageField) => string

export interface CaseSpan {
  start: number
  end: number
  x: number
  font: Font
}

export type Item = Box & {
  underlineSpans?: ReadonlyArray<readonly [start: number, width: number]>
  /** Offset from the item top to the first shared underline. */
  underlineRule?: { top: number; weight: number }
} & (
    | { kind: 'formula'; box: Formula; scale: number }
    | {
        kind: 'text'
        text: string
        font: Font
        /** Direction resolved across adjacent formatted runs. */
        rtl?: boolean
        /** Contextual joining controls for shaping, excluded from selection. */
        joinedText?: string
        field?: PageField
        note?: Note
        leader?: string
        leaderAdvance?: number
        leaderField?: number
        leaderPrint?: { x: number; start: number; end: number }
        caseSpans?: readonly CaseSpan[]
        /** Fitted Latin glyphs, including multi-character ligatures. */
        latinSpans?: readonly CaseSpan[]
        fitted?: boolean
        /** Unsplit phonetic pair. Part origins are relative to the selectable base box. */
        ruby?: {
          left: number
          width: number
          column?: { baseCount: number; above: number; sideways: boolean }
          parts: Extract<Item, { kind: 'text' }>[]
        }
        /** Automatic Latin/East Asian spacing immediately before this cell. */
        autoGap?: number
        shrink?: number
        /** Natural advance before pair kerning or line compression. */
        naturalWidth?: number
        /** Remaining interword expansion after balancing the space. */
        spaceStretch?: number
        overhang?: number
        inkOffset?: number
      }
    | {
        kind: 'image'
        fill: Element
        behind: boolean
        /** Body text wraps around this anchored drawing. */
        wrap?: Element
        /** A separate Word story or the ordered child frames of a group. */
        textBox?: Item[]
        /** Clip at the text inset inside the shape. */
        textBottom?: number
        /** Origin shared by the fitted story and its clip. */
        textOffset?: { x: number; y: number }
        penInset?: number
        clipTop?: number
        /** Original picture and center offset inside its inline advance. */
        picture?: Box & {
          advance: number
          cell?: number
          underline?: { font: Font; descent: number }
          clip?: { y: number; height?: number }
        }
      }
    | { kind: 'rect'; fill?: string; borders?: Borders; omitTop?: boolean; omitBottom?: boolean }
  )

export interface Line {
  /** Baseline or column center in line coordinates. */
  baseline?: number
  items: Item[]
  height: number
  pageBreak?: true | 'column'
  breakHint?: boolean
  gridTail?: number
}

export interface Paragraph {
  lines: Line[]
  markSpacing?: { rule: string; spacing: string | undefined; grid: number }
  fallbackReserve?: number
  before: number
  after: number
  together: boolean
  keepNext: boolean
  widow: boolean
  breakBefore: boolean
  floats: Item[]
}
