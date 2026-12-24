import { PasswordError, type OpenOptions } from '../../api.js'
import { compound, readCompound, type Streams } from '../binary.js'
import { agile } from './agile.js'
import { standard } from './standard.js'
import { padded, requireSupported } from './common.js'

export async function officeInput(
  bytes: Uint8Array,
  options: OpenOptions = {},
): Promise<Uint8Array | Streams> {
  if (!compound(bytes)) return bytes
  const streams = readCompound(bytes, options)
  const info = streams('EncryptionInfo')
  const stream = streams('EncryptedPackage')
  if (!info && !stream) return streams
  try {
    requireSupported(info && stream && info.length >= 12 && stream.length >= 24)
    const major = info.u16(0),
      minor = info.u16(2)
    const size = stream.u32(0)
    if (stream.u32(4) !== 0 || !size || padded(size) !== stream.length - 8)
      throw new PasswordError('INTEGRITY_FAILED')
    const open =
      major === 4 && minor === 4
        ? agile
        : major >= 2 && major <= 4 && minor === 2
          ? standard
          : undefined
    requireSupported(open)
    const clear = await open(info, stream, options.password)
    return clear.subarray(0, size)
  } catch (error) {
    if (error instanceof PasswordError) throw error
    throw new PasswordError('UNSUPPORTED_ENCRYPTION')
  }
}
