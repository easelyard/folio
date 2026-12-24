// A minimal CFB v3 container with one 4096-byte BIFF8 Workbook stream.
// Sector 0 is the FAT, sector 1 the directory, sectors 2–9 the workbook.
export function legacyWorkbook() {
  const file = Buffer.alloc(11 * 512)
  const end = 0xfffffffe
  file.write('d0cf11e0a1b11ae1', 'hex')
  file.writeUInt16LE(0x3e, 24)
  file.writeUInt16LE(3, 26)
  file.writeUInt16LE(0xfffe, 28)
  file.writeUInt16LE(9, 30)
  file.writeUInt16LE(6, 32)
  file.writeUInt32LE(1, 44)
  file.writeUInt32LE(1, 48)
  file.writeUInt32LE(4096, 56)
  file.writeUInt32LE(end, 60)
  file.writeUInt32LE(end, 68)
  file.fill(0xff, 80, 1024)
  file.writeUInt32LE(0xfffffffd, 512)
  file.writeUInt32LE(end, 516)
  for (let i = 2; i <= 9; i++) file.writeUInt32LE(i < 9 ? i + 1 : end, 512 + 4 * i)
  function entry(offset, name, root) {
    file.write(name, offset, 'utf16le')
    file.writeUInt16LE(2 * (name.length + 1), offset + 64)
    file[offset + 66] = root ? 5 : 2
    file[offset + 67] = 1
    file.fill(0xff, offset + 68, offset + 80)
    if (root) file.writeUInt32LE(1, offset + 76)
    file.writeUInt32LE(root ? end : 2, offset + 116)
    file.writeUInt32LE(root ? 0 : 4096, offset + 120)
  }
  entry(1024, 'Root Entry', true)
  entry(1152, 'Workbook', false)
  const book = file.subarray(1536)
  book.write('0908100000060500', 0, 'hex') // BOF workbook
  book.write('85000b002700000000000300426179', 20, 'hex') // BoundSheet8 "Bay" at 39
  book.write('0a000000', 35, 'hex')
  book.write('0908100000061000', 39, 'hex') // BOF worksheet
  book.write('03020e00010002000000', 59, 'hex') // Number C2
  book.writeDoubleLE(12.75, 69)
  book.write('0a000000', 77, 'hex')
  return file
}
