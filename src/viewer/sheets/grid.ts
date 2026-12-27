import { element, button, reveal } from '../app/dom.js'
import type { Sheet, Picture, SheetTarget } from '../../api.js'
import type { Workbook, CellHit, Reader, Position } from '../app/reader.js'
import { columnName, range, offsetFor } from './axis.js'
import { findCells } from './search.js'
import { t } from '../app/labels.js'
import { autoFit, paintCellText, sheetLayout, visibleValue, type Axis } from './layout.js'
import { overflowColumns, textOverflow } from './overflow.js'
import { separator } from './resize.js'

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
    readout.textContent = data?.text ?? ''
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
  stage.classList.add('sheet')
  const grid = document.createElement('div')
  grid.className = 'grid'
  grid.setAttribute('role', 'grid')
  stage.replaceChildren(grid)
  let sheet: Sheet,
    rows: Float64Array,
    cols: Float64Array,
    extend: ReturnType<typeof overflowColumns>,
    scale = 1,
    active = 0,
    selected: { row: number; col: number } | undefined,
    frame = 0,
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
  const draw = (sameSheet = true) => {
    const dx = stage.scrollLeft / scale,
      dy = stage.scrollTop / scale
    const width = stage.clientWidth / scale,
      height = stage.clientHeight / scale
    const fx = frozenColumns()
    const fy = frozenRows()
    const x = range(cols, fx, dx, width)
    const y = range(rows, fy, dy, height)
    const nodes = document.createDocumentFragment()
    const cell = (
      kind: string,
      l: number,
      t: number,
      w: number,
      h: number,
      txt: string | number,
      wrapped = false,
    ) => {
      const el = document.createElement('div')
      el.className = kind
      el.textContent = String(txt)
      if (wrapped && scale !== 1) {
        // CSS zoom can round borders and change bitmap strikes. Wrap at
        // the model's size, then scale around the far edge so shrinking
        // a cell cannot extend the scrollable area past the last cell.
        el.style.zoom = String(1 / scale)
        el.style.transformOrigin = 'right bottom'
        el.style.transform = 'scale(' + scale + ')'
        l = (l + w) * scale - w
        t = (t + h) * scale - h
      }
      Object.assign(el.style, { width: w + 'px', height: h + 'px', left: l + 'px', top: t + 'px' })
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
        const address = columnName(col) + (row + 1)
        if (used.has(address)) continue
        used.add(address)
        const w = cols[col + (data?.colSpan ?? 1)] - cols[col]
        const h = rows[row + (data?.rowSpan ?? 1)] - rows[row]
        const spill = textOverflow(sheet, row, col, cols, fx, occupied, data)
        if (spill) occupied = cols[col + 1] + spill.right
        if (
          col >= fx &&
          (cols[col] - (spill?.left ?? 0) >= dx + width ||
            cols[col] + w + (spill?.right ?? 0) <= dx + cols[fx])
        )
          continue
        const el = cell(
          'cell',
          gutter + cols[col] + (col < fx ? dx : 0),
          top + rows[row] + (row < fy ? dy : 0),
          w,
          h,
          '',
          data?.style?.whiteSpace === 'pre-wrap',
        )
        Object.assign(el.style, data?.style)
        const alignment = data?.style?.verticalAlign
        if (alignment)
          el.style.alignContent =
            alignment === 'top' ? 'start' : alignment === 'bottom' ? 'end' : 'center'
        let label: HTMLElement = el
        if (spill) {
          label = document.createElement('span')
          label.style.margin = `0 ${-spill.right}px 0 ${-spill.left}px`
          label.style.justifyContent = spill.align
          el.classList.add('spill')
          el.replaceChildren(label)
        }
        paintCellText(label, data, visibleValue(data, w, label))
        // Each pane has one extra paint layer for labels over empty cells.
        el.style.zIndex = String((col < fx ? 2 : 0) + (row < fy ? 4 : 0) + (spill ? 1 : 0))
        el.dataset.row = String(row)
        el.dataset.col = String(col)
        el.setAttribute('role', 'gridcell')
        el.setAttribute('aria-label', address + (data?.text ? ' ' + data.text : ''))
        el.setAttribute('aria-rowindex', String(row + 1))
        el.setAttribute('aria-colindex', String(col + 1))
        el.title = data?.text ?? ''
        if (selected?.row === row && selected.col === col) {
          el.classList.add('selected')
          el.setAttribute('aria-selected', 'true')
        }
        if (found?.index === active && found.row === row && found.col === col)
          el.classList.add('hit')
      }
    }
    let focused = sameSheet && grid.contains(document.activeElement) ? document.activeElement : null
    const visible = new Set<Picture>()
    for (const pic of sheet.pictures) {
      const l = gutter + cols[pic.col] + pic.x,
        t = top + rows[pic.row] + pic.y
      if (l + pic.width < dx || l > dx + width || t + pic.height < dy || t > dy + height) continue
      visible.add(pic)
      const canvas = pictureCache.get(pic) ?? document.createElement('canvas')
      if (!pictureCache.has(pic)) {
        pictureCache.set(pic, canvas)
        canvas.width = Math.min(2400, Math.ceil(pic.width * 1.5))
        canvas.height = Math.min(2400, Math.ceil(pic.height * 1.5))
        Object.assign(canvas.style, {
          left: l + 'px',
          top: t + 'px',
          width: pic.width + 'px',
          height: pic.height + 'px',
          zIndex: 1,
        })
        const target = pic.target
        if (target) {
          canvas.setAttribute('role', 'link')
          canvas.setAttribute('aria-label', targetLabel(target))
          canvas.tabIndex = 0
          canvas.onclick = () => follow(target)
        }
        pic.render(canvas).catch(() => canvas.remove())
      }
      canvas.classList.toggle('hit', found?.picture === pic)
      nodes.append(canvas)
    }
    for (const pic of pictureCache.keys()) if (!visible.has(pic)) pictureCache.delete(pic)
    for (const r of y)
      cell(
        'axis' + (r < fy ? ' pinned' : ''),
        dx,
        top + rows[r] + (r < fy ? dy : 0),
        gutter,
        rows[r + 1] - rows[r],
        r + 1,
      ).append(separator('row', r, rows[r + 1] - rows[r], scale, resizeAxis))
    for (const c of x)
      cell(
        'axis' + (c < fx ? ' pinned' : ''),
        gutter + cols[c] + (c < fx ? dx : 0),
        dy,
        cols[c + 1] - cols[c],
        top,
        columnName(c),
      ).append(separator('column', c, cols[c + 1] - cols[c], scale, resizeAxis))
    cell('axis corner', dx, dy, gutter, top, '')
    // Pictures reuse their canvas. Separators are recreated for the current size.
    if (focused instanceof HTMLElement && focused.classList.contains('divider-handle')) {
      const axis = focused.classList.contains('column') ? 'column' : 'row'
      focused = nodes.querySelector(
        '.divider-handle.' + axis + '[data-index="' + Number(focused.dataset.index) + '"]',
      )
    }
    grid.replaceChildren(nodes)
    if (focused instanceof HTMLElement && grid.contains(focused))
      focused.focus({ preventScroll: true })
  }
  const pictureCache = new Map<Picture, HTMLCanvasElement>()
  function open(index: number) {
    if (!Number.isInteger(index) || !doc.sheets[index]) return
    const sameSheet = index === active
    active = index
    sheet = doc.sheets[index]
    grid.classList.toggle('no-lines', sheet.showGridLines === false)
    grid.setAttribute('aria-rowcount', String(sheet.rows))
    grid.setAttribute('aria-colcount', String(sheet.columns))
    sheetButtons.forEach((b, i) => b.setAttribute('aria-pressed', String(i === index)))
    reveal(tabs, sheetButtons[index])
    selected = undefined
    showValue()
    measure()
    stage.scrollTo(0, 0)
    draw(sameSheet)
    onZoom(active, scale)
  }
  function measure() {
    const sizes = layout.sizes(sheet)
    rows = sizes.rows
    cols = sizes.cols
    extend = overflowColumns(sheet, cols)
    grid.style.width = cols[cols.length - 1] + gutter + 'px'
    grid.style.height = rows[rows.length - 1] + top + 'px'
    pictureCache.clear()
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
      stage.scrollTo(
        offsetFor(
          cols,
          col,
          frozenColumns(),
          stage.scrollLeft / scale,
          stage.clientWidth / scale - gutter,
        ) * scale,
        offsetFor(
          rows,
          row,
          frozenRows(),
          stage.scrollTop / scale,
          stage.clientHeight / scale - top,
        ) * scale,
      )
    }
    draw()
  }
  grid.onclick = (e) => {
    const el = e.target instanceof Element ? e.target.closest<HTMLElement>('.cell') : null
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
    if (e.key === 'ArrowRight') col += cell?.colSpan ?? 1
    if (e.key === 'ArrowLeft') col--
    if (e.key === 'ArrowDown') row += cell?.rowSpan ?? 1
    if (e.key === 'ArrowUp') row--
    while (row >= 0 && row < sheet.rows && !sheet.rowHeight(row))
      row += e.key === 'ArrowUp' ? -1 : 1
    while (col >= 0 && col < sheet.columns && !sheet.columnWidth(col))
      col += e.key === 'ArrowLeft' ? -1 : 1
    select(row, col)
  }
  open(doc.activeSheet ?? 0)
  // Replacing a captured handle would discard the rest of its drag.
  const refresh = () => {
    const handle = grid.querySelector('.divider-handle.dragging')
    if (handle) handle.addEventListener('lostpointercapture', refresh, { once: true })
    else draw()
  }
  const resize = new ResizeObserver(refresh)
  resize.observe(stage)
  stage.onscroll = () => {
    cancelAnimationFrame(frame)
    frame = requestAnimationFrame(refresh)
  }
  return {
    go: open,
    zoom(value) {
      const before = scale
      scale = value ?? 1
      grid.style.zoom = String(scale)
      stage.scrollTo((stage.scrollLeft * scale) / before, (stage.scrollTop * scale) / before)
      draw()
      onZoom(active, scale)
    },
    search: (query, signal) => findCells(doc, pictureCache, query, signal),
    focus(hit) {
      if (hit && !('row' in hit)) return
      found = hit
      if (!hit) return draw()
      if (active !== hit.index) open(hit.index)
      select(hit.row, hit.col)
      if (hit.picture) {
        stage.scrollTo(cols[hit.col] * scale, rows[hit.row] * scale)
        draw()
      }
    },
    destroy() {
      cancelAnimationFrame(frame)
      resize.disconnect()
      stage.classList.remove('sheet')
      bar.hidden = true
      restore.onclick = null
      selected = undefined
      showValue()
      layout.reset()
      stage.onkeydown = stage.oncopy = stage.onscroll = null
      pictureCache.clear()
      tabs.replaceChildren()
    },
  }
}
