import type { Picture, Sheet } from '../../api.js'
import { maxResults, type CellHit, type Workbook } from '../app/reader.js'

export async function findCells(
  doc: Workbook,
  pictureCache: ReadonlyMap<Picture, { ready: Promise<void> }>,
  query: RegExp,
  signal: AbortSignal,
  project: (sheet: Sheet, picture: Picture) => Picture | undefined,
) {
  const result: CellHit[] = []
  let count = 0
  let scratch: HTMLCanvasElement | undefined
  const matches = (value: string) => {
    query.lastIndex = 0
    return query.test(value)
  }
  for (const [index, s] of doc.sheets.entries()) {
    for (const { row, col, cell } of s.entries()) {
      if (++count % 5000 === 0) await new Promise((r) => setTimeout(r, 0))
      if (signal.aborted) return []
      if (matches(cell.text)) result.push({ index, row, col })
      if (result.length === maxResults) return result
    }
    for (const item of s.pictures) {
      if (signal.aborted) return []
      const picture = project(s, item)
      if (!picture?.textItems) continue
      const visible = pictureCache.get(picture)
      if (visible) await visible.ready
      else if (!picture.textItems.length) {
        scratch ??= document.createElement('canvas')
        const ratio = 400 / Math.max(picture.width, picture.height)
        scratch.width = Math.max(1, Math.round(picture.width * ratio))
        scratch.height = Math.max(1, Math.round(picture.height * ratio))
        await picture.render(scratch).catch(() => {})
      }
      if (signal.aborted) return []
      if (picture.textItems.some((item) => matches(item.text)))
        result.push({ index, row: item.row, col: item.col, picture: item })
      if (result.length === maxResults) return result
    }
  }
  return result
}
