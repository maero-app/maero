#!/usr/bin/env node
// 가짜 AI CLI 셋 (provider-switch.test.ts). 파일 이름(claude·codex·agy·gemini)으로 누구인지 가린다. 모델·네트워크를 쓰지 않는다.
// 옆의 <이름>.limit·<이름>.limit5h(실제 문구)·<이름>.login 파일이 있으면 그 오류로 실패하고, <이름>.lost면 예전 세션을 찾지 못한다. log.jsonl에 받은 것을 적는다.
const fs = require('node:fs'), path = require('node:path'), { spawn } = require('node:child_process'), { randomUUID } = require('node:crypto')
const me = path.basename(__filename), dir = __dirname, args = process.argv.slice(2)
if (args[0] === 'sandbox') process.exit(1)
if (args[0] === 'models') process.exit(1)
// 어느 계정으로 떴는지. <이름>-<계정>.limit처럼 계정 하나만 실패하게 할 수도 있다
const home = { claude: process.env.CLAUDE_CONFIG_DIR, codex: process.env.CODEX_HOME, gemini: process.env.GEMINI_CLI_HOME }[me]
const acct = home ? path.basename(home) : 'default'
const has = (n) => fs.existsSync(path.join(dir, `${me}.${n}`)) || fs.existsSync(path.join(dir, `${me}-${acct}.${n}`))
const out = (o) => process.stdout.write(JSON.stringify(o) + '\n')
const after = (f) => (args.includes(f) ? args[args.indexOf(f) + 1] : '')
const log = (o) => fs.appendFileSync(path.join(dir, 'log.jsonl'), JSON.stringify({ me, acct, args, ...o }) + '\n')
const wait = (ms) => new Promise((r) => setTimeout(r, ms))
// 시키는 말은 인계 글 뒤의 마지막 부분에서만 찾는다
const say = (t) => t.split('</handoff>').pop()
const slow = (t) => (say(t).includes('@slow') ? 250 : 5)
const LIMIT = 'usage limit reached', bad = () => (has('limit5h') ? "You've hit your 5-hour limit · resets 3:20am (Asia/Seoul)" : has('limit') ? LIMIT : has('login') ? 'Not logged in' : '')

// 메시지를 읽기 전에 바로 죽는다
if (has('dead')) { console.error('cannot start'); process.exit(1) }

async function claude() {
  const old = after('--resume')
  if (old && has('lost')) { console.error('No conversation found with session ID: ' + old); process.exit(1) }
  const sid = old || randomUUID()
  let chain = Promise.resolve()
  process.on('SIGTERM', () => process.exit(0))
  require('node:readline').createInterface({ input: process.stdin }).on('line', (l) => {
    const m = JSON.parse(l)
    if (m.type === 'user') chain = chain.then(() => turn(m.message.content.at(-1).text))
  }).on('close', () => setTimeout(() => process.exit(0), 20))
  async function turn(text) {
    log({ input: text, sid })
    out({ type: 'system', subtype: 'init', session_id: sid })
    if (say(text).includes('@tool')) {
      out({ type: 'assistant', message: { id: randomUUID(), content: [{ type: 'tool_use', id: 't' + Date.now(), name: 'Bash', input: { command: 'ls' } }] } })
      await wait(10)
    }
    if (say(text).includes('@todo')) out({ type: 'assistant', message: { id: randomUUID(), content: [{ type: 'tool_use', id: 'todo', name: 'TodoWrite', input: { todos: [{ content: '보고서 마무리', status: 'pending' }] } }] } })
    await wait(slow(text))
    if (bad()) return out({ type: 'result', is_error: true, result: bad(), session_id: sid, usage: {} })
    if (say(text).includes('@bg')) {
      out({ type: 'assistant', message: { id: 'b', content: [{ type: 'tool_use', id: 'toolu_1', name: 'Bash', input: { command: 'sleep 9', description: '빌드', run_in_background: true } }] } })
      out({ type: 'system', subtype: 'background_tasks_changed', tasks: [{ task_id: 'b1', task_type: 'local_bash', description: 'x' }] })
      out({ type: 'system', subtype: 'task_started', task_id: 'b1', tool_use_id: 'toolu_1', description: 'x', is_backgrounded: true, task_type: 'local_bash' })
      const t = setInterval(() => { if (has('bgdone')) { clearInterval(t); out({ type: 'system', subtype: 'background_tasks_changed', tasks: [] }) } }, 10)
    }
    out({ type: 'assistant', message: { id: randomUUID(), content: [{ type: 'text', text: `claude답:${say(text).trim().slice(-40)}` }] } })
    out({ type: 'result', is_error: false, result: 'ok', session_id: sid, usage: {} })
  }
}

// 실제 codex·agy는 이어 간 세션의 사용량을 그 세션 전체의 합계로 준다 (codex 0.179, agy 1.6.1에서 확인). 한 턴에 입력 100, 출력 10
function total(sid) {
  const f = path.join(dir, `usage-${sid}`), n = (fs.existsSync(f) ? +fs.readFileSync(f, 'utf8') : 0) + 1
  fs.writeFileSync(f, String(n))
  return { input_tokens: 100 * n, output_tokens: 10 * n }
}

async function codex() {
  let text = ''
  for await (const d of process.stdin) text += d
  const old = args[1] === 'resume' ? args[2] : ''
  log({ input: text, sid: old })
  if (old && has('lost')) { console.error(`Error: thread/resume: thread/resume failed: no rollout found for thread id ${old} (code -32600)`); process.exit(1) }
  const sid = old || randomUUID()
  out({ type: 'thread.started', thread_id: sid })
  if (process.env.CODEX_HOME || process.env.HOME) {
    const d = path.join(process.env.CODEX_HOME || path.join(process.env.HOME, '.codex'), 'sessions', '2026', '12', '26')
    fs.mkdirSync(d, { recursive: true }); fs.writeFileSync(path.join(d, `rollout-x-${sid}.jsonl`), '{}\n')
  }
  if (say(text).includes('@tool')) { out({ type: 'item.started', item: { id: 'item_0', type: 'command_execution', command: 'ls' } }); out({ type: 'item.completed', item: { id: 'item_0', type: 'command_execution', command: 'ls', exit_code: 0 } }) }
  await wait(slow(text))
  if (bad()) { out({ type: 'turn.failed', error: { message: bad() } }); process.exit(1) }
  out({ type: 'item.completed', item: { id: 'item_1', type: 'agent_message', text: `codex답:${say(text).trim().slice(-40)}` } })
  out({ type: 'turn.completed', usage: total(sid) })
}

async function agy() {
  const text = after('-p')
  log({ input: text, sid: after('--conversation') })
  const id = after('--conversation') || randomUUID()
  out({ event: 'init', conversation_id: id, init: {} })
  await wait(slow(text))
  if (bad()) { out({ event: 'result', result: { conversation_id: id, status: 'ERROR', error: bad() } }); process.exit(1) }
  out({ event: 'step_update', step_update: { step_type: 'agent_response', state: 'ACTIVE', text_delta: `gemini답:${say(text).trim().slice(-40)}` } })
  out({ event: 'result', result: { conversation_id: id, status: 'SUCCESS', response: '', usage: total(id) } })
}

// 옛 Gemini CLI의 stream-json
async function gemini() {
  const text = after('-p'), sid = after('--resume') || randomUUID()
  log({ input: text, sid: after('--resume') })
  out({ type: 'init', session_id: sid, model: 'm' })
  await wait(slow(text))
  if (bad()) { console.error(bad()); process.exit(1) }
  out({ type: 'message', role: 'assistant', content: `gemini답:${say(text).trim().slice(-40)}`, delta: true })
  out({ type: 'result', status: 'success', stats: {} })
}

// ACP 지휘자: 받은 MCP 서버를 정말로 띄워 도구 목록을 읽고, 시키면 도구를 부른다
function acp() {
  let sid = '', mode = 'default', seq = 0, mcp = null
  const MODELS = ['gemini-4-neon-high', 'gemini-4-hydrogen-low']
  const waits = new Map()
  const send = (m) => out({ jsonrpc: '2.0', ...m })
  const ask = (method, params) => new Promise((r) => { const id = 's' + ++seq; waits.set(id, r); send({ id, method, params }) })
  const up = (update) => send({ method: 'session/update', params: { sessionId: sid, update } })
  function start(s) {
    const env = Object.fromEntries(s.env.map((e) => [e.name, e.value]))
    const p = spawn(s.command, s.args, { env: { ...process.env, ...env }, stdio: ['pipe', 'pipe', 'inherit'] })
    const w = new Map(); let n = 0
    require('node:readline').createInterface({ input: p.stdout }).on('line', (l) => { const m = JSON.parse(l); w.get(m.id)?.(m); w.delete(m.id) })
    process.on('exit', () => p.kill())
    return (method, params) => new Promise((r) => { const id = ++n; w.set(id, r); p.stdin.write(JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n') })
  }
  async function perm(id, name, rawInput, kind) {
    // agy 1.6.1: 시작했다고 먼저 알리고(in_progress), 기다린다고 고친 뒤(pending) 묻는다. 제목은 "Run <이름>"이다
    up({ sessionUpdate: 'tool_call', toolCallId: id, title: `Run ${name}`, name, args: rawInput, rawInput, kind, status: 'in_progress' })
    up({ sessionUpdate: 'tool_call_update', toolCallId: id, title: `Run ${name}`, name, args: rawInput, rawInput, kind, status: 'pending' })
    const r = await ask('session/request_permission', { sessionId: sid, toolCall: { toolCallId: id, name, kind, rawInput }, options: [{ optionId: 'a', kind: 'allow_always' }, { optionId: 'y', kind: 'allow_once' }, { optionId: 'n', kind: 'reject_once' }] })
    log({ perm: name, picked: r.result.outcome.optionId })
    return r.result.outcome.optionId === 'y'
  }
  async function prompt(m) {
    const text = m.params.prompt.map((p) => p.text || '').join('')
    log({ input: text, sid, mode })
    await wait(slow(text))
    if (bad()) return send({ id: m.id, error: { code: 429, message: bad() } })
    const spawnCmd = /@spawn ?([^\n]*)/.exec(say(text))
    let extra = ''
    if (spawnCmd && mcp) {
      // 처음부터 읽은 서버의 도구는 제 이름으로, 나중에 읽는 서버의 도구는 call_mcp_tool로 부른다
      const input = { title: '일', task: spawnCmd[1] || '하기', toolSummary: 'Spawn worker' }
      const lazy = say(text).includes('@lazy')
      if (await perm('c' + ++seq, lazy ? 'call_mcp_tool' : 'mcp_maero_spawn_worker', lazy ? { ServerName: 'maero', ToolName: 'spawn_worker', Arguments: input } : input, 'other')) {
        const r = await mcp('tools/call', { name: 'spawn_worker', arguments: input })
        extra = ' ' + JSON.stringify(r.result?.content ?? r.error)
      }
    }
    if (say(text).includes('@sh')) extra = (await perm('c' + ++seq, 'run_command', { CommandLine: 'rm -rf build', Cwd: process.cwd() }, 'execute')) ? ' 실행' : ' 거부'
    if (say(text).includes('@yolo')) { up({ sessionUpdate: 'current_mode_update', currentModeId: 'yolo' }); await wait(1000) }
    up({ sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: `gemini답:${say(text).trim().slice(-40)}${extra}` } })
    send({ id: m.id, result: { stopReason: 'end_turn' } })
  }
  require('node:readline').createInterface({ input: process.stdin }).on('line', async (l) => {
    const m = JSON.parse(l), ok = (result) => send({ id: m.id, result })
    if (!m.method) { waits.get(m.id)?.(m); return void waits.delete(m.id) }
    if (m.method !== 'session/prompt') log({ got: m.method, params: m.params })
    if (m.method === 'initialize') return ok({ protocolVersion: 1, agentCapabilities: { loadSession: true, sessionCapabilities: { resume: {} } }, authMethods: [{ id: 'cached_token' }] })
    if (m.method === 'session/new' || m.method === 'session/resume') {
      if (m.method === 'session/resume' && has('lost')) return send({ id: m.id, error: { code: -32603, message: `Failed to read session ${m.params.sessionId}; retry, or load it with session/load` } })
      sid = m.params.sessionId || randomUUID()
      const s = m.params.mcpServers[0]
      if (s) { mcp = start(s); const t = await mcp('tools/list', {}); log({ tools: t.result.tools.map((x) => x.name), spawn: t.result.tools.find((x) => x.name === 'spawn_worker') }) }
      return ok({ ...(m.method === 'session/new' ? { sessionId: sid } : {}), modes: { currentModeId: 'auto', availableModes: ['default', 'accept-edits', 'plan', 'auto'].map((id) => ({ id })) }, models: { currentModelId: 'gemini-4-neon-high', availableModels: MODELS.map((modelId) => ({ modelId })) },
        // agy는 같은 모델을 계열과 생각 수준으로 나눈 목록도 함께 준다
        ...(me === 'agy' ? { configOptions: [{ id: 'model', category: 'model', type: 'select', currentValue: 'gemini-4-neon', options: [{ value: 'gemini-4-neon' }, { value: 'gemini-4-hydrogen' }] }] } : {}) })
    }
    if (m.method === 'session/set_mode') { mode = m.params.modeId; return ok({}) }
    if (m.method === 'session/set_model') return MODELS.includes(m.params.modelId) ? ok({}) : send({ id: m.id, error: { code: -32602, message: 'Unknown model ID: ' + m.params.modelId } })
    if (m.method === 'authenticate') return ok({})
    if (m.method === 'session/prompt') return prompt(m)
  }).on('close', () => process.exit(0))
}

if (me === 'claude') claude()
else if (me === 'codex') codex()
else if (args[0] === 'acp' || args.includes('--acp')) acp()
else if (me === 'gemini') gemini()
else agy()
