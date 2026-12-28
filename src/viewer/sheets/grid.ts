import { element, button, reveal } from '../app/dom.js'
import type { Sheet, SheetTarget } from '../../api.js'
import type { Workbook, CellHit, Reader, Position } from '../app/reader.js'
import { columnName, range, offsetFor } from './axis.js'
import { findCells } from './search.js'
import { fitScales, nextPreset, type Zoom } from '../app/zoom.js'
import { t } from '../app/labels.js'
import {
  autoFit,
  cellRotations,
  diagonalLine,
  fitLeading,
  limitIndent,
  fittedLabel,
  gridCell,
  paintCellText,
  scaledLabel,
  sheetLayout,
  visibleValue,
  type Axis,
} from './layout.js'
import { overflowColumns, textOverflow } from './overflow.js'
import { bufferedView, clipMerge, sheetPanes, type Viewport } from './panes.js'
import { pictureLayer } from './pictures.js'
import { separator } from './resize.js'
import { fitDiagonals, orientLabel, type Diagonal } from './orientation.js'

// A leading Arabic-Indic number precedes the label, but a bracketed
// one moves with the following RTL word. Common address schemes keep
// their LTR order. Embed the field without inserting directional marks.
const leading = /^\s*[+-]?[\u0660-\u0669][\p{Nd}.,:/%\u066a-\u066c-]*/u
const bracketed = /\([\u0660-\u0669]+\)|\[[\u0660-\u0669]+\]/u
const address = /^(?:https?|ftp|file|mailto|url):.+$/i

function embedField(label: HTMLElement, direction?: string) {
  // Rich runs and fitted glyphs own their markup.
  if (!(label.firstChild instanceof Text) || label.firstChild !== label.lastChild) return
  const text = label.firstChild.data
  const field =
    direction === 'rtl' ? address.exec(text) : (leading.exec(text) ?? bracketed.exec(text))
  if (!field) return
  const tail = text.slice(field.index + field[0].length)
  if (direction !== 'rtl' && !/^\s+[\p{Script=Arabic}\p{Script=Hebrew}]/u.test(tail)) return
  const line = document.createElement('span')
  const span = document.createElement('span')
  span.style.unicodeBidi = 'embed'
  span.dir = /^\p{Ps}/u.test(field[0]) ? 'rtl' : 'ltr'
  span.textContent = field[0]
  line.append(text.slice(0, field.index), span, tail)
  label.replaceChildren(line)
}

export function sheetReader(
  doc: Workbook,
  stage: HTMLElement,
  tabs: HTMLElement,
  onZoom: Position,
): Reader {
  const layout = sheetLayout()
  const bar = element('cell-bar'),
    readout = element('cell-value'),
    jump = button('jump'),
    restore = button('restore')
  bar.hidden = false
  restore.disabled = true
  readout.dataset.hint = t('selectValue')
  const targetLabel = ({ sheet, row, col }: SheetTarget) =>
    t('jump', doc.sheets[sheet].name + '!' + columnName(col) + (row + 1))
  function follow({ sheet, row, col }: SheetTarget) {
    if (active !== sheet) open(sheet)
    select(row, col)
    stage.focus({ preventScroll: true })
  }
  function showValue() {
    const data = selected && sheet.cell(selected.row, selected.col)
    element('address').textContent = selected ? columnName(selected.col) + (selected.row + 1) : ''
    readout.dir = data?.style?.direction ?? 'ltr'
    readout.textContent = data?.text ?? ''
    embedField(readout, readout.dir)
    readout.classList.toggle('empty', !selected)
    readout.scrollTop = 0
    const target = data?.target
    jump.hidden = !target
    jump.textContent = jump.title = target ? targetLabel(target) : ''
    jump.onclick = target ? () => follow(target) : null
    const note = element('date-note')
    note.hidden = data?.numberKind !== 'invalid-date'
    note.textContent = note.hidden ? '' : t('invalidDate')
  }
  const originalDirection = stage.getAttribute('dir')
  stage.classList.add('sheet')
  const grid = document.createElement('div')
  grid.className = 'grid'
  grid.setAttribute('role', 'grid')
  stage.replaceChildren(grid)
  const { pane, commit } = sheetPanes(grid)
  let zoom: Zoom = 1
  let gridWidth = 0,
    gridHeight = 0
  let sheet: Sheet,
    drawings: Sheet['pictures'],
    rows: Float64Array,
    cols: Float64Array,
    extend: ReturnType<typeof overflowColumns>,
    scale = 1,
    active = 0,
    selected: { row: number; col: number } | undefined,
    found: CellHit | undefined
  const gutter = 51,
    top = 29
  const sheetButtons = doc.sheets.map((s, i) => {
    const btn = document.createElement('button')
    btn.textContent = s.name
    btn.onclick = () => open(i)
    tabs.append(btn)
    return btn
  })
  // Scrolling to a selection must use the same effective frozen panes as painting,
  // including when a large zoom or a resize leaves no room for the rest of the sheet.
  const frozenColumns = () =>
    cols[sheet.frozenColumns] < stage.clientWidth / scale - gutter - 50 ? sheet.frozenColumns : 0
  const frozenRows = () =>
    rows[sheet.frozenRows] < stage.clientHeight / scale - top - 30 ? sheet.frozenRows : 0
  // Column offsets always increase from A. RTL scrollLeft decreases
  // from zero, so convert only when reading or writing the viewport.
  const horizontal = (x: number) => (sheet.rightToLeft ? -x : x)
  const pictures = pictureLayer(targetLabel, follow)
  let painted: Viewport | undefined
  function draw(reason: 'scroll' | 'switch' | 'update' = 'update') {
    const dx = horizontal(stage.scrollLeft) / scale,
      dy = stage.scrollTop / scale
    const fx = frozenColumns()
    const fy = frozenRows()
    const edge = sheet.rightToLeft ? 'right' : 'left'
    const viewport = bufferedView(
      {
        edge,
        gutter,
        top,
        frozenWidth: cols[fx],
        frozenHeight: rows[fy],
        left: dx + cols[fx],
        upper: dy + rows[fy],
        right: dx + Math.max(0, stage.clientWidth / scale - gutter),
        bottom: dy + Math.max(0, stage.clientHeight / scale - top),
      },
      reason === 'scroll' ? painted : undefined,
    )
    if (!viewport) return
    const x = range(cols, fx, viewport.left, viewport.right)
    const y = range(rows, fy, viewport.upper, viewport.bottom)
    const diagonals: Diagonal[] = []
    const cell = (
      nodes: DocumentFragment,
      kind: string,
      l: number,
      t: number,
      w: number,
      h: number,
      txt: string | number,
      modelSize = false,
    ) => {
      const el = document.createElement('div')
      el.className = kind
      el.textContent = String(txt)
      if (modelSize && scale !== 1) {
        // CSS zoom can round borders and change bitmap strikes. Lay out at
        // the model's size, then scale around the far edge so shrinking
        // a cell cannot extend the scrollable area past the last cell.
        el.style.zoom = String(1 / scale)
        el.style.transformOrigin = sheet.rightToLeft ? 'left bottom' : 'right bottom'
        el.style.transform = 'scale(' + scale + ')'
        l = (l + w) * scale - w
        t = (t + h) * scale - h
      }
      Object.assign(el.style, {
        width: w + 'px',
        height: h + 'px',
        [edge]: l + 'px',
        top: t + 'px',
      })
      nodes.append(el)
      return el
    }
    const used = new Set<string>()
    const columnsForRow = extend(x, fx)
    for (const r of y) {
      let occupied = 0
      for (const c of columnsForRow(r)) {
        let data = sheet.cell(r, c)
        const row = data?.ownerRow ?? r,
          col = data?.ownerCol ?? c
        if (data?.covered) data = sheet.cell(row, col)
        const original = data
        if (data) data = gridCell(data)
        const address = columnName(col) + (row + 1)
        if (used.has(address)) continue
        used.add(address)
        const right = cols[col + (data?.colSpan ?? 1)],
          bottom = rows[row + (data?.rowSpan ?? 1)]
        const w = right - cols[col],
          h = bottom - rows[row]
        const across =
          data?.centerAcross && data.centerAcross > 1
            ? cols[col + data.centerAcross] - cols[col]
            : 0
        const available = across || w
        const rotation = data && cellRotations.get(data)
        const fit = fittedLabel(data, available)
        const line =
          rotation && data ? diagonalLine(data, rotation, h, available, sheet) : undefined
        const spill =
          fit || across
            ? undefined
            : textOverflow(sheet, row, col, cols, fx, occupied, data, rotation, line?.width)
        if (across) occupied = cols[col] + across
        else if (spill) occupied = cols[col + 1] + spill.after
        if (
          col >= fx &&
          (cols[col] - (spill?.before ?? 0) >= viewport.right ||
            cols[col] + available + (spill?.after ?? 0) <= viewport.left)
        )
          continue
        const modelSize = !!rotation || !!fit?.scale || data?.style?.whiteSpace === 'pre-wrap'
        const el = cell(
          pane(col < fx, row < fy),
          'cell',
          gutter + cols[col],
          top + rows[row],
          w,
          h,
          '',
          modelSize,
        )
        Object.assign(el.style, data?.style)
        if (data) limitIndent(el, data, w)
        const alignment = data?.style?.verticalAlign
        if (alignment)
          el.style.alignContent =
            alignment === 'top' ? 'start' : alignment === 'bottom' ? 'end' : 'center'
        const box = across ? document.createElement('span') : el
        let label: HTMLElement = box
        if (across) {
          el.classList.add('across')
          Object.assign(box.style, data?.style)
          if (data) limitIndent(box, data, across)
          box.className = 'center-label'
          box.style.alignContent = el.style.alignContent || 'end'
          box.style.width = across + 'px'
          box.style[edge] = '0'
          box.style.borderColor = box.style.background = 'transparent'
          el.append(box)
        }
        if (rotation && data)
          label = orientLabel(box, rotation, available, h, data, diagonals, line)
        else if (fit?.scale) label = scaledLabel(box, fit.scale)
        if (spill) {
          const clip = document.createElement('span')
          const left = sheet.rightToLeft ? spill.after : spill.before
          const right = sheet.rightToLeft ? spill.before : spill.after
          clip.style.margin = `0 ${-right}px 0 ${-left}px`
          if (rotation) {
            // Keep projected text aligned to the source column, even when
            // only one side of a centered label has room to spill.
            clip.style.direction = 'ltr'
            label.style.direction = el.style.direction
            clip.style.gridTemplate = `100% / ${left}px minmax(0,1fr) ${right}px`
            label.style.gridColumn = '2'
            clip.append(label)
          } else {
            clip.style.justifyContent = spill.align
            label = clip
          }
          el.classList.add('spill')
          el.replaceChildren(clip)
        }
        if (!line) {
          paintCellText(
            label,
            data,
            fit?.text ?? visibleValue(data, fit?.scale ? Infinity : available, box, sheet),
          )
          if (data?.text) embedField(label, data.style?.direction)
        }
        if (!rotation && !fit?.scale && data?.text) fitLeading(label, data.style, h)
        // Each pane has one extra paint layer for labels over empty cells.
        if (
          !across &&
          !spill &&
          !fit &&
          data?.text &&
          occupied > cols[col] &&
          col >= fx &&
          row >= fy
        ) {
          // The next value paints over the diagonal in column order.
          // Its background stays on the grid's original layer.
          const text = document.createElement('span')
          text.style.zIndex = '1'
          text.append(...el.childNodes)
          el.append(text)
        } else if (spill || across) el.style.zIndex = '1'
        // Keep one interactive cell and split only the ink at a frozen edge.
        if (across && col < fx && cols[col] + across > cols[fx]) {
          const cut = cols[fx] - cols[col]
          const clip = document.createElement('span')
          clip.className = 'center-clip'
          clip.style[edge] = '0'
          clip.style.width = cut + 'px'
          el.replaceChildren(clip)
          clip.append(box)
          const part = cell(
            pane(false, row < fy),
            'center-clip',
            gutter + cols[fx],
            top + rows[row],
            across - cut,
            h,
            '',
            modelSize,
          )
          part.setAttribute('aria-hidden', 'true')
          part.style.zIndex = '1'
          const copy = box.cloneNode(true) as HTMLElement
          copy.style[edge] = -cut + 'px'
          part.append(copy)
        }
        el.title = original?.text ?? ''
        const isSelected = selected?.row === row && selected.col === col
        if (isSelected) el.classList.add('selected')
        if (found?.index === active && found.row === row && found.col === col)
          el.classList.add('hit')
        if (
          (col < fx && right > viewport.frozenWidth) ||
          (row < fy && bottom > viewport.frozenHeight)
        )
          clipMerge(
            pane,
            el,
            { row, col, left: cols[col], upper: rows[row], w, h },
            viewport,
            modelSize ? scale : 1,
          )
        el.dataset.row = String(row)
        el.dataset.col = String(col)
        el.setAttribute('role', 'gridcell')
        el.setAttribute('aria-label', address + (data?.text ? ' ' + data.text : ''))
        el.setAttribute('aria-rowindex', String(row + 1))
        el.setAttribute('aria-colindex', String(col + 1))
        if (isSelected) el.setAttribute('aria-selected', 'true')
      }
    }
    let focused =
      reason !== 'switch' && grid.contains(document.activeElement) ? document.activeElement : null
    pictures.draw(
      pane,
      drawings,
      cols,
      rows,
      viewport,
      found?.picture && layout.picture(sheet, found.picture),
    )
    for (const r of y)
      cell(
        pane(true, r < fy),
        'axis',
        0,
        top + rows[r],
        gutter,
        rows[r + 1] - rows[r],
        r + 1,
      ).append(separator('row', r, rows[r + 1] - rows[r], scale, resizeAxis))
    for (const c of x)
      cell(
        pane(c < fx, true),
        'axis',
        gutter + cols[c],
        0,
        cols[c + 1] - cols[c],
        top,
        columnName(c),
      ).append(separator('column', c, cols[c + 1] - cols[c], scale, resizeAxis, sheet.rightToLeft))
    cell(pane(true, true), 'axis corner', 0, 0, gutter, top, '')
    commit(viewport)
    painted = viewport
    // Pictures reuse their canvas. Separators are recreated for the current size.
    if (focused instanceof HTMLElement && focused.classList.contains('divider-handle')) {
      const axis = focused.classList.contains('column') ? 'column' : 'row'
      focused = grid.querySelector(
        '.divider-handle.' + axis + '[data-index="' + Number(focused.dataset.index) + '"]',
      )
    }
    fitDiagonals(diagonals)
    if (focused instanceof HTMLElement && grid.contains(focused))
      focused.focus({ preventScroll: true })
  }
  function open(index: number) {
    if (!Number.isInteger(index) || !doc.sheets[index]) return
    const sameSheet = index === active
    active = index
    sheet = doc.sheets[index]
    stage.dir = sheet.rightToLeft ? 'rtl' : 'ltr'
    grid.classList.toggle('no-lines', sheet.showGridLines === false)
    grid.setAttribute('aria-rowcount', String(sheet.rows))
    grid.setAttribute('aria-colcount', String(sheet.columns))
    sheetButtons.forEach((b, i) => b.setAttribute('aria-pressed', String(i === index)))
    reveal(tabs, sheetButtons[index])
    selected = undefined
    showValue()
    measure()
    stage.scrollTo(0, 0)
    draw(sameSheet ? 'update' : 'switch')
  }
  function updateZoom() {
    const fits = fitScales(stage.clientWidth / gridWidth, stage.clientHeight / gridHeight)
    const next = typeof zoom === 'number' ? zoom : fits[zoom]
    if (next === undefined) zoom = 1
    if (next !== scale) {
      // Capture signed offsets before a smaller grid clamps the scroll range.
      const x = stage.scrollLeft / scale,
        y = stage.scrollTop / scale
      scale = next ?? 1
      grid.style.zoom = String(scale)
      stage.scrollTo(x * scale, y * scale)
    }
    onZoom(active, scale, nextPreset(scale, fits))
  }
  function measure() {
    const sizes = layout.sizes(sheet)
    drawings = sizes.pictures
    rows = sizes.rows
    cols = sizes.cols
    extend = overflowColumns(sheet, cols)
    gridWidth = sizes.width + gutter
    gridHeight = sizes.height + top
    grid.style.width = gridWidth + 'px'
    grid.style.height = gridHeight + 'px'
    updateZoom()
    pictures.cache.clear()
    restore.disabled = !layout.changed
  }
  function resizeAxis(axis: Axis, index: number, value?: number) {
    const size = value ?? autoFit(sheet, axis, index, rows, cols)
    layout.resize(sheet, axis, index, Math.min(4096, Math.max(axis === 'column' ? 20 : 12, size)))
    measure()
    draw()
  }
  restore.onclick = () => {
    layout.reset()
    measure()
    if (selected) select(selected.row, selected.col)
    else draw()
    stage.focus({ preventScroll: true })
  }
  function select(row: number, col: number, scroll = true) {
    if (row < 0 || col < 0 || row >= sheet.rows || col >= sheet.columns) return
    const data = sheet.cell(row, col)
    selected = { row: data?.ownerRow ?? row, col: data?.ownerCol ?? col }
    showValue()
    if (scroll) {
      const owner = data?.covered ? sheet.cell(selected.row, selected.col) : data
      const fixed = frozenColumns()
      const view = stage.clientWidth / scale - gutter
      const count = owner?.centerAcross
      let x = offsetFor(
        cols,
        col,
        fixed,
        horizontal(stage.scrollLeft) / scale,
        view,
        selected.col,
        count ?? owner?.colSpan,
      )
      // For a wide search hit the source can be visible while its ink is far outside.
      if (count && count > 1 && found?.index === active && found.row === row && found.col === col) {
        const center = (cols[col] + cols[col + count]) / 2
        if (center - x >= view) x = center - (cols[fixed] + view) / 2
      }
      stage.scrollTo(
        horizontal(x) * scale,
        offsetFor(
          rows,
          row,
          frozenRows(),
          stage.scrollTop / scale,
          stage.clientHeight / scale - top,
          selected.row,
          owner?.rowSpan,
        ) * scale,
      )
    }
    draw()
  }
  grid.onclick = (e) => {
    const el =
      e.target instanceof Element ? e.target.closest<HTMLElement>('[data-row][data-col]') : null
    if (!el || !getSelection()?.isCollapsed) return
    stage.focus({ preventScroll: true })
    select(Number(el.dataset.row), Number(el.dataset.col), false)
  }
  stage.oncopy = (e) => {
    if (!selected || !getSelection()?.isCollapsed) return
    e.clipboardData?.setData('text/plain', sheet.cell(selected.row, selected.col)?.text ?? '')
    e.preventDefault()
  }
  stage.onkeydown = (e) => {
    if (e.key === 'Enter' && !e.isComposing && !e.repeat) {
      if (e.target instanceof HTMLCanvasElement) e.target.click()
      else if (e.target === stage && !jump.hidden) jump.click()
      else return
      e.preventDefault()
      return
    }
    if (!/^Arrow(Up|Down|Left|Right)$/.test(e.key)) return
    e.preventDefault()
    if (!selected) return select(0, 0)
    let { row, col } = selected
    const cell = sheet.cell(row, col)
    const previous = sheet.rightToLeft ? 'ArrowRight' : 'ArrowLeft'
    if (e.key === previous) col--
    else if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') col += cell?.colSpan ?? 1
    if (e.key === 'ArrowDown') row += cell?.rowSpan ?? 1
    if (e.key === 'ArrowUp') row--
    while (row >= 0 && row < sheet.rows && !sheet.rowHeight(row))
      row += e.key === 'ArrowUp' ? -1 : 1
    while (col >= 0 && col < sheet.columns && !sheet.columnWidth(col))
      col += e.key === previous ? -1 : 1
    select(row, col)
  }
  open(doc.activeSheet ?? 0)
  // Replacing a captured handle would discard the rest of its drag.
  function refresh(event?: Event) {
    const handle = grid.querySelector('.divider-handle.dragging')
    if (handle) handle.addEventListener('lostpointercapture', refresh, { once: true })
    else if (event?.type === 'scroll') draw('scroll')
    else {
      updateZoom()
      draw()
    }
  }
  const resize = new ResizeObserver(() => refresh())
  resize.observe(stage)
  stage.onscroll = refresh
  return {
    go: open,
    zoom(value) {
      zoom = value ?? 1
      updateZoom()
      draw()
    },
    search: (query, signal) => findCells(doc, pictures.cache, query, signal, layout.picture),
    focus(hit) {
      if (hit && !('row' in hit)) return
      found = hit
      if (!hit) return draw()
      if (active !== hit.index) open(hit.index)
      const picture = hit.picture && layout.picture(sheet, hit.picture)
      if (picture) {
        const { x, y } = picture
        stage.scrollTo(
          horizontal(Math.max(0, cols[hit.col] + x - cols[frozenColumns()])) * scale,
          Math.max(0, rows[hit.row] + y - rows[frozenRows()]) * scale,
        )
      }
      select(hit.row, hit.col, !picture)
    },
    destroy() {
      resize.disconnect()
      stage.classList.remove('sheet')
      if (originalDirection === null) stage.removeAttribute('dir')
      else stage.dir = originalDirection
      bar.hidden = true
      restore.onclick = null
      selected = undefined
      showValue()
      layout.reset()
      stage.onkeydown = stage.oncopy = stage.onscroll = null
      pictures.cache.clear()
      tabs.replaceChildren()
    },
  }
}
