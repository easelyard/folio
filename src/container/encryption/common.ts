import type { CHash } from '@noble/hashes/utils.js'
import { PasswordError } from '../../api.js'

export function requireSupported(ok: unknown): asserts ok {
  if (!ok) throw new PasswordError('UNSUPPORTED_ENCRYPTION')
}
export const yieldToBrowser = () => new Promise<void>((resolve) => setTimeout(resolve, 0))
export const padded = (n: number) => Math.ceil(n / 16) * 16

// MS-OFFCRYPTO §§2.3.4.7, 2.3.4.11. Each operation consumes only the
// caller-supplied password. Yield between batches on the browser thread.
export async function passwordHash(
  hash: CHash,
  salt: Uint8Array,
  password: string | undefined,
  rounds: number,
) {
  if (password === undefined) throw new PasswordError('PASSWORD_REQUIRED')
  requireSupported(typeof password === 'string' && password.length <= 65535)
  const initial = new Uint8Array(salt.length + 2 * password.length)
  initial.set(salt)
  const text = new DataView(initial.buffer)
  for (let i = 0; i < password.length; i++)
    text.setUint16(salt.length + 2 * i, password.charCodeAt(i), true)
  const input = new Uint8Array(4 + hash.outputLen)
  const counter = new DataView(input.buffer)
  input.set(hash(initial), 4)
  initial.fill(0)
  let start = performance.now()
  for (let i = 0; i < rounds; i++) {
    counter.setUint32(0, i, true)
    input.set(hash(input), 4)
    if ((i & 511) === 511 && performance.now() - start >= 12) {
      await yieldToBrowser()
      start = performance.now()
    }
  }
  return input.subarray(4)
}
