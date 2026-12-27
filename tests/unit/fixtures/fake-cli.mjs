#!/usr/bin/env node
// 실제 모델을 부르지 않는 가짜 CLI (claude·codex·agy 겸용). 인자 모양으로 어느 CLI인지 가린다.
// FAKE_CLI_DELAY: 답까지 기다리는 ms, FAKE_CLI_LOG: 받은 인자·입력을 JSONL로 남길 파일. haiku 모델이면 실패로 끝난다.
import { appendFileSync } from 'node:fs'
import { randomUUID } from 'node:crypto'
if (process.argv[2] === 'sandbox') process.exit(1) // 권한 프로필 확인 호출: 지원하지 않는 옛 Codex처럼 답한다
const args = process.argv.slice(2)
const delay = Number(process.env.FAKE_CLI_DELAY || 80)
const out = (o) => process.stdout.write(JSON.stringify(o) + '\n')
const wait = () => new Promise((r) => setTimeout(r, delay))
const log = (cli, input) => process.env.FAKE_CLI_LOG && appendFileSync(process.env.FAKE_CLI_LOG, JSON.stringify({ cli, args, input }) + '\n')
const after = (f) => (args.includes(f) ? args[args.indexOf(f) + 1] : '')
if (args.includes('--input-format')) {
  const sid = after('--resume') || randomUUID()
  const fail = /haiku/.test(after('--model'))
  let buf = ''
  process.stdin.on('data', async (d) => {
    buf += d
    let i
    while ((i = buf.indexOf('\n')) >= 0) {
      const m = JSON.parse(buf.slice(0, i))
      buf = buf.slice(i + 1)
      if (m.type !== 'user') continue
      log('claude', m.message.content.map((c) => (c.type === 'text' ? c.text : `[${c.type}]`)).join('\n'))
      out({ type: 'system', subtype: 'init', session_id: sid })
      await wait()
      const id = randomUUID()
      if (!fail) out({ type: 'assistant', message: { id, content: [{ type: 'text', text: '안녕하세요. 요청하신 내용을 정리했습니다.' }] } })
      out({ type: 'result', subtype: fail ? 'error' : 'success', is_error: fail, result: fail ? '사용 한도에 닿았습니다' : 'ok', session_id: sid, usage: {}, num_turns: 1 })
    }
  })
  process.stdin.on('end', () => process.exit(0))
} else if (args[0] === 'exec') {
  let input = ''
  for await (const d of process.stdin) input += d
  log('codex', input)
  out({ type: 'thread.started', thread_id: randomUUID() })
  await wait()
  out({ type: 'item.completed', item: { id: 'item_0', type: 'agent_message', text: '네, 확인했습니다.' } })
  out({ type: 'turn.completed', usage: {} })
} else if (args[0] === 'models') {
  process.exit(1)
} else {
  log('agy', '')
  const id = randomUUID()
  out({ event: 'init', conversation_id: id, init: {} })
  await wait()
  out({ event: 'step_update', step_update: { step_type: 'agent_response', state: 'ACTIVE', text_delta: '요청을 처리했습니다.' } })
  out({ event: 'result', result: { conversation_id: id, status: 'SUCCESS', response: '', usage: {} } })
}
