import './helpers/tmp-home'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { cachedResolver, lookupApp, parseRunning } from '../../src/main/app-identity'
import { ComputerAgent } from '../../src/main/computer-agent'
import { blockedAppReason, checkComputerCall, strictestApp } from '../../src/main/computer-policy'

const caller = { id: 'c1', title: '작업자' }

test('실행 중인 앱 목록 해석', () => {
  const out = ` 1) "터미널" ASN:0x0-0x1: \n    bundleID="com.apple.Terminal"\n    bundle path="/System/Applications/Utilities/Terminal.app"\n 2) "x" ASN:0x0-0x2: \n    bundleID=[ NULL ] \n`
  assert.deepEqual(parseRunning(out), [{ name: '터미널', bundle: 'com.apple.Terminal', path: '/System/Applications/Utilities/Terminal.app', pid: 0 }])
})

test('경로: Info.plist의 번들 ID를 읽고, 이름을 바꾼 사본과 심볼릭 링크도 알아본다', { skip: process.platform !== 'darwin' }, async () => {
  const dir = mkdtempSync(join(tmpdir(), 'app-'))
  mkdirSync(join(dir, 'Notes2.app/Contents'), { recursive: true })
  writeFileSync(join(dir, 'Notes2.app/Contents/Info.plist'), '<?xml version="1.0"?><plist version="1.0"><dict><key>CFBundleIdentifier</key><string>com.apple.Terminal</string></dict></plist>')
  symlinkSync(join(dir, 'Notes2.app'), join(dir, 'link.app'))
  for (const p of ['Notes2.app', 'link.app', 'link.app/']) assert.deepEqual(await lookupApp(join(dir, p)), ['com.apple.Terminal'], p)
  for (const p of ['../Notes2.app', '/no/such.app', '']) assert.deepEqual(await lookupApp(p), [], p)
  assert.ok((await lookupApp("없는앱' || kMDItemFSName == '*")).length === 0)
})

test('더 엄격한 쪽으로 판정한다', () => {
  assert.equal(strictestApp('메모', ['com.apple.Notes']), '메모')
  assert.equal(strictestApp('x', ['com.apple.Terminal', 'com.apple.keychainaccess']), 'com.apple.keychainaccess')
  for (const a of ['com.apple.keychainaccess', '/System/Applications/Passwords.app']) assert.ok(blockedAppReason(a), a)
  for (const a of ['TextEdit', 'com.apple.Notes', 'Finder']) assert.equal(blockedAppReason(a), null, a)
  // 터미널류: 화면 제어는 되고, 폰 화면 공유와 음성에서만 가린다
  for (const a of ['com.apple.Terminal', 'com.apple.ScriptEditor2']) {
    assert.ok(blockedAppReason(a), a)
    assert.equal(checkComputerCall('get_app_state', { app: a }).ok, true, a)
  }
})

test('ComputerAgent: 알 수 없는 앱은 거부, 하나로 정해지면 엔진에 번들 ID를 넘긴다, 차단 앱은 경로로도 막힌다', async () => {
  const agent = new ComputerAgent()
  const engine: string[] = []
  agent.callEngine = async (_t, a: any) => (engine.push(a.app), { content: [{ type: 'text', text: 'ok' }] })
  agent.resolveApp = async (a) => (a === '메모' ? ['com.apple.Notes'] : a.includes('fake') ? ['com.apple.keychainaccess'] : [])
  assert.ok(!((await agent.call(caller, 'computer_get_app_state', { app: '메모' })) as any).isError)
  for (const app of ['모르는앱', '/tmp/fake.app']) assert.equal(((await agent.call(caller, 'computer_get_app_state', { app })) as any).isError, true, app)
  // 경로는 마지막 조각이 특별한 이름이어도 실제 앱을 확인한다
  assert.equal(((await agent.call(caller, 'computer_get_app_state', { app: '/tmp/x/System Settings.app' })) as any).isError, true)
  assert.deepEqual(engine, ['com.apple.Notes'])
  agent.dispose()
})

test('찾은 결과만 잠깐 기억한다', async () => {
  let n = 0
  const r = cachedResolver(async (a) => (n++, a === 'a' ? ['x.y.z'] : []), 1000)
  await r('a')
  await r('a')
  await r('b')
  await r('b')
  assert.equal(n, 3)
})
