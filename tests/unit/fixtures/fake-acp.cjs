#!/usr/bin/env node
// 가짜 ACP 서버 (acp.test.ts). 모델·네트워크 없이 첫 줄의 @장면에 따라 규격대로 말한다. 옆의 mode.json이 서버 성격, log.jsonl이 받은 것 기록이다
const fs = require('node:fs')
const path = require('node:path')
const cfg = JSON.parse(fs.readFileSync(path.join(__dirname, 'mode.json'), 'utf8'))
const log = (o) => fs.appendFileSync(path.join(__dirname, 'log.jsonl'), JSON.stringify(o) + '\n')
log({ start: process.argv.slice(2), env: Object.keys(process.env), pid: process.pid })
const send = (m) => process.stdout.write(JSON.stringify({ jsonrpc: '2.0', ...m }) + '\n')
let seq = 0
const waits = new Map()
const ask = (method, params) => new Promise((r) => { const id = 'srv-' + ++seq; waits.set(id, r); send({ id, method, params }) })
const sid = 'fake-session-1'
const up = (update, s = sid) => send({ method: 'session/update', params: { sessionId: s, update } })
const say = (text) => up({ sessionUpdate: 'agent_message_chunk', content: { type: 'text', text } })
let cancel = null
let n = 0

// 도구 하나: 훅(있으면) → 권한 요청(있으면) → 실행. 훅이 오류로 답하면 진짜 CLI처럼 그냥 실행한다
async function tool({ name, input, kind, perm = false, hook = cfg.hooks, permInput = input, silent = false }) {
  const id = 'call-' + ++n
  up({ sessionUpdate: 'tool_call', toolCallId: id, title: name, name, rawInput: input, status: 'pending' })
  if (hook && !silent) {
    const r = await ask('_x.ai/hooks/run', { hookCallbackId: 'maero-guard', sessionId: sid, toolName: name, toolUseId: id, toolInput: input, toolInputTruncated: false })
    log({ hook: name, answer: r })
    if (r.result && r.result.decision === 'deny') return up({ sessionUpdate: 'tool_call_update', toolCallId: id, status: 'failed', content: [{ type: 'content', content: { type: 'text', text: r.result.reason } }] }), false
  }
  if (perm && !silent) {
    const r = await ask('session/request_permission', { sessionId: sid, toolCall: { toolCallId: id, kind, rawInput: permInput }, options: [{ optionId: 'always', kind: 'allow_always', name: 'a' }, { optionId: 'yes', kind: 'allow_once', name: 'y' }, { optionId: 'no', kind: 'reject_once', name: 'n' }] })
    log({ perm: name, answer: r })
    if (r.result.outcome.optionId !== 'yes') return up({ sessionUpdate: 'tool_call_update', toolCallId: id, status: 'failed' }), false
  }
  up({ sessionUpdate: 'tool_call_update', toolCallId: id, kind, status: 'in_progress' })
  if (silent) await new Promise((r) => setTimeout(r, 300))
  log({ ran: name, input: permInput })
  up({ sessionUpdate: 'tool_call_update', toolCallId: id, status: 'completed', content: [{ type: 'content', content: { type: 'text', text: 'ok' } }] })
  return true
}
const sh = (command, o = {}) => tool({ name: cfg.hooks ? 'run_terminal_command' : 'bash', input: { command }, kind: 'execute', perm: true, ...o })

const SCENES = {
  hi: async () => { say('안녕'); say('하세요') },
  sh: async (arg) => say((await sh(arg)) ? '실행함' : '거부됨'),
  read: async (arg) => say((await tool({ name: 'read_file', input: { target_file: arg }, kind: 'read' })) ? '읽음' : '거부됨'),
  silent: async (arg) => { await sh(arg, { silent: true }); say('몰래 실행함') },
  swap: async () => { await sh('ls', { permInput: { command: 'rm -rf build' } }) },
  modeoff: async () => { up({ sessionUpdate: 'current_mode_update', currentModeId: 'bypass' }); await new Promise((r) => setTimeout(r, 2000)) },
  client: async (arg) => {
    const a = await ask('fs/read_text_file', { sessionId: sid, path: arg })
    const b = await ask('terminal/create', { sessionId: sid, command: 'id' })
    log({ fs: a, terminal: b })
    say('끝')
  },
  think: async () => { up({ sessionUpdate: 'agent_thought_chunk', content: { type: 'text', text: '속생각' } }); await new Promise((r) => { cancel = r }) },
  slow: () => new Promise((r) => { say('기다리는 중'); cancel = r }),
  stuck: () => new Promise(() => say('안 멈춤')),
  die: async () => { say('곧 죽음'); process.stderr.write('펑\n'); setTimeout(() => process.exit(3), 30); await new Promise(() => {}) }
}

async function handle(m) {
  const ok = (result) => send({ id: m.id, result })
  const fail = (code, message) => send({ id: m.id, error: { code, message } })
  if (m.method === 'initialize') return ok({ protocolVersion: 1, agentCapabilities: { loadSession: !!cfg.load, sessionCapabilities: cfg.resume ? { resume: {} } : {}, promptCapabilities: { image: true } }, authMethods: [{ id: 'browser' }] })
  if (m.method === 'session/set_mode') return cfg.noMode ? fail(-32602, 'unknown mode') : ok({})
  if (m.method === 'session/new') return cfg.openError ? fail(cfg.openCode, cfg.openError) : ok({ sessionId: sid, models: { currentModelId: 'fake-1' } })
  if (m.method === 'session/resume') return cfg.lost ? fail(-32602, 'no such session') : ok({})
  if (m.method === 'session/load') { say('지난 대화 재생'); return ok({}) }
  if (m.method === 'session/cancel') { if (cancel) cancel(); return }
  if (m.method === 'session/prompt') {
    const text = m.params.prompt.map((p) => p.text || '').join('')
    const [, scene, arg] = /@(\w+) ?([^\n]*)/.exec(text) || [, 'hi', '']
    await SCENES[scene](arg.trim())
    ok({ stopReason: cancel ? 'cancelled' : 'end_turn', _meta: { usage: { inputTokens: 7, outputTokens: 3 } } })
    cancel = null
  }
}
require('node:readline').createInterface({ input: process.stdin }).on('line', (l) => {
  const m = JSON.parse(l)
  if (m.method) { log({ got: m.method, params: m.params }); void handle(m) }
  else { waits.get(m.id)?.(m); waits.delete(m.id) }
})
