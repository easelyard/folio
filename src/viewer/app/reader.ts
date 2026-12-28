import type { OfficeDocument, Picture, Pages, SlideFrame } from '../../api.js'
import type { Preset, Zoom } from './zoom.js'

export type PageDocument = Pages & { kind?: string; frames?: readonly SlideFrame[] }

export function pageNumber(index: number, frames?: readonly SlideFrame[]) {
  const frame = frames?.[index]
  if (!frame) return String(index + 1)
  const slide = String(frame.slideIndex + 1)
  return frame.stepIndex == null ? slide : slide + '.' + (frame.stepIndex + 1)
}

export type Workbook = Exclude<OfficeDocument, { pageCount: number }>
export type Position = (index: number, scale: number, preset?: Preset) => void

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
  readonly zoomSetting?: Zoom
  go(index: number): void
  zoom(scale?: Zoom): void
  mode?(compact: boolean): void
  search(pattern: RegExp, signal: AbortSignal): Promise<Hit[]>
  focus(hit?: Hit): void | Promise<void>
  destroy(): void
}

export const maxResults = 10000
