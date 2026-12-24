import CryptoJS from 'crypto-js/core.js'
import 'crypto-js/rc4.js'
import { equalBytes, concatBytes } from '@noble/ciphers/utils.js'
import { md5, sha1 } from '@noble/hashes/legacy.js'
import { PasswordError } from '../../api.js'
import { Binary } from '../binary.js'
import { requireSupported } from './common.js'

// CryptoJS core's public WordArray uses big-endian words. Pass only raw
// bytes to the decryptor; no passphrase API or implicit password.
function words(bytes: Uint8Array) {
  const packed: number[] = []
  for (let i = 0; i < bytes.length; i++) packed[i >>> 2] |= bytes[i] << (24 - (i % 4) * 8)
  return CryptoJS.lib.WordArray.create(packed, bytes.length)
}

// MS-OFFCRYPTO §§2.3.5–6. The verifier and its hash share one RC4
// stream. Only expose document readers after the supplied password matches.
function verify(info: Binary, password: string | undefined, cryptoOnly = false) {
  requireSupported(info.length >= 52)
  const classic = info.u32(0) === 0x10001
  let start = 4,
    keyBytes = 16
  if (classic) requireSupported(!cryptoOnly && info.length === 52)
  else {
    const major = info.u16(0)
    const at = 12 + info.u32(8)
    requireSupported(
      major >= 2 &&
        major <= 4 &&
        info.u16(2) === 2 &&
        at >= 44 &&
        at + 60 === info.length &&
        [4, 12].includes(info.u32(4)) &&
        info.u32(4) === info.u32(12) &&
        info.u32(16) === 0 &&
        info.u32(20) === 0x6801 &&
        info.u32(24) === 0x8004 &&
        info.u32(32) === 1 &&
        info.u32(at) === 16 &&
        info.u32(at + 36) === 20,
    )
    keyBytes = (info.u32(28) || 40) / 8
    requireSupported(Number.isInteger(keyBytes) && keyBytes >= 5 && keyBytes <= 16)
    start = at + 4
  }
  if (password === undefined) throw new PasswordError('PASSWORD_REQUIRED')
  requireSupported(typeof password === 'string' && password.length <= 255)
  const bytes = new Uint8Array(password.length * 2)
  const view = new DataView(bytes.buffer)
  for (let i = 0; i < password.length; i++) view.setUint16(2 * i, password.charCodeAt(i), true)
  const salt = info.slice(start, 16).data
  const hash = classic ? md5 : sha1
  let seed: Uint8Array
  if (classic) {
    const part = concatBytes(md5(bytes).subarray(0, 5), salt)
    const state = md5.create()
    for (let i = 0; i < 16; i++) state.update(part)
    seed = state.digest().subarray(0, 5)
  } else seed = sha1(concatBytes(salt, bytes))
  bytes.fill(0)
  function read(data: Uint8Array, id: number) {
    const counter = new Uint8Array(4)
    new DataView(counter.buffer).setUint32(0, id, true)
    const key = hash(concatBytes(seed, counter))
    if (keyBytes === 5) key.fill(0, 5, 16)
    const cipher = CryptoJS.algo.RC4.createDecryptor(
      words(key.subarray(0, keyBytes === 5 ? 16 : keyBytes)),
    )
    const result = new Uint8Array(data.length)
    // Keep the WordArray conversion bounded, including large PPT objects.
    for (let i = 0; i < data.length; i += 65536) {
      const chunk = words(data.subarray(i, i + 65536))
      const out = i + 65536 >= data.length ? cipher.finalize(chunk) : cipher.process(chunk)
      for (let j = 0; j < out.sigBytes; j++)
        result[i + j] = out.words[j >>> 2] >>> (24 - (j % 4) * 8)
    }
    return result
  }
  const verifier = read(
    concatBytes(
      info.slice(start + 16, 16).data,
      info.slice(start + (classic ? 32 : 36), hash.outputLen).data,
    ),
    0,
  )
  if (!equalBytes(hash(verifier.subarray(0, 16)), verifier.subarray(16)))
    throw new PasswordError('PASSWORD_INCORRECT')
  return read
}

function blocks(file: Binary, size: number, read: ReturnType<typeof verify>) {
  const output = new Uint8Array(file.length)
  for (let i = 0; i < file.length; i += size)
    output.set(read(file.data.subarray(i, i + size), i / size), i)
  return new Binary(output)
}

// MS-DOC §2.2.6. The clear prefixes still count towards block positions.
export function wordStreams(
  doc: Binary,
  table: Binary,
  data: Binary | undefined,
  password?: string,
) {
  const length = doc.u32(14)
  requireSupported(doc.length >= 68 && length <= table.length)
  const read = verify(table.slice(0, length), password)
  const open = (stream: Binary, prefix: number) => {
    const result = blocks(stream, 512, read)
    result.data.set(stream.data.subarray(0, prefix))
    return result
  }
  return { doc: open(doc, 68), table: open(table, length), data: data && open(data, 0) }
}

// MS-XLS §2.2.10. Restore clear record headers and clear fields at their
// original offsets after applying the 1024-byte stream block schedule.
export function workbookStream(book: Binary, password?: string) {
  let at = 4 + book.u16(2)
  if (at + 4 <= book.length && book.u16(at) === 0x86) at += 4 + book.u16(at + 2)
  if (at + 4 > book.length || book.u16(at) !== 0x2f) return book
  const size = book.u16(at + 2)
  requireSupported(size >= 2 && at + 4 + size <= book.length && book.u16(at + 4) === 1)
  const read = verify(book.slice(at + 6, size - 2), password)
  const result = blocks(book, 1024, read)
  const plain = new Set([0x809, 0x2f, 404, 405, 225, 406, 312])
  for (let i = 0; i + 4 <= book.length; ) {
    const type = book.u16(i),
      length = book.u16(i + 2)
    if (!type && !length) break
    requireSupported(i + 4 + length <= book.length && (type !== 0x2f || i === at))
    const clear = plain.has(type) ? length : type === 0x85 ? Math.min(4, length) : 0
    result.data.set(book.data.subarray(i, i + 4 + clear), i)
    i += 4 + length
  }
  return result
}

// MS-PPT §2.3.7: only the edit chain, directory and session header
// can be read before verification. Each referenced object starts a new
// stream at its persist ID. Read the length before allocating its body.
export function presentationSession(info: Binary, password?: string) {
  const read = verify(info, password, true)
  return {
    object(file: Binary, offset: number, id: number, remaining: number) {
      requireSupported(offset + 8 <= file.length)
      const header = new Binary(read(file.slice(offset, 8).data, id))
      const length = 8 + header.u32(4)
      requireSupported(length <= remaining && offset + length <= file.length)
      return new Binary(read(file.slice(offset, length).data, id))
    },
    pictures(file: Binary | undefined) {
      if (!file) return
      const output = new Binary(new Uint8Array(file.length))
      let at = 0,
        budget = 100000
      function field(size: number) {
        output.data.set(read(file!.slice(at, size).data, 0), at)
        at += size
      }
      // The record header, each UID, the bitmap tag and the image data
      // are separate block-zero fields. Preserve offsets for BStore lookup.
      while (at + 8 <= file.length && --budget >= 0) {
        const start = at
        field(8)
        const type = output.u16(start + 2)
        const end = at + output.u32(start + 4)
        if (end > file.length) break
        if ([0xf01d, 0xf01e, 0xf01f, 0xf02a].includes(type)) {
          const two = !!(output.u16(start) & 16)
          if (end - at < (two ? 33 : 17)) break
          field(16)
          if (two) field(16)
          field(1)
          field(end - at)
        }
        at = end
      }
      return output
    },
  }
}
