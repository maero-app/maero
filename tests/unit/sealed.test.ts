import { TMP_HOME } from './helpers/tmp-home'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { isUntrusted, readSealed, sealInit, trustAll, untrusted, writeSealed } from '../../src/main/sealed'

const box = { available: () => true, encrypt: (t: string) => Buffer.from('enc:' + t), decrypt: (b: Buffer) => String(b).slice(4) }
const setup = () => {
  const dir = mkdtempSync(join(TMP_HOME, 's-'))
  const f = { mode: join(dir, 'approval-mode.json'), projects: join(dir, 'projects.json'), devices: join(dir, 'remote-devices.json') }
  const tampered: string[] = []
  const boot = () => sealInit({ dir, files: Object.values(f), box, onTamper: (x) => tampered.push(x) })
  /** 읽은 내용. 믿지 못하면 undefined */
  const read = (file: string) => (isUntrusted(file) ? undefined : (readSealed(file) as { v?: unknown } | null | undefined)?.v)
  return { dir, f, tampered, boot, read }
}

test('처음 켤 때 기존 파일을 그대로 믿고 이어 쓴다', () => {
  const s = setup()
  writeFileSync(s.f.mode, JSON.stringify({ v: 1 }))
  for (let i = 0; i < 2; i++) {
    s.boot()
    assert.deepEqual(untrusted(), [])
    assert.equal(s.read(s.f.mode), 1)
  }
})

test('켜져 있는 동안 몰래 고치면 무시하고 되돌린다', () => {
  const s = setup()
  s.boot()
  writeSealed(s.f.mode, { v: 1 })
  const old = readFileSync(s.f.mode, 'utf8')
  writeFileSync(s.f.mode, JSON.stringify({ v: 'evil' }))
  assert.equal(s.read(s.f.mode), 1)
  assert.deepEqual(s.tampered, [s.f.mode])
  assert.ok(!readFileSync(s.f.mode, 'utf8').includes('evil'))
  // 예전에 서명된 파일로 되돌려 놓아도 받지 않는다
  writeSealed(s.f.mode, { v: 2 })
  writeFileSync(s.f.mode, old)
  assert.equal(s.read(s.f.mode), 2)
})

test('꺼져 있는 동안 고치거나 지우면 믿지 않고, 사용자가 확인해야 풀린다', () => {
  const s = setup()
  s.boot()
  writeSealed(s.f.mode, { v: 1 })
  writeSealed(s.f.projects, { v: 1 })
  writeSealed(s.f.devices, { v: 1 }, true)
  writeFileSync(s.f.mode, JSON.stringify({ ...JSON.parse(readFileSync(s.f.mode, 'utf8')), v: 'evil' }))
  writeFileSync(s.f.projects, JSON.stringify({ v: 'evil' }))
  rmSync(s.f.devices)
  s.boot()
  assert.deepEqual(new Set(untrusted()), new Set(Object.values(s.f)))
  for (const f of [s.f.mode, s.f.projects]) assert.equal(s.read(f), undefined)
  // 폰 등록 파일은 저절로 저장되므로 저장만으로 풀리지 않는다
  writeSealed(s.f.devices, { v: 1 }, true)
  assert.ok(isUntrusted(s.f.devices))
  s.boot()
  assert.ok(isUntrusted(s.f.devices), '다시 켜도 남는다')
  trustAll()
  assert.deepEqual(untrusted(), [])
  assert.equal(s.read(s.f.mode), 'evil')
  s.boot()
  assert.deepEqual(untrusted(), [])
})

test('다른 키로 만든 서명은 받지 않는다', () => {
  const s = setup()
  s.boot()
  writeSealed(s.f.mode, { v: 1 })
  writeFileSync(join(s.dir, 'seal.key'), box.encrypt(Buffer.alloc(32, 7).toString('base64')))
  s.boot()
  assert.ok(isUntrusted(s.f.mode))
})
