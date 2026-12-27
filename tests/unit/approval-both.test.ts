import { TMP_HOME } from './helpers/tmp-home'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, readdirSync, writeFileSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { normalizeSettingsApproval } from '../../src/main/auth-settings'
import { PermissionBroker } from '../../src/main/permissions'
import { STATE_FILE } from '../../src/main/paths'
import { makeCall } from '../../src/main/remote/service'
import { loadState } from '../../src/main/state'
import type { PermissionRequest, PhoneApprovalState } from '../../src/shared/types'

/** 모든 승인은 맥과 폰 양쪽에서 된다: 폰 상태와 상관없이 카드가 뜬다 (먼저 온 답·시간 초과는 approval-cards) */

const PHONES: PhoneApprovalState[] = [
  { remote: false, devices: 0, subscriptions: 0 },
  { remote: true, devices: 1, subscriptions: 1 },
  { remote: true, devices: 0, subscriptions: 1 }
]
const who = { id: 'c1', title: '작업자' }

test('폰이 없거나 연결되지 않아도 두 카드 모두 뜨고, 맥과 폰 어느 쪽 답이든 받는다', async () => {
  void TMP_HOME
  for (const phone of PHONES) for (const by of ['desktop', 'phone'] as const) for (const user of [false, true]) {
    const reqs: PermissionRequest[] = []
    const b = new PermissionBroker({ request: (q) => void reqs.push(q), resolved: () => {} })
    b.phoneState = () => phone
    const p = user ? b.askUser(who, { summary: 's', approval: { kind: 'other', title: 't', items: [] } }) : b.decide(who, 'Bash', { command: 'make' })
    assert.equal(reqs.length, 1)
    if (user) assert.deepEqual(reqs[0].phone, phone)
    b.respond(reqs[0].id, 'once', by)
    assert.deepEqual(await p, { allow: true, channel: by })
  }
})

test('저장된 옛 requirePhone과 인증창 설정은 읽지도 다시 쓰지도 않는다', () => {
  assert.ok(!('requirePhone' in normalizeSettingsApproval({ requirePhone: true })))
  writeFileSync(STATE_FILE, JSON.stringify({ settings: { authDialog: { requirePhone: true, approvalTimeoutSec: 60 }, settingsApproval: { requirePhone: true } }, active: {} }))
  const s = loadState().settings
  assert.doesNotMatch(JSON.stringify(s), /requirePhone|authDialog/)
  rmSync(STATE_FILE, { force: true })
})

test('맥 승인은 앱 창에서만: respond를 부르는 곳은 둘이고, 폰 경로는 맥이라고 말할 수 없다', async () => {
  const src = (f: string) => readFileSync(join('src', f), 'utf8')
  const lines = src('main/index.ts').split('\n')
  const at = lines.flatMap((l, i) => (l.includes('permissions.respond(') ? [i] : []))
  assert.equal(at.length, 2)
  assert.match(lines[at[0]], /permRespond: \(id, d\) => permissions\.respond\(id, d, 'phone'\)/)
  assert.match(lines[at[1] - 1], /ipcMain\.on\('perm:respond'/)
  assert.match(lines[at[1]], /^\s*if \(fromMain\(e\) && /)
  assert.match(src('main/index.ts'), /const fromMain = .*=> e\.sender === win\?\.webContents/)
  // 에이전트 도구를 받는 쪽에는 이 길이 없다
  for (const f of readdirSync('src/mcp')) assert.doesNotMatch(src(`mcp/${f}`), /perm[:.]respond|permRespond/, f)
  for (const f of ['main/orchestrator.ts', 'main/browser-agent.ts', 'main/computer-agent.ts']) assert.doesNotMatch(src(f), /\.respond\(|permRespond|perm:respond/, f)
  // 폰 호출에 채널을 끼워 넣어도 넘어가지 않는다
  const got: unknown[][] = []
  const call = makeCall({ permRespond: (...a: unknown[]) => void got.push(a) } as any)
  await call('perm.respond', ['p', 'once', 'desktop'])
  assert.deepEqual(got, [['p', 'once']])
})

test('카드를 띄우는 길은 둘뿐이다: CLI의 물음(decide)과 request_user_approval(askUser)', () => {
  const hits = (re: RegExp) => readdirSync('src/main', { recursive: true, encoding: 'utf8' }).filter((f) => f.endsWith('.ts') && re.test(readFileSync(join('src/main', f), 'utf8'))).sort()
  assert.deepEqual(hits(/\.askUser\(/), ['index.ts'])
  assert.deepEqual(hits(/sink\.request\(/), ['permissions.ts'])
  assert.deepEqual(hits(/broker\??\.decide\(/), ['chat.ts'])
  assert.deepEqual(hits(/askFixed|approval_id/), [])
})
