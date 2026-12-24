function columnName(value) {
  let name = ''
  for (let i = value + 1; i; i = Math.floor((i - 1) / 26))
    name = String.fromCharCode(65 + ((i - 1) % 26)) + name
  return name
}

function offsets(length, size) {
  const values = new Float64Array(length + 1)
  for (let i = 0; i < length; i++) values[i + 1] = values[i] + size(i)
  return values
}

// Collect visible and frozen cells without expanding a sparse sheet to a DOM table.
function range(offsets, fixed, start, extent) {
  let lo = fixed,
    hi = offsets.length - 1
  while (lo < hi) {
    const m = (lo + hi) >> 1
    if (offsets[m + 1] <= start + offsets[fixed]) lo = m + 1
    else hi = m
  }
  const result = []
  for (let i = 0; i < fixed; i++) if (offsets[i + 1] > offsets[i]) result.push(i)
  for (let i = lo; i < offsets.length - 1 && offsets[i] < start + extent; i++) {
    if (offsets[i + 1] > offsets[i]) result.push(i)
  }
  return result
}

export function sheetReader(doc, stage, tabs, onZoom) {
  stage.classList.add('sheet')
  const grid = document.createElement('div')
  grid.className = 'grid'
  grid.setAttribute('role', 'grid')
  stage.replaceChildren(grid)
  let sheet,
    rows,
    cols,
    scale = 1,
    active = 0,
    selected,
    frame,
    found
  const gutter = 51,
    top = 29
  const sheetButtons = doc.sheets.map((s, i) => {
    const btn = document.createElement('button')
    btn.textContent = s.name
    btn.onclick = () => open(i)
    tabs.append(btn)
    return btn
  })
  const draw = () => {
    const dx = stage.scrollLeft / scale,
      dy = stage.scrollTop / scale
    const width = stage.clientWidth / scale,
      height = stage.clientHeight / scale
    const fx = cols[sheet.frozenColumns] < width - gutter - 50 ? sheet.frozenColumns : 0
    const fy = rows[sheet.frozenRows] < height - top - 30 ? sheet.frozenRows : 0
    const x = range(cols, fx, dx, width)
    const y = range(rows, fy, dy, height)
    const nodes = document.createDocumentFragment()
    const cell = (kind, l, t, w, h, txt) => {
      const el = document.createElement('div')
      el.className = kind
      el.textContent = txt
      Object.assign(el.style, { width: w + 'px', height: h + 'px', left: l + 'px', top: t + 'px' })
      nodes.append(el)
      return el
    }
    const used = new Set()
    for (const r of y)
      for (const c of x) {
        let data = sheet.cell(r, c)
        const row = data?.ownerRow ?? r,
          col = data?.ownerCol ?? c
        if (data?.covered) data = sheet.cell(row, col)
        const address = columnName(col) + (row + 1)
        if (used.has(address)) continue
        used.add(address)
        const w = cols[col + (data?.colSpan ?? 1)] - cols[col]
        const h = rows[row + (data?.rowSpan ?? 1)] - rows[row]
        const el = cell(
          'cell',
          gutter + cols[col] + (col < fx ? dx : 0),
          top + rows[row] + (row < fy ? dy : 0),
          w,
          h,
          data?.text ?? '',
        )
        Object.assign(el.style, data?.style)
        const alignment = data?.style?.verticalAlign
        if (alignment)
          el.style.alignContent = alignment === 'top' ? 'start' : alignment === 'bottom' ? 'end' : 'center'
        el.style.zIndex = String((col < fx ? 1 : 0) + (row < fy ? 2 : 0))
        el.dataset.row = row
        el.dataset.col = col
        el.setAttribute('role', 'gridcell')
        el.setAttribute('aria-label', address + (data?.text ? ' ' + data.text : ''))
        el.setAttribute('aria-rowindex', row + 1)
        el.setAttribute('aria-colindex', col + 1)
        el.title = data?.text ?? ''
        if (selected?.row === row && selected?.col === col) el.classList.add('selected')
        if (found?.index === active && found.row === row && found.col === col) el.classList.add('hit')
      }
    const visible = new Set()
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
      )
    for (const c of x)
      cell(
        'axis' + (c < fx ? ' pinned' : ''),
        gutter + cols[c] + (c < fx ? dx : 0),
        dy,
        cols[c + 1] - cols[c],
        top,
        columnName(c),
      )
    cell('axis corner', dx, dy, gutter, top, '')
    grid.replaceChildren(nodes)
  }
  const pictureCache = new Map()
  function open(index) {
    if (!Number.isInteger(index) || !doc.sheets[index]) return
    active = index
    sheet = doc.sheets[index]
    grid.classList.toggle('no-lines', sheet.showGridLines === false)
    grid.setAttribute('aria-rowcount', sheet.rows)
    grid.setAttribute('aria-colcount', sheet.columns)
    sheetButtons.forEach((b, i) => b.setAttribute('aria-pressed', i === index))
    sheetButtons[index].scrollIntoView({ block: 'nearest', inline: 'nearest', container: 'nearest' })
    selected = undefined
    pictureCache.clear()
    rows = offsets(sheet.rows, sheet.rowHeight)
    cols = offsets(sheet.columns, sheet.columnWidth)
    grid.style.width = cols.at(-1) + gutter + 'px'
    grid.style.height = rows.at(-1) + top + 'px'
    stage.scrollTo(0, 0)
    draw()
    onZoom(active, scale)
  }
  function select(row, col, scroll = true) {
    if (row < 0 || col < 0 || row >= sheet.rows || col >= sheet.columns) return
    const data = sheet.cell(row, col)
    selected = { row: data?.ownerRow ?? row, col: data?.ownerCol ?? col }
    if (scroll) {
      const to = (pos, i, frozen, offset, view) => {
        if (i < frozen) return offset
        if (pos[i] < offset + pos[frozen]) return pos[i] - pos[frozen]
        return Math.max(offset, pos[i + 1] - view)
      }
      stage.scrollTo(
        to(cols, col, sheet.frozenColumns, stage.scrollLeft / scale, stage.clientWidth / scale - gutter) *
          scale,
        to(rows, row, sheet.frozenRows, stage.scrollTop / scale, stage.clientHeight / scale - top) * scale,
      )
    }
    draw()
  }
  grid.onclick = (e) => {
    const el = e.target.closest('.cell')
    if (!el || !getSelection().isCollapsed) return
    stage.focus({ preventScroll: true })
    select(+el.dataset.row, +el.dataset.col, false)
  }
  stage.oncopy = (e) => {
    if (!selected || !getSelection().isCollapsed) return
    e.clipboardData.setData('text/plain', sheet.cell(selected.row, selected.col)?.text ?? '')
    e.preventDefault()
  }
  stage.onkeydown = (e) => {
    if (!/^Arrow(Up|Down|Left|Right)$/.test(e.key)) return
    e.preventDefault()
    if (!selected) return select(0, 0)
    let { row, col } = selected
    const cell = sheet.cell(row, col)
    if (e.key === 'ArrowRight') col += cell?.colSpan ?? 1
    if (e.key === 'ArrowLeft') col--
    if (e.key === 'ArrowDown') row += cell?.rowSpan ?? 1
    if (e.key === 'ArrowUp') row--
    while (row >= 0 && row < sheet.rows && !sheet.rowHeight(row)) row += e.key === 'ArrowUp' ? -1 : 1
    while (col >= 0 && col < sheet.columns && !sheet.columnWidth(col)) col += e.key === 'ArrowLeft' ? -1 : 1
    select(row, col)
  }
  open(doc.activeSheet ?? 0)
  const resize = new ResizeObserver(draw)
  resize.observe(stage)
  stage.onscroll = () => {
    cancelAnimationFrame(frame)
    frame = requestAnimationFrame(draw)
  }
  return {
    go: open,
    zoom(value) {
      const before = scale
      scale = value ?? 1
      grid.style.zoom = scale
      stage.scrollTo((stage.scrollLeft * scale) / before, (stage.scrollTop * scale) / before)
      draw()
      onZoom(active, scale)
    },
    async search(query, signal) {
      const result = []
      let count = 0
      const scratch = document.createElement('canvas')
      const matches = (value) => {
        query.lastIndex = 0
        return query.test(value)
      }
      for (const [index, s] of doc.sheets.entries()) {
        for (const { row, col, cell } of s.entries()) {
          if (++count % 5000 === 0) await new Promise((r) => setTimeout(r, 0))
          if (signal.aborted) return []
          if (matches(cell.text)) result.push({ index, row, col })
          if (result.length === 10000) return result
        }
        for (const picture of s.pictures) {
          if (signal.aborted) return []
          if (!picture.textItems) continue
          if (!picture.textItems.length && !pictureCache.has(picture)) {
            const ratio = 400 / Math.max(picture.width, picture.height)
            scratch.width = Math.max(1, Math.round(picture.width * ratio))
            scratch.height = Math.max(1, Math.round(picture.height * ratio))
            await picture.render(scratch).catch(() => {})
          }
          if (picture.textItems.some((item) => matches(item.text)))
            result.push({ index, row: picture.row, col: picture.col, picture })
          if (result.length === 10000) return result
        }
      }
      return result
    },
    focus(hit) {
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
      stage.onkeydown = stage.oncopy = stage.onscroll = null
      pictureCache.clear()
      tabs.replaceChildren()
    },
  }
}
