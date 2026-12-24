import { cbc } from '@noble/ciphers/aes.js'
import { concatBytes, equalBytes, hexToBytes } from '@noble/ciphers/utils.js'
import { hmac } from '@noble/hashes/hmac.js'
import { sha1 } from '@noble/hashes/legacy.js'
import { sha256, sha384, sha512 } from '@noble/hashes/sha2.js'
import { PasswordError } from '../../api.js'
import type { Binary } from '../binary.js'
import { children, parse } from '../package.js'
import { padded, passwordHash, requireSupported, yieldToBrowser } from './common.js'

const ns = 'http://schemas.microsoft.com/office/2006/encryption'
const passwordNS = 'http://schemas.microsoft.com/office/2006/keyEncryptor/password'
function one(parent: Element, tag: string, namespace = ns) {
  const nodes = children(parent, tag)
  requireSupported(nodes.length === 1 && nodes[0].namespaceURI === namespace)
  return nodes[0]
}
function integer(node: Element, key: string) {
  const raw = node.getAttribute(key)
  requireSupported(raw !== null && /^\d{1,10}$/.test(raw))
  return Number(raw)
}
function field(node: Element, key: string, ...sizes: number[]) {
  const raw = node.getAttribute(key)?.replace(/\s/g, '')
  requireSupported(raw && raw.length <= 4 * Math.ceil(Math.max(...sizes) / 3))
  const bytes = Uint8Array.from(atob(raw), (ch) => ch.charCodeAt(0))
  requireSupported(sizes.includes(bytes.length))
  return bytes
}
function parameters(node: Element) {
  const bits = integer(node, 'keyBits')
  const name = node.getAttribute('hashAlgorithm')?.replace(/^SHA-/, 'SHA')
  const hash =
    name === 'SHA512'
      ? sha512
      : name === 'SHA384'
        ? sha384
        : name === 'SHA256'
          ? sha256
          : name === 'SHA1'
            ? sha1
            : undefined
  requireSupported(
    hash &&
      hash.outputLen === integer(node, 'hashSize') &&
      node.getAttribute('cipherAlgorithm') === 'AES' &&
      node.getAttribute('cipherChaining') === 'ChainingModeCBC' &&
      integer(node, 'blockSize') === 16 &&
      integer(node, 'saltSize') === 16 &&
      [128, 192, 256].includes(bits),
  )
  return { hash, bytes: bits / 8, salt: field(node, 'saltValue', 16) }
}

const decrypt = (key: Uint8Array, iv: Uint8Array, data: Uint8Array) =>
  cbc(key, iv, { disablePadding: true }).decrypt(data)

// MS-OFFCRYPTO §§2.3.4.10–15. The password key encryptor and the
// package can specify independent hash algorithms and AES key lengths.
export async function agile(info: Binary, stream: Binary, password?: string) {
  requireSupported(info.u32(4) === 0x40 && info.length <= 1024 * 1024)
  const root = parse(info.data.subarray(8), 128)
  requireSupported(root.localName === 'encryption' && root.namespaceURI === ns)
  const data = parameters(one(root, 'keyData'))
  const integrity = one(root, 'dataIntegrity')
  const encryptors = children(one(root, 'keyEncryptors'), 'keyEncryptor').filter(
    (n) => n.namespaceURI === ns && n.getAttribute('uri') === passwordNS,
  )
  requireSupported(encryptors.length === 1)
  const node = one(encryptors[0], 'encryptedKey', passwordNS)
  const pw = parameters(node)
  const rounds = integer(node, 'spinCount')
  requireSupported(rounds <= 10_000_000)
  const input = field(node, 'encryptedVerifierHashInput', 16)
  const expected = field(node, 'encryptedVerifierHashValue', padded(pw.hash.outputLen))
  const wrapped = field(node, 'encryptedKeyValue', padded(data.bytes))
  const macLength = padded(data.hash.outputLen)
  const macKey = field(integrity, 'encryptedHmacKey', data.salt.length, macLength)
  const macValue = field(integrity, 'encryptedHmacValue', macLength)
  const digest = await passwordHash(pw.hash, pw.salt, password, rounds)
  function unwrap(block: string, bytes: Uint8Array) {
    const hash = pw.hash(concatBytes(digest, hexToBytes(block)))
    const key = new Uint8Array(pw.bytes).fill(0x36)
    key.set(hash.subarray(0, pw.bytes))
    return decrypt(key, pw.salt, bytes)
  }
  const verifier = unwrap('fea7d2763b4b9e79', input)
  const check = unwrap('d7aa0f6d3061344e', expected)
  if (!equalBytes(pw.hash(verifier), check.subarray(0, pw.hash.outputLen)))
    throw new PasswordError('PASSWORD_INCORRECT')
  const key = unwrap('146e0be7abacd0d6', wrapped).subarray(0, data.bytes)
  const iv = (block: Uint8Array) => data.hash(concatBytes(data.salt, block)).subarray(0, 16)
  const secret = decrypt(key, iv(hexToBytes('5fb2ad010cb9e1f6')), macKey)
  const tag = decrypt(key, iv(hexToBytes('a0677f02b22c8433')), macValue)
  // Authenticate the original eight-byte StreamSize as well as the ciphertext.
  const auth = hmac.create(data.hash, secret.subarray(0, data.hash.outputLen))
  const batch = 1024 * 1024
  for (let i = 0; i < stream.length; i += batch) {
    auth.update(stream.data.subarray(i, i + batch))
    if (i + batch < stream.length) await yieldToBrowser()
  }
  if (!equalBytes(auth.digest(), tag.subarray(0, data.hash.outputLen)))
    throw new PasswordError('INTEGRITY_FAILED')
  const output = new Uint8Array(stream.length - 8)
  const block = new Uint8Array(4)
  const index = new DataView(block.buffer)
  for (let i = 0; i < output.length; i += 4096) {
    index.setUint32(0, i / 4096, true)
    output.set(decrypt(key, iv(block), stream.data.subarray(8 + i, 8 + i + 4096)), i)
    if (i && i % batch === 0) await yieldToBrowser()
  }
  return output
}
