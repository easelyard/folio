import { attr, children } from '../container/package.js'
import { key, maxCols, maxRows, position, validIndex } from './grid.js'

export type Scalar = number | string | boolean
type Address = { row: number; col: number }
type Read = (index: number) => Scalar | undefined
type Operand = (at: Address) => Scalar | undefined

// Each reference is relative to the first sqref origin, even across
// disjoint areas. Read the stored scalar only, never the cell formula.
function operand(s: string, origin: Address, read: Read): Operand | undefined {
  if (!s || s.length > 32769) return
  if (/^"(?:[^"]|"")*"$/.test(s)) {
    const text = s.slice(1, -1).replaceAll('""', '"').toUpperCase()
    return () => text
  }
  if (/^(true|false)$/i.test(s)) {
    const value = s.toUpperCase() === 'TRUE'
    return () => value
  }
  if (/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?$/i.test(s)) {
    const number = Number(s)
    return Number.isFinite(number) ? () => number : undefined
  }
  const ref = position(s)
  if (!ref) return
  const fixedRow = /\$\d/.test(s),
    fixedCol = s.startsWith('$')
  return ({ row, col }) => {
    const r = ref.row + (fixedRow ? 0 : row - origin.row)
    const c = ref.col + (fixedCol ? 0 : col - origin.col)
    if (validIndex(r, maxRows) && validIndex(c, maxCols)) return comparable(read(key(r, c)))
  }
}

function comparable(value: Scalar | undefined) {
  return typeof value === 'string' ? value.toUpperCase() : value
}

function compare(op: string, a: Scalar, b: Scalar) {
  if (op === '=' || op === 'equal') return a === b
  if (op === '<>' || op === 'notEqual') return a !== b
  if (typeof a !== typeof b) return
  switch (op) {
    case '<':
    case 'lessThan':
      return a < b
    case '>':
    case 'greaterThan':
      return a > b
    case '<=':
    case 'lessThanOrEqual':
      return a <= b
    case '>=':
    case 'greaterThanOrEqual':
      return a >= b
  }
}

export function comparison(rule: Element, origin: Address, read: Read) {
  const op = attr(rule, 'operator') ?? ''
  const pair = op === 'between' || op === 'notBetween'
  const inputs = children(rule, 'formula')
  if (inputs.length !== (pair ? 2 : 1)) return
  const [first, second] = inputs.map((n) => operand(n.textContent?.trim() ?? '', origin, read))
  if (!first || (pair && !second)) return
  return (v: Address & { raw: Scalar }) => {
    const a = first(v)
    const raw = comparable(v.raw)
    if (a === undefined || raw === undefined) return false
    if (!second) return compare(op, raw, a) === true
    const b = second(v)
    if (b === undefined || typeof a !== typeof raw || typeof b !== typeof raw) return false
    return (compare('>=', raw, a) && compare('<=', raw, b)) === (op === 'between')
  }
}

function binary(op: string, a?: Scalar, b?: Scalar) {
  if (a === undefined || b === undefined) return
  if (!['+', '-', '*', '/', 'MOD'].includes(op)) return compare(op, a, b)
  if (typeof a !== 'number' || typeof b !== 'number') return
  if (op === 'MOD') {
    if (!b) return
    const remainder = a % b
    // Excel's remainder has the divisor's sign.
    return remainder && Math.sign(remainder) !== Math.sign(b) ? remainder + b : remainder
  }
  const value = op === '+' ? a + b : op === '-' ? a - b : op === '*' ? a * b : a / b
  if (Number.isFinite(value)) return value
}

function call(name: string, args: Operand[]): Operand | undefined {
  if (!args.length) {
    if (name === 'ROW') return (at) => at.row + 1
    if (name === 'COLUMN') return (at) => at.col + 1
    if (name === 'TRUE' || name === 'FALSE') return () => name === 'TRUE'
    return
  }
  if (name === 'MOD' && args.length === 2) return (at) => binary(name, args[0](at), args[1](at))
  if (name !== 'AND' && name !== 'OR' && !(name === 'NOT' && args.length === 1)) return
  return (at) => {
    // Never turn a missing operand into a match via OR or NOT.
    let result = name === 'AND'
    for (const arg of args) {
      const value = arg(at)
      if (typeof value !== 'number' && typeof value !== 'boolean') return
      if (name === 'NOT') return !value
      result = name === 'AND' ? result && !!value : result || !!value
    }
    return result
  }
}

const precedence = new Map<string, number>([
  ['=', 1],
  ['<>', 1],
  ['<', 1],
  ['>', 1],
  ['<=', 1],
  ['>=', 1],
  ['+', 2],
  ['-', 2],
  ['*', 3],
  ['/', 3],
])

// A closed subset of MS-OI29500 §3.2.3.1.2. Parse once per rule,
// charge token count per stored cell and require the entire input.
export function expression(rule: Element, origin: Address, read: Read) {
  const inputs = children(rule, 'formula')
  if (inputs.length !== 1) return
  const source = inputs[0].textContent ?? ''
  if (source.length > 1024) return
  const tokens =
    source.match(
      /"(?:[^"]|"")*"|(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?|[a-z$][a-z$0-9]*|<=|>=|<>|\S/gi,
    ) ?? []
  if (!tokens.length || tokens.length > 96) return
  let i = tokens[0] === '=' ? 1 : 0
  function parse(depth: number, min = 1): Operand | undefined {
    if (depth > 12 || i >= tokens.length) return
    const token = tokens[i++]
    let left: Operand | undefined
    if (token === '(') {
      left = parse(depth + 1)
      if (tokens[i++] !== ')') return
    } else if (token === '-' || token === '+') {
      const n = parse(depth + 1, 4)
      if (n) left = (at) => binary(token, 0, n(at))
    } else if (tokens[i] === '(') {
      i++
      const args: Operand[] = []
      if (tokens[i] !== ')') {
        for (;;) {
          const arg = parse(depth + 1)
          if (!arg) return
          args.push(arg)
          if (tokens[i] !== ',') break
          i++
        }
      }
      if (tokens[i++] !== ')') return
      left = call(token.toUpperCase(), args)
    } else left = operand(token, origin, read)
    if (!left) return
    while (i < tokens.length) {
      const op = tokens[i]
      const priority = precedence.get(op) ?? 0
      if (priority < min) break
      i++
      const right = parse(depth + 1, priority + 1)
      if (!right) return
      const previous: Operand = left
      left = (at) => binary(op, previous(at), right(at))
    }
    return left
  }
  const test = parse(0)
  if (!test || i !== tokens.length) return
  return {
    cost: tokens.length,
    test: (at: Address) => {
      const value = test(at)
      return value === true || (typeof value === 'number' && value !== 0)
    },
  }
}
