import { ecb } from '@noble/ciphers/aes.js'
import { equalBytes, concatBytes } from '@noble/ciphers/utils.js'
import { sha1 } from '@noble/hashes/legacy.js'
import { PasswordError } from '../../api.js'
import type { Binary } from '../binary.js'
import { passwordHash, requireSupported, yieldToBrowser } from './common.js'

// MS-OFFCRYPTO §§2.3.4.5–9. Standard AES has a password verifier,
// but no package authentication tag.
export async function standard(info: Binary, stream: Binary, password?: string) {
  const at = 12 + info.u32(8)
  requireSupported(
    at >= 44 &&
      at + 72 === info.length &&
      info.u32(4) === 0x24 &&
      info.u32(12) === 0x24 &&
      info.u32(16) === 0 &&
      info.u32(24) === 0x8004 &&
      info.u32(at) === 16 &&
      info.u32(at + 36) === 20,
  )
  const bytes = info.u32(28) / 8
  requireSupported([16, 24, 32].includes(bytes) && info.u32(20) === 0x660e + (bytes - 16) / 8)
  const digest = await passwordHash(sha1, info.slice(at + 4, 16).data, password, 50000)
  const final = sha1(concatBytes(digest, new Uint8Array(4)))
  function expand(pad: number) {
    const block = new Uint8Array(64).fill(pad)
    for (let i = 0; i < final.length; i++) block[i] ^= final[i]
    return sha1(block)
  }
  const key = concatBytes(expand(0x36), expand(0x5c)).subarray(0, bytes)
  const aes = ecb(key, { disablePadding: true })
  const verifier = aes.decrypt(info.slice(at + 20, 16).data)
  const expected = aes.decrypt(info.slice(at + 40, 32).data)
  if (!equalBytes(sha1(verifier), expected.subarray(0, 20)))
    throw new PasswordError('PASSWORD_INCORRECT')
  const output = new Uint8Array(stream.length - 8)
  const batch = 1024 * 1024
  for (let i = 0; i < output.length; i += batch) {
    if (i) await yieldToBrowser()
    output.set(aes.decrypt(stream.data.subarray(8 + i, 8 + i + batch)), i)
  }
  return output
}
