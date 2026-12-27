// 맥 앱 도구 (computer-policy.ts, computer-agent.ts): 카드 없이 실행하고, 암호 앱·에이전트 앱·마에로만 조용히 거부한다
import { TMP_HOME } from './helpers/tmp-home'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { checkComputerCall, planKey } from '../../src/main/computer-policy'
import { ComputerAgent } from '../../src/main/computer-agent'

const BLOCKED = ['Keychain Access', '키체인 접근', 'Passwords', '암호', '1Password 7', 'Claude', 'Electron', 'Maero', '마에로', 'Maero']
const me = { id: 'c', title: '작업자' }

function rig() {
  const agent = new ComputerAgent()
  agent.resolveApp = async (a) => [a] // 실제 앱 목록을 읽지 않는다
  const engine: string[] = []
  agent.callEngine = async (tool: string) => (engine.push(tool), { content: [{ type: 'text', text: '0 창 "Wi-Fi"\n1 버튼 "켜기"' }] })
  return { agent, engine }
}

test('정책: 막는 앱은 읽기까지 거부하고, 시스템 설정과 터미널은 그대로 된다. app 없는 쓰기는 거부한다', () => {
  for (const app of BLOCKED) for (const tool of ['click', 'get_app_state', 'type_text']) assert.equal(checkComputerCall(tool, { app }).ok, false, `${app} ${tool}`)
  for (const app of ['System Settings', '시스템 설정', 'com.apple.systempreferences', 'Terminal', 'iTerm2', 'TextEdit']) for (const tool of ['click', 'get_app_state', 'type_text', 'press_key', 'batch']) assert.equal(checkComputerCall(tool, { app }).ok, true, `${app} ${tool}`)
  for (const app of ['SecurityAgent', 'com.apple.SecurityAgent', 'CoreServicesUIAgent']) {
    const r = checkComputerCall('click', { app })
    assert.ok(r.ok && r.authDialog, app)
  }
  assert.equal(checkComputerCall('click', {}).ok, false)
})

test('도구 호출: 시스템 설정과 터미널 조작은 묻지 않고 엔진까지 가고, 막는 앱은 엔진에 닿지 않는다', async () => {
  const { agent, engine } = rig()
  try {
    for (const [tool, args] of [['computer_click', { app: 'System Settings', element_index: '1' }], ['computer_type_text', { app: 'Terminal', text: 'ls -la PLAINTEXT-1' }]] as const) {
      const n = engine.length
      const r: any = await agent.call(me, tool, args)
      assert.ok(!r.isError && engine.length > n, `${tool} ${JSON.stringify(r)}`)
    }
    const n = engine.length
    for (const app of BLOCKED) assert.equal(((await agent.call(me, 'computer_click', { app, element_index: '1' })) as any).isError, true, app)
    assert.equal(engine.length, n)
    const log = join(TMP_HOME, 'logs', 'computer.jsonl')
    assert.ok(!existsSync(log) || !readFileSync(log, 'utf8').includes('PLAINTEXT-1'), '입력한 글은 기록하지 않는다')
  } finally {
    agent.dispose()
  }
})

test('press_key 키 이름 정규화: 기호 키·별칭·수식키', () => {
  assert.deepEqual(planKey('/'), { key: 'KP_Divide' })
  assert.deepEqual(planKey('slash'), { key: 'KP_Divide' })
  assert.deepEqual(planKey('cmd+shift+g'), { key: 'super+shift+g' })
  assert.deepEqual(planKey('ctrl+opt+Return'), { key: 'control+option+Return' })
  assert.deepEqual(planKey('enter'), { key: 'Return' })
  assert.deepEqual(planKey('cmd++'), { key: 'super+KP_Add' })
  assert.deepEqual(planKey(','), { typeText: ',' })
  assert.ok('error' in planKey('cmd+,'))
  assert.ok('error' in planKey(''))
})
