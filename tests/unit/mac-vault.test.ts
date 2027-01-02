// 연결 정보 보관: 가짜 security 명령(PATH)으로 진짜 키체인에 닿지 않고 확인한다
import assert from 'node:assert/strict'
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, test } from 'node:test'
import { keychainVault, MacList, type Box } from '../../src/main/remote-mac/vault'
import { GUARD_NAMES } from '../../src/main/guard-files'

const dir = mkdtempSync(join(tmpdir(), 'mac-vault-'))
const store = join(dir, 'items')
mkdirSync(store)
// 한 줄 4096자 제한까지 흉내 낸다. 부른 인자는 모두 적어 토큰이 ps에 보일 자리에 없는지 본다
writeFileSync(join(dir, 'security'), `#!${process.execPath}
const fs = require('fs'), D = ${JSON.stringify(store)}
const a = process.argv.slice(2)
fs.appendFileSync(${JSON.stringify(join(dir, 'args'))}, a.join(' ') + '\\n')
const at = (l) => D + '/' + l[l.indexOf('-a') + 1]
if (a[0] === '-i') {
  const line = fs.readFileSync(0, 'utf8')
  if (line.length > 4096) process.exit(1)
  const l = line.trim().split(' ')
  fs.writeFileSync(at(l), l[l.indexOf('-w') + 1])
} else if (!fs.existsSync(at(a))) process.exit(44)
else if (a[0] === 'find-generic-password') console.log(fs.readFileSync(at(a), 'utf8'))
else fs.unlinkSync(at(a))
`)
chmodSync(join(dir, 'security'), 0o755)
const path = process.env.PATH
process.env.PATH = `${dir}:${path}`
after(() => {
  process.env.PATH = path
  rmSync(dir, { recursive: true, force: true })
})

const flip = (b: Buffer) => Buffer.from(b.map((x) => x ^ 0x5a))
const box: Box = { available: () => true, encrypt: (t) => flip(Buffer.from(t)), decrypt: (b) => flip(b).toString() }
const id = '0123456789abcdef'
const token = `d1.${'a'.repeat(16)}.${'b'.repeat(64)}`

test('길이가 어떻든 넣은 그대로 읽고, 토큰은 명령 인자에 없고, 지우면 남지 않는다', async () => {
  const v = keychainVault(box)
  // 조각이 나뉘는 자리 근처의 길이를 모두 지난다
  for (const n of [0, 1500, 2040, 2045, 2050, 2055, 2060, 4300, 9000]) {
    const s = { name: '맥미니', urls: ['http://100.64.0.1:4777'], token, ...(n ? { ca: 'c'.repeat(n) } : {}) }
    await v.write(id, s)
    assert.deepEqual(await v.read(id), s, `${n}`)
  }
  assert.ok(!readFileSync(join(dir, 'args'), 'utf8').includes('b'.repeat(64)))
  for (const f of readdirSync(store)) assert.ok(!readFileSync(join(store, f), 'utf8').includes(token), '암호문으로만 넣는다')
  assert.equal(await v.read('f'.repeat(16)), null)
  await v.remove(id)
  assert.deepEqual(readdirSync(store), [])
})

test('다른 맥의 항목으로 바꿔 넣거나 망가뜨리면 읽지 않는다', async () => {
  const v = keychainVault(box)
  await v.write(id, { name: 'a', urls: ['http://100.64.0.1'], token })
  const other = 'fedcba9876543210'
  writeFileSync(join(store, `remote-mac-${other}-0`), readFileSync(join(store, `remote-mac-${id}-0`)))
  assert.equal(await v.read(other), null)
  writeFileSync(join(store, `remote-mac-${id}-0`), '0AAAAAAAAAAAAAAAAAAAA')
  assert.equal(await v.read(id), null)
  await assert.rejects(keychainVault({ ...box, available: () => false }).write(id, { name: 'a', urls: ['http://100.64.0.1'], token }))
})

test('목록 파일에는 id와 이름만 있고, 앱 밖에서 고치는 것을 막는 파일에 든다', () => {
  const file = join(dir, 'remote-macs.json')
  new MacList(file).write([{ id, name: '맥미니' }])
  assert.ok(existsSync(file))
  assert.equal(statSync(file).mode & 0o777, 0o600)
  assert.deepEqual(JSON.parse(readFileSync(file, 'utf8')), { macs: [{ id, name: '맥미니' }] })
  assert.deepEqual(new MacList(file).read(), [{ id, name: '맥미니' }])
  assert.ok((GUARD_NAMES as readonly string[]).includes('remote-macs.json'))
})
