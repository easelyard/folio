// Only fixed local artwork is used in SVG. No workbook text, paths or
// links are interpolated into the images.
const red = '#d8483f',
  amber = '#edb21e',
  green = '#299956'
const colors = [red, amber, green]
function glyph(name: string, i: number, count: number) {
  const ink = colors[i]
  const circle = (fill: string) => `<circle cx="8" cy="8" r="6" fill="${fill}" stroke="#0004"/>`
  const path = (d: string, fill: string) =>
    `<path d="${d}" fill="${fill}" stroke="#0004" stroke-linejoin="round"/>`
  switch (name) {
    case '3Flags':
      return (
        '<path d="M3 15V1" stroke="#4c5962" stroke-width="1.5"/>' +
        path('M3 2Q6 0 9 2T14 2V10Q11 12 8 10T3 10Z', ink)
      )
    case '3TrafficLights1':
      return circle(ink)
    case '3TrafficLights2':
      return '<rect x="1" y="0" width="14" height="16" rx="4" fill="#323638"/>' + circle(ink)
    case '4TrafficLights':
      return circle(['#333', ...colors][i])
    case '4RedToBlack':
      return circle(['#161616', '#666', '#eca29f', red][i])
    case '3Signs':
      return i === 2 ? circle(ink) : path(i ? 'M8 1L15 14H1Z' : 'M8 1L15 8L8 15L1 8Z', ink)
    case '3Symbols':
    case '3Symbols2': {
      const disc = name === '3Symbols'
      const mark = ['M5 5L11 11M11 5L5 11', 'M8 4.5V8.5M8 11V11.2', 'M4.5 8L7 10.5L11.5 5.5'][i]
      return (
        (disc ? circle(ink) : '') +
        `<path d="${mark}" fill="none" stroke="${disc ? 'white' : ink}" stroke-width="2.3" stroke-linecap="round" stroke-linejoin="round"/>`
      )
    }
    case '4Rating':
    case '5Rating':
      return [0, 1, 2, 3]
        .map(
          (j) =>
            `<rect x="${0.5 + 4 * j}" y="${11 - 3 * j}" width="3" height="${4 + 3 * j}" fill="${j < i + 5 - count ? '#333' : '#ccc'}"/>`,
        )
        .join('')
    case '5Quarters':
      return (
        '<circle cx="8" cy="8" r="6.5" stroke="#333" fill="white"/>' +
        (i === 4
          ? circle('#222')
          : i
            ? path(`M8 8V2A6 6 0 ${i > 2 ? 1 : 0} 1 ${['', '14 8', '8 14', '2 8'][i]}Z`, '#222')
            : '')
      )
    default: {
      const angle = (
        count === 3 ? [180, 90, 0] : count === 4 ? [180, 135, 45, 0] : [180, 135, 90, 45, 0]
      )[i]
      const fill = name.endsWith('Gray')
        ? '#727880'
        : i === 0
          ? red
          : i === count - 1
            ? green
            : amber
      return `<g transform="rotate(${angle} 8 8)">${path('M8 1L15 8H11V15H5V8H1Z', fill)}</g>`
    }
  }
}

export interface Visual {
  image: string
  show: boolean
  axis?: string
}

export function iconImage(name: string, index: number, count: number) {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 16">${glyph(name, index, count)}</svg>`
  return `url("data:image/svg+xml,${encodeURIComponent(svg)}")`
}

const percent = (x: number) => Number((100 * x).toFixed(4)) + '%'

export function barImage(start: number, end: number, ink: string, gradient: boolean) {
  if (start === end) return 'none'
  const tip = gradient ? ink + '33' : ink
  const [a, b, from, to] =
    start < end
      ? [percent(start), percent(end), ink, tip]
      : [percent(end), percent(start), tip, ink]
  return `linear-gradient(to right, transparent ${a}, ${from} ${a}, ${to} ${b}, transparent ${b})`
}

export function axisImage(x: number, ink: string) {
  const mid = percent(x)
  return `linear-gradient(to right, transparent calc(${mid} - .5px), ${ink} 0 calc(${mid} + .5px), transparent 0)`
}

export function decorate(
  style: Partial<CSSStyleDeclaration>,
  icon: Visual | undefined,
  bar: Visual | undefined,
  rtl: boolean,
) {
  // Conditional visuals are layers over the fill, below the text. Leave
  // the full value available for reading, selection and copying.
  const hide = icon?.show === false || bar?.show === false
  if (hide) style.color = 'transparent'
  const layers: string[] = [],
    positions: string[] = [],
    sizes: string[] = []
  if (icon) {
    layers.push(icon.image)
    positions.push(hide ? 'center' : rtl ? 'right 2px center' : 'left 2px center')
    sizes.push('min(16px, 100%) min(16px, 100%)')
    if (!hide) {
      const pad = rtl ? 'paddingRight' : 'paddingLeft'
      // Keep the gutter numeric for grid width and number fitting.
      // XLSX indents use em, font sizes use pt, and the grid defaults to 14px.
      const inset = style[pad] ?? '2px'
      const em = style.fontSize ? (parseFloat(style.fontSize) * 4) / 3 : 14
      style[pad] = 16 + parseFloat(inset) * (inset.endsWith('em') ? em : 1) + 'px'
    }
  }
  if (bar) {
    for (const image of [bar.axis, bar.image]) {
      if (!image) continue
      layers.push(image)
      positions.push('center')
      sizes.push('100% calc(100% - 2px)')
    }
  }
  style.backgroundImage = layers.join(', ')
  style.backgroundPosition = positions.join(', ')
  style.backgroundSize = sizes.join(', ')
  style.backgroundRepeat = 'no-repeat'
}
