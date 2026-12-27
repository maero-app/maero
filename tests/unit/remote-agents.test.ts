import { test } from 'node:test'
import assert from 'node:assert/strict'
import { chmodSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { WebSocket } from 'ws'
import { ChatManager } from '../../src/main/chat'
import { PermissionBroker } from '../../src/main/permissions'
import { saveUploads } from '../../src/main/attachments'
import { isPhoneAgent, listPhoneAgents } from '../../src/main/remote/agents'
import { ASSETS } from '../../src/main/remote/mobile-ui'
import { RemoteServer } from '../../src/main/remote/server'
import { ATTACH_JS } from '../../src/main/remote/attach-client'
import { forwardArgs, makeCall } from '../../src/main/remote/service'
import { isAcpAgent } from '../../src/shared/acp-agents'
import type { RemoteBackend } from '../../src/main/remote/service'
import type { ChatAgent, ChatEvent, ChatInfo } from '../../src/shared/types'
import { freePort, openServer } from './helpers/port'

// 가짜 gemini CLI 경로를 검증한다 (agy 설치 여부와 무관하게)
process.env.MAERO_GEMINI_BACKEND = 'gemini'

const TOKEN = 'ef'.repeat(32)
const bearer = { Authorization: `Bearer ${TOKEN}` }
const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(40, 9)])

const until = async (f: () => boolean, ms = 5000) => {
  const t = Date.now()
  while (!f()) {
    if (Date.now() - t > ms) throw new Error('timeout')
    await new Promise((r) => setTimeout(r, 20))
  }
}

function rpc(ws: WebSocket, m: string, a: unknown[] = []): Promise<any> {
  const id = Math.floor(Math.random() * 1e9)
  return new Promise((resolve) => {
    const h = (d: any) => {
      const j = JSON.parse(d.toString())
      if (j.id === id) (ws.off('message', h), resolve(j))
    }
    ws.on('message', h)
    ws.send(JSON.stringify({ id, m, a }))
  })
}

// 가짜 CLI 세 개: 받은 인자(·표준입력 한 줄)를 로그에 남기고 최소한의 정상 응답을 낸다
const FAKE_CODEX = `#!/usr/bin/env node
if (process.argv[2] === 'sandbox') process.exit(1) // 권한 프로필 확인 호출: 지원하지 않는 옛 Codex처럼 답한다
const fs = require('node:fs')
fs.appendFileSync(process.env.FAKE_LOG, JSON.stringify({ bin: 'codex', args: process.argv.slice(2) }) + '\\n')
process.stdin.resume(); process.stdin.on('data', () => {})
process.stdin.on('end', () => {
  console.log(JSON.stringify({ type: 'thread.started', thread_id: 'cx-1' }))
  console.log(JSON.stringify({ type: 'item.completed', item: { id: 'item_0', type: 'agent_message', text: '안녕' } }))
  console.log(JSON.stringify({ type: 'turn.completed', usage: { input_tokens: 1, output_tokens: 1 } }))
})
`
const FAKE_GEMINI = `#!/usr/bin/env node
const fs = require('node:fs')
fs.appendFileSync(process.env.FAKE_LOG, JSON.stringify({ bin: 'gemini', args: process.argv.slice(2) }) + '\\n')
console.log(JSON.stringify({ type: 'init', session_id: 'gm-1', model: 'm' }))
console.log(JSON.stringify({ type: 'result', status: 'success', stats: {} }))
`
const FAKE_CLAUDE = `#!/usr/bin/env node
const fs = require('node:fs')
fs.appendFileSync(process.env.FAKE_LOG, JSON.stringify({ bin: 'claude', args: process.argv.slice(2) }) + '\\n')
require('node:readline').createInterface({ input: process.stdin }).on('line', (l) => {
  fs.appendFileSync(process.env.FAKE_LOG, JSON.stringify({ bin: 'claude', stdin: JSON.parse(l) }) + '\\n')
  console.log(JSON.stringify({ type: 'system', subtype: 'init', session_id: 'cl-1' }))
  console.log(JSON.stringify({ type: 'result', session_id: 'cl-1', is_error: false, usage: {} }))
})
`

/** index.ts의 폰 백엔드와 같은 방식으로 채팅을 여는 하네스 (가짜 CLI 사용) */
function harness() {
  const dir = mkdtempSync(join(tmpdir(), 'fake-agents-'))
  const log = join(dir, 'log.jsonl')
  for (const [k, src] of [['codex', FAKE_CODEX], ['gemini', FAKE_GEMINI], ['claude', FAKE_CLAUDE]] as const) {
    const p = join(dir, k)
    writeFileSync(p, src)
    chmodSync(p, 0o755)
    process.env[`MAERO_${k.toUpperCase()}_BIN`] = p
  }
  process.env.FAKE_LOG = log
  const events: ChatEvent[] = []
  const cm = new ChatManager({ event: (_id, ev) => events.push(ev), info: () => {}, queue: () => {} })
  const opened: { agent: ChatAgent; req: unknown }[] = []
  const backend: RemoteBackend = {
    chatList: () => cm.list(),
    chatHistory: (id) => cm.history(id),
    chatSend: (id, t, refs) => cm.sendRefs(id, t, refs ?? []),
    chatEnqueue: () => {},
    chatStop: () => {},
    chatClose: () => {},
    chatQueue: () => [],
    permPending: () => cm.permissions?.pendingList() ?? [],
    permRespond: (id, d) => cm.permissions?.respond(id, d, 'phone'),
    chatCreate: (agent) => {
      const req = { agent, profile: 'default', cwd: dir, injectRules: true, role: 'chat' as const }
      opened.push({ agent, req })
      return cm.open(req)
    },
    agents: () => listPhoneAgents({ enabled: (a) => !isAcpAgent(a), installed: () => true, login: (a) => (a === 'gemini' ? 'login-required' : 'ok') })
  }
  const calls = () => readFileSync(log, 'utf8').trim().split('\n').filter(Boolean).map((l) => JSON.parse(l))
  return { dir, cm, backend, events, opened, calls }
}

test('chat.create: 에이전트 이름 하나만 받고, 그 밖의 인자·값·플래그는 모두 거부한다', async () => {
  const h = harness()
  const call = makeCall(h.backend)
  for (const a of ['claude', 'codex', 'gemini'] as const) {
    const r = (await call('chat.create', [a])) as ChatInfo
    assert.equal(r.agent, a)
    assert.equal(r.cwd, '', '폰에는 로컬 경로가 가려진다')
    assert.equal(r.commandLine, '')
    assert.equal(r.role, 'chat')
  }
  assert.equal(h.opened.length, 3)
  // 거부 목록: 모르는 에이전트, 객체, 폴더·샌드박스·우회 플래그를 끼운 추가 인자, 인자 없음
  for (const bad of [['bash'], [{ agent: 'codex' }], [''], [null], [], ['codex', '/etc'], ['codex', { sandbox: 'danger-full-access' }], ['gemini', '--yolo'], ['claude', { permissionMode: 'bypassPermissions' }]]) {
    await assert.rejects(() => Promise.resolve(call('chat.create', bad as unknown[])), /bad agent/, JSON.stringify(bad))
  }
  assert.equal(h.opened.length, 3, '거부된 요청은 세션을 만들지 않는다')
  // 백엔드가 chat.create를 지원하지 않으면 메서드 자체가 막힌다
  await assert.rejects(() => Promise.resolve(makeCall({ ...h.backend, chatCreate: undefined })('chat.create', ['codex'])), /not allowed/)
  assert.ok(isPhoneAgent('codex') && !isPhoneAgent('Codex') && !isPhoneAgent(undefined))
  h.cm.disposeAll()
})

test('chat.create: 열린 세션이 상한(30)이면 거부', async () => {
  const h = harness()
  const many = { ...h.backend, chatList: () => Array.from({ length: 30 }, (_, i) => ({ id: 'c' + i }) as ChatInfo) }
  await assert.rejects(() => Promise.resolve(makeCall(many)('chat.create', ['codex'])), /너무 많아요/)
  h.cm.disposeAll()
})

test('agents.list: 설치·로그인 상태와 이미지 지원 방식. 없는 백엔드는 빈 목록', async () => {
  const h = harness()
  const l = (await makeCall(h.backend)('agents.list', [])) as ReturnType<typeof listPhoneAgents>
  assert.deepEqual(l.map((a) => [a.agent, a.login, a.image]), [['claude', 'ok', 'direct'], ['codex', 'ok', 'direct'], ['gemini', 'login-required', 'direct']])
  assert.deepEqual(listPhoneAgents({ enabled: (a) => !isAcpAgent(a), installed: () => false, login: () => 'ok' }).map((a) => [a.installed, a.login]), [[false, 'unknown'], [false, 'unknown'], [false, 'unknown']])
  assert.deepEqual(await makeCall({ ...h.backend, agents: undefined })('agents.list', []), [])
  h.cm.disposeAll()
})

test('WebSocket: 토큰 없이는 chat.create에 닿지 못하고, 토큰이 있으면 만들어지며 Origin이 다르면 거부', async () => {
  const h = harness()
  const port = freePort()
  const srv = new RemoteServer({ port, token: () => TOKEN, call: makeCall(h.backend), listAddrs: () => [{ address: '127.0.0.1', kind: 'tailscale', iface: 'lo0' }], isPeerAllowed: () => true })
  await openServer(srv)
  try {
    const anon = new WebSocket(`ws://127.0.0.1:${port}/ws`, { headers: { Origin: `http://127.0.0.1:${port}` } })
    assert.equal(await new Promise<number>((r) => (anon.on('unexpected-response', (_q, res) => r(res.statusCode ?? 0)), anon.on('error', () => {}))), 401)
    const evil = new WebSocket(`ws://127.0.0.1:${port}/ws`, { headers: { ...bearer, Origin: 'http://evil.example.com' } })
    assert.equal(await new Promise<number>((r) => (evil.on('unexpected-response', (_q, res) => r(res.statusCode ?? 0)), evil.on('error', () => {}))), 403)
    assert.equal(h.opened.length, 0)
    const ws = new WebSocket(`ws://127.0.0.1:${port}/ws`, { headers: bearer })
    await new Promise((r) => ws.on('open', r))
    const ok = await rpc(ws, 'chat.create', ['codex'])
    assert.equal(ok.r.agent, 'codex')
    assert.match((await rpc(ws, 'chat.create', ['codex', '--yolo'])).err, /bad agent/)
    assert.equal(h.opened.length, 1)
    assert.equal((await rpc(ws, 'chat.list')).r.length, 1)
    ws.close()
  } finally {
    await srv.stop()
    h.cm.disposeAll()
  }
})

test('이미지 첨부 경로: Codex는 --image(--json 앞), Claude는 base64 이미지 블록, Gemini는 @경로 + --include-directories', async () => {
  const h = harness()
  const call = makeCall(h.backend)
  const done = (n: number) => until(() => h.events.filter((e) => e.type === 'turn-done').length >= n)

  const cx = (await call('chat.create', ['codex'])) as ChatInfo
  const rx = saveUploads(cx.id, [{ name: 'a.png', mime: 'image/png', data: PNG.toString('base64') }, { name: 'n.txt', mime: 'text/plain', data: Buffer.from('hi').toString('base64') }])
  h.backend.chatSend(cx.id, '이거 봐 줘', rx)
  await done(1)
  const cxc = h.calls().find((c) => c.bin === 'codex')!
  const img = cxc.args.indexOf('--image')
  assert.ok(img > 0 && cxc.args[img + 1] === rx[0].path && img < cxc.args.indexOf('--json'), JSON.stringify(cxc.args))
  assert.equal(cxc.args.filter((a: string) => a === '--image').length, 1, '이미지만 --image로, 텍스트 파일은 경로 안내문으로')
  assert.ok(cxc.args.includes('approval_policy="never"') && !cxc.args.some((a: string) => /bypass|yolo|danger/.test(a)))
  assert.ok(cxc.args.includes('sandbox_mode="workspace-write"'))

  const cl = (await call('chat.create', ['claude'])) as ChatInfo
  const rc = saveUploads(cl.id, [{ name: 'b.png', mime: 'image/png', data: PNG.toString('base64') }])
  h.backend.chatSend(cl.id, '이 사진은?', rc)
  await done(2)
  const clc = h.calls().filter((c) => c.bin === 'claude')
  const content = clc.find((c) => c.stdin)!.stdin.message.content
  assert.equal(content[0].type, 'image')
  assert.equal(content[0].source.type, 'base64')
  assert.equal(content[0].source.media_type, 'image/png')
  assert.equal(content[0].source.data, PNG.toString('base64'))
  assert.match(content[content.length - 1].text, /이 사진은\?[\s\S]*b\.png/)
  const cla = clc[0].args
  assert.ok(cla.includes('--permission-mode') && cla[cla.indexOf('--permission-mode') + 1] === 'auto')
  assert.ok(!cla.some((a: string) => /^--dangerously|bypassPermissions/.test(a)))

  const gm = (await call('chat.create', ['gemini'])) as ChatInfo
  const rg = saveUploads(gm.id, [{ name: 'c.png', mime: 'image/png', data: PNG.toString('base64') }])
  h.backend.chatSend(gm.id, '이건?', rg)
  await done(3)
  const gmc = h.calls().find((c) => c.bin === 'gemini')!
  assert.ok(gmc.args.includes(`--include-directories=${dirname(rg[0].path)}`), '첨부 폴더를 워크스페이스에 연다 (Path not in workspace 방지)')
  const prompt: string = gmc.args[gmc.args.indexOf('-p') + 1]
  assert.ok(prompt.includes(`@${rg[0].path}`) && prompt.includes('[사용자 첨부'))
  assert.equal(gmc.args[gmc.args.indexOf('--approval-mode') + 1], 'auto_edit')
  assert.ok(!gmc.args.includes('--yolo') && !gmc.args.includes('yolo'))
  h.cm.disposeAll()
})

test('승인 경로: Claude 세션의 도구 승인은 폰 승인 탭(perm.pending·perm:request)에 도달하고 폰 응답으로 풀린다. Codex·Gemini는 이 경로가 없다', async () => {
  const h = harness()
  let srv!: RemoteServer
  h.cm.permissions = new PermissionBroker(
    { request: (r) => void srv.broadcast('perm:request', forwardArgs('perm:request', [r])!), resolved: (id, result) => void srv.broadcast('perm:resolved', [id, result]) }
  )
  const port = freePort()
  srv = new RemoteServer({ port, token: () => TOKEN, call: makeCall(h.backend), listAddrs: () => [{ address: '127.0.0.1', kind: 'tailscale', iface: 'lo0' }], isPeerAllowed: () => true })
  await openServer(srv)
  try {
    const ws = new WebSocket(`ws://127.0.0.1:${port}/ws`, { headers: bearer })
    await new Promise((r) => ws.on('open', r))
    const got: any[] = []
    ws.on('message', (d) => {
      const j = JSON.parse(d.toString())
      if (j.e === 'perm:request') got.push(j.a[0])
    })
    const cl = (await rpc(ws, 'chat.create', ['claude'])).r as ChatInfo
    const cx = (await rpc(ws, 'chat.create', ['codex'])).r as ChatInfo
    const gm = (await rpc(ws, 'chat.create', ['gemini'])).r as ChatInfo
    const ask = (id: string) => (h.cm.get(id) as unknown as { opts: { askPermission?: (t: string, i: unknown) => Promise<{ allow: boolean }> } }).opts.askPermission
    assert.equal(typeof ask(cl.id), 'function')
    assert.equal(ask(cx.id), undefined, 'Codex는 exec 모드라 승인 카드를 띄우지 않는다 (approval_policy=never + 샌드박스)')
    assert.equal(ask(gm.id), undefined, 'Gemini는 헤드리스라 승인 카드를 띄우지 않는다 (--approval-mode auto_edit)')
    const decided = ask(cl.id)!('Bash', { command: 'make deploy' })
    await until(() => got.length === 1)
    assert.equal(got[0].chatId, cl.id)
    const pend = (await rpc(ws, 'perm.pending')).r
    assert.equal(pend.length, 1)
    await rpc(ws, 'perm.respond', [got[0].id, 'once'])
    assert.equal((await decided).allow, true)
    ws.close()
  } finally {
    await srv.stop()
    h.cm.disposeAll()
  }
})

test('폰 화면: 새 대화 시트·에이전트 3종·이미지 안내가 들어 있고 이모지·인라인 style이 없다', () => {
  const html = String(ASSETS['/index.html'].body)
  const js = String(ASSETS['/app.js'].body)
  assert.match(html, /id="newBtn"/)
  assert.match(html, /id="newsheet"/)
  assert.match(js, /rpc\('chat\.new', \[\{ projectId: [^}]*, kind: p\.kind, agent: p\.agent, profile: a, useDefaultPrompt: !st\.dpSkip \}\]\)/, '정해진 다섯 칸만 보낸다 (폴더 없음)')
  assert.match(js, /rpc\('agents\.list'\)/)
  assert.match(js, /로그인 필요 · 맥에서 로그인/)
  assert.match(js, /이미지를 직접 볼 수 없어요/)
  assert.match(ATTACH_JS, /o\.note/)
  assert.ok(!/style="/.test(html))
  assert.match(String(ASSETS['/app.css'].body), /#newsheet\{/)
})
