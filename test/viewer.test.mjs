import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { readFile } from 'node:fs/promises'
import test from 'node:test'
import { ecb } from '@noble/ciphers/aes.js'
import { concatBytes } from '@noble/ciphers/utils.js'
import { md5, sha1 } from '@noble/hashes/legacy.js'
import { strToU8, zipSync } from 'fflate'
import { chromium } from 'playwright-core'
import { PasswordError } from '../dist/api.js'
import { Binary } from '../dist/container/binary.js'
import { workbookStream } from '../dist/container/encryption/legacy.js'

// Minimal MS-CFB v3 container with 512-byte sectors for small + regular streams.
function compoundFile(streams) {
  const S = 512
  const END = 0xfffffffe
  const FREE = 0xffffffff
  const FATSECT = 0xfffffffd
  // Sector layout: 0 = FAT, 1 = Directory, 2 = MiniFAT, 3.. = MiniStream + regular streams
  const miniParts = []
  const regularParts = []
  const entries = []
  for (const [name, data] of streams) {
    if (data.length < 4096) {
      const start = miniParts.length
      const chunks = Math.max(1, Math.ceil(data.length / 64))
      for (let i = 0; i < chunks; i++) {
        const chunk = new Uint8Array(64)
        chunk.set(data.subarray(i * 64, (i + 1) * 64))
        miniParts.push(chunk)
      }
      entries.push({ name, size: data.length, start, chunks, mini: true })
    } else {
      entries.push({ name, size: data.length, data, mini: false })
    }
  }
  const miniBytes = new Uint8Array(miniParts.length * 64)
  miniParts.forEach((p, i) => miniBytes.set(p, i * 64))
  const miniSectors = Math.ceil(miniBytes.length / S)
  let nextSector = 3
  const miniStart = miniSectors ? nextSector : END
  nextSector += miniSectors
  for (const entry of entries) {
    if (entry.mini) continue
    entry.start = nextSector
    entry.sectors = Math.ceil(entry.size / S)
    nextSector += entry.sectors
    regularParts.push(entry)
  }
  const totalSectors = nextSector
  const out = new Uint8Array((1 + totalSectors) * S)
  const view = new DataView(out.buffer)
  // Header
  out.set([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1], 0)
  view.setUint16(24, 0x003e, true)
  view.setUint16(26, 3, true)
  view.setUint16(28, 0xfffe, true)
  view.setUint16(30, 9, true)
  view.setUint16(32, 6, true)
  view.setUint32(44, 1, true) // FAT sectors
  view.setUint32(48, 1, true) // Directory start
  view.setUint32(56, 4096, true)
  view.setUint32(60, miniSectors ? 2 : END, true) // MiniFAT start
  view.setUint32(64, miniSectors ? 1 : 0, true) // MiniFAT count
  view.setUint32(68, END, true) // DIFAT start
  view.setUint32(72, 0, true)
  for (let i = 0; i < 109; i++) view.setUint32(76 + i * 4, i === 0 ? 0 : FREE, true)
  // Sector 0: FAT
  const fatOff = S
  for (let i = 0; i < 128; i++) view.setUint32(fatOff + i * 4, FREE, true)
  view.setUint32(fatOff, FATSECT, true)
  view.setUint32(fatOff + 4, END, true)
  view.setUint32(fatOff + 8, END, true)
  for (let i = 0; i < miniSectors; i++)
    view.setUint32(
      fatOff + (miniStart + i) * 4,
      i + 1 < miniSectors ? miniStart + i + 1 : END,
      true,
    )
  for (const entry of regularParts) {
    for (let i = 0; i < entry.sectors; i++)
      view.setUint32(
        fatOff + (entry.start + i) * 4,
        i + 1 < entry.sectors ? entry.start + i + 1 : END,
        true,
      )
  }
  // Sector 1: Directory (up to 4 entries: Root + up to 3 streams)
  const dirOff = 2 * S
  const writeEntry = (slot, name, type, start, size, left, right, child) => {
    const off = dirOff + slot * 128
    for (let i = 0; i < name.length; i++) view.setUint16(off + i * 2, name.charCodeAt(i), true)
    view.setUint16(off + 64, (name.length + 1) * 2, true)
    out[off + 66] = type
    out[off + 67] = 1
    view.setUint32(off + 68, left, true)
    view.setUint32(off + 72, right, true)
    view.setUint32(off + 76, child, true)
    view.setUint32(off + 116, start, true)
    view.setUint32(off + 120, size, true)
  }
  writeEntry(0, 'Root Entry', 5, miniStart, miniBytes.length, FREE, FREE, entries.length ? 1 : FREE)
  entries.forEach((entry, i) => {
    const next = i + 1 < entries.length ? i + 2 : FREE
    writeEntry(i + 1, entry.name, 2, entry.start, entry.size, FREE, next, FREE)
  })
  // Sector 2: MiniFAT
  const mfOff = 3 * S
  for (let i = 0; i < 128; i++) view.setUint32(mfOff + i * 4, FREE, true)
  for (const entry of entries) {
    if (!entry.mini) continue
    for (let i = 0; i < entry.chunks; i++)
      view.setUint32(
        mfOff + (entry.start + i) * 4,
        i + 1 < entry.chunks ? entry.start + i + 1 : END,
        true,
      )
  }
  // MiniStream & regular stream data
  if (miniSectors) out.set(miniBytes, (1 + miniStart) * S)
  for (const entry of regularParts) out.set(entry.data, (1 + entry.start) * S)
  return out
}

// MS-OFFCRYPTO Standard AES-128 encryption matching src/container/encryption/standard.ts.
function encryptStandard(plain, password) {
  const salt = new Uint8Array(16).map((_, i) => i + 1)
  const initial = new Uint8Array(salt.length + 2 * password.length)
  initial.set(salt)
  const pwView = new DataView(initial.buffer)
  for (let i = 0; i < password.length; i++)
    pwView.setUint16(salt.length + 2 * i, password.charCodeAt(i), true)
  const input = new Uint8Array(24)
  const counter = new DataView(input.buffer)
  input.set(sha1(initial), 4)
  for (let i = 0; i < 50000; i++) {
    counter.setUint32(0, i, true)
    input.set(sha1(input), 4)
  }
  const final = sha1(concatBytes(input.subarray(4), new Uint8Array(4)))
  const expand = (pad) => {
    const block = new Uint8Array(64).fill(pad)
    for (let i = 0; i < final.length; i++) block[i] ^= final[i]
    return sha1(block)
  }
  const key = concatBytes(expand(0x36), expand(0x5c)).subarray(0, 16)
  const encrypt = (data) => ecb(key, { disablePadding: true }).encrypt(data)

  const verifierPlain = new Uint8Array(16).map((_, i) => 0xa0 + i)
  const verifierHash = new Uint8Array(32)
  verifierHash.set(sha1(verifierPlain))

  // HeaderSize = 32 (minimum for at = 44), total info = 44 + 72 = 116 bytes
  const info = new Uint8Array(116)
  const iv = new DataView(info.buffer)
  iv.setUint16(0, 3, true) // major
  iv.setUint16(2, 2, true) // minor
  iv.setUint32(4, 0x24, true) // flags
  iv.setUint32(8, 32, true) // headerSize -> at = 44
  iv.setUint32(12, 0x24, true) // header flags
  iv.setUint32(16, 0, true) // sizeExtra
  iv.setUint32(20, 0x660e, true) // AES-128
  iv.setUint32(24, 0x8004, true) // SHA-1
  iv.setUint32(28, 128, true) // keyBits
  iv.setUint32(44, 16, true) // saltSize
  info.set(salt, 48)
  info.set(encrypt(verifierPlain), 64)
  iv.setUint32(80, 20, true) // verifierHashSize
  info.set(encrypt(verifierHash), 84)

  const paddedLen = Math.ceil(plain.length / 16) * 16
  const paddedPlain = new Uint8Array(paddedLen)
  paddedPlain.set(plain)
  const enc = new Uint8Array(8 + paddedLen)
  new DataView(enc.buffer).setUint32(0, plain.length, true)
  enc.set(encrypt(paddedPlain), 8)
  return compoundFile([
    ['EncryptionInfo', info],
    ['EncryptedPackage', enc],
  ])
}

function minimalDocx(text) {
  const ns = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main'
  return zipSync({
    'word/document.xml': strToU8(
      `<w:document xmlns:w="${ns}"><w:body><w:p><w:r><w:t>${text}</w:t></w:r></w:p></w:body></w:document>`,
    ),
  })
}

function rc4Test(key, data) {
  const s = new Uint8Array(256)
  for (let i = 0; i < 256; i++) s[i] = i
  for (let i = 0, j = 0; i < 256; i++) {
    j = (j + s[i] + key[i % key.length]) & 255
    const t = s[i]
    s[i] = s[j]
    s[j] = t
  }
  const out = new Uint8Array(data.length)
  for (let k = 0, i = 0, j = 0; k < data.length; k++) {
    i = (i + 1) & 255
    j = (j + s[i]) & 255
    const t = s[i]
    s[i] = s[j]
    s[j] = t
    out[k] = data[k] ^ s[(s[i] + s[j]) & 255]
  }
  return out
}

function encryptLegacyWorkbook(password, { classic = false, keyBits = 128 } = {}) {
  const salt = new Uint8Array(16).map((_, i) => 0x10 + i)
  const verifier = new Uint8Array(16).map((_, i) => 0x40 + i)
  const pw = new Uint8Array(password.length * 2)
  const pwView = new DataView(pw.buffer)
  for (let i = 0; i < password.length; i++) pwView.setUint16(2 * i, password.charCodeAt(i), true)
  const hash = classic ? md5 : sha1
  const keyBytes = classic ? 16 : keyBits / 8
  let seed
  if (classic) {
    const part = concatBytes(md5(pw).subarray(0, 5), salt)
    const state = md5.create()
    for (let i = 0; i < 16; i++) state.update(part)
    seed = state.digest().subarray(0, 5)
  } else seed = sha1(concatBytes(salt, pw))
  const crypt = (data, id) => {
    const counter = new Uint8Array(4)
    new DataView(counter.buffer).setUint32(0, id, true)
    const key = hash(concatBytes(seed, counter))
    if (keyBytes === 5) key.fill(0, 5, 16)
    return rc4Test(key.subarray(0, keyBytes === 5 ? 16 : keyBytes), data)
  }
  const verifierEnc = crypt(concatBytes(verifier, hash(verifier)), 0)
  let info
  if (classic) {
    info = new Uint8Array(52)
    new DataView(info.buffer).setUint32(0, 0x10001, true)
    info.set(salt, 4)
    info.set(verifierEnc, 20)
  } else {
    info = new Uint8Array(104)
    const iv = new DataView(info.buffer)
    iv.setUint16(0, 2, true)
    iv.setUint16(2, 2, true)
    iv.setUint32(4, 4, true)
    iv.setUint32(8, 32, true)
    iv.setUint32(12, 4, true)
    iv.setUint32(16, 0, true)
    iv.setUint32(20, 0x6801, true)
    iv.setUint32(24, 0x8004, true)
    iv.setUint32(28, keyBits, true)
    iv.setUint32(32, 1, true)
    iv.setUint32(44, 16, true)
    info.set(salt, 48)
    info.set(verifierEnc.subarray(0, 16), 64)
    iv.setUint32(80, 20, true)
    info.set(verifierEnc.subarray(16), 84)
  }
  const rec = (type, body) => {
    const out = new Uint8Array(4 + body.length)
    const v = new DataView(out.buffer)
    v.setUint16(0, type, true)
    v.setUint16(2, body.length, true)
    out.set(body, 4)
    return out
  }
  const bof = rec(0x809, new Uint8Array(16))
  const filepassBody = new Uint8Array(2 + info.length)
  new DataView(filepassBody.buffer).setUint16(0, 1, true)
  filepassBody.set(info, 2)
  const filepass = rec(0x2f, filepassBody)
  const payload = strToU8(
    'RC4 decrypted workbook payload across block boundary ' + 'x'.repeat(1100),
  )
  const dataRec = rec(0xfc, payload)
  const eof = rec(0x0a, new Uint8Array(0))
  const plain = concatBytes(bof, filepass, dataRec, eof)
  const encrypted = new Uint8Array(plain.length)
  for (let i = 0; i < plain.length; i += 1024)
    encrypted.set(crypt(plain.subarray(i, i + 1024), i / 1024), i)
  // Restore clear record headers and clear BOF / FILEPASS records per MS-XLS §2.2.10.
  encrypted.set(bof, 0)
  encrypted.set(filepass, bof.length)
  const dataOff = bof.length + filepass.length
  encrypted.set(dataRec.subarray(0, 4), dataOff)
  encrypted.set(eof, dataOff + dataRec.length)
  return { encrypted, plain, dataOff, payload }
}

test('legacy RC4 encryption verifies password and decrypts multi-block workbook streams', () => {
  for (const variant of [
    { classic: true },
    { classic: false, keyBits: 40 },
    { classic: false, keyBits: 128 },
  ]) {
    const { encrypted, plain, dataOff, payload } = encryptLegacyWorkbook('folio-rc4', variant)
    assert.throws(
      () => workbookStream(new Binary(encrypted)),
      (err) => err instanceof PasswordError && err.code === 'PASSWORD_REQUIRED',
    )
    assert.throws(
      () => workbookStream(new Binary(encrypted), 'wrong'),
      (err) => err instanceof PasswordError && err.code === 'PASSWORD_INCORRECT',
    )
    const decrypted = workbookStream(new Binary(encrypted), 'folio-rc4').data
    assert.deepEqual(decrypted, plain)
    assert.deepEqual(decrypted.subarray(dataOff + 4, dataOff + 4 + payload.length), payload)
  }
})

test('embedded viewer renders inline locked state, avoids focus theft, handles unlock, escape and destroy', async (t) => {
  const encrypted = encryptStandard(minimalDocx('Unlocked secret text'), 'folio-pass')
  const viewerCode = await readFile(new URL('../dist/viewer.js', import.meta.url), 'utf8')
  const server = createServer((req, res) => {
    if (req.url === '/viewer.js') {
      res.writeHead(200, { 'content-type': 'text/javascript; charset=utf-8' })
      res.end(viewerCode)
    } else {
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' })
      res.end(
        '<!doctype html><input id="outside" /><div id="host" style="width:900px;height:600px"></div>',
      )
    }
  })
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  t.after(() => server.close())
  const { port } = server.address()

  const browser = await chromium.launch(
    process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: 'chrome' },
  )
  t.after(() => browser.close())
  const page = await browser.newPage()
  await page.goto(`http://127.0.0.1:${port}/`)

  // Keep focus outside the viewer before opening to verify the inline lock view never steals focus.
  await page.locator('#outside').focus()

  // 1. Inline locked state: onPrompt(true), no <dialog>, no legacy nodes, light/dark themes, no focus theft.
  await page.evaluate(
    async ({ bytes }) => {
      const { createViewer } = await import('/viewer.js')
      window.__events = []
      window.__escapes = 0
      window.__viewer = createViewer(document.querySelector('#host'), {
        language: 'en',
        theme: 'dark',
        onPrompt(waiting) {
          window.__events.push(waiting)
        },
        onEscape() {
          window.__escapes++
        },
      })
      window.__open = window.__viewer.open({ data: new Uint8Array(bytes), filename: 'secret.docx' })
    },
    { bytes: [...encrypted] },
  )

  await page.waitForFunction(() => window.__events.length === 1 && window.__events[0] === true)
  const frame = page.frameLocator('#host iframe')
  assert.equal(await page.evaluate(() => document.activeElement?.id), 'outside')
  assert.equal(await frame.locator('main#locked').isVisible(), true)
  assert.equal(await frame.locator('dialog').count(), 0)
  for (const id of ['#cancel-open', '#locked-file', '#password-label', '#locked-note'])
    assert.equal(await frame.locator(id).count(), 0)
  assert.equal(await frame.locator('html').evaluate((el) => el.classList.contains('dark')), true)

  // Toggle light theme and back while locked.
  await page.evaluate(() => window.__viewer.setTheme('light'))
  assert.equal(await frame.locator('html').evaluate((el) => el.classList.contains('dark')), false)
  await page.evaluate(() => window.__viewer.setTheme('dark'))
  assert.equal(await frame.locator('html').evaluate((el) => el.classList.contains('dark')), true)

  // Pressing Escape inside the locked input forwards onEscape to host.
  await frame.locator('#password').click()
  await page.keyboard.press('Escape')
  await page.waitForFunction(() => window.__escapes === 1)

  // Wrong password stays inline, shows error, then correct password unlocks.
  await frame.locator('#password').fill('wrong-pass')
  await frame.locator('#unlock').click()
  await frame.locator('#password-error').waitFor({ state: 'visible' })
  assert.equal(await frame.locator('main#locked').isVisible(), true)
  assert.match(await frame.locator('#password-error').textContent(), /Incorrect password/i)

  await frame.locator('#password').fill('folio-pass')
  await frame.locator('#unlock').click()
  const unlockResult = await page.evaluate(async () => {
    await window.__open
    return window.__events
  })
  assert.deepEqual(unlockResult, [true, false, true, false])
  assert.equal(await frame.locator('main#locked').isVisible(), false)

  // 2. Host destroy() while locked rejects open() with AbortError and calls onPrompt(false).
  await page.evaluate(
    async ({ bytes }) => {
      window.__events = []
      window.__open = window.__viewer
        .open({ data: new Uint8Array(bytes), filename: 'secret.docx' })
        .then(
          () => 'resolved',
          (err) => err.name,
        )
    },
    { bytes: [...encrypted] },
  )
  await page.waitForFunction(() => window.__events.length === 1 && window.__events[0] === true)
  const outcome = await page.evaluate(async () => {
    window.__viewer.destroy()
    return { result: await window.__open, events: window.__events }
  })
  assert.equal(outcome.result, 'AbortError')
  assert.deepEqual(outcome.events, [true, false])
})
