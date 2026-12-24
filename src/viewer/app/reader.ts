import type { OfficeDocument, Picture } from '../../api.js'

export type PageDocument = Exclude<OfficeDocument, { sheets: unknown }>
export type Workbook = Exclude<OfficeDocument, { pageCount: number }>
export type Position = (index: number, scale: number) => void

export interface TextHit {
  index: number
  start: number
  end: number
}
export interface CellHit {
  index: number
  row: number
  col: number
  picture?: Picture
}
export type Hit = TextHit | CellHit

export interface Reader {
  ready?: Promise<void>
  go(index: number): void
  zoom(scale?: number): void
  mode?(compact: boolean): void
  search(pattern: RegExp, signal: AbortSignal): Promise<Hit[]>
  focus(hit?: Hit): void | Promise<void>
  destroy(): void
}

export const maxResults = 10000
