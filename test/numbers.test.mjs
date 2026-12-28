import assert from 'node:assert/strict'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { build } from 'esbuild'

const { outputFiles } = await build({
  entryPoints: [fileURLToPath(new URL('../src/render/numbers.ts', import.meta.url))],
  bundle: true,
  format: 'esm',
  write: false,
})
const { formatNumber, formatCellNumber, numberSpacing } = await import(
  'data:text/javascript;base64,' + Buffer.from(outputFiles[0].contents).toString('base64')
)
const text = (value, format) => formatNumber(String(value), 0, format, false)

test('scientific formats group exponents and round the mantissa before carry', () => {
  assert.equal(formatNumber('0', 48, undefined, false), '000.0E+0')
  assert.equal(formatNumber('999.95', 48, undefined, false), '1.0E+3')
  assert.equal(text(0.00001, '##0.0E+0'), '10.0E-6')
  assert.equal(text(1.005, '00.00E-0'), '01.01E0')
  assert.equal(text(-0.125, '0.##E-00'), '-1.25E-01')
  assert.equal(text(100, '0.##E-00'), '1.E02')
  assert.equal(text(0.25, '0.0E+##%'), '2.5E-1%')
  assert.equal(text(15.5, '.00E+0'), '.16E+2')
  assert.equal(text(0.15, '0.E+0'), '2.E-1')
  assert.equal(text(12345.67, '0.0,E+00'), '1.2E+04')
})

test('each unquoted percent sign scales the selected numeric section', () => {
  assert.equal(text(-0.001, '0.0%%'), '-10.0%%')
  assert.equal(text(0.125, '0.0%"%"'), '12.5%%')
})

test('mixed fractions preserve fixed denominators, carry and reserved digit widths', () => {
  assert.equal(text(1.5, '# ?/8'), '1 4/8')
  assert.equal(text(1.0625, '# ??/16'), '1  1/16')
  assert.equal(text(0.999, '# ?/8'), '1    ')
  assert.equal(text(0.25, '# ??/??'), '  1/4 ')
  assert.equal(text(0.25, '# #/#'), '1/4')
  assert.equal(text(1, '# 00/00'), '1 00/01')
  assert.equal(text(-0.001, '?/8'), '0/8')
  assert.equal(text(-0.001, '# ?/8'), '-0    ')
  assert.equal(text(2.625, '?/8'), '21/8')
})

test('quoted and unquoted separators share a rounded integer field', () => {
  assert.equal(text(123456789, '(000) 000-0000'), '(012) 345-6789')
  assert.equal(text(12345, '0"-"00'), '123-45')
  assert.equal(text(0.9999, '000-000.00'), '000-001.00')
  assert.equal(text(-2.99, '##-###'), '--3')
  assert.equal(text(-0.001, '0"1"0'), '010')
})

test('conditional number sections distinguish the default tests from a complement', () => {
  assert.equal(text(0, '0.00;[<0]0.0;"other"'), 'other')
  assert.equal(text(1, '[>1]0;0.0;"other"'), 'other')
  assert.equal(text(-1, '[>1]0;0.0;"other"'), '1.0')
  assert.equal(text(-1, '[>1]0;0.0'), '-1.0')
  assert.equal(text(-1, '[>1]0;'), '-')
  assert.equal(text(-1, '[>1]0'), '-1')
  assert.equal(text(-1, '[>1]0;;@'), '-')
  assert.equal(text(-1, '[>=0]0;[Red]'), '1')
})

test('a rounded automatic minus can select a different numeric section', () => {
  assert.equal(text(-0.02, '0.00;[<=0]0.0'), '0.02')
  assert.equal(text(-0.05, '0.00;[<=0]0.0'), '-0.1')
  assert.equal(text(-0.02, '0.00;[<0]0.0'), '0.0')
  assert.equal(text(-0.02, '[>1]0.00;[<=0]0.0;"Z"'), 'Z')
  const cell = formatCellNumber('-0.02', 0, '[>1]0.00;[<=0]0.0', false)
  assert.equal(cell.text, '-0.02')
  assert.equal(numberSpacing.get(cell), 'overflow')
})

test('fixed fraction overflow retains the value for copying', () => {
  const cell = formatCellNumber('4095.9375', 0, '?/8', false)
  assert.equal(cell.text, '4095.9375')
  assert.equal(numberSpacing.get(cell), 'overflow')
  assert.equal(text(4095.875, '?/8'), '32767/8')
  assert.equal(text(4095.9375, '# ?/8'), '4096    ')
  assert.equal(text(32768, '?/?'), '32768/1')
  assert.equal(numberSpacing.get(formatCellNumber('0.999999', 0, '# ?/32768', false)), 'overflow')
})

test('denominator slots wrap at the 16-bit format boundary', () => {
  assert.equal(text(0.125, '# ?/012'), ' 2/01 ')
  assert.equal(text(0.125, '# ?/65535'), ' 1/6    ')
  assert.equal(text(0.125, '# ?/65537'), '0        ')
})

test('localized date IDs fall back to the short date and honor explicit masks', () => {
  for (const id of [27, 29, 50, 58])
    assert.equal(formatNumber('61', id, undefined, false), '3/1/1900')
  assert.equal(formatNumber('0', 58, undefined, true), '1/1/1904')
  assert.equal(formatNumber('61', 58, 'yyyy-mm-dd', false), '1900-03-01')
  assert.equal(formatNumber('61', 31, undefined, false), '1900年3月1日')
})

test('era fields follow the selected calendar and leave General and literals intact', () => {
  assert.equal(text(12.25, 'General'), '12.25')
  assert.equal(text(12.25, 'General "g"'), '12.25 g')
  assert.equal(text(12.25, 'G/標準'), '/標準')
  assert.equal(text(12.25, 'g"/ABC"'), '/ABC')
  assert.equal(text(12.25, 'g/\\Abb\\C'), '/A43C')
  assert.equal(text(12.25, '0.00g'), '12.25g')
  assert.equal(text(12.25, 'ggg'), '')
  assert.equal(text(12.25, '"G"/標準'), 'G/標準')
  assert.equal(text(12.25, '\\G/標準'), 'G/標準')
  assert.equal(text(45967, 'ggge/m/d'), '2025/11/6')
  assert.equal(text(45967, 'bbbb'), '2568')
  assert.equal(text(43585, '[$-411]g'), 'H')
  assert.equal(text(43586, '[$-30411]ggge'), '令和1')
  assert.equal(formatCellNumber('-12', 0, 'g', false).numberKind, 'invalid-date')
})

test('explicit calendar locales use the serial weekday and retain literal dates', () => {
  assert.equal(text(0, '[$-804]yyyy"年"m"月"d"日" dddd'), '1900年1月0日 星期六')
  assert.equal(text(60, '[$-fr-FR]dddd d mmmm yyyy'), 'mercredi 29 février 1900')
  assert.equal(text(61, '[$-0407]ddd d mmm yyyy'), 'Do 1 Mrz 1900')
  assert.equal(text(60, '[$-411]ddd mmm'), '水 2')
  assert.equal(text(60, '[$-ja-JP]dddd mmmm'), '水曜日 2月')
  assert.equal(text(45967, '[$-404]dd mmmmm yy'), '06 十 25')
  assert.equal(text(45967, '[$-411]dd mmmmm yy'), '06 1 25')
  assert.equal(text(0, 'ddd mmm'), 'Sat Jan')
  assert.equal(text(0, '[$-zz-ZZ]ddd mmm'), 'Sat Jan')
  assert.equal(text(0, '"[$-804]"ddd mmm'), '[$-804]Sat Jan')
  assert.equal(formatNumber('0', 0, '[$-40C]dddd d mmmm yyyy', true), 'vendredi 1 janvier 1904')
})
